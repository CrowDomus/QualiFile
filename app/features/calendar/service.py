"""Calendar use cases. Remote mutations always pass the account write gate."""
from __future__ import annotations

import hashlib
import json
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote, urlencode
from uuid import UUID, uuid4

from .graph import CalendarError, GraphClient
from .store import CalendarStore, now
from .timezones import calendar_datetime, local_date, timezone as calendar_timezone

EVENT_FIELDS = {"subject", "start", "end", "isAllDay", "location", "attendees", "body", "recurrence",
                "isReminderOn", "reminderMinutesBeforeStart", "showAs", "sensitivity", "categories",
                "isOnlineMeeting", "onlineMeetingProvider", "responseRequested"}
CACHE_SECONDS = 120
MAX_CACHE_RANGE_DAYS = 400


def event_key(account_id, remote_id):
    return hashlib.sha256((account_id + "\0" + remote_id).encode()).hexdigest()


def instant(value):
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            raise ValueError
        return parsed.astimezone(timezone.utc)
    except (TypeError, ValueError):
        raise CalendarError("Use a date and time with a time zone.", "invalid-date") from None


def date_range(start, end):
    first, last = instant(start), instant(end)
    if first >= last:
        raise CalendarError("The end must be after the start.", "invalid-range")
    return first.isoformat(), last.isoformat()


def graph_time(value):
    text = value.get("dateTime", "") if isinstance(value, dict) else ""
    # Graph is explicitly requested in UTC, independently of the source zone.
    if text and not re.search(r"(?:Z|[+-]\d\d:\d\d)$", text):
        text += "Z"
    return text


