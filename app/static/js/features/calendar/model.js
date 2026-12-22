export const COLOR_CHOICES = [
  ['Teal', '#227071'],
  ['Blue', '#336bb5'],
  ['Violet', '#7956a8'],
  ['Amber', '#a56819'],
  ['Rose', '#b34b68'],
  ['Green', '#398050'],
];

export function localDateInput(date) {
  const value = new Date(date);
  if (!Number.isFinite(value.getTime())) return '';
  return new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function displayLocation(location) {
  if (typeof location === 'string') return location;
  return typeof location?.displayName === 'string' ? location.displayName : '';
}

export function parseParticipants(text) {
  const values = [
    ...new Set(
      String(text)
        .split(/[,;\n]/)
        .map((item) => item.trim())
        .filter(Boolean)
    ),
  ];
  if (values.some((value) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))) {
    throw new Error('Enter valid email addresses separated by commas.');
  }
  return values.map((address) => ({ emailAddress: { address }, type: 'required' }));
}

export function eventMatches(event, filters) {
  if (filters.hiddenAccounts.includes(event.account_id)) return false;
  if (filters.hiddenCalendars.includes(`${event.account_id}:${event.calendar_id}`)) return false;
  if (filters.project && event.metadata?.project_id !== filters.project) return false;
  const haystack = [
    event.title,
    displayLocation(event.location),
    ...(event.attendees || []).map((a) => a.emailAddress?.address || ''),
  ]
    .join(' ')
    .toLowerCase();
  return !filters.search || haystack.includes(filters.search.toLowerCase());
}

export function canWriteAccount(account) {
  return Boolean(account && account.provider !== 'ics' && account.allow_writes);
}

export function canWrite(event, accounts, calendars) {
  const account = accounts.find((item) => item.id === event.account_id);
  const calendar = calendars.find(
    (item) => item.id === event.calendar_id && item.account_id === event.account_id
  );
  return Boolean(canWriteAccount(account) && calendar?.can_edit);
}

export function safeExternalUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

export function graphDate(
  value,
  allDay = false,
  timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('Choose a valid date and time.');
  if (allDay) return { dateTime: `${String(value).slice(0, 10)}T00:00:00`, timeZone: timezone };
  return { dateTime: `${String(value).slice(0, 16)}:00`, timeZone: timezone };
}

export function buildRecurrence(
  type,
  start,
  until,
  timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
) {
  if (!type) return null;
  if (!until || until < start.slice(0, 10))
    throw new Error('Choose a repeat end date after the start.');
  const day = new Date(`${start.slice(0, 10)}T12:00:00`);
  const pattern = { type, interval: 1 };
  if (type === 'weekly')
    pattern.daysOfWeek = [
      ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][day.getDay()],
    ];
  if (type === 'absoluteMonthly') pattern.dayOfMonth = day.getDate();
  return {
    pattern,
    range: {
      type: 'endDate',
      startDate: start.slice(0, 10),
      endDate: until,
      recurrenceTimeZone: timezone,
    },
  };
}
