"""Bounded iCalendar normalization with stable occurrence identities."""
from __future__ import annotations

import hashlib
import json
import sys
import time
from bisect import bisect_left, bisect_right
from collections import defaultdict
from contextlib import contextmanager
from datetime import date, datetime, time as day_time, timedelta, timezone

from .graph import CalendarError
from .ics import MAX_BYTES
from .timezones import timezone as resolve_timezone

MAX_COMPONENTS = 10000
MAX_OCCURRENCES = 20000
MAX_RANGE_DAYS = 400
MAX_PARSE_SECONDS = 5
MAX_PROPERTY_BYTES = 65536
MAX_TIMEZONE_TRANSITIONS = 20000


class _BudgetExceeded(Exception):
    pass


@contextmanager
def _budget():
    """Watch parser and recurrence calls without tracing every Python line."""
    previous = sys.getprofile()
    # Native profilers cannot be reinstalled through sys.setprofile. Keep them
    # active and use the trace watchdog only for this instrumentation case.
    use_profile = previous is None or callable(previous)
    set_hook = sys.setprofile if use_profile else sys.settrace
    if not use_profile:
        previous = sys.gettrace()
    deadline = time.monotonic() + MAX_PARSE_SECONDS
    calls = 0
    active = True

    def check(frame, event, arg):
        nonlocal calls
        calls += 1
        if active and calls % 128 == 0 and time.monotonic() > deadline:
            raise _BudgetExceeded
        return check

    try:
        # The pinned recurrence engine calls helpers or yields on every loop.
        # Its call-free day filtering is bounded to one year per iteration.
        set_hook(check)
        yield
        if time.monotonic() > deadline:
            raise _BudgetExceeded
    finally:
        active = False
        set_hook(previous)


class _IndexedTransitions:
    """Index each embedded timezone's transition stream once for fast lookups."""

    def __init__(self, rule, usage):
        self._source = iter(rule)
        self._values = []
        self._exhausted = False
        self._usage = usage

    def before(self, instant, inc=False):
        while not self._exhausted and (not self._values or self._values[-1] <= instant):
            value = next(self._source, None)
            if value is None:
                self._exhausted = True
                break
            self._usage[0] += 1
            if self._usage[0] > MAX_TIMEZONE_TRANSITIONS:
                raise _BudgetExceeded
            self._values.append(value)
        index = (bisect_right if inc else bisect_left)(self._values, instant)
        return self._values[index - 1] if index else None


def _indexed_timezone(component, usage):
    from dateutil.rrule import rruleset
    from dateutil.tz.tz import _tzicalvtz

    zone = component.to_tz(lookup_tzid=False)
    # This adapter is deliberately limited to the pinned dateutil provider.
    # The timezone is newly created for this feed, never a shared cached object.
    if not isinstance(zone, _tzicalvtz) or any(not isinstance(part.rrule, rruleset) for part in zone._comps):
        raise _unsupported()
    for part in zone._comps:
        part.rrule = _IndexedTransitions(part.rrule, usage)
    return zone


def _invalid(message="This ICS calendar contains invalid event data."):
    return CalendarError(message, "invalid-ics", 502)


def _unsupported():
    return CalendarError("This calendar uses a recurrence format that is not supported yet. Its previous cache is preserved.", "unsupported-ics", 422)


def _instant(value):
    parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError
    return parsed.astimezone(timezone.utc)


def _aware(value, zone, tzid=None):
    if isinstance(value, datetime):
        if value.tzinfo is not None:
            return value
        if tzid:
            zone = resolve_timezone(str(tzid))
        return value.replace(tzinfo=zone)
    if isinstance(value, date):
        return datetime.combine(value, day_time(), zone)
    raise ValueError


def _decoded(component, name, zone):
    prop = component.get(name)
    if prop is None or isinstance(prop, list) or not hasattr(prop, "dt"):
        raise ValueError
    return _aware(prop.dt, zone, prop.params.get("TZID"))


def _identity(value, all_day, zone):
    if all_day:
        return value.astimezone(zone).date().isoformat()
    return value.astimezone(timezone.utc).isoformat()