class CalendarService:
    def __init__(self, data_dir, config, profile_id="local", auth_factory=None, graph_factory=GraphClient):
        self.data_dir, self.config, self.profile_id = Path(data_dir), config, profile_id
        self.store = CalendarStore(self.data_dir, config, profile_id)
        self.auth_factory = auth_factory
        self.graph_factory = graph_factory
        self.lock = threading.RLock()
        self.sync_lock = threading.Lock()
        self.jobs = {}
        self.sync_state = {"running": False, "error": "", "last_sync": None}
        self.active_at = time.monotonic()
        self.next_sync = 0
        self.last_range = None
        self.worker = None
        self.stop_event = threading.Event()
        self.permission_epoch = 0
        self.ics_cache = {}
        self.ics_force = set()
        self.cache_scope = hashlib.sha256(self.profile_id.encode()).hexdigest()
        self.cache_revision = str(uuid4())
        self.sync_coverage = {}
        self.sync_generation = {}
        self.force_generation = {}
        self.sync_inflight = set()

    def _cache_changed(self, account_id=None, *, invalidate=False):
        """Invalidate browser snapshots without persisting cache bookkeeping."""
        self.cache_revision = str(uuid4())
        if invalidate and account_id is not None:
            self.sync_coverage.pop(account_id, None)
            self.sync_generation[account_id] = self.sync_generation.get(account_id, 0) + 1

    @staticmethod
    def _contains(outer_start, outer_end, start, end):
        return instant(outer_start) <= instant(start) and instant(end) <= instant(outer_end)

    def _covers(self, account, start, end, *, fresh=False):
        if self.is_local(account):
            return True
        coverage = self.sync_coverage.get(account["id"])
        return bool(coverage and account.get("status") == "connected"
                    and coverage["source_revision"] == account.get("revision")
                    and coverage["generation"] == self.sync_generation.get(account["id"], 0)
                    and self._contains(coverage["start"], coverage["end"], start, end)
                    and (not fresh or time.monotonic() - coverage["time"] < CACHE_SECONDS))

    def _record_coverage(self, account, start, end, checked_at, generation):
        if self.sync_generation.get(account["id"], 0) != generation:
            return
        self.sync_coverage[account["id"]] = {
            "start": start, "end": end, "time": checked_at, "generation": generation,
            "source_revision": account.get("revision"),
        }
        self._cache_changed()

    def _cache_state(self):
        return {"cache_scope": self.cache_scope, "cache_revision": self.cache_revision}

    def _stale_coverage(self, account_ids, start, end):
        return any(self._covers(account, start, end) and not self._covers(account, start, end, fresh=True)
                   for account in (self.account(account_id) for account_id in account_ids))

    def profile_directory(self):
        scope = hashlib.sha256(self.profile_id.encode()).hexdigest()
        return self.data_dir / ".qualifile_internal" / "calendar" / "profiles" / scope

    def subscription_secrets(self):
        from .ics_secrets import IcsSecretStore
        return IcsSecretStore(self.profile_directory())

    @staticmethod
    def is_subscription(account):
        return account.get("provider", "graph") == "ics"

    @staticmethod
    def is_local(account):
        return account.get("provider") == "local"

    @staticmethod
    def is_graph(account):
        return account.get("provider", "graph") == "graph"

    def local_calendars(self):
        from .local_calendar import LocalCalendars
        return LocalCalendars(self, event_key)

    def add_local_calendar(self, payload):
        return self.local_calendars().create_calendar(payload)

    def auth(self):
        factory = self.auth_factory
        if factory is None:
            from .auth import AuthManager
            factory = AuthManager
        settings = self.store.get("settings", "main", {})
        return factory(self.profile_directory(), settings.get("client_id", ""))

    def graph(self):
        return self.graph_factory(self.auth())

    def settings(self, payload):
        client_id = str(payload.get("client_id", "")).strip()
        if client_id:
            try:
                client_id = str(UUID(client_id))
            except ValueError:
                raise CalendarError("Enter the Microsoft application client ID.", "invalid-client-id") from None
        with self.lock:
            previous = self.store.get("settings", "main", {})
            graph_accounts = [a for a in self.store.list("account") if self.is_graph(a)]
            if graph_accounts and client_id != previous.get("client_id"):
                raise CalendarError("Remove connected accounts before changing the application ID.", "accounts-connected", 409)
            self.permission_epoch += 1
            self.store.put("settings", "main", {"client_id": client_id})
        return {"client_id": client_id}

    def state(self):
        self.active_at = time.monotonic()
        with self.lock:
            settings = self.store.get("settings", "main", {"client_id": ""})
            jobs = [dict(job) for job in self.jobs.values()]
            return {"configured": bool(settings.get("client_id")), "settings": settings,
                    "accounts": self.store.list("account"), "calendars": self.store.list("calendar"),
                    "sync": dict(self.sync_state), "jobs": jobs, **self._cache_state()}

    def account(self, account_id, *, write=False):
        account = self.store.get("account", str(account_id))
        if not account:
            raise CalendarError("This account is not connected.", "account-not-found", 404)
        if write and (self.is_subscription(account) or not account.get("allow_writes", False)):
            raise CalendarError("Changes in Outlook are disabled for this account.", "read-only", 403)
        return account

    @staticmethod
    def subscription_fields(payload):
        name = payload.get("name")
        if (not isinstance(name, str) or not name.strip() or len(name.strip()) > 120
                or any(ord(char) < 32 for char in name)):
            raise CalendarError("Enter a calendar name of up to 120 characters.", "invalid-name")
        zone = payload.get("timezone", "UTC")
        if not isinstance(zone, str) or not zone or len(zone) > 100:
            raise CalendarError("Choose a valid calendar time zone.", "invalid-timezone")
        return name.strip(), calendar_timezone(zone).key

    @staticmethod
    def saved_subscription_url(secrets, account_id):
        try:
            return secrets.get(account_id)
        except CalendarError as exc:
            if exc.code != "ics-link-unavailable":
                raise
            # A missing or Windows-bound old secret must not prevent replacing it.
            return None

    def add_subscription(self, payload):
        from .ics import validate_url
        if set(payload) - {"name", "url", "timezone"}:
            raise CalendarError("Unsupported subscription settings.", "invalid")
        name, zone = self.subscription_fields(payload)
        url = validate_url(payload.get("url"))
        account_id = "ics-" + str(uuid4())
        account = {"id": account_id, "provider": "ics", "name": name, "username": "",
                   "timezone": zone, "allow_writes": False, "write_granted": False,
                   "categories_enabled": False, "color": "#28b8b8", "status": "pending",
                   "error": "", "last_sync": None, "revision": str(uuid4()), "cache_reset": True}
        calendar = {"id": "published", "account_id": account_id, "name": name,
                    "can_edit": False, "provider": "ics", "is_default": True,
                    "allowedOnlineMeetingProviders": []}
        with self.lock:
            secrets = self.subscription_secrets()
            for existing in self.store.list("account"):
                if self.is_subscription(existing) and self.saved_subscription_url(secrets, existing["id"]) == url:
                    raise CalendarError("This ICS calendar is already connected.", "subscription-exists", 409)
            secrets.put(account_id, url)
            try:
                with self.store.connection() as conn:
                    self.store.put_in(conn, "account", account_id, account)
                    self.store.put_in(conn, "calendar", event_key(account_id, "published"), calendar)
            except Exception:
                secrets.delete(account_id)
                raise
            self._cache_changed(account_id, invalidate=True)
        self.request_sync({})
        return account

    def _update_subscription(self, account, payload):
        from .ics import validate_url
        if payload.get("allow_writes") is not None and payload["allow_writes"] is not False:
            raise CalendarError("ICS subscriptions are always read-only.", "read-only", 403)
        if set(payload) - {"name", "url", "timezone", "color", "allow_writes"}:
            raise CalendarError("Unsupported subscription settings.", "invalid")
        name, zone = self.subscription_fields({**account, **payload})
        account_id = account["id"]
        color = self.color(payload["color"]) if "color" in payload else account.get("color", "#28b8b8")
        secrets, previous_url, new_url = None, None, None
        if "url" in payload:
            new_url = validate_url(payload["url"])
            secrets = self.subscription_secrets()
            previous_url = self.saved_subscription_url(secrets, account_id)
            for other in self.store.list("account"):
                if (self.is_subscription(other) and other["id"] != account_id
                        and self.saved_subscription_url(secrets, other["id"]) == new_url):
                    raise CalendarError("This ICS calendar is already connected.", "subscription-exists", 409)
        source_changed = new_url is not None or zone != account.get("timezone", "UTC")
        updated = {**account, "name": name, "timezone": zone, "color": color,
                   "allow_writes": False, "write_granted": False, "categories_enabled": False}
        if source_changed:
            updated.update(revision=str(uuid4()), cache_reset=True, status="pending", error="", failures=0, retry_at=0)
        if new_url is not None:
            secrets.put(account_id, new_url)
        try:
            with self.store.connection() as conn:
                self.store.put_in(conn, "account", account_id, updated)
                calendar = self.store.get("calendar", event_key(account_id, "published"), {})
                calendar.update(id="published", account_id=account_id, name=name, provider="ics", can_edit=False)
                self.store.put_in(conn, "calendar", event_key(account_id, "published"), calendar)
        except Exception:
            if previous_url is not None:
                secrets.put(account_id, previous_url)
            elif new_url is not None:
                secrets.delete(account_id)
            raise
        if source_changed:
            self.ics_cache.pop(account_id, None)
            self.next_sync = 0
        self._cache_changed(account_id, invalidate=source_changed)
        return updated

    def connect(self, payload):
        if payload.get("account_id") and self.is_local(self.account(payload["account_id"])):
            raise CalendarError("Local calendars do not need Microsoft sign-in.", "local-calendar", 400)
        if payload.get("account_id") and self.is_subscription(self.account(payload["account_id"])):
            raise CalendarError("Edit the subscription to replace its ICS link.", "ics-connection", 400)
        if not self.state()["configured"]:
            raise CalendarError("Configure the Microsoft application ID first.", "setup-required", 409)
        allow_writes = payload.get("allow_writes", False)
        if not isinstance(allow_writes, bool) or not isinstance(payload.get("categories", False), bool):
            raise CalendarError("Permission options must be true or false.", "invalid")
        account_id = payload.get("account_id")
        if account_id:
            self.account(account_id)
        with self.lock:
            if any(job["status"] == "running" for job in self.jobs.values()):
                raise CalendarError("Finish the Microsoft connection already in progress.", "connection-running", 409)
            job_id = str(uuid4())
            self.jobs = {key: job for key, job in self.jobs.items() if job["status"] == "running"}
            job = {"id": job_id, "status": "running", "error": ""}
            self.jobs[job_id] = job
            permission_epoch = self.permission_epoch
            operation_auth = self.auth()

        def run():
            try:
                result = operation_auth.connect(account_id=account_id, allow_writes=allow_writes,
                                             categories=payload.get("categories", False))
                previous = self.store.get("account", result["id"], {})
                account = {"id": result["id"], "provider": "graph", "username": result.get("username", ""),
                           "name": result.get("name", result.get("username", "Outlook")),
                           "allow_writes": allow_writes, "write_granted": allow_writes,
                           "categories_enabled": payload.get("categories", False),
                           "color": previous.get("color", "#28b8b8"), "status": "connected",
                           "error": "", "last_sync": previous.get("last_sync")}
                with self.lock:
                    if self.permission_epoch != permission_epoch:
                        if not self.store.get("account", account["id"]):
                            operation_auth.disconnect(account["id"])
                        raise CalendarError("Account settings changed during connection. Connect again when ready.", "connection-cancelled", 409)
                    self.store.put("account", account["id"], account)
                    self._cache_changed(account["id"], invalidate=True)
                    job.update(status="complete", account=account)
                self.request_sync({})
            except Exception as exc:
                with self.lock:
                    job.update(status="failed", error=self.safe_error(exc))
        threading.Thread(target=run, name="qualifile-calendar-connect", daemon=True).start()
        return dict(job)

    @staticmethod
    def safe_error(exc):
        if isinstance(exc, CalendarError) or hasattr(exc, "code"):
            return str(exc)
        return "The calendar operation could not complete. Check the connection and try again."

    def job(self, job_id):
        with self.lock:
            if job_id not in self.jobs:
                raise CalendarError("Connection attempt not found.", "not-found", 404)
            return dict(self.jobs[job_id])

    def update_account(self, account_id, payload):
        with self.lock:
            account = self.account(account_id)
            if self.is_local(account):
                return self.local_calendars().update_calendar(account, payload)
            if self.is_subscription(account):
                return self._update_subscription(account, payload)
            if "allow_writes" in payload:
                enabled = payload["allow_writes"]
                if not isinstance(enabled, bool):
                    raise CalendarError("Allow changes must be true or false.", "invalid")
                if enabled and not account.get("write_granted"):
                    raise CalendarError("Reconnect this account to grant calendar editing permission.", "consent-required", 403)
                if enabled:
                    self.auth().token(account_id, write=True)
                account["allow_writes"] = enabled
                if not enabled:
                    self.permission_epoch += 1
            if "color" in payload:
                account["color"] = self.color(payload["color"])
            self.store.put("account", account_id, account)
            self._cache_changed()
            return account

    def remove_account(self, account_id, payload=None):
        with self.lock:
            account = self.account(account_id)
            if self.is_local(account):
                if (payload or {}).get("confirmed") is not True:
                    raise CalendarError("Confirm deleting this local calendar and all its entries.", "confirmation-required", 409)
                self._remove_account_records(account_id)
                return {"removed": True}
        with self.sync_lock, self.lock:
            account = self.account(account_id)
            self.permission_epoch += 1
            if self.is_subscription(account):
                self.subscription_secrets().delete(account_id)
                self.ics_cache.pop(account_id, None)
                self.ics_force.discard(account_id)
            elif self.is_graph(account):
                self.auth().disconnect(account_id)
            self._remove_account_records(account_id)
        return {"removed": True}

    def _remove_account_records(self, account_id):
        self.store.remove_account(account_id)
        self._cache_changed(account_id, invalidate=True)
        self.sync_generation.pop(account_id, None)
        self.force_generation.pop(account_id, None)
        if self.last_range:
            start, end, account_ids = self.last_range
            self.last_range = (start, end, [key for key in account_ids if key != account_id])
        if not any(not self.is_local(item) for item in self.store.list("account")):
            self.last_range = None
            self.sync_state.update(running=False, error="", last_sync=None)

    def _calendar(self, account_id, calendar_id, write=False):
        self.account(account_id, write=write)
        calendar = self.store.get("calendar", event_key(account_id, calendar_id))
        if not calendar:
            raise CalendarError("Select an available calendar.", "calendar-not-found", 404)
        if write and not calendar.get("can_edit"):
            raise CalendarError("This calendar is read-only.", "calendar-read-only", 403)
        return calendar

    def request_sync(self, payload):
        default_start = datetime.now(timezone.utc).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        start, end = date_range(payload.get("start", default_start.isoformat()),
                                payload.get("end", (default_start + timedelta(days=62)).isoformat()))
        if instant(end) - instant(start) > timedelta(days=MAX_CACHE_RANGE_DAYS):
            raise CalendarError("Select a calendar range of up to 400 days.", "invalid-range")
        accounts = payload.get("account_ids") or [a["id"] for a in self.store.list("account")]
        if not isinstance(accounts, list) or not all(isinstance(a, str) for a in accounts):
            raise CalendarError("Invalid account selection.", "invalid")
        accounts = list(dict.fromkeys(accounts))
        for account in accounts:
            self.account(account)
        accounts = [account_id for account_id in accounts if not self.is_local(self.account(account_id))]
        force = payload.get("force", False)
        if not isinstance(force, bool):
            raise CalendarError("Invalid refresh option.", "invalid")
        if not accounts:
            return dict(self.sync_state)
        with self.lock:
            contained = bool(self.last_range and set(self.last_range[2]) == set(accounts)
                             and self._contains(self.last_range[0], self.last_range[1], start, end))
            if contained:
                start, end = self.last_range[:2]
            if force:
                for account_id in accounts:
                    self.ics_cache.pop(account_id, None)
                    self._cache_changed(account_id, invalidate=True)
                    self.force_generation[account_id] = self.sync_generation[account_id]
                    if self.is_subscription(self.account(account_id)):
                        self.ics_force.add(account_id)
            self.last_range = (start, end, list(accounts))
            if (force or not contained
                    or (not self.sync_state["running"] and self._stale_coverage(accounts, start, end))):
                self.next_sync = 0
            if self.worker is None or not self.worker.is_alive():
                self.worker = threading.Thread(target=self._worker, name="qualifile-calendar-sync", daemon=True)
                self.worker.start()
        return dict(self.sync_state)

    def _worker(self):
        while not self.stop_event.is_set():
            if self.last_range and time.monotonic() >= self.next_sync:
                interval = 120 if time.monotonic() - self.active_at < 180 else 300
                self.next_sync = time.monotonic() + interval
                self.sync(*self.last_range)
            self.stop_event.wait(1)

    def sync(self, start, end, account_ids):
        if not self.sync_lock.acquire(blocking=False):
            return
        self.sync_state.update(running=True, error="")
        try:
            for account_id in account_ids:
                snapshot = None
                generation = None
                try:
                    account = self.account(account_id)
                    if self.is_local(account):
                        continue
                    snapshot = account
                    with self.lock:
                        generation = self.sync_generation.get(account_id, 0)
                        self.sync_inflight.add(account_id)
                    if account.get("retry_at", 0) > time.time():
                        if account.get("error"):
                            self.sync_state["error"] = account["error"]
                        continue
                    if self.is_subscription(account):
                        self._sync_subscription(account, start, end)
                        continue
                    graph = self.graph()
                    calendars = []
                    for page in graph.pages(account_id, "/me/calendars"):
                        calendars.extend(page.get("value", []))
                    for item in calendars:
                        cal = {"id": item["id"], "account_id": account_id, "name": item.get("name", "Calendar"),
                               "can_edit": bool(item.get("canEdit")), "color": item.get("hexColor"),
                               "is_default": bool(item.get("isDefaultCalendar")),
                               "allowedOnlineMeetingProviders": item.get("allowedOnlineMeetingProviders", [])}
                        self.store.put("calendar", event_key(account_id, cal["id"]), cal)
                        self._sync_calendar(graph, account_id, cal["id"], start, end)
                    live_ids = {item["id"] for item in calendars}
                    for old in self.store.list("calendar"):
                        if old["account_id"] == account_id and old["id"] not in live_ids:
                            self.store.delete("calendar", event_key(account_id, old["id"]))
                    account.update(status="connected", error="", last_sync=now(), failures=0, retry_at=0)
                    # Preserve a write toggle changed while network reads were in flight.
                    with self.lock:
                        latest = self.account(account_id)
                        account["allow_writes"] = latest.get("allow_writes", False)
                        account["color"] = latest.get("color", "#28b8b8")
                        self.store.put("account", account_id, account)
                        self.sync_state["last_sync"] = account["last_sync"]
                        self._record_coverage(account, start, end, time.monotonic(), generation)
                except Exception as exc:
                    with self.lock:
                        account = self.store.get("account", account_id)
                        if generation is not None and self.force_generation.get(account_id, 0) > generation:
                            continue
                        if (snapshot and self.is_subscription(snapshot)
                                and (not account or account.get("revision") != snapshot.get("revision"))):
                            continue
                        if account:
                            failures = min(account.get("failures", 0) + 1, 8)
                            account.update(status="error", error=self.safe_error(exc), failures=failures,
                                           retry_at=time.time() + max(getattr(exc, "retry_after", 0), min(30 * 2 ** failures, 1800)))
                            self.store.put("account", account_id, account)
                            self._cache_changed(account_id, invalidate=True)
                    self.sync_state["error"] = self.safe_error(exc)
                finally:
                    with self.lock:
                        self.sync_inflight.discard(account_id)
        finally:
            self.sync_state["running"] = False
            self.sync_lock.release()

    def _sync_subscription(self, account, start, end):
        from .ics import IcsClient, parse_events
        account_id, revision = account["id"], account.get("revision")
        with self.lock:
            cached = self.ics_cache.get(account_id)
            generation = self.sync_generation.get(account_id, 0)
            url = self.subscription_secrets().get(account_id)
            force_fetch = account_id in self.ics_force
            self.ics_force.discard(account_id)
        if not force_fetch and cached and cached["revision"] == revision and time.monotonic() - cached["time"] < CACHE_SECONDS:
            with self.lock:
                if self._covers(account, start, end, fresh=True):
                    return
            data, fetched_at = cached["data"], cached["fetched_at"]
            downloaded_at = cached["time"]
        else:
            data, fetched_at = IcsClient().fetch(url), now()
            downloaded_at = time.monotonic()
        raw_events = parse_events(data, start, end, default_timezone=account.get("timezone", "UTC"))
        events = [self.normalize(account_id, "published", raw) for raw in raw_events]
        present = {event["id"] for event in events}
        with self.lock:
            latest = self.store.get("account", account_id)
            if not latest or latest.get("revision") != revision or self.stop_event.is_set():
                return
            # Publish a complete successful snapshot, never a partial download or parse.
            existing = self.store.list("event")
            with self.store.connection() as conn:
                for previous in existing:
                    if previous["account_id"] == account_id and (
                        latest.get("cache_reset") or (previous["id"] not in present and self.overlaps(previous, start, end))
                    ):
                        self.store.delete_in(conn, "event", previous["id"])
                for event in events:
                    self.store.put_in(conn, "event", event["id"], event)
                latest.update(status="connected", error="", last_sync=fetched_at, failures=0, retry_at=0,
                              cache_reset=False, allow_writes=False, write_granted=False, categories_enabled=False)
                self.store.put_in(conn, "account", account_id, latest)
            self.ics_cache[account_id] = {"revision": revision, "data": data,
                                          "fetched_at": fetched_at, "time": downloaded_at}
            self.sync_state["last_sync"] = fetched_at
            self._record_coverage(latest, start, end, downloaded_at, generation)

    def _sync_calendar(self, graph, account_id, calendar_id, start, end, reset=False):
        if not self.is_graph(self.account(account_id)):
            raise CalendarError("Only Outlook calendars use Microsoft synchronization.", "remote-calendar-required", 403)
        cursor_id = event_key(account_id, calendar_id + "\0" + start + "\0" + end)
        calendar = self.store.get("calendar", event_key(account_id, calendar_id), {})
        is_default = calendar.get("is_default", False)
        saved = self.store.get("cursor", cursor_id, {}) if is_default and not reset else {}
        # Graph v1.0 delta is available only for the user's primary calendar.
        # Other calendars use complete paginated snapshots of the requested window.
        endpoint = "/me/calendarView/delta" if is_default else "/me/calendars/" + quote(calendar_id, safe="") + "/calendarView"
        path = saved.get("delta") or (endpoint + "?" +
                                      urlencode({"startDateTime": start, "endDateTime": end}))
        changes, present, delta = [], set(), None
        try:
            for page in graph.pages(account_id, path):
                for event in page.get("value", []):
                    if not event.get("id"):
                        continue
                    changes.append(event)
                    if "@removed" not in event:
                        present.add(event["id"])
                delta = page.get("@odata.deltaLink", delta)
        except CalendarError as exc:
            if exc.status == 410 and saved and not reset:
                return self._sync_calendar(graph, account_id, calendar_id, start, end, reset=True)
            raise
        if is_default and (not isinstance(delta, str) or not delta.startswith("https://graph.microsoft.com/v1.0/")):
            raise CalendarError("Microsoft did not complete the calendar synchronization.", "incomplete-sync", 502)
        # Commit an entire successful page chain and its cursor atomically.
        existing = self.store.keyed("event")
        with self.store.connection() as conn:
            if not saved:
                for previous in existing.values():
                    if (previous["account_id"] == account_id and previous["calendar_id"] == calendar_id
                            and previous["remote_id"] not in present and self.overlaps(previous, start, end)):
                        self.store.delete_in(conn, "event", previous["id"])
            for raw in changes:
                key = event_key(account_id, raw["id"])
                if "@removed" in raw or raw.get("isCancelled"):
                    previous = existing.get(key)
                    if previous and previous["calendar_id"] == calendar_id and self.overlaps(previous, start, end):
                        self.store.delete_in(conn, "event", key)
                else:
                    previous = existing.get(key, {})
                    merged = {**previous.get("raw", {}), **raw}
                    self.store.put_in(conn, "event", key, self.normalize(account_id, calendar_id, merged))
            if is_default:
                self.store.put_in(conn, "cursor", cursor_id, {"id": cursor_id, "account_id": account_id,
                                  "calendar_id": calendar_id, "start": start, "end": end, "delta": delta})

    @staticmethod
    def normalize(account_id, calendar_id, raw):
        start, end = graph_time(raw.get("start", {})), graph_time(raw.get("end", {}))
        if raw.get("isAllDay") and start and end:
            source_zone = raw.get("originalStartTimeZone") or raw.get("start", {}).get("timeZone", "UTC")
            start, end = local_date(start, source_zone), local_date(end, source_zone)
        return {"id": event_key(account_id, raw["id"]), "remote_id": raw["id"], "account_id": account_id,
                "calendar_id": calendar_id, "title": raw.get("subject", "(No title)"),
                "start": start, "end": end,
                "allDay": bool(raw.get("isAllDay")), "change_key": raw.get("changeKey"),
                "series_id": raw.get("seriesMasterId"), "type": raw.get("type", "singleInstance"),
                "isOrganizer": raw.get("isOrganizer", False), "location": raw.get("location", {}),
                "attendees": raw.get("attendees", []), "body": raw.get("body", {}),
                "onlineMeeting": raw.get("onlineMeeting"), "webLink": raw.get("webLink"),
                "categories": raw.get("categories", []), "raw": raw}

    @staticmethod
    def overlaps(event, start, end):
        try:
            raw = event.get("raw", {})
            event_start = calendar_datetime(raw["start"]) if raw.get("start") else instant(event["start"])
            event_end = calendar_datetime(raw["end"]) if raw.get("end") else instant(event["end"])
            if event_start == event_end:
                return instant(start) <= event_start < instant(end)
            return event_start < instant(end) and event_end > instant(start)
        except CalendarError:
            return False

    def events(self, start, end, account_ids=None):
        with self.lock:
            return self._events(start, end, account_ids)

    def _events(self, start, end, account_ids=None):
        start, end = date_range(start, end)
        if instant(end) - instant(start) > timedelta(days=MAX_CACHE_RANGE_DAYS):
            raise CalendarError("Select a calendar range of up to 400 days.", "invalid-range")
        self.active_at = time.monotonic()
        accounts = account_ids or [a["id"] for a in self.store.list("account")]
        for account_id in accounts:
            self.account(account_id)
        remote_accounts = [account_id for account_id in accounts if not self.is_local(self.account(account_id))]
        if remote_accounts and (not (self.last_range and set(self.last_range[2]) == set(remote_accounts)
                 and self._contains(self.last_range[0], self.last_range[1], start, end))
                or (not self.sync_state["running"] and self._stale_coverage(remote_accounts, start, end))):
            self.request_sync({"start": start, "end": end, "account_ids": remote_accounts})
        live_calendars = {(c["account_id"], c["id"]) for c in self.store.list("calendar")}
        metadata = self.store.keyed("metadata")
        result = []
        for event in self.store.list("event"):
            if event["account_id"] not in accounts or not self.overlaps(event, start, end):
                continue
            if (event["account_id"], event["calendar_id"]) not in live_calendars:
                continue
            series_key = event_key(event["account_id"], event.get("series_id") or event["remote_id"])
            event["metadata"] = {**metadata.get(series_key, {}), **metadata.get(event["id"], {})}
            result.append(event)
        with self.lock:
            selected = [self.account(account_id) for account_id in accounts]
            settled = not self.sync_inflight.intersection(accounts)
            coverage = {"start": start, "end": end,
                        "complete": settled and all(self._covers(account, start, end) for account in selected),
                        "fresh": settled and all(self._covers(account, start, end, fresh=True) for account in selected)}
            return {"events": result, "status": dict(self.sync_state),
                    "coverage": coverage, **self._cache_state()}

    def event(self, event_id):
        event = self.store.get("event", event_id)
        if not event:
            raise CalendarError("This meeting is no longer in the local calendar. Refresh the calendar.", "not-found", 404)
        self.account(event["account_id"])
        return event

    @staticmethod
    def color(value):
        if value in (None, ""):
            return ""
        if not isinstance(value, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
            raise CalendarError("Choose a valid color.", "invalid-color")
        return value

    def metadata(self, payload):
        with self.lock:
            return self._save_metadata(payload)

    def _save_metadata(self, payload):
        event = self.event(str(payload.get("event_id", "")))
        if self.is_local(self.account(event["account_id"])):
            return self.local_calendars().update_metadata(event, payload)
        scope = payload.get("scope", "occurrence")
        if scope not in ("occurrence", "series"):
            raise CalendarError("Choose this meeting or the series.", "invalid-scope")
        key = event_key(event["account_id"], event.get("series_id") or event["remote_id"]) if scope == "series" else event["id"]
        value = self.store.get("metadata", key, {"account_id": event["account_id"]})
        if "notes" in payload:
            if not isinstance(payload["notes"], str) or len(payload["notes"]) > 200000:
                raise CalendarError("Notes are too long.", "invalid-notes")
            value["notes"] = payload["notes"]
        if "color" in payload:
            value["color"] = self.color(payload["color"])
        if "project_id" in payload:
            value["project_id"] = str(payload["project_id"] or "")
        if "documents" in payload:
            documents = payload["documents"]
            if not isinstance(documents, list) or any(not isinstance(doc, dict) for doc in documents):
                raise CalendarError("Invalid document links.", "invalid-documents")
            value["documents"] = [{"root_id": str(d.get("root_id", "")), "path": str(d.get("path", "")),
                                   "label": str(d.get("label", ""))} for d in documents]
        self.store.put("metadata", key, value)
        self._cache_changed()
        return value

    @staticmethod
    def confirm(payload):
        if payload.get("confirmed") is not True:
            raise CalendarError("Confirm this Outlook action before continuing.", "confirmation-required", 409)

    @staticmethod
    def validate_event(payload, creating=False):
        if not isinstance(payload, dict) or set(payload) - EVENT_FIELDS:
            raise CalendarError("The meeting contains unsupported fields.", "invalid-event")
        if creating and not all(key in payload for key in ("subject", "start", "end")):
            raise CalendarError("A title, start and end are required.", "invalid-event")
        if "subject" in payload and (not isinstance(payload["subject"], str) or not payload["subject"].strip()):
            raise CalendarError("Enter a meeting title.", "invalid-event")
        for field in ("start", "end"):
            if field in payload:
                value = payload[field]
                if not isinstance(value, dict):
                    raise CalendarError("Send a date and time zone.", "invalid-date")
                calendar_datetime(value)
        if "start" in payload and "end" in payload:
            if calendar_datetime(payload["start"]) >= calendar_datetime(payload["end"]):
                raise CalendarError("The end must be after the start.", "invalid-date")
            if payload.get("isAllDay"):
                for field in ("start", "end"):
                    local = calendar_datetime(payload[field]).astimezone(calendar_timezone(payload[field].get("timeZone", "UTC")))
                    if local.hour or local.minute or local.second or local.microsecond:
                        raise CalendarError("All-day meetings must start and end at midnight.", "invalid-date")
        if "body" in payload:
            body = payload["body"]
            if not isinstance(body, dict) or body.get("contentType", "").lower() != "text" or not isinstance(body.get("content"), str):
                raise CalendarError("Meeting descriptions must be plain text.", "invalid-description")
        if "categories" in payload and (not isinstance(payload["categories"], list)
                                        or any(not isinstance(value, str) or not value.strip() for value in payload["categories"])):
            raise CalendarError("Choose valid Outlook categories.", "invalid-category")
        if "attendees" in payload:
            if not isinstance(payload["attendees"], list):
                raise CalendarError("Invalid attendee list.", "invalid-attendees")
            for attendee in payload["attendees"]:
                if (not isinstance(attendee, dict) or not isinstance(attendee.get("emailAddress"), dict)
                        or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", str(attendee["emailAddress"].get("address", "")))):
                    raise CalendarError("Enter a valid email for each attendee.", "invalid-attendees")
        recurrence = payload.get("recurrence")
        if recurrence is not None:
            if (not isinstance(recurrence, dict) or not isinstance(recurrence.get("pattern"), dict)
                    or not isinstance(recurrence.get("range"), dict)):
                raise CalendarError("Choose a valid repeat pattern and date range.", "invalid-recurrence")
            pattern, period = recurrence["pattern"], recurrence["range"]
            if pattern.get("type") not in {"daily", "weekly", "absoluteMonthly", "relativeMonthly", "absoluteYearly", "relativeYearly"}:
                raise CalendarError("Choose a supported repeat pattern.", "invalid-recurrence")
            if period.get("type") not in {"endDate", "noEnd", "numbered"}:
                raise CalendarError("Choose when the series ends.", "invalid-recurrence")
            if period.get("recurrenceTimeZone"):
                calendar_timezone(period["recurrenceTimeZone"])
            try:
                datetime.fromisoformat(period["startDate"])
            except (KeyError, ValueError, TypeError):
                raise CalendarError("Choose a valid series start date.", "invalid-recurrence") from None
        return dict(payload)

    def create_event(self, payload):
        if self.is_local(self.store.get("account", str(payload.get("account_id", "")), {})):
            return self.local_calendars().create(payload)
        self.confirm(payload)
        account_id, calendar_id = str(payload.get("account_id", "")), str(payload.get("calendar_id", ""))
        try:
            transaction_id = str(UUID(str(payload.get("transaction_id", ""))))
        except ValueError:
            raise CalendarError("A stable transaction ID is required.", "transaction-required") from None
        data = self.validate_event(payload.get("event"), creating=True)
        fingerprint = hashlib.sha256(json.dumps({"calendar_id": calendar_id, "event": data}, sort_keys=True).encode()).hexdigest()
        with self.lock:
            self._calendar(account_id, calendar_id, write=True)
            key = event_key(account_id, transaction_id)
            previous = self.store.get("transaction", key)
            if previous:
                if previous.get("fingerprint") != fingerprint:
                    raise CalendarError("This draft changed after it was sent. Create a new meeting instead.", "transaction-conflict", 409)
                return previous["event"]
            data["transactionId"] = transaction_id
            raw = self.graph().request(account_id, "POST", "/me/calendars/" + quote(calendar_id, safe="") + "/events", data, write=True)
            event = self.normalize(account_id, calendar_id, raw)
            self.store.put("event", event["id"], event)
            self.store.put("transaction", key, {"account_id": account_id, "event": event, "fingerprint": fingerprint})
            self._cache_changed(account_id, invalidate=True)
        self.next_sync = 0
        return event

    def _editable(self, event_id, payload, organizer=True):
        self.confirm(payload)
        event = self.event(event_id)
        if not self.is_graph(self.account(event["account_id"])):
            raise CalendarError("This action requires an Outlook calendar.", "remote-calendar-required", 403)
        self._calendar(event["account_id"], event["calendar_id"], write=True)
        if payload.get("scope", "occurrence") not in ("occurrence", "series"):
            raise CalendarError("Choose this meeting or the series.", "invalid-scope")
        if not payload.get("change_key") or payload["change_key"] != event.get("change_key"):
            raise CalendarError("This meeting changed. Refresh before saving.", "conflict", 409)
        graph = self.graph()
        # First validate the displayed occurrence, then independently fetch the master.
        raw = graph.request(event["account_id"], "GET", "/me/events/" + quote(event["remote_id"], safe=""))
        if raw.get("changeKey") != payload["change_key"]:
            raise CalendarError("This meeting changed in Outlook. Refresh before saving.", "conflict", 409)
        if payload.get("scope") == "series" and event.get("series_id"):
            raw = graph.request(event["account_id"], "GET", "/me/events/" + quote(event["series_id"], safe=""))
        if organizer and not raw.get("isOrganizer", False):
            raise CalendarError("Only the organizer can change this meeting.", "organizer-required", 403)
        return event, raw, graph

    def update_event(self, event_id, payload):
        if self.is_local(self.account(self.event(event_id)["account_id"])):
            return self.local_calendars().update(event_id, payload)
        data = self.validate_event(payload.get("event"))
        with self.lock:
            event, raw, graph = self._editable(event_id, payload, organizer=bool(set(data) - {"categories"}))
            if "categories" in data:
                # This action adds categories, including when applying an exception to its master.
                data["categories"] = list(dict.fromkeys([*raw.get("categories", []), *data["categories"]]))
            if payload.get("scope") == "series" and event.get("series_id") and "start" in data:
                # An occurrence supplies the clock change, never a new series start date.
                zone = calendar_timezone(data["start"].get("timeZone", "UTC"))
                original = calendar_datetime(raw["start"]).astimezone(zone)
                proposed = calendar_datetime(data["start"]).astimezone(zone)
                duration = calendar_datetime(data.get("end", raw["end"])) - calendar_datetime(data["start"])
                adjusted = proposed.replace(year=original.year, month=original.month, day=original.day)
                data["start"] = {"dateTime": adjusted.replace(tzinfo=None).isoformat(), "timeZone": data["start"]["timeZone"]}
                if "end" in data:
                    data["end"] = {"dateTime": (adjusted + duration).replace(tzinfo=None).isoformat(), "timeZone": data["start"]["timeZone"]}
                if data.get("recurrence") and raw.get("recurrence"):
                    data["recurrence"]["range"]["startDate"] = raw["recurrence"]["range"]["startDate"]
            # Do not strip Teams meeting metadata embedded in Outlook descriptions.
            if "body" in data and raw.get("isOnlineMeeting"):
                if data["body"].get("content") == raw.get("body", {}).get("content"):
                    data.pop("body")
                else:
                    raise CalendarError("Edit the description of an existing online meeting in Outlook. Other meeting fields can be changed here.", "online-description", 409)
            merged = {**raw, **data}
            if calendar_datetime(merged["start"]) >= calendar_datetime(merged["end"]):
                raise CalendarError("The end must be after the start.", "invalid-date")
            result = graph.request(event["account_id"], "PATCH", "/me/events/" + quote(raw["id"], safe=""), data,
                                   write=True, etag=raw.get("@odata.etag") or 'W/"' + raw["changeKey"] + '"')
            updated = self.normalize(event["account_id"], event["calendar_id"], result)
            if updated["type"] != "seriesMaster":
                self.store.put("event", updated["id"], updated)
            self._cache_changed(event["account_id"], invalidate=True)
        self.next_sync = 0
        return updated

    def delete_event(self, event_id, payload):
        if self.is_local(self.account(self.event(event_id)["account_id"])):
            return self.local_calendars().delete(event_id, payload)
        with self.lock:
            event, raw, graph = self._editable(event_id, payload)
            path = "/me/events/" + quote(raw["id"], safe="")
            if raw.get("attendees"):
                graph.request(event["account_id"], "POST", path + "/cancel", {"comment": str(payload.get("comment", ""))}, write=True)
            else:
                graph.request(event["account_id"], "DELETE", path, write=True,
                              etag=raw.get("@odata.etag") or 'W/"' + raw["changeKey"] + '"')
            for existing in self.store.list("event"):
                if existing["account_id"] == event["account_id"] and (existing["remote_id"] == raw["id"] or existing.get("series_id") == raw["id"]):
                    self.store.delete("event", existing["id"])
            self._cache_changed(event["account_id"], invalidate=True)
        self.next_sync = 0
        return {"removed": True}

    def respond(self, event_id, payload):
        if self.is_local(self.account(self.event(event_id)["account_id"])):
            raise CalendarError("Local entries do not send invitation responses.", "local-calendar", 403)
        response = payload.get("response")
        if response not in ("accept", "tentativelyAccept", "decline"):
            raise CalendarError("Choose an invitation response.", "invalid-response")
        self.confirm(payload)
        with self.lock:
            event = self.event(event_id)
            self._calendar(event["account_id"], event["calendar_id"], write=True)
            if event.get("isOrganizer"):
                raise CalendarError("You are the organizer of this meeting.", "organizer-response", 409)
            self.graph().request(event["account_id"], "POST", "/me/events/" + quote(event["remote_id"], safe="") + "/" + response,
                                 {"comment": str(payload.get("comment", "")), "sendResponse": True}, write=True)
            self._cache_changed(event["account_id"], invalidate=True)
        self.next_sync = 0
        return {"responded": True}

    def draft(self, payload):
        key = str(payload.get("id") or uuid4())
        try:
            UUID(key)
        except ValueError:
            raise CalendarError("Invalid draft ID.", "invalid") from None
        event = payload.get("event", {})
        if not isinstance(event, dict):
            raise CalendarError("Invalid draft.", "invalid")
        value = {"id": key, "account_id": str(payload.get("account_id", "")), "event": event,
                 "metadata": payload.get("metadata", {}), "updated_at": now()}
        self.store.put("draft", key, value)
        return value

    def availability(self, payload):
        account_id = str(payload.get("account_id", ""))
        if self.is_local(self.account(account_id)):
            raise CalendarError("Participant availability requires an Outlook account.", "local-calendar", 403)
        if self.is_subscription(self.account(account_id)):
            raise CalendarError("Participant availability is unavailable for ICS subscriptions.", "ics-read-only", 403)
        start, end = date_range(payload.get("start"), payload.get("end"))
        emails = payload.get("emails", [])
        if not isinstance(emails, list) or not emails or any(not isinstance(e, str) or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", e) for e in emails):
            raise CalendarError("Enter participant email addresses.", "invalid-attendees")
        interval = payload.get("interval", 30)
        if not isinstance(interval, int) or isinstance(interval, bool) or not 5 <= interval <= 1440:
            raise CalendarError("Choose a valid availability interval.", "invalid-interval")
        if instant(end) - instant(start) >= timedelta(days=62):
            raise CalendarError("Microsoft availability queries must cover fewer than 62 days.", "availability-range")
        values = []
        graph = self.graph()
        # Microsoft accepts at most 20 schedules per request. Split the work.
        for offset in range(0, len(emails), 20):
            result = graph.request(account_id, "POST", "/me/calendar/getSchedule",
                                   {"schedules": emails[offset:offset + 20], "startTime": {"dateTime": start, "timeZone": "UTC"},
                                    "endTime": {"dateTime": end, "timeZone": "UTC"}, "availabilityViewInterval": interval})
            values.extend(result.get("value", []))
        return {"value": values}

    def categories(self, account_id, payload=None):
        with self.lock:
            account = self.account(account_id, write=payload is not None)
            if self.is_local(account):
                raise CalendarError("Use local colors for a local calendar.", "local-calendar", 403)
            if self.is_subscription(account):
                raise CalendarError("Use local colors for an ICS subscription.", "ics-read-only", 403)
            if not account.get("categories_enabled"):
                raise CalendarError("Reconnect this account with category access enabled.", "consent-required", 403)
            graph = self.graph()
            if payload is None:
                values = []
                for page in graph.pages(account_id, "/me/outlook/masterCategories", categories=True):
                    values.extend(page.get("value", []))
                return {"value": values}
            self.confirm(payload)
            name, color = payload.get("displayName"), payload.get("color")
            if not isinstance(name, str) or not name.strip() or color not in {"none", *("preset" + str(i) for i in range(25))}:
                raise CalendarError("Choose a category name and Outlook color.", "invalid-category")
            return graph.request(account_id, "POST", "/me/outlook/masterCategories", {"displayName": name.strip(), "color": color}, write=True, categories=True)
