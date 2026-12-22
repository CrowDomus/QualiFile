/** Add navigation and search to the existing settings form without changing its save flow. */
export function initSettingsNavigation() {
  const modal = document.getElementById('modal-settings');
  if (!modal || modal.querySelector('.qs-search svg')) return;
  const node = (s, root = modal) => root.querySelector(s),
    list = (s, root = modal) => Array.from(root.querySelectorAll(s));
  const paths = {
    general: 'M4 5h16M4 12h16M4 19h16M9 2v6m6 1v6m-6 1v6',
    profile: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
    workspace:
      'M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 9h18M10 9v12',
    tags: 'M3 3h9l9 9-9 9-9-9zM8 7a1 1 0 1 1-1 1 1 1 0 0 1 1-1',
    projects: 'M8 7V5q0-2 2-2h4q2 0 2 2v2M3 7h18v13H3zM3 12h18m-10 0v2h2v-2',
    calendar: 'M3 5h18v16H3zM3 10h18M8 3v4m8-4v4M7 14h2m4 0h2',
    sync: 'M3 11a9 9 0 0 1 15-6l3 3m0-5v5h-5m5 5a9 9 0 0 1-15 6l-3-3m0 5v-5h5',
    files: 'M3 4h7l3 3h8v13H3zM3 10h18',
    merge: 'M5 21v-4c0-6 7-4 7-10V3m-4 4 4-4 4 4M19 21v-4c0-4-4-4-5-6',
    capture: 'M3 7h4l2-3h6l2 3h4v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
    utilities: 'M21 5a6 6 0 0 1-7 8L6 21q-4 0-3-4l8-8a6 6 0 0 1 8-6l-4 4 2 2z',
    about: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v6m0-10v.5',
    search: 'M18 10A8 8 0 1 1 2 10a8 8 0 0 1 16 0m-2 6 6 6',
    clear: 'M6 6l12 12M6 18 18 6',
    expanded: 'M3 4h18v16H3zM3 10h18M10 10v10M6 7h1m3 0h1m3 0h1',
    compact: 'M3 4h18v16H3zM3 7h18M7 7v13',
  };
  function icon(key, size = 17) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const path = document.createElementNS(ns, 'path');
    svg.classList.add('qs-ui', 'qs-icon');
    for (const [name, value] of Object.entries({
      'aria-hidden': 'true',
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.75',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }))
      svg.setAttribute(name, String(value));
    path.setAttribute('d', paths[key]);
    svg.append(path);
    return svg;
  }
  function heading(tag, style, value) {
    const element = document.createElement(tag);
    element.classList.add('qs-ui', style);
    element.textContent = value;
    return element;
  }
  const groups = {
    general: 'Personal',
    workspace: 'Workspace & planning',
    files: 'File tools',
    utilities: 'System',
  };
  const nav = node('.settings-nav'),
    buttons = list('[data-settings-nav]'),
    panes = list('[data-settings-pane]');
  const title = (el) => el?.textContent?.trim().replace(/\s+/g, ' ') || '';
  const names = {};
  for (const btn of buttons) {
    const k = btn.dataset.settingsNav;
    names[k] = title(btn);
    if (groups[k]) btn.before(heading('div', 'qs-group', groups[k]));
    btn.prepend(icon(k));
  }
  node('#modal-settings-label').prepend(icon('general', 20));
  node('.qs-search').prepend(icon('search'));
  node('.qs-clear').prepend(icon('clear', 16));
  for (const b of list('.theme-button')) {
    const sample = document.createElement('span');
    sample.classList.add('qs-ui', 'qs-thumb');
    sample.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 4; i++) sample.append(document.createElement('i'));
    b.prepend(sample);
  }
  for (const k of ['expanded', 'compact']) node('[for="design-mode-' + k + '"]')?.prepend(icon(k));
  const projGroups = {
    'settings-projects-nested': 'Project structure',
    'settings-projects-timeline-open-on-click': 'Tasks and notes',
    'settings-projects-project-color-style': 'Color and connections',
  };
  for (const [id, t] of Object.entries(projGroups)) {
    node('#' + id)
      ?.closest('.form-check,.row')
      ?.before(heading('h3', 'qs-heading', t));
  }
  const box = node('.qs-search'),
    field = node('input', box),
    hits = node('#qs-hits');
  const normalize = (v) =>
    v
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  const items = [];
  for (const pane of panes) {
    const k = pane.dataset.settingsPane,
      name = names[k];
    const add = (target, label, keywords) => {
      if (!label || items.some((item) => item.k === k && item.label === label)) return;
      items.push({ target, k, label, words: normalize([name, label, keywords].join(' ')), name });
    };
    add(node('h2', pane), name, title(node('header p', pane)));
    for (const el of list('h3:not(.qs-ui),button,input,select,textarea', pane)) {
      const label =
        title(el.labels?.[0]) ||
        el.getAttribute('aria-label') ||
        el.getAttribute('title') ||
        el.placeholder ||
        title(el);
      const nearby = el.closest('.form-check') || el.parentElement;
      add(
        el,
        label,
        [
          el.id.replaceAll('-', ' '),
          el.tagName === 'SELECT' ? title(el) : '',
          title(node('.form-text', nearby)),
          title(el.nextElementSibling?.matches('p') ? el.nextElementSibling : null),
        ].join(' ')
      );
    }
  }
  let found = [],
    pos = 0,
    timer;

  function close(reset = false) {
    hits.hidden = true;
    field.setAttribute('aria-expanded', 'false');
    field.removeAttribute('aria-activedescendant');
    if (reset) field.value = '';
  }
  function mark() {
    const rows = list('[role=option]', hits);
    rows.forEach((b, i) => b.setAttribute('aria-selected', String(i === pos)));
    if (rows[pos]) {
      field.setAttribute('aria-activedescendant', rows[pos].id);
      rows[pos].scrollIntoView({ block: 'nearest' });
    } else field.removeAttribute('aria-activedescendant');
  }
  function show() {
    const query = normalize(field.value);
    if (!query) {
      found = [];
      close();
      return;
    }
    const rank = (it) =>
      normalize(it.label) === query
        ? 0
        : normalize(it.label).includes(query)
          ? 1
          : normalize(it.name) === query
            ? 2
            : 3;
    const terms = query.split(/\s+/);
    found = items
      .filter((it) => terms.every((word) => it.words.includes(word)))
      .sort((a, b) => rank(a) - rank(b));
    hits.replaceChildren();
    pos = 0;
    for (const [i, it] of found.entries()) {
      const row = document.createElement('button');
      row.type = 'button';
      row.tabIndex = -1;
      row.id = 'qs-hit-' + i;
      row.setAttribute('role', 'option');
      row.append(icon(it.k), document.createElement('span'), document.createElement('small'));
      row.querySelector('span').textContent = it.label;
      row.querySelector('small').textContent = it.name === it.label ? 'Section' : it.name;
      row.addEventListener('click', () => jump(it));
      hits.append(row);
    }
    if (!found.length) hits.textContent = 'No matching settings';
    hits.hidden = false;
    field.setAttribute('aria-expanded', 'true');
    mark();
  }
  function jump(it) {
    if (!it) return;
    close(true);
    node('[data-settings-nav="' + it.k + '"]').click();

    let el = it.target;
    if (!el) return;
    if (el.classList.contains('btn-check')) el = el.labels[0] || el;
    if (!el.getClientRects().length)
      el = it.k === 'capture' ? node('#settings-greenshot-enabled') : node('.is-active header');
    if (!el) return;
    const target = el.closest('.form-check,.input-group') || el;
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    el.focus({ preventScroll: true });
    node('.qs-match')?.classList.remove('qs-match');
    clearTimeout(timer);
    target.classList.add('qs-match');
    timer = setTimeout(() => target.classList.remove('qs-match'), 2800);
  }
  field.addEventListener('input', show);
  field.addEventListener('focus', show);
  node('.qs-clear').addEventListener('click', () => {
    close(true);
    field.focus();
  });
  box.addEventListener('focusout', (e) => {
    if (!box.contains(e.relatedTarget)) close();
  });
  modal.addEventListener('pointerdown', (e) => {
    if (!box.contains(e.target)) close();
  });
  let opening = false;
  let focusOnOpen = false;
  modal.addEventListener('show.bs.modal', () => {
    opening = true;
  });
  modal.addEventListener('shown.bs.modal', () => {
    opening = false;
    if (focusOnOpen) field.focus();
    focusOnOpen = false;
  });
  modal.addEventListener('hidden.bs.modal', () => {
    opening = focusOnOpen = false;
    close(true);
  });
  document.addEventListener(
    'keydown',
    (e) => {
      if (!opening && (!modal.classList.contains('show') || !modal.getClientRects().length)) return;
      if (e.target.closest?.('.modal') && !modal.contains(e.target)) return;
      if (e.ctrlKey && (e.key === '/' || e.code === 'Slash') && !field.disabled) {
        e.preventDefault();
        e.stopImmediatePropagation();
        focusOnOpen = opening;
        field.focus();
        field.select();
        return;
      }
      if (e.target !== field || hits.hidden) return;
      if (!['Escape', 'ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (e.key === 'Escape') close(true);
      else if (e.key === 'Enter') jump(found[pos]);
      else if (found.length) {
        pos = (pos + found.length + (e.key === 'ArrowDown' ? 1 : -1)) % found.length;
        mark();
      }
    },
    true
  );
  function revealActive() {
    if (!modal.classList.contains('show')) return;
    const current = buttons.find((btn) => btn.classList.contains('active'));
    if (current) current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  nav.addEventListener('click', () => requestAnimationFrame(revealActive));
  modal.addEventListener('shown.bs.modal', revealActive);
}
