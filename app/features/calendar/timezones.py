"""Explicit Microsoft and IANA time zones, independent of the host clock."""
from __future__ import annotations

from datetime import datetime, timezone as dt_timezone
import re
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .graph import CalendarError
from .windows_zones import WINDOWS_ZONES


def timezone(name: str) -> ZoneInfo:
    """Resolve Graph Windows names through the bundled CLDR global mapping."""
    if not isinstance(name, str) or not name or len(name) > 160:
        raise CalendarError("Choose a supported time zone.", "invalid-timezone")
    try:
        return ZoneInfo(WINDOWS_ZONES.get(name, name))
    except ZoneInfoNotFoundError:
        try:
            # Probe actual data, a previously cached UTC object is not sufficient.
            ZoneInfo.no_cache("UTC")
        except (ZoneInfoNotFoundError, OSError, ValueError):
            raise CalendarError(
                "Calendar time zone data is unavailable. Update the application dependencies and restart QualiFile.",
                "calendar-timezones-unavailable", 503,
            ) from None
        raise CalendarError("Choose a supported time zone.", "invalid-timezone") from None
    except ValueError:
        raise CalendarError("Choose a supported time zone.", "invalid-timezone") from None


def calendar_datetime(value: dict) -> datetime:
    """Return UTC, rejecting nonexistent or ambiguous unqualified wall times."""
    if not isinstance(value, dict) or not isinstance(value.get("dateTime"), str):
        raise CalendarError("Enter a valid date and time.", "invalid-date")
    zone = timezone(value.get("timeZone", "UTC"))
    try:
        # Graph uses seven fractional digits, Python 3.10 accepts microseconds.
        text = re.sub(r"(\.\d{6})\d+(?=Z|[+-]|$)", r"\1", value["dateTime"])
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except (ValueError, TypeError):
        raise CalendarError("Enter a valid date and time.", "invalid-date") from None
    if parsed.tzinfo is not None:
        return parsed.astimezone(dt_timezone.utc)
    first = parsed.replace(tzinfo=zone, fold=0)
    second = parsed.replace(tzinfo=zone, fold=1)
    candidates = [candidate for candidate in (first, second)
                  if candidate.astimezone(dt_timezone.utc).astimezone(zone).replace(tzinfo=None) == parsed]
    if not candidates:
        raise CalendarError("This local time does not exist because the clocks change. Choose another time.", "nonexistent-time")
    if len(candidates) == 2 and first.utcoffset() != second.utcoffset():
        raise CalendarError("This local time occurs twice because the clocks change. Use an explicit UTC offset.", "ambiguous-time")
    return candidates[0].astimezone(dt_timezone.utc)


def local_date(utc_iso: str, zone_name: str) -> str:
    """Preserve an Outlook all-day date when Graph returns times in UTC."""
    instant = calendar_datetime({"dateTime": utc_iso, "timeZone": "UTC"})
    return instant.astimezone(timezone(zone_name)).date().isoformat()
