import { requestJson } from '../../shared/api.js';
import { observeViewport } from '../../shared/viewport.js';
import {
  readDisplay,
  saveDisplay,
  DISPLAY_CHANGE,
  DISPLAY_KEY,
} from '../../shared/calendar_display.js';
import { createEventBuffer, covers } from './event_buffer.js';
import {
  COLOR_CHOICES,
  localDateInput,
  parseParticipants,
  eventMatches,
  canWrite,
  canWriteAccount,
  safeExternalUrl,
  graphDate,
  buildRecurrence,
  displayLocation,
} from './model.js';

const API = '/api/calendar';
const PREF_KEY = 'qualifile-calendar-view';
const $ = (id) => document.getElementById(id);
const el = (tag, text = '', className = '') => {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
};
const button = (label, action, className = 'btn btn-outline-secondary btn-sm') => {
  const node = el('button', label, className);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
};

export function initCalendarPage() {
  if (!$('calendar-page')) return;
  let appState = { accounts: [], calendars: [], configured: false, sync: {} };
  let events = [],
    projects = [],
    drafts = [],
    selected = null,
    editing = null,
    draftId = null;
  let calendar,
    miniDate = new Date(),
    range = null,
    fetchGeneration = 0,
    busy = false;
  let detailDirty = false;
  let subscriptionId = null;
  let subscriptionBusy = false;
  let localCalendarId = null;
  let localCalendarBusy = false;
  let editorDocuments = [];
  let documentTarget = 'detail';
  let syncErrorMessage = '';
  let pollErrorMessage = '';
  let noticeTimer;
  let display = readDisplay();
  let lastGridWidth = 0;
  let stateReady = false,
    stateGeneration = 0,
    stopViewport = () => {};
  const eventBuffer = createEventBuffer(async (requested) => {
    const result = await api(`/events?${new URLSearchParams(requested)}`);
    if (
      !disposed &&
      result.cache_scope === appState.cache_scope &&
      result.cache_revision === appState.cache_revision &&
      result.coverage?.complete &&
      result.coverage?.fresh &&
      !result.status?.running &&
      covers(result.coverage, range)
    ) {
      syncPending = false;
      if (result.status) appState.sync = result.status;
      updateStatus();
    }
    return result;
  });
  let initialMeeting = null;
  let pollTimer,
    jobTimer,
    pollInFlight = false,
    syncPending = false,
    disposed = false;
  let preferences = {
    view: 'timeGridWeek',
    date: new Date().toISOString(),
    weekends: false,
    hiddenAccounts: [],
    hiddenCalendars: [],
  };
  try {
    preferences = { ...preferences, ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') };
  } catch {
    /* Keep safe defaults. */
  }
  if (!['timeGridDay', 'timeGridWeek', 'dayGridMonth', 'listWeek'].includes(preferences.view))
    preferences.view = 'timeGridWeek';
  if (!Number.isFinite(new Date(preferences.date).getTime()))
    preferences.date = new Date().toISOString();
  if (!Array.isArray(preferences.hiddenAccounts)) preferences.hiddenAccounts = [];
  if (!Array.isArray(preferences.hiddenCalendars)) preferences.hiddenCalendars = [];
  preferences.weekends = display.weekends;
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local time';
  $('calendar-timezone').textContent = `Times shown in ${timezone}`;
  $('meeting-timezone').textContent = timezone;

  function persist() {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify(preferences));
    } catch {
      /* Preferences are optional. */
    }
  }
  function message(text, error = false, target = 'calendar-message') {
    const node = $(target);
    if (target === 'calendar-message') {
      $('calendar-message-text').textContent = text;
      clearTimeout(noticeTimer);
    } else node.textContent = text;
    node.hidden = !text;
    node.dataset.error = String(error);
    if (target === 'calendar-message') {
      scheduleNoticeDismissal();
      requestAnimationFrame(fitCalendar);
    }
  }
  function scheduleNoticeDismissal() {
    clearTimeout(noticeTimer);
    if (disposed) return;
    const node = $('calendar-message');
    if (node.hidden || node.matches(':hover') || node.contains(document.activeElement)) return;
    noticeTimer = setTimeout(() => message(''), 10000);
  }
  async function api(path, method = 'GET', body) {
    return requestJson(`${API}${path}`, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  }
  function guarded(action, target = 'calendar-message') {
    return async (...args) => {
      try {
        await action(...args);
      } catch (error) {
        message(error.message || 'The operation could not be completed.', true, target);
      }
    };
  }
  function showDialog(id) {
    if (!$(id).open) $(id).showModal();
  }
  function clearDialogMessage() {
    message('', false, 'calendar-editor-message');
  }
  document
    .querySelectorAll('[data-close-dialog]')
    .forEach((node) => node.addEventListener('click', () => node.closest('dialog').close()));
  function confirm(text, label = 'Confirm', series = false) {
    const dialog = $('calendar-confirm');
    $('calendar-confirm-text').textContent = text;
    $('calendar-confirm-yes').textContent = label;
    $('calendar-confirm-scope-wrap').hidden = !series;
    $('calendar-confirm-scope').value = 'occurrence';
    showDialog('calendar-confirm');
    return new Promise((resolve) => {
      let accepted = false;
      const yes = () => {
        accepted = true;
        dialog.close();
      };
      $('calendar-confirm-yes').addEventListener('click', yes, { once: true });
      dialog.addEventListener(
        'close',
        () => {
          $('calendar-confirm-yes').removeEventListener('click', yes);
          resolve(accepted ? $('calendar-confirm-scope').value : null);
        },
        { once: true }
      );
    });
  }
  function setOptions(node, entries, value) {
    node.replaceChildren(
      ...entries.map(([id, label]) => {
        const option = el('option', label);
        option.value = id;
        return option;
      })
    );
    if (value != null) node.value = value;
  }
  function applyFilters() {
    if (!calendar) return;
    const filters = {
      hiddenAccounts: preferences.hiddenAccounts,
      hiddenCalendars: preferences.hiddenCalendars,
      project: $('calendar-project-filter').value,
      search: $('calendar-search').value.trim(),
    };
    calendar.batchRendering(() => {
      calendar.removeAllEventSources();
      calendar.addEventSource(
        events
          .filter((event) => eventMatches(event, filters))
          .map((event) => {
            const account = appState.accounts.find((item) => item.id === event.account_id);
            const writable =
              canWrite(event, appState.accounts, appState.calendars) && event.isOrganizer;
            return {
              id: event.id,
              title: `${event.kind === 'task' ? (event.completed ? '\u2611 ' : '\u2610 ') : ''}${event.title || '(No title)'}`,
              start: event.allDay ? event.start.slice(0, 10) : event.start,
              end: event.allDay ? event.end.slice(0, 10) : event.end,
              allDay: event.allDay,
              display:
                calendar.view.type === 'dayGridMonth'
                  ? display.monthStyle === 'blocks'
                    ? 'block'
                    : 'auto'
                  : 'auto',
              color: event.metadata?.color || account?.color || '#227071',
              contrastColor: '#ffffff',
              editable: Boolean(writable),
              extendedProps: { source: event },
            };
          })
      );
    });
  }
  function updateStatus() {
    const sync = appState.sync || {};
    const count = appState.accounts.length;
    $('calendar-sync-status').textContent = sync.running
      ? 'Syncing calendars...'
      : sync.error
        ? appState.accounts.some((account) => account.last_sync)
          ? 'Cached view - sync needs attention'
          : 'Sync needs attention'
        : !count
          ? 'No calendars connected'
          : appState.accounts.every((account) => account.provider === 'local')
            ? 'Saved on this device'
            : sync.last_sync
              ? `Updated ${new Date(sync.last_sync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
              : 'Ready to sync';
    $('calendar-refresh').disabled = sync.running || !count;
    $('calendar-new').disabled = !appState.accounts.some(canWriteAccount);
    $('calendar-new').title = $('calendar-new').disabled
      ? appState.accounts.length && appState.accounts.every((account) => account.provider === 'ics')
        ? 'Add a local calendar to create meetings and tasks, or edit meetings in Outlook.'
        : 'Add a local calendar or enable changes for an Outlook account.'
      : '';
    $('calendar-setup').hidden = count > 0;
    if (sync.error && sync.error !== syncErrorMessage) {
      syncErrorMessage = sync.error;
      message(sync.error, true);
    } else if (!sync.error && syncErrorMessage) {
      if ($('calendar-message-text').textContent === syncErrorMessage) message('');
      syncErrorMessage = '';
    }
    document.querySelectorAll('[data-sync-account]').forEach((node) => {
      const account = appState.accounts.find((item) => item.id === node.dataset.syncAccount);
      if (account) node.textContent = accountStatus(account);
    });
  }
  function renderAccounts() {
    const container = $('calendar-account-list');
    container.replaceChildren();
    for (const account of appState.accounts) {
      const row = el('div', '', 'qcal-account');
      const label = el('label');
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = !preferences.hiddenAccounts.includes(account.id);
      toggle.style.accentColor = account.color || '#227071';
      toggle.addEventListener('change', () => {
        preferences.hiddenAccounts = preferences.hiddenAccounts.filter((id) => id !== account.id);
        if (!toggle.checked) preferences.hiddenAccounts.push(account.id);
        persist();
        applyFilters();
      });
      label.append(toggle, el('span', account.name || account.username));
      row.append(
        label,
        el(
          'small',
          account.provider === 'ics'
            ? 'ICS subscription - read-only'
            : account.provider === 'local'
              ? 'Local calendar'
              : canWriteAccount(account)
                ? 'Changes allowed'
                : 'Consultation only'
        )
      );
      const calendars = el('div', '', 'qcal-account-calendars');
      for (const item of appState.calendars.filter(
        (c) => c.account_id === account.id && !['ics', 'local'].includes(account.provider)
      )) {
        const child = el('label');
        const check = document.createElement('input');
        check.type = 'checkbox';
        const id = `${account.id}:${item.id}`;
        check.checked = !preferences.hiddenCalendars.includes(id);
        check.addEventListener('change', () => {
          preferences.hiddenCalendars = preferences.hiddenCalendars.filter((key) => key !== id);
          if (!check.checked) preferences.hiddenCalendars.push(id);
          persist();
          applyFilters();
        });
        child.append(check, el('span', item.name));
        calendars.append(child);
      }
      row.append(calendars);
      container.append(row);
    }
    if (!appState.accounts.length)
      container.append(el('p', 'No calendars connected.', 'small text-muted'));
  }
  async function loadState() {
    const generation = ++stateGeneration;
    const result = await api('/state');
    if (generation !== stateGeneration || disposed) return appState;
    if (!result || !Array.isArray(result.accounts) || !Array.isArray(result.calendars)) {
      throw new Error('Calendar data could not be read. Try refreshing the page.');
    }
    if (stateReady && result.cache_scope !== appState.cache_scope) {
      events = [];
      selected = null;
      detailDirty = false;
      applyFilters();
      renderDetail();
    }
    const sources = new Map(
      result.calendars
        .filter((item) => result.accounts.some((account) => account.id === item.account_id))
        .map((item) => [
          JSON.stringify([item.account_id, item.id]),
          result.accounts.find((account) => account.id === item.account_id)?.revision || '',
        ])
    );
    eventBuffer.reset(result.cache_scope || 'local', result.cache_revision || 'initial', sources);
    appState = result;
    stateReady = true;
    renderAccounts();
    updateStatus();
    return appState;
  }
  function showEvents(next) {
    if (!next) return;
    events = next;
    applyFilters();
    if (selected) {
      selected =
        events.find((event) => event.id === selected.id) || (detailDirty ? selected : null);
      renderDetail();
    }
  }
  async function loadEvents(revalidate = false) {
    if (!range || !stateReady) return;
    const generation = ++fetchGeneration;
    const cached = eventBuffer.peek(range);
    if (cached) showEvents(cached);
    $('calendar-grid').setAttribute('aria-busy', 'true');
    try {
      const next = await eventBuffer.load(range, revalidate);
      if (generation !== fetchGeneration || disposed) return;
      showEvents(next);
    } finally {
      if (generation === fetchGeneration && !disposed)
        $('calendar-grid').setAttribute('aria-busy', 'false');
    }
  }
  async function refresh(manual = false) {
    if (disposed) return;
    await loadState();
    if (manual && range && appState.accounts.length) {
      const requested = eventBuffer.range(range);
      await api('/sync', 'POST', { ...requested, account_ids: appState.accounts.map((a) => a.id) });
      await loadState();
      syncPending = true;
    }
    await loadEvents(true);
  }
  function renderMini() {
    const container = $('calendar-mini');
    container.replaceChildren();
    const header = el('div', '', 'qcal-mini-header');
    const prev = button('\u2039', () => {
      miniDate = new Date(miniDate.getFullYear(), miniDate.getMonth() - 1, 1);
      renderMini();
    });
    prev.setAttribute('aria-label', 'Previous month');
    const next = button('\u203a', () => {
      miniDate = new Date(miniDate.getFullYear(), miniDate.getMonth() + 1, 1);
      renderMini();
    });
    next.setAttribute('aria-label', 'Next month');
    header.append(
      prev,
      el('span', miniDate.toLocaleDateString('en', { month: 'long', year: 'numeric' })),
      next
    );
    const grid = el('div', '', 'qcal-mini-days');
    ['M', 'T', 'W', 'T', 'F', 'S', 'S'].forEach((day) => grid.append(el('span', day)));
    const first = new Date(miniDate.getFullYear(), miniDate.getMonth(), 1);
    first.setDate(1 - ((first.getDay() + 6) % 7));
    for (let index = 0; index < 42; index += 1) {
      const date = new Date(first);
      date.setDate(date.getDate() + index);
      const day = button(String(date.getDate()), () => calendar.gotoDate(date), '');
      day.setAttribute('aria-label', date.toLocaleDateString());
      if (date.getMonth() !== miniDate.getMonth()) day.classList.add('outside');
      if (date.toDateString() === new Date().toDateString()) day.classList.add('today');
      if (date.toDateString() === new Date(preferences.date).toDateString())
        day.classList.add('selected');
      grid.append(day);
    }
    container.append(header, grid);
  }
  function openAccounts() {
    $('calendar-client-id').value = appState.settings?.client_id || '';
    $('calendar-outlook-setup').open = !appState.configured;
    resetSubscriptionForm();
    resetLocalCalendarForm();
    setConnectionMode('local');
    message('', false, 'calendar-connection-message');
    renderAccountSettings();
    showDialog('calendar-accounts-dialog');
  }
  function setConnectionMode(mode) {
    if (mode !== 'ics') resetSubscriptionForm();
    if (mode !== 'local') resetLocalCalendarForm();
    for (const value of ['local', 'ics', 'outlook']) {
      const active = value === mode;
      $(`calendar-mode-${value}`).setAttribute('aria-selected', String(active));
      $(`calendar-mode-${value}`).tabIndex = active ? 0 : -1;
      $(`calendar-${value}-panel`).hidden = !active;
    }
  }
  function resetLocalCalendarForm() {
    localCalendarId = null;
    $('calendar-local-form').reset();
    $('calendar-local-submit').textContent = 'Create calendar';
    $('calendar-local-cancel').hidden = true;
  }
  function editLocalCalendar(account) {
    if (localCalendarBusy) return;
    setConnectionMode('local');
    localCalendarId = account.id;
    $('calendar-local-name').value = account.name;
    $('calendar-local-color').value = account.color || '#227071';
    $('calendar-local-submit').textContent = 'Save calendar';
    $('calendar-local-cancel').hidden = false;
    $('calendar-local-name').focus();
  }
  async function saveLocalCalendar(event) {
    event.preventDefault();
    if (localCalendarBusy || !$('calendar-local-form').reportValidity()) return;
    const currentId = localCalendarId;
    localCalendarBusy = true;
    $('calendar-local-submit').disabled = true;
    try {
      await api(
        currentId ? `/accounts/${encodeURIComponent(currentId)}` : '/calendars/local',
        currentId ? 'PATCH' : 'POST',
        {
          name: $('calendar-local-name').value.trim(),
          color: $('calendar-local-color').value,
        }
      );
      resetLocalCalendarForm();
      await refresh();
      renderAccountSettings();
      message(
        currentId
          ? 'Calendar saved.'
          : 'Local calendar created. Use New item to plan a meeting or task.',
        false,
        'calendar-connection-message'
      );
    } finally {
      localCalendarBusy = false;
      $('calendar-local-submit').disabled = false;
    }
  }
  function clearSubscriptionLink() {
    $('calendar-ics-url').value = '';
    $('calendar-ics-url').type = 'password';
    $('calendar-ics-show').textContent = 'Show';
    $('calendar-ics-show').setAttribute('aria-label', 'Show ICS link');
    $('calendar-ics-show').setAttribute('aria-pressed', 'false');
  }
  function subscriptionTimezones(selectedTimezone) {
    let zones = [];
    try {
      zones = Intl.supportedValuesOf('timeZone');
    } catch {
      /* Browsers without the time zone catalog keep the local zone and UTC. */
    }
    const selected = selectedTimezone || (timezone === 'Local time' ? 'UTC' : timezone);
    const values = [...new Set([selected, 'UTC', ...zones])];
    setOptions(
      $('calendar-ics-timezone'),
      values.map((zone) => [zone, zone.replaceAll('_', ' ')]),
      selected
    );
  }
  function resetSubscriptionForm() {
    subscriptionId = null;
    $('calendar-ics-form').reset();
    clearSubscriptionLink();
    subscriptionTimezones();
    $('calendar-ics-url').required = true;
    $('calendar-ics-url-label').textContent = 'Private ICS link';
    $('calendar-ics-submit').textContent = 'Add subscription';
    $('calendar-ics-cancel').hidden = true;
  }
  function editSubscription(account) {
    if (subscriptionBusy) return;
    resetSubscriptionForm();
    setConnectionMode('ics');
    subscriptionId = account.id;
    $('calendar-ics-name').value = account.name || '';
    subscriptionTimezones(account.timezone);
    $('calendar-ics-url').required = false;
    $('calendar-ics-url-label').textContent = 'Replacement ICS link (optional)';
    $('calendar-ics-submit').textContent = 'Save subscription';
    $('calendar-ics-cancel').hidden = false;
    message(
      'Leave the link empty to keep the current subscription.',
      false,
      'calendar-connection-message'
    );
    $('calendar-ics-name').focus();
  }
  async function saveSubscription(event) {
    event.preventDefault();
    if (subscriptionBusy || !$('calendar-ics-form').reportValidity()) return;
    const currentId = subscriptionId;
    const payload = {
      name: $('calendar-ics-name').value.trim(),
      timezone: $('calendar-ics-timezone').value,
    };
    const url = $('calendar-ics-url').value.trim();
    if (url || !currentId) payload.url = url;
    subscriptionBusy = true;
    $('calendar-ics-submit').disabled = true;
    $('calendar-ics-cancel').disabled = true;
    try {
      await api(
        currentId ? `/accounts/${encodeURIComponent(currentId)}` : '/subscriptions',
        currentId ? 'PATCH' : 'POST',
        payload
      );
      resetSubscriptionForm();
      await refresh(true);
      renderAccountSettings();
      message(
        currentId
          ? 'Subscription saved. Checking for updates.'
          : 'Subscription added. Fetching calendar.',
        false,
        'calendar-connection-message'
      );
    } finally {
      subscriptionBusy = false;
      $('calendar-ics-submit').disabled = false;
      $('calendar-ics-cancel').disabled = false;
    }
  }
  function accountStatus(account) {
    if (account.provider === 'local') return 'Stored in this profile. Available offline.';
    const updated = account.last_sync
      ? new Date(account.last_sync).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })
      : '';
    if (account.error)
      return `${account.error}${updated ? ` Last successful update: ${updated}.` : ''}`;
    if (updated) return `Updated ${updated}`;
    return appState.sync?.running || account.status === 'syncing'
      ? 'Fetching calendar...'
      : 'Waiting for first update';
  }
  function renderAccountSettings() {
    const wrap = $('calendar-accounts-settings');
    wrap.replaceChildren();
    for (const account of appState.accounts) {
      const card = el('section', '', 'qcal-account-card');
      card.append(
        el('h3', account.name || 'Outlook'),
        el(
          'div',
          account.provider === 'ics'
            ? 'ICS subscription - read-only'
            : account.provider === 'local'
              ? 'Local calendar'
              : account.username,
          'qcal-account-email'
        )
      );
      if (!['ics', 'local'].includes(account.provider)) {
        const label = el('label', '', 'qcal-check mt-3');
        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.checked = account.allow_writes;
        toggle.addEventListener(
          'change',
          guarded(async () => {
            toggle.disabled = true;
            try {
              if (!toggle.checked)
                await api(`/accounts/${encodeURIComponent(account.id)}`, 'PATCH', {
                  allow_writes: false,
                });
              else await connect(account.id, true, Boolean(account.categories_enabled));
              await refresh();
              renderAccountSettings();
            } finally {
              toggle.disabled = false;
            }
          }, 'calendar-connection-message')
        );
        label.append(toggle, el('span', 'Allow changes in Outlook'));
        card.append(label);
      }
      const controls = el('div', '', 'qcal-inline');
      const color = document.createElement('input');
      color.type = 'color';
      color.value = account.color || '#227071';
      color.setAttribute('aria-label', `Color for ${account.name || account.username}`);
      color.addEventListener(
        'change',
        guarded(async () => {
          await api(`/accounts/${encodeURIComponent(account.id)}`, 'PATCH', { color: color.value });
          await refresh();
        }, 'calendar-connection-message')
      );
      controls.append(
        color,
        button(
          account.provider === 'ics'
            ? 'Edit subscription'
            : account.provider === 'local'
              ? 'Edit calendar'
              : 'Reconnect',
          guarded(
            () =>
              account.provider === 'ics'
                ? editSubscription(account)
                : account.provider === 'local'
                  ? editLocalCalendar(account)
                  : connect(account.id, account.allow_writes, Boolean(account.categories_enabled)),
            'calendar-connection-message'
          )
        ),
        button(
          'Remove',
          guarded(async () => {
            if (
              !(await confirm(
                account.provider === 'local'
                  ? 'Delete this local calendar and all its meetings, tasks, notes and document links? This cannot be undone.'
                  : 'Remove this account and its local calendar data, including notes and drafts? Your Outlook calendar will not be changed.',
                account.provider === 'local' ? 'Delete calendar' : 'Remove account'
              ))
            )
              return;
            await api(
              `/accounts/${encodeURIComponent(account.id)}`,
              'DELETE',
              account.provider === 'local' ? { confirmed: true } : undefined
            );
            if (subscriptionId === account.id) resetSubscriptionForm();
            if (localCalendarId === account.id) resetLocalCalendarForm();
            await refresh();
            renderAccountSettings();
          }, 'calendar-connection-message')
        )
      );
      card.append(controls);
      const status = el('p', accountStatus(account), 'small text-muted qcal-source-status');
      status.dataset.syncAccount = account.id;
      card.append(status);
      wrap.append(card);
    }
    $('calendar-connect').disabled = !appState.configured;
  }
  async function connect(accountId = null, writes = false, categories = false) {
    if (
      accountId &&
      ['ics', 'local'].includes(
        appState.accounts.find((account) => account.id === accountId)?.provider
      )
    )
      return;
    const job = await api('/accounts/connect', 'POST', {
      account_id: accountId,
      allow_writes: writes,
      categories,
    });
    message(
      'Complete Microsoft sign-in in the browser window. You can keep using the calendar.',
      false,
      'calendar-connection-message'
    );
    clearTimeout(jobTimer);
    const poll = async () => {
      try {
        const state = await api(`/jobs/${encodeURIComponent(job.id)}`);
        if (['pending', 'running', 'queued'].includes(state.status)) {
          jobTimer = setTimeout(poll, 1500);
          return;
        }
        if (state.error || state.status === 'failed')
          throw new Error(state.error || 'Microsoft sign-in was not completed.');
        message('Account connected.', false, 'calendar-connection-message');
        await refresh(true);
        renderAccountSettings();
      } catch (error) {
        message(error.message, true, 'calendar-connection-message');
        await loadState();
        renderAccountSettings();
      }
    };
    jobTimer = setTimeout(poll, 1000);
  }

  function formatTime(event) {
    if (event.allDay)
      return `${new Date(`${event.start.slice(0, 10)}T12:00:00`).toLocaleDateString()} - All day`;
    return `${new Date(event.start).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}\n${new Date(event.end).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;
  }
  function addExternalLink(parent, text, url) {
    const safe = safeExternalUrl(url);
    if (!safe) return;
    const link = el('a', text, 'btn btn-outline-secondary btn-sm');
    link.href = safe;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    parent.append(link);
  }
  async function saveMetadata(patch, scope = 'occurrence') {
    if (!selected) return;
    await api('/metadata', 'PUT', { event_id: selected.id, scope, ...patch });
    if (Object.hasOwn(patch, 'notes')) detailDirty = false;
    await loadState();
    await loadEvents(true);
    message('Saved in QualiFile.');
  }
  function renderDetail() {
    if (detailDirty) return;
    const pane = $('calendar-detail');
    pane.replaceChildren();
    pane.hidden = !selected;
    requestAnimationFrame(fitCalendar);
    if (!selected) return;
    const event = selected;
    const account = appState.accounts.find((a) => a.id === event.account_id);
    const local = account?.provider === 'local';
    const writable = canWrite(event, appState.accounts, appState.calendars);
    const head = el('header');
    const title = el('div');
    title.append(
      el('span', account?.name || account?.username || 'OUTLOOK', 'qcal-eyebrow'),
      el('h2', event.title || '(No title)')
    );
    const close = button(
      '\u00d7',
      guarded(async () => {
        if (detailDirty && !(await confirm('Discard your unsaved local notes?', 'Discard changes')))
          return;
        detailDirty = false;
        selected = null;
        renderDetail();
      }),
      'btn qcal-close'
    );
    close.setAttribute('aria-label', 'Close meeting details');
    head.append(title, close);
    pane.append(head);
    if (local)
      pane.append(
        el(
          'span',
          `Local ${event.kind === 'task' ? (event.completed ? 'task - completed' : 'task') : 'meeting'}${event.priority && event.priority !== 'normal' ? ` - ${event.priority} priority` : ''}`,
          'qcal-local-badge'
        )
      );
    pane.append(
      el('p', formatTime(event)),
      el('p', displayLocation(event.location) || 'No location', 'text-muted')
    );
    if (!writable)
      pane.append(
        el(
          'p',
          account?.provider === 'ics'
            ? 'ICS subscription - read-only. Edit meetings in Outlook. Local notes and colors remain editable.'
            : 'Consultation only. Local notes and colors remain editable.',
          'text-muted'
        )
      );
    const actions = el('div', '', 'qcal-actions');
    if (local && event.kind === 'task') {
      const complete = button(
        event.completed ? 'Mark incomplete' : 'Mark complete',
        guarded(async () => {
          if (
            detailDirty &&
            !(await confirm('Discard your unsaved local notes?', 'Discard changes'))
          )
            return;
          detailDirty = false;
          complete.disabled = true;
          try {
            await api(`/events/${encodeURIComponent(event.id)}`, 'PATCH', {
              change_key: event.change_key,
              completed: !event.completed,
            });
            await refresh();
          } finally {
            complete.disabled = false;
          }
        })
      );
      actions.append(complete);
    }
    if (writable && event.isOrganizer) {
      actions.append(
        button(
          'Edit',
          guarded(async () => {
            if (
              detailDirty &&
              !(await confirm('Discard your unsaved local notes?', 'Discard changes'))
            )
              return;
            detailDirty = false;
            openEditor(event);
          })
        ),
        button(
          event.attendees?.length ? 'Cancel meeting' : 'Delete',
          guarded(async () => {
            const scope = await confirm(
              local
                ? 'Delete this local item and its notes and document links? This cannot be undone.'
                : event.attendees?.length
                  ? 'Cancel this meeting? Outlook may notify the participants.'
                  : 'Delete this appointment from Outlook?',
              'Confirm deletion',
              Boolean(event.series_id)
            );
            if (!scope) return;
            await api(`/events/${encodeURIComponent(event.id)}`, 'DELETE', {
              change_key: event.change_key,
              scope,
              confirmed: true,
            });
            selected = null;
            renderDetail();
            await refresh(!local);
          })
        )
      );
    } else if (writable && !event.isOrganizer) {
      [
        ['Accept', 'accept'],
        ['Tentative', 'tentativelyAccept'],
        ['Decline', 'decline'],
      ].forEach(([label, response]) =>
        actions.append(
          button(
            label,
            guarded(async () => {
              if (
                !(await confirm(
                  `Send your ${label.toLowerCase()} response to the organizer?`,
                  'Send response'
                ))
              )
                return;
              await api(`/events/${encodeURIComponent(event.id)}/respond`, 'POST', {
                response,
                confirmed: true,
              });
              await refresh(true);
            })
          )
        )
      );
    }
    addExternalLink(actions, 'Join meeting', event.onlineMeeting?.joinUrl);
    addExternalLink(actions, 'Open in Outlook', event.webLink);
    pane.append(actions);
    if (event.attendees?.length) {
      pane.append(el('h3', 'Participants'));
      const list = el('ul', '', 'ps-3');
      event.attendees.forEach((a) =>
        list.append(
          el(
            'li',
            `${a.emailAddress?.name || a.emailAddress?.address || ''}${a.status?.response ? ` (${a.status.response})` : ''}`
          )
        )
      );
      pane.append(list);
    }
    const description =
      typeof event.body === 'string'
        ? event.body
        : event.raw?.bodyPreview ||
          (event.body?.contentType?.toLowerCase() === 'text' ? event.body.content : '');
    if (description) {
      pane.append(el('h3', 'Description'), el('p', description));
    }
    pane.append(el('h3', 'Color in QualiFile'));
    const colors = el('div', '', 'qcal-colors');
    let scope = 'occurrence';
    for (const [name, color] of COLOR_CHOICES) {
      const swatch = button(
        '',
        guarded(() => saveMetadata({ color }, scope)),
        ''
      );
      swatch.style.backgroundColor = color;
      swatch.title = name;
      swatch.setAttribute('aria-label', `${name} color`);
      swatch.setAttribute('aria-pressed', String(event.metadata?.color === color));
      colors.append(swatch);
    }
    const reset = button(
      'Reset',
      guarded(() => saveMetadata({ color: null }, scope)),
      'btn btn-outline-secondary btn-sm'
    );
    colors.append(reset);
    pane.append(colors);
    if (event.series_id) {
      const label = el('label', '', 'qcal-check qcal-color-scope');
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.addEventListener('change', () => {
        scope = check.checked ? 'series' : 'occurrence';
      });
      label.append(check, el('span', 'Apply color to entire series'));
      pane.append(label);
    }
    if (writable && !local)
      pane.append(
        button(
          'Outlook categories',
          guarded(() => loadCategories(event, pane)),
          'btn btn-outline-secondary btn-sm mt-3'
        )
      );
    pane.append(el('h3', 'Prepare in QualiFile'));
    const projectLabel = el('label', 'Project', 'form-label');
    projectLabel.htmlFor = 'calendar-detail-project';
    const project = el('select', '', 'form-select');
    project.id = projectLabel.htmlFor;
    setOptions(
      project,
      [['', 'No project'], ...projects.map((p) => [p.id, p.name])],
      event.metadata?.project_id || ''
    );
    if (event.metadata?.project_id && !projects.some((p) => p.id === event.metadata.project_id)) {
      const option = el('option', 'Linked project unavailable');
      option.value = event.metadata.project_id;
      option.selected = true;
      project.append(option);
    }
    pane.append(projectLabel, project);
    const noteLabel = el('label', 'Personal notes', 'form-label mt-3');
    noteLabel.htmlFor = 'calendar-detail-notes';
    const notes = el('textarea', '', 'form-control');
    notes.id = noteLabel.htmlFor;
    notes.rows = 5;
    notes.maxLength = 20000;
    notes.value = event.metadata?.notes || '';
    notes.addEventListener('input', () => {
      detailDirty = true;
    });
    project.addEventListener('change', () => {
      detailDirty = true;
    });
    pane.append(
      noteLabel,
      notes,
      button(
        'Save preparation',
        guarded(() => saveMetadata({ project_id: project.value || null, notes: notes.value })),
        'btn btn-primary btn-sm mt-2'
      )
    );
    pane.append(el('h3', 'Linked documents'));
    for (const doc of event.metadata?.documents || []) {
      const row = el('div', '', 'qcal-document-row');
      row.append(
        button(
          doc.label || doc.path.split(/[\\/]/).pop(),
          guarded(() => api('/documents/open', 'POST', { root_id: doc.root_id, path: doc.path })),
          'btn btn-link btn-sm p-0'
        ),
        button(
          'Remove',
          guarded(() =>
            saveMetadata({ documents: event.metadata.documents.filter((entry) => entry !== doc) })
          ),
          'btn btn-outline-secondary btn-sm'
        )
      );
      pane.append(row);
    }
    pane.append(
      button(
        '+ Link document',
        guarded(() => openDocuments('.', 'detail')),
        'btn btn-outline-secondary btn-sm mt-2'
      )
    );
  }
  async function loadCategories(event, pane) {
    pane.querySelector('[data-calendar-categories]')?.remove();
    const box = el('div', '', 'mt-2');
    box.dataset.calendarCategories = 'true';
    pane.append(box);
    try {
      const result = await api(
        `/categories?${new URLSearchParams({ account_id: event.account_id })}`
      );
      const categories = result.categories || result.value || [];
      const select = el('select', '', 'form-select');
      select.setAttribute('aria-label', 'Outlook category');
      setOptions(select, [
        ['', 'Choose category'],
        ...categories.map((c) => [c.displayName, c.displayName]),
      ]);
      box.append(select);
      box.append(
        button(
          'Apply in Outlook',
          guarded(async () => {
            if (
              !select.value ||
              !(await confirm(
                'Add this category in Outlook? Existing categories will be preserved.',
                'Apply category',
                Boolean(event.series_id)
              ))
            )
              return;
            await api(`/events/${encodeURIComponent(event.id)}`, 'PATCH', {
              event: { categories: [...new Set([...(event.categories || []), select.value])] },
              change_key: event.change_key,
              scope: $('calendar-confirm-scope').value,
              confirmed: true,
            });
            await refresh(true);
          }),
          'btn btn-outline-secondary btn-sm mt-2'
        )
      );
    } catch (error) {
      box.append(
        el('p', error.message, 'small text-muted'),
        button(
          'Authorize categories',
          guarded(() => connect(event.account_id, true, true))
        )
      );
    }
  }
  async function openDocuments(path, target = documentTarget) {
    documentTarget = target;
    const result = await api(`/documents?${new URLSearchParams({ path })}`);
    const wrap = $('calendar-document-list');
    wrap.replaceChildren();
    $('calendar-document-path').textContent = path;
    if (path !== '.')
      wrap.append(
        button(
          'Parent folder',
          guarded(() => openDocuments(path.split('/').slice(0, -1).join('/') || '.')),
          'btn btn-outline-secondary btn-sm my-2'
        )
      );
    for (const item of result.items || []) {
      const row = el('div', '', 'qcal-document-row');
      row.append(
        button(
          `${item.is_dir ? '\u25b8 ' : ''}${item.name}`,
          guarded(async () => {
            if (item.is_dir) {
              await openDocuments(item.path);
              return;
            }
            if (target !== 'editor' && !selected) return;
            const documents = [
              ...(target === 'editor' ? editorDocuments : selected.metadata?.documents || []),
            ];
            if (!documents.some((d) => d.root_id === result.root_id && d.path === item.path))
              documents.push({ root_id: result.root_id, path: item.path, label: item.name });
            if (target === 'editor') {
              editorDocuments = documents;
              renderEditorDocuments();
            } else await saveMetadata({ documents });
            $('calendar-documents-dialog').close();
          }),
          'btn btn-link btn-sm'
        )
      );
      wrap.append(row);
    }
    if (!result.items?.length) wrap.append(el('p', 'This folder is empty.', 'small text-muted'));
    showDialog('calendar-documents-dialog');
  }

  function renderEditorDocuments() {
    const wrap = $('meeting-documents');
    wrap.replaceChildren();
    for (const doc of editorDocuments) {
      const row = el('div', '', 'qcal-document-row');
      const remove = button('Remove', () => {
        editorDocuments = editorDocuments.filter((item) => item !== doc);
        renderEditorDocuments();
      });
      remove.setAttribute('aria-label', `Remove ${doc.label || doc.path}`);
      row.append(el('span', doc.label || doc.path.split(/[\\/]/).pop()), remove);
      wrap.append(row);
    }
    if (!editorDocuments.length) wrap.append(el('p', 'No documents linked.', 'small text-muted'));
  }
  function isLocalEditor() {
    return (
      appState.accounts.find((account) => account.id === $('meeting-account').value)?.provider ===
      'local'
    );
  }
  function updateEditorMode() {
    const local = isLocalEditor();
    $('meeting-calendar-wrap').hidden = local;
    $('meeting-destination-grid').dataset.local = String(local);
    document.querySelectorAll('#calendar-editor [data-local-only]').forEach((node) => {
      node.hidden = !local;
    });
    document.querySelectorAll('#calendar-editor [data-outlook-only]').forEach((node) => {
      node.hidden = local;
    });
    $('meeting-completed-wrap').hidden = !local || $('meeting-kind').value !== 'task';
    $('meeting-repeat-end-wrap').hidden = local || !$('meeting-recurrence').value;
    $('meeting-scope-wrap').hidden = local || !editing?.series_id;
    $('meeting-save-draft').hidden = local || Boolean(editing);
    $('meeting-description').disabled = Boolean(editing) && !local;
    $('meeting-description-hint').hidden = local || !editing;
    $('calendar-editor-eyebrow').textContent = local ? 'LOCAL CALENDAR' : 'OUTLOOK';
    $('calendar-editor-title').textContent = local
      ? `${editing ? 'Edit' : 'New'} ${$('meeting-kind').value === 'task' ? 'task' : 'meeting'}`
      : editing
        ? 'Edit meeting'
        : draftId
          ? 'Local draft'
          : 'New meeting';
    $('meeting-submit').textContent = local
      ? 'Save in QualiFile'
      : editing
        ? 'Save changes in Outlook'
        : 'Create in Outlook';
  }

  function updateEditorCalendars() {
    const accountId = $('meeting-account').value;
    setOptions(
      $('meeting-calendar'),
      appState.calendars
        .filter((c) => c.account_id === accountId && c.can_edit)
        .map((c) => [c.id, c.name]),
      editing?.calendar_id
    );
    updateTeams();
    updateEditorMode();
  }
  function updateTeams() {
    const item = appState.calendars.find(
      (c) => c.id === $('meeting-calendar').value && c.account_id === $('meeting-account').value
    );
    const providers =
      item?.allowedOnlineMeetingProviders || item?.allowed_online_meeting_providers || [];
    $('meeting-teams').disabled = Boolean(editing) || !providers.includes('teamsForBusiness');
    if ($('meeting-teams').disabled && !editing) $('meeting-teams').checked = false;
    $('meeting-teams').title = $('meeting-teams').disabled
      ? 'Teams creation is unavailable for this calendar.'
      : '';
  }
  function openEditor(event = null, dates = null, draft = null) {
    editing = event;
    initialMeeting = null;
    delete $('calendar-event-form').dataset.transactionId;
    draftId = draft?.id || null;
    $('calendar-event-form').reset();
    editorDocuments = (event?.metadata?.documents || []).map((doc) => ({ ...doc }));
    renderEditorDocuments();
    $('meeting-kind').value = event?.kind === 'task' ? 'task' : 'event';
    $('meeting-priority').value = event?.priority || 'normal';
    $('meeting-completed').checked = Boolean(event?.completed);
    $('meeting-notes').value = event?.metadata?.notes || '';
    setOptions(
      $('meeting-project'),
      [['', 'No project'], ...projects.map((project) => [project.id, project.name])],
      event?.metadata?.project_id || ''
    );
    if (
      event?.metadata?.project_id &&
      !projects.some((project) => project.id === event.metadata.project_id)
    ) {
      const option = el('option', 'Linked project unavailable');
      option.value = event.metadata.project_id;
      option.selected = true;
      $('meeting-project').append(option);
    }
    clearDialogMessage();
    $('meeting-availability-results').replaceChildren();
    $('calendar-editor-title').textContent = event
      ? 'Edit meeting'
      : draft
        ? 'Local draft'
        : 'New meeting';
    const now = new Date();
    now.setMinutes(Math.ceil(now.getMinutes() / 30) * 30, 0, 0);
    const start = event?.start || dates?.start || now;
    const end = event?.end || dates?.end || new Date(new Date(start).getTime() + 1800000);
    const source = draft?.event || event?.raw || {};
    $('meeting-title').value = source.subject || event?.title || '';
    $('meeting-start').value = draft
      ? String(source.start?.dateTime || '').slice(0, 16)
      : event?.allDay
        ? String(start).slice(0, 10) + 'T00:00'
        : localDateInput(start);
    $('meeting-end').value = draft
      ? String(source.end?.dateTime || '').slice(0, 16)
      : event?.allDay
        ? String(end).slice(0, 10) + 'T00:00'
        : localDateInput(end);
    $('meeting-all-day').checked = source.isAllDay || event?.allDay || dates?.allDay || false;
    setOptions(
      $('meeting-account'),
      appState.accounts
        .filter(canWriteAccount)
        .sort((a, b) => Number(b.provider === 'local') - Number(a.provider === 'local'))
        .map((a) => [a.id, `${a.username || a.name}${a.provider === 'local' ? ' (Local)' : ''}`]),
      draft?.account_id || event?.account_id
    );
    updateEditorCalendars();
    $('meeting-account').disabled = Boolean(event);
    $('meeting-calendar').disabled = Boolean(event);
    $('meeting-location').value = displayLocation(source.location ?? event?.location);
    $('meeting-attendees').value = (source.attendees || event?.attendees || [])
      .map((a) => a.emailAddress?.address)
      .filter(Boolean)
      .join(', ');
    $('meeting-description').value = isLocalEditor()
      ? typeof event?.body === 'string'
        ? event.body
        : event?.body?.content || source.body?.content || ''
      : event
        ? ''
        : source.body?.content || '';
    $('meeting-description').disabled = Boolean(event);
    $('meeting-description-hint').hidden = !event;
    $('meeting-private').checked = source.sensitivity === 'private';
    $('meeting-teams').checked = Boolean(source.isOnlineMeeting || event?.onlineMeeting?.joinUrl);
    $('meeting-show-as').value = source.showAs || 'busy';
    $('meeting-reminder').value =
      source.isReminderOn === false ? '-1' : String(source.reminderMinutesBeforeStart ?? 15);
    $('meeting-scope-wrap').hidden = !event?.series_id;
    $('meeting-recurrence').value = source.recurrence?.pattern?.type || '';
    $('meeting-repeat-end').value = source.recurrence?.range?.endDate || '';
    $('meeting-repeat-end-wrap').hidden = !$('meeting-recurrence').value;
    $('meeting-recurrence').disabled = Boolean(event?.series_id);
    $('meeting-repeat-end').disabled = Boolean(event?.series_id);
    $('meeting-save-draft').hidden = Boolean(event);
    $('meeting-submit').disabled = !$('meeting-account').value;
    $('meeting-submit').textContent = event ? 'Save changes in Outlook' : 'Create in Outlook';
    updateEditorMode();
    initialMeeting = editing && !isLocalEditor() ? readMeeting(false) : null;
    showDialog('calendar-editor');
  }
  function readMeeting(patchOnly = true) {
    const allDay = $('meeting-all-day').checked;
    const startValue = $('meeting-start').value,
      endValue = $('meeting-end').value;
    if (allDay && endValue.slice(0, 10) <= startValue.slice(0, 10)) {
      throw new Error('For all-day events, the end date must be the following day or later.');
    }
    if (new Date(endValue).getTime() <= new Date(startValue).getTime())
      throw new Error(
        'The end must be after the start. For all-day events, choose the following day as the end.'
      );
    const reminder = Number($('meeting-reminder').value);
    if (isLocalEditor()) {
      const subject = $('meeting-title').value.trim();
      if (!subject) throw new Error('Enter a title.');
      return {
        subject,
        start: graphDate(startValue, allDay),
        end: graphDate(endValue, allDay),
        isAllDay: allDay,
        location: { displayName: $('meeting-location').value.trim() },
        body: { contentType: 'text', content: $('meeting-description').value },
      };
    }
    const event = {
      subject: $('meeting-title').value.trim(),
      start: graphDate(startValue, allDay),
      end: graphDate(endValue, allDay),
      isAllDay: allDay,
      location: { displayName: $('meeting-location').value.trim() },
      attendees: parseParticipants($('meeting-attendees').value),
      sensitivity: $('meeting-private').checked ? 'private' : 'normal',
      showAs: $('meeting-show-as').value,
      isReminderOn: reminder >= 0,
      reminderMinutesBeforeStart: Math.max(0, reminder),
    };
    if (!event.subject) throw new Error('Enter a meeting title.');
    if (!editing) {
      event.body = { contentType: 'text', content: $('meeting-description').value };
      event.recurrence = buildRecurrence(
        $('meeting-recurrence').value,
        startValue,
        $('meeting-repeat-end').value
      );
      if ($('meeting-teams').checked) {
        event.isOnlineMeeting = true;
        event.onlineMeetingProvider = 'teamsForBusiness';
      }
    } else if (!editing.series_id)
      event.recurrence = buildRecurrence(
        $('meeting-recurrence').value,
        startValue,
        $('meeting-repeat-end').value
      );
    if (editing && initialMeeting && patchOnly) {
      const changes = Object.fromEntries(
        Object.entries(event).filter(
          ([key, value]) => JSON.stringify(value) !== JSON.stringify(initialMeeting[key])
        )
      );
      if (
        Object.hasOwn(changes, 'start') ||
        Object.hasOwn(changes, 'end') ||
        Object.hasOwn(changes, 'isAllDay')
      ) {
        changes.start = event.start;
        changes.end = event.end;
        changes.isAllDay = event.isAllDay;
      }
      return changes;
    }
    return event;
  }
  async function submitMeeting(domEvent) {
    domEvent.preventDefault();
    if (busy) return;
    clearDialogMessage();
    const event = readMeeting();
    const local = isLocalEditor();
    if (!Object.keys(event).length) {
      message('No changes to save.', false, 'calendar-editor-message');
      return;
    }
    const hasParticipants = (event.attendees || editing?.attendees || []).length > 0;
    if (
      !local &&
      !(await confirm(
        hasParticipants
          ? 'Send this meeting or update to the participants through Outlook?'
          : 'Save this appointment in Outlook?',
        hasParticipants ? 'Send in Outlook' : 'Save in Outlook'
      ))
    )
      return;
    busy = true;
    $('meeting-submit').disabled = true;
    try {
      const localFields = local
        ? {
            kind: $('meeting-kind').value,
            completed: $('meeting-kind').value === 'task' && $('meeting-completed').checked,
            priority: $('meeting-priority').value,
            metadata: {
              notes: $('meeting-notes').value,
              project_id: $('meeting-project').value || null,
              documents: editorDocuments,
            },
          }
        : { confirmed: true };
      if (editing)
        await api(`/events/${encodeURIComponent(editing.id)}`, 'PATCH', {
          event,
          change_key: editing.change_key,
          scope: $('meeting-scope').value,
          ...localFields,
        });
      else
        await api('/events', 'POST', {
          account_id: $('meeting-account').value,
          calendar_id: $('meeting-calendar').value,
          event,
          transaction_id: ($('calendar-event-form').dataset.transactionId ||= crypto.randomUUID()),
          ...localFields,
        });
      if (draftId) await api(`/drafts/${encodeURIComponent(draftId)}`, 'DELETE');
      delete $('calendar-event-form').dataset.transactionId;
      $('calendar-editor').close();
      message(local ? 'Saved in QualiFile.' : 'Saved in Outlook.');
      await refresh(!local);
      await loadDrafts();
    } finally {
      busy = false;
      $('meeting-submit').disabled = false;
    }
  }
  async function saveDraft() {
    const event = readMeeting();
    await api('/drafts', 'POST', { id: draftId, account_id: $('meeting-account').value, event });
    $('calendar-editor').close();
    message('Draft saved locally. Nothing was sent to Outlook.');
    await loadDrafts();
  }
  async function loadDrafts() {
    const result = await api('/drafts');
    drafts = result.drafts || [];
    $('calendar-draft-count').textContent = drafts.length ? `(${drafts.length})` : '';
  }
  async function showDrafts() {
    await loadDrafts();
    const wrap = $('calendar-drafts-list');
    wrap.replaceChildren();
    for (const draft of drafts) {
      const row = el('div', '', 'qcal-draft-row');
      row.append(
        el('span', draft.event?.subject || 'Untitled draft'),
        button('Open', () => {
          $('calendar-drafts-dialog').close();
          openEditor(null, null, draft);
        }),
        button(
          'Delete',
          guarded(async () => {
            if (!(await confirm('Delete this local draft?', 'Delete draft'))) return;
            await api(`/drafts/${encodeURIComponent(draft.id)}`, 'DELETE');
            await showDrafts();
          })
        )
      );
      wrap.append(row);
    }
    if (!drafts.length) wrap.append(el('p', 'No local drafts.', 'text-muted'));
    showDialog('calendar-drafts-dialog');
  }
  async function checkAvailability() {
    const attendees = parseParticipants($('meeting-attendees').value);
    const target = $('meeting-availability-results');
    target.replaceChildren();
    const start = new Date($('meeting-start').value).toISOString(),
      end = new Date($('meeting-end').value).toISOString();
    if (new Date(end) <= new Date(start)) throw new Error('The end must be after the start.');
    const overlaps = events.filter(
      (item) =>
        new Date(item.start) < new Date(end) &&
        new Date(item.end) > new Date(start) &&
        item.id !== editing?.id &&
        item.raw?.showAs !== 'free'
    );
    target.append(
      el(
        'p',
        overlaps.length
          ? `${overlaps.length} overlapping event(s) in your loaded calendars.`
          : 'No conflicts in your loaded calendars.',
        'small text-muted'
      )
    );
    if (!attendees.length) return;
    let result;
    try {
      result = await api('/availability', 'POST', {
        account_id: $('meeting-account').value,
        emails: attendees.map((a) => a.emailAddress.address),
        start,
        end,
        interval: 30,
      });
    } catch (error) {
      target.append(
        el('p', `Participant availability is unknown. ${error.message}`, 'small text-muted')
      );
      return;
    }
    const schedules = result.schedules || result.value || [];
    for (const schedule of schedules) {
      const unavailable = schedule.error || !schedule.availabilityView;
      const busySlots = !unavailable && /[1234]/.test(schedule.availabilityView);
      target.append(
        el(
          'div',
          `${schedule.scheduleId}: ${unavailable ? 'Availability unknown' : busySlots ? 'Busy during part of this period' : 'Available for this period'}`,
          'qcal-availability-row'
        )
      );
    }
    if (!schedules.length)
      target.append(el('p', 'No availability information was returned.', 'small text-muted'));
  }
  async function changeEvent(info) {
    const event = info.event.extendedProps.source;
    const start = info.event.start,
      end = info.event.end;
    info.revert();
    const local =
      appState.accounts.find((account) => account.id === event.account_id)?.provider === 'local';
    const scope = local
      ? 'occurrence'
      : await confirm(
          'Save the new time in Outlook? Participants may receive an update.',
          'Save new time',
          Boolean(event.series_id)
        );
    if (!scope || !end) return;
    await api(`/events/${encodeURIComponent(event.id)}`, 'PATCH', {
      event: {
        start: graphDate(localDateInput(start), event.allDay),
        end: graphDate(localDateInput(end), event.allDay),
      },
      change_key: event.change_key,
      scope,
      confirmed: true,
    });
    await refresh(!local);
  }

  $('calendar-message-close').addEventListener('click', () => message(''));
  $('calendar-message').addEventListener('mouseenter', () => clearTimeout(noticeTimer));
  $('calendar-message').addEventListener('focusin', () => clearTimeout(noticeTimer));
  $('calendar-message').addEventListener('mouseleave', scheduleNoticeDismissal);
  $('calendar-message').addEventListener('focusout', () => setTimeout(scheduleNoticeDismissal, 0));
  $('calendar-accounts-button').addEventListener('click', openAccounts);
  $('calendar-connect-side').addEventListener('click', openAccounts);
  $('calendar-setup-button').addEventListener('click', openAccounts);
  const connectionModes = ['local', 'ics', 'outlook'];
  for (const mode of connectionModes) {
    $(`calendar-mode-${mode}`).addEventListener('click', () => setConnectionMode(mode));
    $(`calendar-mode-${mode}`).addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next =
        event.key === 'Home'
          ? 'local'
          : event.key === 'End'
            ? 'outlook'
            : connectionModes[
                (connectionModes.indexOf(mode) + (event.key === 'ArrowRight' ? 1 : 2)) % 3
              ];
      setConnectionMode(next);
      $(`calendar-mode-${next}`).focus();
    });
  }
  $('calendar-local-form').addEventListener(
    'submit',
    guarded(saveLocalCalendar, 'calendar-connection-message')
  );
  $('calendar-local-cancel').addEventListener('click', resetLocalCalendarForm);
  $('calendar-ics-form').addEventListener(
    'submit',
    guarded(saveSubscription, 'calendar-connection-message')
  );
  $('calendar-ics-cancel').addEventListener('click', () => {
    resetSubscriptionForm();
    message('', false, 'calendar-connection-message');
  });
  $('calendar-ics-show').addEventListener('click', () => {
    const visible = $('calendar-ics-url').type === 'password';
    $('calendar-ics-url').type = visible ? 'text' : 'password';
    $('calendar-ics-show').textContent = visible ? 'Hide' : 'Show';
    $('calendar-ics-show').setAttribute('aria-label', visible ? 'Hide ICS link' : 'Show ICS link');
    $('calendar-ics-show').setAttribute('aria-pressed', String(visible));
  });
  $('calendar-accounts-dialog').addEventListener('close', () => {
    resetSubscriptionForm();
    resetLocalCalendarForm();
  });
  $('calendar-connect').addEventListener(
    'click',
    guarded(() => connect(), 'calendar-connection-message')
  );
  $('calendar-save-settings').addEventListener(
    'click',
    guarded(async () => {
      await api('/settings', 'PUT', { client_id: $('calendar-client-id').value.trim() });
      await loadState();
      renderAccountSettings();
      message(
        'Configuration saved. You can connect your accounts.',
        false,
        'calendar-connection-message'
      );
    }, 'calendar-connection-message')
  );
  $('calendar-refresh').addEventListener(
    'click',
    guarded(() => refresh(true))
  );
  $('calendar-new').addEventListener('click', () => {
    delete $('calendar-event-form').dataset.transactionId;
    openEditor();
  });
  $('calendar-search').addEventListener('input', applyFilters);
  $('calendar-project-filter').addEventListener('change', () => {
    preferences.project = $('calendar-project-filter').value;
    persist();
    applyFilters();
  });
  $('calendar-weekends').checked = Boolean(preferences.weekends);
  $('calendar-weekends').addEventListener('change', () => {
    saveDisplay({ ...display, weekends: $('calendar-weekends').checked });
  });
  $('calendar-filters-toggle').addEventListener('click', () => {
    const toggle = $('calendar-filters-toggle');
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(open));
    $('calendar-filters').dataset.open = String(open);
  });
  $('calendar-event-form').addEventListener(
    'submit',
    guarded(submitMeeting, 'calendar-editor-message')
  );
  $('meeting-save-draft').addEventListener('click', guarded(saveDraft, 'calendar-editor-message'));
  $('meeting-availability').addEventListener(
    'click',
    guarded(checkAvailability, 'calendar-editor-message')
  );
  $('meeting-account').addEventListener('change', updateEditorCalendars);
  $('meeting-kind').addEventListener('change', updateEditorMode);
  $('meeting-link-document').addEventListener(
    'click',
    guarded(() => openDocuments('.', 'editor'), 'calendar-editor-message')
  );
  $('meeting-all-day').addEventListener('change', () => {
    if (!$('meeting-all-day').checked) return;
    const start = $('meeting-start').value;
    if (!start) return;
    $('meeting-start').value = `${start.slice(0, 10)}T00:00`;
    if ($('meeting-end').value.slice(0, 10) <= start.slice(0, 10)) {
      const end = new Date(`${start.slice(0, 10)}T12:00:00`);
      end.setDate(end.getDate() + 1);
      $('meeting-end').value = `${localDateInput(end).slice(0, 10)}T00:00`;
    } else $('meeting-end').value = `${$('meeting-end').value.slice(0, 10)}T00:00`;
  });
  $('meeting-calendar').addEventListener('change', updateTeams);
  $('meeting-recurrence').addEventListener('change', () => {
    $('meeting-repeat-end-wrap').hidden = !$('meeting-recurrence').value;
  });
  $('calendar-drafts-button').addEventListener('click', guarded(showDrafts));
  $('calendar-prev').addEventListener('click', () => calendar?.prev());
  $('calendar-next').addEventListener('click', () => calendar?.next());
  $('calendar-today').addEventListener('click', () => calendar?.today());
  document
    .querySelectorAll('[data-calendar-view]')
    .forEach((node) =>
      node.addEventListener('click', () => calendar?.changeView(node.dataset.calendarView))
    );
  function fitCalendar() {
    if (!calendar || disposed) return;
    const layout = document.querySelector('.qcal-layout');
    const viewport = window.visualViewport?.height || window.innerHeight;
    const available = Math.max(200, Math.floor(viewport - layout.getBoundingClientRect().top - 16));
    if (layout.style.height !== `${available}px`) layout.style.height = `${available}px`;
    const center = layout.querySelector('.qcal-center');
    const grid = $('calendar-grid');
    const footer = $('calendar-timezone').getBoundingClientRect().height;
    const height = Math.max(
      120,
      Math.floor(
        center.getBoundingClientRect().bottom -
          grid.getBoundingClientRect().top -
          center.scrollTop -
          footer -
          26
      )
    );
    const width = Math.floor(grid.getBoundingClientRect().width);
    if (calendar.getOption('height') !== height || width !== lastGridWidth) {
      lastGridWidth = width;
      calendar.setOption('height', height);
    }
  }
  function applyDisplay() {
    display = readDisplay();
    preferences.weekends = display.weekends;
    persist();
    $('calendar-weekends').checked = display.weekends;
    $('calendar-page').dataset.density = display.density;
    if (!calendar) return;
    calendar.batchRendering(() => {
      calendar.setOption('weekends', display.weekends);
      calendar.setOption('slotMinTime', `${String(display.startHour).padStart(2, '0')}:00:00`);
      calendar.setOption('slotMaxTime', `${String(display.endHour).padStart(2, '0')}:00:00`);
      calendar.setOption('slotMinHeight', display.density === 'compact' ? 18 : 28);
    });
    applyFilters();
    fitCalendar();
  }
  document.addEventListener(DISPLAY_CHANGE, applyDisplay);
  window.addEventListener('storage', (event) => {
    if (event.key === DISPLAY_KEY) applyDisplay();
  });
  async function start() {
    if (!window.FullCalendar?.Calendar)
      throw new Error(
        'Calendar resources could not be loaded. Reload QualiFile or check its installation.'
      );
    calendar = new window.FullCalendar.Calendar($('calendar-grid'), {
      initialView: preferences.view,
      initialDate: preferences.date,
      headerToolbar: false,
      height: 500,
      firstDay: 1,
      weekends: Boolean(preferences.weekends),
      nowIndicator: true,
      scrollTime: '08:00:00',
      slotMinTime: `${String(display.startHour).padStart(2, '0')}:00:00`,
      slotMaxTime: `${String(display.endHour).padStart(2, '0')}:00:00`,
      slotMinHeight: display.density === 'compact' ? 18 : 28,
      expandRows: true,
      selectable: true,
      selectMirror: true,
      dayMaxEvents: 4,
      eventTimeFormat: { hour: '2-digit', minute: '2-digit', hour12: false },
      slotHeaderFormat: { hour: '2-digit', minute: '2-digit', hour12: false },
      slotHeaderClass: 'qcal-slot-header',
      listItemEventClass: 'qcal-dot-meeting',
      blockEventClass: 'qcal-block-meeting',
      datesSet(info) {
        range = { start: info.start.toISOString(), end: info.end.toISOString() };
        preferences.view = info.view.type;
        preferences.date = calendar?.getDate()?.toISOString() || preferences.date;
        persist();
        miniDate = new Date(preferences.date);
        renderMini();
        $('calendar-period').textContent = ['timeGridWeek', 'listWeek'].includes(info.view.type)
          ? `${info.start.toLocaleDateString('en', { month: 'short', day: 'numeric' })} - ${new Date(info.end.getTime() - 1).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })}`
          : info.view.title;
        document.querySelectorAll('[data-calendar-view]').forEach((node) => {
          const active = node.dataset.calendarView === info.view.type;
          node.classList.toggle('active', active);
          node.setAttribute('aria-pressed', String(active));
        });
        void guarded(loadEvents)();
        requestAnimationFrame(fitCalendar);
      },
      eventClick: guarded(async (info) => {
        if (detailDirty && !(await confirm('Discard your unsaved local notes?', 'Discard changes')))
          return;
        detailDirty = false;
        selected = info.event.extendedProps.source;
        renderDetail();
      }),
      select(info) {
        if (appState.accounts.some(canWriteAccount)) {
          delete $('calendar-event-form').dataset.transactionId;
          openEditor(null, info);
        } else
          message(
            appState.accounts.length &&
              appState.accounts.every((account) => account.provider === 'ics')
              ? 'Add a local calendar to create meetings and tasks, or edit meetings in Outlook.'
              : 'Add a local calendar or enable changes for an Outlook account.'
          );
        calendar.unselect();
      },
      eventDrop: guarded(changeEvent),
      eventResize: guarded(changeEvent),
    });
    calendar.render();
    $('calendar-page').dataset.density = display.density;
    stopViewport = observeViewport($('calendar-page'), fitCalendar);
    await loadState();
    await loadEvents();
    await loadDrafts();
    try {
      projects = (await requestJson('/api/projects')).projects || [];
      setOptions(
        $('calendar-project-filter'),
        [['', 'All projects'], ...projects.map((p) => [p.id, p.name])],
        preferences.project || ''
      );
    } catch {
      /* Calendar works without project storage. */
    }
    pollTimer = setInterval(
      guarded(async () => {
        if (document.hidden || pollInFlight) return;
        pollInFlight = true;
        try {
          const wasRunning = appState.sync?.running;
          const previousSync = appState.sync?.last_sync;
          const previousRevision = appState.cache_revision;
          await loadState();
          if (
            wasRunning ||
            syncPending ||
            previousSync !== appState.sync?.last_sync ||
            previousRevision !== appState.cache_revision
          ) {
            syncPending = Boolean(appState.sync?.running);
            await loadEvents(true);
          }
          pollErrorMessage = '';
        } catch (error) {
          const text = error.message || 'Calendar updates are temporarily unavailable.';
          if (text !== pollErrorMessage) message(text, true);
          pollErrorMessage = text;
          $('calendar-sync-status').textContent = 'Calendar updates need attention';
        } finally {
          pollInFlight = false;
        }
      }),
      5000
    );
  }
  window.addEventListener(
    'pagehide',
    () => {
      disposed = true;
      stopViewport();
      clearSubscriptionLink();
      clearInterval(pollTimer);
      clearTimeout(jobTimer);
      clearTimeout(noticeTimer);
      calendar?.destroy();
    },
    { once: true }
  );
  void guarded(start)();
  document.addEventListener('qualifile:profile-change', () => {
    fetchGeneration += 1;
    stateGeneration += 1;
    eventBuffer.reset('changing-profile', '');
    events = [];
    selected = null;
    detailDirty = false;
    applyFilters();
    renderDetail();
    clearTimeout(jobTimer);
    clearInterval(pollTimer);
    window.location.reload();
  });
}