def _valid_wall_time(value):
    # RFC 5545 excludes recurrence instances at nonexistent local DST times.
    return value.astimezone(timezone.utc).astimezone(value.tzinfo).replace(tzinfo=None) == value.replace(tzinfo=None)


def _valid_recurrences(rule, count):
    emitted = 0
    for value in rule:
        if not _valid_wall_time(value):
            continue
        yield value
        emitted += 1
        if count is not None and emitted >= count:
            break


def _span(component, zone):
    value = component.get("DTSTART")
    if value is None or isinstance(value, list):
        raise ValueError
    all_day = isinstance(value.dt, date) and not isinstance(value.dt, datetime)
    start = _decoded(component, "DTSTART", zone)
    if component.get("DTEND") is not None and component.get("DURATION") is not None:
        raise ValueError
    if component.get("DTEND") is not None:
        end_prop = component["DTEND"]
        if isinstance(end_prop, list) or (isinstance(end_prop.dt, datetime) == all_day):
            raise ValueError
        finish = _decoded(component, "DTEND", zone)
    elif component.get("DURATION") is not None:
        duration = component.decoded("DURATION")
        if not isinstance(duration, timedelta):
            raise ValueError
        finish = start + duration
    else:
        finish = start + (timedelta(days=1) if all_day else timedelta())
    duration = finish - start
    if duration < timedelta() or duration > timedelta(days=3660):
        raise ValueError
    if all_day and (duration <= timedelta() or duration.seconds or duration.microseconds):
        raise ValueError
    return start, duration, all_day


def _text(component, key, default=""):
    prop = component.get(key)
    if isinstance(prop, list):
        raise ValueError
    return str(prop) if prop is not None else default


def _version(component):
    sequence = int(component.get("SEQUENCE", 0))
    if sequence < 0:
        raise ValueError
    stamp = component.get("LAST-MODIFIED") or component.get("DTSTAMP")
    modified = _aware(stamp.dt, timezone.utc).timestamp() if stamp is not None else 0
    return sequence, modified


def _show_as(component):
    if _text(component, "TRANSP").upper() == "TRANSPARENT":
        return "free"
    outlook_status = _text(component, "X-MICROSOFT-CDO-BUSYSTATUS").upper()
    values = {"FREE": "free", "BUSY": "busy", "TENTATIVE": "tentative",
              "OOF": "oof", "WORKINGELSEWHERE": "workingElsewhere"}
    if outlook_status in values:
        return values[outlook_status]
    return "tentative" if _text(component, "STATUS").upper() == "TENTATIVE" else "busy"


