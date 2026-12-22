"""Bounded Graph transport with opaque cursor validation and safe errors."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler

GRAPH_ROOT = "https://graph.microsoft.com/v1.0"


class CalendarError(Exception):
    def __init__(self, message, code="calendar-error", status=400, retry_after=0):
        super().__init__(message)
        self.code = code
        self.status = status
        self.retry_after = retry_after


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class GraphClient:
    def __init__(self, auth, opener=None):
        self.auth = auth
        self.opener = opener or build_opener(NoRedirect())

    def request(self, account_id, method, path, body=None, *, write=False, categories=False, etag=None):
        if not isinstance(path, str):
            raise CalendarError("Invalid Microsoft continuation address.", "invalid-cursor", 502)
        url = path if path.startswith("https://") else GRAPH_ROOT + path
        parsed = urlsplit(url)
        if (parsed.scheme != "https" or parsed.netloc != "graph.microsoft.com"
                or not parsed.path.startswith("/v1.0/") or parsed.fragment or parsed.username):
            raise CalendarError("Invalid Microsoft continuation address.", "invalid-cursor", 502)
        headers = {
            "Authorization": "Bearer " + self.auth.token(account_id, write=write, categories=categories),
            "Accept": "application/json",
            "Prefer": 'IdType="ImmutableId", outlook.timezone="UTC", outlook.body-content-type="text"',
        }
        if body is not None:
            headers["Content-Type"] = "application/json"
        if etag:
            headers["If-Match"] = etag
        request = Request(url, data=json.dumps(body).encode("utf-8") if body is not None else None,
                          headers=headers, method=method)
        try:
            with self.opener.open(request, timeout=20) as response:
                content = response.read(16 * 1024 * 1024 + 1)
                if len(content) > 16 * 1024 * 1024:
                    raise CalendarError("Microsoft returned an oversized page.", "response-too-large", 502)
                result = json.loads(content) if content else {}
                if not isinstance(result, dict):
                    raise CalendarError("Microsoft returned an invalid calendar response.", "invalid-response", 502)
                return result
        except HTTPError as exc:
            retry = 0
            if exc.code in (429, 503):
                value = exc.headers.get("Retry-After", "60")
                try:
                    retry = max(1, int(value))
                except ValueError:
                    try:
                        retry = max(1, int((parsedate_to_datetime(value) - datetime.now(timezone.utc)).total_seconds()))
                    except (ValueError, TypeError):
                        retry = 60
            errors = {
                401: ("Reconnect this Outlook account.", "reconnect-required", 401),
                403: ("Your organization or calendar does not allow this action.", "permission-denied", 403),
                404: ("This Outlook item is no longer available.", "not-found", 404),
                410: ("The calendar synchronization must restart.", "cursor-expired", 410),
                412: ("This meeting changed in Outlook. Refresh before saving.", "conflict", 409),
                429: ("Microsoft is busy. Synchronization will retry automatically.", "throttled", 429),
                503: ("Microsoft is temporarily unavailable.", "unavailable", 503),
            }
            message, code, status = errors.get(exc.code, ("Microsoft could not complete this calendar action.", "graph-error", 502))
            raise CalendarError(message, code, status, retry) from None
        except (URLError, TimeoutError, OSError):
            raise CalendarError("Outlook is unreachable. Your cached calendar is still available.", "offline", 503) from None
        except (ValueError, UnicodeError):
            raise CalendarError("Microsoft returned an unreadable response.", "invalid-response", 502) from None

    def pages(self, account_id, path, **kwargs):
        seen = set()
        while path:
            if path in seen:
                raise CalendarError("Microsoft repeated a calendar page.", "invalid-cursor", 502)
            seen.add(path)
            page = self.request(account_id, "GET", path, **kwargs)
            if not isinstance(page.get("value", []), list) or any(not isinstance(item, dict) for item in page.get("value", [])):
                raise CalendarError("Microsoft returned an invalid calendar page.", "invalid-response", 502)
            yield page
            path = page.get("@odata.nextLink")
            if path is not None and not isinstance(path, str):
                raise CalendarError("Microsoft returned an invalid continuation address.", "invalid-cursor", 502)
