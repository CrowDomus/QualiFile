"""Read-only transport for private Outlook calendar subscription addresses."""
from __future__ import annotations

import http.client
import re
import socket
import time
from urllib.parse import urljoin, urlsplit, urlunsplit

from .graph import CalendarError

OUTLOOK_HOSTS = frozenset({"outlook.office365.com", "outlook.office.com", "outlook.live.com"})
MAX_BYTES = 8 * 1024 * 1024
TOTAL_SECONDS = 30
MAX_REDIRECTS = 3


def validate_url(value: str) -> str:
    """Accept only Microsoft HTTPS publishing endpoints, never arbitrary hosts."""
    message = "Paste an Outlook ICS publishing link from Calendar settings."
    if not isinstance(value, str) or not value.strip() or len(value) > 8192:
        raise CalendarError(message, "invalid-ics-url")
    value = value.strip()
    if re.search(r"[\x00-\x20\x7f\\]", value):
        raise CalendarError(message, "invalid-ics-url")
    try:
        parsed = urlsplit(value)
        if (parsed.scheme not in {"https", "webcal"} or parsed.hostname not in OUTLOOK_HOSTS
                or parsed.port not in (None, 443) or parsed.username is not None
                or parsed.password is not None or parsed.fragment
                or not parsed.path.startswith("/owa/calendar/")
                or not parsed.path.lower().endswith(".ics")
                or "%" in parsed.netloc or ".." in parsed.path.split("/")):
            raise ValueError
    except (ValueError, TypeError):
        raise CalendarError(message, "invalid-ics-url") from None
    return urlunsplit(("https", parsed.hostname, parsed.path, parsed.query, ""))


class IcsClient:
    """Bound each request and validate every redirect without cookies or auth."""

    def __init__(self, connection_factory=None):
        self.connection_factory = connection_factory or http.client.HTTPSConnection

    def fetch(self, url: str) -> bytes:
        address = validate_url(url)
        deadline = time.monotonic() + TOTAL_SECONDS
        seen = set()
        try:
            for _ in range(MAX_REDIRECTS + 1):
                if address in seen:
                    raise CalendarError("The calendar link redirects repeatedly.", "ics-redirect", 502)
                seen.add(address)
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError
                parsed = urlsplit(address)
                connection = self.connection_factory(parsed.hostname, timeout=min(5, remaining))
                try:
                    target = urlunsplit(("", "", parsed.path, parsed.query, ""))
                    connection.request("GET", target, headers={
                        "Accept": "text/calendar", "Accept-Encoding": "identity",
                        "User-Agent": "QualiFile-Calendar/1", "Connection": "close",
                    })
                    connection_socket = connection.sock
                    if connection_socket is not None:
                        connection_socket.settimeout(max(0.1, min(10, deadline - time.monotonic())))
                    response = connection.getresponse()
                    if response.status in {301, 302, 303, 307, 308}:
                        location = response.getheader("Location")
                        if not location:
                            raise CalendarError("The calendar link has an invalid redirect.", "ics-redirect", 502)
                        address = validate_url(urljoin(address, location))
                        continue
                    if response.status != 200:
                        self._http_error(response)
                    if response.getheader("Content-Encoding", "identity").lower() not in {"", "identity"}:
                        raise CalendarError("The calendar server returned an unsupported response.", "ics-response", 502)
                    length = response.getheader("Content-Length")
                    if length and (not length.isdigit() or int(length) > MAX_BYTES):
                        raise CalendarError("This calendar feed is too large to synchronize safely.", "ics-too-large", 502)
                    chunks, size = [], 0
                    while True:
                        remaining = deadline - time.monotonic()
                        if remaining <= 0:
                            raise TimeoutError
                        if connection_socket is not None:
                            connection_socket.settimeout(min(10, remaining))
                        chunk = response.read1(min(65536, MAX_BYTES + 1 - size))
                        if not chunk:
                            break
                        size += len(chunk)
                        if size > MAX_BYTES:
                            raise CalendarError("This calendar feed is too large to synchronize safely.", "ics-too-large", 502)
                        chunks.append(chunk)
                    if length and size != int(length):
                        raise CalendarError("The calendar download was incomplete. Try refreshing again.", "ics-incomplete", 502)
                    data = b"".join(chunks)
                    if not data.lstrip(b"\xef\xbb\xbf \r\n\t").upper().startswith(b"BEGIN:VCALENDAR"):
                        raise CalendarError("This link does not return an ICS calendar. Check its publication in Outlook.", "invalid-ics", 502)
                    return data
                finally:
                    connection.close()
            raise CalendarError("The calendar link redirects too many times.", "ics-redirect", 502)
        except CalendarError:
            raise
        except (OSError, socket.timeout, TimeoutError, http.client.HTTPException, ValueError):
            raise CalendarError("The calendar feed is unavailable. Your cached calendar remains available.", "ics-offline", 503) from None

    @staticmethod
    def _http_error(response):
        status = response.status
        if status in {401, 403, 404, 410}:
            raise CalendarError("This calendar link is unavailable or its publication was revoked. Replace the ICS link.", "ics-link-unavailable", 403)
        if status in {429, 503}:
            retry = response.getheader("Retry-After", "60")
            retry = min(86400, max(1, int(retry))) if retry.isdigit() else 60
            raise CalendarError("The calendar server is busy. Synchronization will retry automatically.", "ics-throttled", 503, retry)
        raise CalendarError("The calendar server could not complete this download.", "ics-download", 502)


def parse_events(data: bytes, start: str, end: str, default_timezone: str = "Europe/Brussels") -> list[dict]:
    from .ics_parser import parse_events as parse
    return parse(data, start, end, default_timezone)