def _raw(component, uid, original, start, duration, all_day, recurring, exception, zone_name):
    finish = start + duration
    identity = uid + ("\0" + original if recurring else "")
    categories = component.get("CATEGORIES")
    category_props = categories if isinstance(categories, list) else ([categories] if categories is not None else [])
    category_names = [str(item) for prop in category_props for item in prop.cats]
    raw = {
        "id": "ics-event-" + hashlib.sha256(identity.encode()).hexdigest(),
        "subject": _text(component, "SUMMARY", "(No title)"),
        "start": {"dateTime": start.astimezone(timezone.utc).isoformat(), "timeZone": "UTC"},
        "end": {"dateTime": finish.astimezone(timezone.utc).isoformat(), "timeZone": "UTC"},
        "isAllDay": all_day, "originalStartTimeZone": zone_name if all_day else "UTC",
        "location": {"displayName": _text(component, "LOCATION")},
        "body": {"contentType": "text", "content": _text(component, "DESCRIPTION")},
        "isOrganizer": False, "type": ("exception" if exception else "occurrence") if recurring else "singleInstance",
        "categories": category_names, "provider": "ics", "showAs": _show_as(component),
    }
    if recurring:
        raw["seriesMasterId"] = "ics-series-" + hashlib.sha256(uid.encode()).hexdigest()
    raw["changeKey"] = hashlib.sha256(json.dumps(raw, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    return raw


def _dates(component, key, zone, all_day):
    properties = component.get(key)
    if properties is None:
        return
    for prop in properties if isinstance(properties, list) else [properties]:
        for wrapped in prop.dts:
            if isinstance(wrapped.dt, tuple):
                raise _unsupported()
            if isinstance(wrapped.dt, datetime) == all_day:
                raise ValueError
            yield _aware(wrapped.dt, zone, prop.params.get("TZID"))


def _overlaps(start, duration, first, last):
    return start < last and (start + duration > first or (duration == timedelta() and start >= first))


def _apply_embedded_timezones(calendar):
    # The library caches TZIDs globally. Each feed's definition is authoritative.
    zones = {}
    transition_usage = [0]
    for component in calendar.walk("VTIMEZONE"):
        identifier = _text(component, "TZID")
        if not identifier or identifier in zones:
            raise _invalid()
        zones[identifier] = _indexed_timezone(component, transition_usage)
    for component in calendar.walk("VEVENT"):
        for value in component.values():
            for prop in value if isinstance(value, list) else [value]:
                identifier = str(getattr(prop, "params", {}).get("TZID", ""))
                if not identifier:
                    continue
                if identifier not in zones:
                    # Never accept a custom timezone inherited from another feed.
                    zones[identifier] = resolve_timezone(identifier)
                if hasattr(prop, "dt") and isinstance(prop.dt, datetime):
                    prop.dt = prop.dt.replace(tzinfo=zones[identifier])
                if hasattr(prop, "dts"):
                    for wrapped in prop.dts:
                        if isinstance(wrapped.dt, datetime):
                            wrapped.dt = wrapped.dt.replace(tzinfo=zones[identifier])


def _parse(data, first, last, default_timezone):
    from dateutil.rrule import rruleset, rrulestr
    from icalendar import Calendar

    data = data.lstrip(b"\xef\xbb\xbf \r\n\t")
    if (not data.upper().startswith(b"BEGIN:VCALENDAR")
            or not data.rstrip().upper().endswith(b"END:VCALENDAR")
            or data.upper().count(b"BEGIN:VCALENDAR") != 1
            or data.upper().count(b"BEGIN:") > MAX_COMPONENTS):
        raise _invalid()
    lines = data.replace(b"\r\n", b"\n").split(b"\n")
    unfolded_size = 0
    for line in lines:
        unfolded_size = unfolded_size + len(line) if line.startswith((b" ", b"\t")) else len(line)
        if unfolded_size > MAX_PROPERTY_BYTES:
            raise _invalid("This ICS calendar contains an oversized property.")
    calendar = Calendar.from_ical(data.decode("utf-8"))
    if calendar.name != "VCALENDAR" or str(calendar.get("VERSION", "")) != "2.0":
        raise _invalid()
    zone_name = str(calendar.get("X-WR-TIMEZONE") or default_timezone)
    zone = resolve_timezone(zone_name)
    components = calendar.walk()
    if len(components) > MAX_COMPONENTS or any(component.errors for component in components):
        raise _invalid()
    _apply_embedded_timezones(calendar)
    groups = defaultdict(list)
    for component in calendar.walk("VEVENT"):
        uid = _text(component, "UID")
        if not uid or len(uid) > 4096:
            raise _invalid("An ICS calendar event has no valid identifier.")
        if component.get("EXRULE") is not None:
            raise _unsupported()
        recurrence_id = component.get("RECURRENCE-ID")
        if recurrence_id is not None and (isinstance(recurrence_id, list) or recurrence_id.params.get("RANGE")):
            raise _unsupported()
        groups[uid].append(component)
    output, visited = [], 0
    for uid, events in groups.items():
        masters = [event for event in events if event.get("RECURRENCE-ID") is None]
        master = max(masters, key=_version) if masters else None
        if master is not None and _text(master, "STATUS").upper() == "CANCELLED":
            continue
        if master is None:
            master = next((event for event in events if event.get("DTSTART") is not None), None)
            if master is None:
                if all(_text(event, "STATUS").upper() == "CANCELLED" for event in events):
                    continue
                raise _invalid()
            has_master = False
        else:
            has_master = True
        base_start, base_duration, all_day = _span(master, zone)
        recurring = any(any(key in event for key in ("RRULE", "RDATE", "RECURRENCE-ID")) for event in events)
        overrides = {}
        for event in events:
            if event.get("RECURRENCE-ID") is None:
                continue
            recurrence_prop = event["RECURRENCE-ID"]
            if isinstance(recurrence_prop.dt, datetime) == all_day:
                raise ValueError
            original_time = _decoded(event, "RECURRENCE-ID", zone)
            original = _identity(original_time, all_day, zone)
            if original not in overrides or _version(event) >= _version(overrides[original]):
                overrides[original] = event
        if has_master:
            rules = rruleset(cache=False)
            rules.rdate(base_start)
            rule = master.get("RRULE")
            if rule is not None:
                if isinstance(rule, list):
                    raise _unsupported()
                rule_text = rule.to_ical().decode("ascii")
                count_values = rule.get("COUNT")
                count = None
                if count_values:
                    if len(count_values) != 1 or int(count_values[0]) <= 0 or rule.get("UNTIL"):
                        raise ValueError
                    count = int(count_values[0])
                    rule_text = ";".join(part for part in rule_text.split(";") if not part.startswith("COUNT="))
                until = rule.get("UNTIL")
                if until:
                    if len(until) != 1:
                        raise ValueError
                    until_value = _aware(until[0], base_start.tzinfo)
                    if not isinstance(until[0], datetime):
                        until_value += timedelta(days=1, microseconds=-1)
                    parts = [part for part in rule_text.split(";") if not part.startswith("UNTIL=")]
                    parts.append("UNTIL=" + until_value.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ"))
                    rule_text = ";".join(parts)
                rules.rrule(_valid_recurrences(rrulestr(rule_text, dtstart=base_start, cache=False), count))
            for value in _dates(master, "RDATE", zone, all_day):
                rules.rdate(value)
            for value in _dates(master, "EXDATE", zone, all_day):
                rules.exdate(value)
            for occurrence in rules.xafter(first - base_duration - timedelta(days=1), inc=True):
                if occurrence >= last:
                    break
                visited += 1
                if visited > MAX_OCCURRENCES:
                    raise _BudgetExceeded
                original = _identity(occurrence, all_day, zone)
                if (original not in overrides and _valid_wall_time(occurrence)
                        and _overlaps(occurrence, base_duration, first, last)):
                    output.append(_raw(master, uid, original, occurrence, base_duration, all_day, recurring, False, zone_name))
        for original, event in overrides.items():
            visited += 1
            if visited > MAX_OCCURRENCES:
                raise _BudgetExceeded
            if _text(event, "STATUS").upper() == "CANCELLED":
                continue
            start, duration, override_all_day = _span(event, zone)
            if override_all_day != all_day:
                raise _unsupported()
            if _overlaps(start, duration, first, last):
                output.append(_raw(event, uid, original, start, duration, all_day, True, True, zone_name))
    return sorted(output, key=lambda event: (event["start"]["dateTime"], event["id"]))


def parse_events(data: bytes, start: str, end: str, default_timezone: str = "Europe/Brussels") -> list[dict]:
    """Return a complete validated range, or fail without a partial snapshot."""
    if not isinstance(data, bytes) or len(data) > MAX_BYTES:
        raise CalendarError("This calendar feed is too large to synchronize safely.", "ics-too-large", 502)
    try:
        first, last = _instant(start), _instant(end)
        if first >= last or last - first > timedelta(days=MAX_RANGE_DAYS):
            raise CalendarError("Select an ICS calendar range of up to 400 days.", "invalid-ics-range")
        with _budget():
            return _parse(data, first, last, default_timezone)
    except _BudgetExceeded:
        raise CalendarError("This calendar recurrence is too complex to synchronize safely. Its previous cache is preserved.", "ics-complexity", 422) from None
    except CalendarError:
        raise
    except Exception:
        raise _invalid() from None
