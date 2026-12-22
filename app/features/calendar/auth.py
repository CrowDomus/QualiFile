"""Desktop Microsoft authentication with encrypted, account-scoped token storage."""

from __future__ import annotations

import hashlib
import os
import threading
from pathlib import Path
from uuid import UUID, uuid4


class AuthError(Exception):
    """A safe error whose text never includes an identity-provider response."""

    def __init__(self, code: str, message: str, status: int = 401):
        super().__init__(message)
        self.code = code
        self.status = status


def validate_client_id(value: str) -> str:
    """Only an application identifier, never a tenant URL or client secret."""
    cleaned = str(value or "").strip()
    if not cleaned:
        return ""
    try:
        return str(UUID(cleaned))
    except (ValueError, AttributeError, TypeError):
        raise AuthError("invalid-client-id", "Enter a valid Microsoft application client ID.", 400) from None


def _scopes(write: bool = False, categories: bool = False) -> list[str]:
    scopes = ["Calendars.Read"]
    if write:
        scopes.append("Calendars.ReadWrite")
    if categories:
        scopes.append("MailboxSettings.Read")
        if write:
            scopes.append("MailboxSettings.ReadWrite")
    return scopes


class AuthManager:
    """Public client using MSAL PKCE and Windows DPAPI, with no plaintext fallback.

    The caller supplies a profile-specific directory. Tokens are separate from
    the calendar database and must be excluded from support and portable exports.
    Importing this module or constructing a manager performs no network access.
    """

    _locks: dict[str, threading.RLock] = {}
    _locks_guard = threading.Lock()

    def __init__(self, data_dir: Path, client_id: str):
        self.client_id = validate_client_id(client_id)
        self.directory = Path(data_dir) / "tokens" / (self.client_id or "unconfigured")
        key = str(self.directory.resolve())
        with self._locks_guard:
            self._lock = self._locks.setdefault(key, threading.RLock())

    @property
    def configured(self) -> bool:
        return bool(self.client_id)

    def _account_path(self, account_id: str) -> Path:
        if not isinstance(account_id, str) or not account_id or len(account_id) > 512:
            raise AuthError("invalid-account", "Select a connected account.", 400)
        digest = hashlib.sha256(account_id.encode("utf-8")).hexdigest()
        return self.directory / (digest + ".bin")

    def _application(self, path: Path):
        if not self.configured:
            raise AuthError("calendar-not-configured", "Configure a Microsoft application client ID first.", 409)
        if os.name != "nt":
            raise AuthError("secure-storage-unavailable", "Calendar sign-in requires Windows encrypted storage.", 503)
        try:
            import msal
            from msal_extensions import FilePersistenceWithDataProtection, PersistedTokenCache

            path.parent.mkdir(parents=True, exist_ok=True)
            persistence = FilePersistenceWithDataProtection(str(path))
            if not persistence.is_encrypted:
                raise AuthError("secure-storage-unavailable", "Encrypted token storage is unavailable.", 503)
            cache = PersistedTokenCache(persistence)
            return msal.PublicClientApplication(
                self.client_id,
                authority="https://login.microsoftonline.com/organizations",
                token_cache=cache,
                timeout=15,
                enable_pii_log=False,
            )
        except AuthError:
            raise
        except ImportError:
            raise AuthError("auth-dependency-missing", "Microsoft sign-in components are unavailable in this installation.", 503) from None
        except Exception:
            raise AuthError("secure-storage-unavailable", "Cannot open Microsoft sign-in storage. Reconnect on this Windows account.", 503) from None

    @staticmethod
    def _require_result(result: dict | None) -> dict:
        if not isinstance(result, dict) or not result.get("access_token"):
            error = result.get("error") if isinstance(result, dict) else ""
            if error in {"access_denied", "consent_required", "unauthorized_client"}:
                raise AuthError("permission-denied", "Microsoft did not authorize this operation. Consultation can remain enabled.", 403)
            raise AuthError("reconnect-required", "Reconnect this Microsoft account to continue.")
        return result

    def connect(self, account_id: str | None = None, allow_writes: bool = False, categories: bool = False) -> dict:
        """Sign in only after an explicit user action, never from a sync worker."""
        staging = self.directory / ("signin-" + uuid4().hex + ".bin")
        try:
            app = self._application(staging)
            result = self._require_result(app.acquire_token_interactive(
                scopes=_scopes(allow_writes, categories),
                prompt="select_account",
                timeout=180,
            ))
            claims = result.get("id_token_claims") or {}
            accounts = app.get_accounts()
            candidates = [a for a in accounts if a.get("local_account_id") == claims.get("oid")]
            if len(candidates) != 1 and len(accounts) == 1:
                candidates = accounts
            if len(candidates) != 1 or not candidates[0].get("home_account_id"):
                raise AuthError("account-mismatch", "Microsoft did not identify a unique account. Please reconnect.", 409)
            account = candidates[0]
            identity = account["home_account_id"]
            if account_id and identity != account_id:
                raise AuthError("account-mismatch", "Choose the same Microsoft account when changing its permissions.", 409)
            destination = self._account_path(identity)
            with self._lock:
                os.replace(staging, destination)
            return {
                "id": identity,
                "username": str(account.get("username") or claims.get("preferred_username") or ""),
                "name": str(claims.get("name") or account.get("username") or "Microsoft account"),
                "allow_writes": bool(allow_writes),
                "categories_enabled": bool(categories),
            }
        except AuthError:
            raise
        except Exception:
            raise AuthError("sign-in-failed", "Microsoft sign-in could not finish. Check your connection and try again.", 503) from None
        finally:
            # Delete only the exact encrypted staging files created for this flow.
            for owned in (staging, Path(str(staging) + ".lockfile")):
                try:
                    owned.unlink(missing_ok=True)
                except OSError:
                    pass

    def token(self, account_id: str, write: bool = False, categories: bool = False) -> str:
        """Acquire silently. The service independently enforces its write switch."""
        path = self._account_path(account_id)
        with self._lock:
            if not path.is_file():
                raise AuthError("reconnect-required", "Reconnect this Microsoft account to continue.")
            app = self._application(path)
            try:
                matches = [a for a in app.get_accounts() if a.get("home_account_id") == account_id]
                if len(matches) != 1:
                    raise AuthError("reconnect-required", "Reconnect this Microsoft account to continue.")
                result = app.acquire_token_silent(scopes=_scopes(write, categories), account=matches[0])
                return str(self._require_result(result)["access_token"])
            except AuthError:
                raise
            except Exception:
                raise AuthError("authentication-unavailable", "Microsoft authentication is temporarily unavailable.", 503) from None

    def disconnect(self, account_id: str) -> None:
        """Remove this account's local credentials without touching other accounts."""
        path = self._account_path(account_id)
        with self._lock:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                raise AuthError("disconnect-failed", "Could not remove the local sign-in. Please try again.", 503) from None
