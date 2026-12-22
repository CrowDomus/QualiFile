export const DISPLAY_KEY = 'qualifile-calendar-display';
export const DISPLAY_CHANGE = 'qualifile:calendar-display';
export const DISPLAY_DEFAULTS = Object.freeze({
  startHour: 0,
  endHour: 24,
  density: 'normal',
  weekends: false,
  monthStyle: 'dots',
});

export function normalizeDisplay(value = {}) {
  const start = Number(value.startHour);
  const end = Number(value.endHour);
  const valid =
    Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end <= 24 && end > start;
  return {
    startHour: valid ? start : 0,
    endHour: valid ? end : 24,
    density: value.density === 'compact' ? 'compact' : 'normal',
    weekends: value.weekends === true,
    monthStyle: value.monthStyle === 'blocks' ? 'blocks' : 'dots',
  };
}

export function readDisplay(storage) {
  try {
    storage ||= globalThis.localStorage;
    const saved = storage.getItem(DISPLAY_KEY);
    if (saved) return normalizeDisplay(JSON.parse(saved));
    const legacy = JSON.parse(storage.getItem('qualifile-calendar-view') || '{}');
    return normalizeDisplay({ ...DISPLAY_DEFAULTS, weekends: legacy.weekends });
  } catch {
    return { ...DISPLAY_DEFAULTS };
  }
}

export function saveDisplay(value) {
  const normalized = normalizeDisplay(value);
  localStorage.setItem(DISPLAY_KEY, JSON.stringify(normalized));
  document.dispatchEvent(new CustomEvent(DISPLAY_CHANGE, { detail: normalized }));
  return normalized;
}

export function fillDisplayControls(root = document) {
  const value = readDisplay();
  for (const key of Object.keys(DISPLAY_DEFAULTS)) {
    const input = root.querySelector(`[data-calendar-setting="${key}"]`);
    if (!input) continue;
    if (input.type === 'checkbox') input.checked = value[key];
    else input.value = String(value[key]);
  }
}

export function collectDisplayControls(root = document) {
  const value = readDisplay();
  for (const key of Object.keys(DISPLAY_DEFAULTS)) {
    const input = root.querySelector(`[data-calendar-setting="${key}"]`);
    if (input) value[key] = input.type === 'checkbox' ? input.checked : input.value;
  }
  return value;
}
