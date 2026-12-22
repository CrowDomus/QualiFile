"""Private ICS links encrypted for the current Windows user."""
from __future__ import annotations

import hashlib
import os
import threading
from pathlib import Path
from uuid import uuid4

from .graph import CalendarError


class IcsSecretStore:
    """Keep bearer publishing links outside SQLite, exports and responses."""

    _locks: dict[str, threading.RLock] = {}
    _guard = threading.Lock()

    def __init__(self, profile_directory: Path):
        self.directory = Path(profile_directory) / "tokens" / "ics"
        with self._guard:
            self.lock = self._locks.setdefault(str(self.directory.resolve()), threading.RLock())

    def _path(self, account_id: str) -> Path:
        if not isinstance(account_id, str) or not account_id or len(account_id) > 512:
            raise CalendarError("Select a connected calendar subscription.", "invalid-account")
        return self.directory / (hashlib.sha256(account_id.encode()).hexdigest() + ".bin")

    @staticmethod
    def _persistence(path):
        if os.name != "nt":
            raise CalendarError("Calendar subscriptions require Windows encrypted storage.", "secure-storage-unavailable", 503)
        try:
            from msal_extensions import FilePersistenceWithDataProtection
            persistence = FilePersistenceWithDataProtection(str(path))
            if not persistence.is_encrypted:
                raise ValueError
            return persistence
        except Exception:
            raise CalendarError("Encrypted calendar storage is unavailable on this Windows account.", "secure-storage-unavailable", 503) from None

    def put(self, account_id: str, url: str) -> None:
        from .ics import validate_url
        address = validate_url(url)
        target = self._path(account_id)
        staging = target.with_name(target.stem + "-" + uuid4().hex + ".staging")
        with self.lock:
            try:
                persistence = self._persistence(staging)
                self.directory.mkdir(parents=True, exist_ok=True)
                persistence.save(address)
                os.replace(staging, target)
            except CalendarError:
                raise
            except Exception:
                raise CalendarError("The calendar link could not be stored securely.", "secure-storage-unavailable", 503) from None
            finally:
                try:
                    staging.unlink(missing_ok=True)
                except OSError:
                    # A locked staging file contains only DPAPI ciphertext.
                    pass

    def get(self, account_id: str) -> str:
        target = self._path(account_id)
        with self.lock:
            try:
                from .ics import validate_url
                return validate_url(self._persistence(target).load())
            except Exception:
                raise CalendarError("The saved calendar link is unavailable. Replace it on this Windows account.", "ics-link-unavailable", 409) from None

    def delete(self, account_id: str) -> None:
        with self.lock:
            try:
                self._path(account_id).unlink(missing_ok=True)
            except OSError:
                raise CalendarError("The saved calendar link could not be removed. Try again.", "secure-storage-unavailable", 503) from None
