"""Authoritative local calendars, independent of remote providers and tokens."""
from __future__ import annotations

import hashlib
import json
from datetime import timezone
from pathlib import PurePosixPath, PureWindowsPath
from uuid import UUID, uuid4

from .graph import CalendarError
from .store import now
from .timezones import calendar_datetime, timezone as calendar_timezone

LOCAL_EVENT_FIELDS = {"subject", "start", "end", "isAllDay", "body", "location", "showAs"}
LOCAL_METADATA_FIELDS = {"notes", "color", "project_id", "documents"}


def text(value, label, maximum, *, empty=True):
    if not isinstance(value, str) or len(value) > maximum or "\0" in value or (not empty and not value.strip()):
        raise CalendarError(f"Enter a valid {label}.", "invalid-local-entry")
    return value


def calendar_name(value):
    value = text(value, "calendar name", 120, empty=False)
    if any(ord(char) < 32 for char in value):
        raise CalendarError("Enter a valid calendar name.", "invalid-local-entry")
    return value.strip()


class LocalCalendars:
    def __init__(self, service, record_key):
        self.service, self.store, self.key = service, service.store, record_key

    def create_calendar(self, payload):
        if not isinstance(payload, dict) or set(payload) - {"name", "color"}:
            raise CalendarError("Unsupported local calendar settings.", "invalid")
        name = calendar_name(payload.get("name"))
        color = self.service.color(payload.get("color", "#28b8b8")) or "#28b8b8"
        account_id = "local-" + str(uuid4())
        account = {"id": account_id, "provider": "local", "name": name, "username": "",
                   "color": color, "allow_writes": True, "write_granted": False,
                   "categories_enabled": False, "status": "local", "error": "", "last_sync": None}
        calendar = {"id": "local", "account_id": account_id, "provider": "local", "name": name,
                    "color": color, "can_edit": True, "is_default": True,
                    "allowedOnlineMeetingProviders": []}
        with self.service.lock:
            with self.store.connection() as conn:
                self.store.put_in(conn, "account", account_id, account)
                self.store.put_in(conn, "calendar", self.key(account_id, "local"), calendar)
            self.service._cache_changed()
        return account

    def update_calendar(self, account, payload):
        if not isinstance(payload, dict) or not payload or set(payload) - {"name", "color"}:
            raise CalendarError("Change the local calendar name or color.", "invalid")
        updated = dict(account)
        if "name" in payload:
            updated["name"] = calendar_name(payload["name"])
        if "color" in payload:
            updated["color"] = self.service.color(payload["color"]) or "#28b8b8"
        calendar = dict(self.service._calendar(account["id"], "local"))
        calendar.update(name=updated["name"], color=updated["color"])
        with self.store.connection() as conn:
            self.store.put_in(conn, "account", account["id"], updated)
            self.store.put_in(conn, "calendar", self.key(account["id"], "local"), calendar)
        self.service._cache_changed()
        return updated

    def metadata(self, payload, previous, account_id):
        if not isinstance(payload, dict) or set(payload) - LOCAL_METADATA_FIELDS:
            raise CalendarError("Unsupported local entry details.", "invalid-metadata")
        result = {**previous, "account_id": account_id}
        if "notes" in payload:
            result["notes"] = text(payload["notes"], "notes", 200000)
        if "color" in payload:
            result["color"] = self.service.color(payload["color"])
        if "project_id" in payload:
            project = payload["project_id"]
            result["project_id"] = "" if project is None else text(project, "project", 200).strip()
        if "documents" in payload:
            documents = payload["documents"]
            if not isinstance(documents, list):
                raise CalendarError("Choose valid document links.", "invalid-documents")
            values, seen = [], set()
            for document in documents:
                if not isinstance(document, dict) or set(document) - {"root_id", "path", "label"}:
                    raise CalendarError("Choose valid document links.", "invalid-documents")
                root_id = text(document.get("root_id"), "document workspace", 200, empty=False)
                path = text(document.get("path"), "document path", 4096, empty=False).replace("\\", "/")
                if (PureWindowsPath(path).drive or PurePosixPath(path).is_absolute()
                        or ".." in PurePosixPath(path).parts or ":" in path
                        or any(ord(char) < 32 for char in path)):
                    raise CalendarError("Choose a file inside a workspace.", "invalid-documents")
                path = str(PurePosixPath(path))
                if path == ".":
                    raise CalendarError("Choose a document, not a folder.", "invalid-documents")
                label = text(document.get("label", PurePosixPath(path).name), "document label", 500)
                key = (root_id, path)
                if key not in seen:
                    seen.add(key)
                    values.append({"root_id": root_id, "path": path, "label": label})
            result["documents"] = values
        return result

    def _raw(self, payload, previous=None):
        previous = previous or {}
        patch = payload.get("event", {})
        if not isinstance(patch, dict) or set(patch) - LOCAL_EVENT_FIELDS:
            raise CalendarError("Local entries do not send invitations or use Outlook options.", "invalid-local-entry")
        value = {**previous, **patch}
        subject = text(value.get("subject"), "title", 500, empty=False).strip()
        all_day = value.get("isAllDay", False)
        if not isinstance(all_day, bool):
            raise CalendarError("Choose whether the entry is all day.", "invalid-local-entry")
        dates = {}
        for field in ("start", "end"):
            source = value.get(field)
            if not isinstance(source, dict) or set(source) - {"dateTime", "timeZone"}:
                raise CalendarError("Choose a date, time and time zone.", "invalid-date")
            dates[field] = calendar_datetime(source)
        if dates["end"] <= dates["start"]:
            raise CalendarError("The end must be after the start.", "invalid-date")
        start_zone = (patch.get("start") or {}).get("timeZone") or previous.get("originalStartTimeZone") or value["start"].get("timeZone", "UTC")
        end_zone = (patch.get("end") or {}).get("timeZone") or previous.get("originalEndTimeZone") or value["end"].get("timeZone", "UTC")
        if all_day:
            if start_zone != end_zone:
                raise CalendarError("All-day dates must use the same time zone.", "invalid-date")
            zone = calendar_timezone(start_zone)
            if any((local.hour, local.minute, local.second, local.microsecond) != (0, 0, 0, 0)
                   for local in (dates[field].astimezone(zone) for field in ("start", "end"))):
                raise CalendarError("All-day entries must start and end at midnight.", "invalid-date")
        body = value.get("body", {"contentType": "text", "content": ""})
        if (not isinstance(body, dict) or set(body) - {"contentType", "content"}
                or not isinstance(body.get("contentType"), str) or body["contentType"].lower() != "text"):
            raise CalendarError("Entry details must be plain text.", "invalid-description")
        body = {"contentType": "text", "content": text(body.get("content"), "details", 200000)}
        location = value.get("location", {"displayName": ""})
        if not isinstance(location, dict) or set(location) - {"displayName"}:
            raise CalendarError("Enter a valid location.", "invalid-local-entry")
        location = {"displayName": text(location.get("displayName", ""), "location", 1000)}
        kind = payload.get("kind", previous.get("kind", "event"))
        completed = payload.get("completed", previous.get("completed", False) if kind == "task" else False)
        priority = payload.get("priority", previous.get("priority", "normal"))
        show_as = value.get("showAs", "busy")
        if (not isinstance(kind, str) or kind not in {"event", "task"} or not isinstance(completed, bool)
                or (kind != "task" and completed) or not isinstance(priority, str) or priority not in {"low", "normal", "high"}
                or not isinstance(show_as, str) or show_as not in {"free", "busy", "tentative", "oof", "workingElsewhere"}):
            raise CalendarError("Choose valid entry options.", "invalid-local-entry")
        return {"id": previous.get("id") or "local-event-" + str(uuid4()), "provider": "local",
                "subject": subject, "start": {"dateTime": dates["start"].astimezone(timezone.utc).isoformat(), "timeZone": "UTC"},
                "end": {"dateTime": dates["end"].astimezone(timezone.utc).isoformat(), "timeZone": "UTC"},
                "originalStartTimeZone": start_zone, "originalEndTimeZone": end_zone,
                "isAllDay": all_day, "body": body, "location": location, "showAs": show_as,
                "kind": kind, "completed": completed, "priority": priority,
                "isOrganizer": True, "type": "singleInstance", "changeKey": str(uuid4()),
                "createdDateTime": previous.get("createdDateTime") or now(), "lastModifiedDateTime": now()}

    def _event(self, account_id, raw):
        event = self.service.normalize(account_id, "local", raw)
        event.update(provider="local", kind=raw["kind"], completed=raw["completed"], priority=raw["priority"])
        return event

    def _validate_calendar(self, account_id, calendar_id):
        if not self.service.is_local(self.service.account(account_id)):
            raise CalendarError("Choose a local calendar.", "local-calendar-required", 403)
        if calendar_id != "local":
            raise CalendarError("Choose an available local calendar.", "calendar-not-found", 404)
        self.service._calendar(account_id, calendar_id, write=True)

    def create(self, payload):
        allowed = {"account_id", "calendar_id", "transaction_id", "event", "kind", "completed", "priority", "metadata", "confirmed"}
        if set(payload) - allowed:
            raise CalendarError("Unsupported local entry fields.", "invalid-local-entry")
        account_id, calendar_id = str(payload.get("account_id", "")), str(payload.get("calendar_id", ""))
        try:
            transaction = str(UUID(str(payload.get("transaction_id", ""))))
        except ValueError:
            raise CalendarError("A stable entry identifier is required.", "transaction-required") from None
        fingerprint = hashlib.sha256(json.dumps({key: value for key, value in payload.items()
                                               if key not in {"confirmed", "transaction_id"}}, sort_keys=True).encode()).hexdigest()
        with self.service.lock:
            self._validate_calendar(account_id, calendar_id)
            receipt_key = self.key(account_id, transaction)
            receipt = self.store.get("transaction", receipt_key)
            if receipt:
                if receipt.get("fingerprint") != fingerprint:
                    raise CalendarError("This entry changed after it was saved. Create a new entry instead.", "transaction-conflict", 409)
                existing = self.store.get("event", receipt["event_id"])
                if not existing:
                    raise CalendarError("This entry was deleted. Create a new entry instead.", "local-entry-deleted", 409)
                return {**existing, "metadata": self.store.get("metadata", existing["id"], {})}
            raw = self._raw(payload)
            event = self._event(account_id, raw)
            metadata = self.metadata(payload.get("metadata", {}), {}, account_id)
            with self.store.connection() as conn:
                self.store.put_in(conn, "event", event["id"], event)
                self.store.put_in(conn, "metadata", event["id"], metadata)
                self.store.put_in(conn, "transaction", receipt_key,
                                  {"account_id": account_id, "event_id": event["id"], "fingerprint": fingerprint})
            self.service._cache_changed()
            return {**event, "metadata": metadata}

    def update(self, event_id, payload):
        allowed = {"event", "kind", "completed", "priority", "metadata", "change_key", "scope", "confirmed"}
        if set(payload) - allowed or payload.get("scope", "occurrence") != "occurrence":
            raise CalendarError("Unsupported local entry fields.", "invalid-local-entry")
        with self.service.lock:
            previous = self.service.event(event_id)
            self._validate_calendar(previous["account_id"], previous["calendar_id"])
            if payload.get("change_key") != previous.get("change_key"):
                raise CalendarError("This entry changed. Refresh before saving.", "conflict", 409)
            raw = self._raw(payload, previous["raw"])
            event = self._event(previous["account_id"], raw)
            metadata = self.metadata(payload.get("metadata", {}), self.store.get("metadata", event_id, {}), event["account_id"])
            with self.store.connection() as conn:
                self.store.put_in(conn, "event", event_id, event)
                self.store.put_in(conn, "metadata", event_id, metadata)
            self.service._cache_changed()
            return {**event, "metadata": metadata}

    def update_metadata(self, event, payload):
        if payload.get("scope", "occurrence") != "occurrence":
            raise CalendarError("Local entries do not have a recurring series.", "invalid-scope")
        metadata = {key: value for key, value in payload.items() if key not in {"event_id", "scope"}}
        return self.update(event["id"], {"change_key": event["change_key"], "metadata": metadata})["metadata"]

    def delete(self, event_id, payload):
        if payload.get("confirmed") is not True:
            raise CalendarError("Confirm deleting this local entry.", "confirmation-required", 409)
        with self.service.lock:
            event = self.service.event(event_id)
            self._validate_calendar(event["account_id"], event["calendar_id"])
            if payload.get("change_key") != event.get("change_key"):
                raise CalendarError("This entry changed. Refresh before deleting.", "conflict", 409)
            with self.store.connection() as conn:
                self.store.delete_in(conn, "event", event_id)
                self.store.delete_in(conn, "metadata", event_id)
            self.service._cache_changed()
        return {"removed": True}
