const paths = {
  reload: 'M20 5V11H14M20 11A8 8 0 1 0 18 18',
  folder: 'M3 8V5a1 1 0 0 1 1-1h5l3 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8zm0 2h18',
  plus: 'M5 12h14M12 5v14',
  find: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  star: 'm12 2 3.1 6.4 7 1-5.1 5 1.2 7L12 18l-6.2 3.4 1.2-7-5.1-5 7-1z',
  note: 'M15 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10zm0 0v-6h6M7 8h10M7 12h5',
  task: 'M9 11l2 2 5-6M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z',
  overview: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  timeline: 'M4 3v17h18M8 6h6m-3 5h9m-12 5h8',
  board: 'M3 4h18v16H3zM9 4v16M15 4v16',
  day: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
  classic: 'M3 4h18v16H3zM3 9h18M3 14h18M10 4v16',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  open: 'M14 4h6v6m0-6L10 14M9 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  file: 'M14 3H5v18h14V8zM14 3v6h5M8 13h8m-8 4h5',
  down: 'm6 9 6 6 6-6',
  close: 'M6 6l12 12M6 18 18 6',
  flag: 'M5 21V4c6-5 9 5 15 0v10c-6 5-9-5-15 0',
  tick: 'M5 12l5 5L20 6',
  pin: 'm10 3 11 11-2 2-4-1-4 4-6-6 4-4-1-4zM8 16l-5 5',
  cal: 'M3 5h18v16H3zM3 10h18M7 3v4M17 3v4',
  edit: 'M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4',
  dots: 'M5 12h.2M12 12h.2M19 12h.2',
  panel: 'M3 4h18v16H3zM10 4v16m5-11-3 3 3 3',
  stack: 'm12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
};
/** Build elements from text nodes so project names and document paths never become markup. */
export function el(tag, css, ...children) {
  const elem = document.createElement(tag);
  if (css) elem.className = css;
  elem.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return elem;
}
export function icon(name, size = 17) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  const attrs = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': name === 'dots' ? 3.4 : 1.75,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  };
  for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v);
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}
export function button(action, css, ...children) {
  const b = el('button', css, ...children);
  b.type = 'button';
  b.dataset.pv = action;
  return b;
}
export function pressed(b, value) {
  b.setAttribute('aria-pressed', String(value));
  return b;
}
export function small(action, name, title, on) {
  const b = button(action, 'pv-icon', icon(name));
  b.title = title;
  b.setAttribute('aria-label', title);
  return on === undefined ? b : pressed(b, on);
}
export function tab(id, name, text, on, count) {
  return pressed(
    button(id, 'pv-tab', icon(name), text, count != null && el('span', 'pv-n', count)),
    on
  );
}
export function input(id, label) {
  const field = el('input');
  field.type = 'search';
  field.id = id;
  field.placeholder = label;
  field.setAttribute('aria-label', label);
  return el('label', 'pv-input', icon('find'), field);
}
export function select(id, title, items, active) {
  const field = el('select');
  field.id = id;
  field.setAttribute('aria-label', title);
  for (const [v, label] of items) field.add(new Option(label, v, false, v === active));
  return field;
}
const color = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : '#0d9488');
export function tinted(node, p) {
  node.style.setProperty('--folder', color(p.color));
  return node;
}
function when(value) {
  if (!value) return 'No date';
  const dt = new Date(
    typeof value === 'string' && value.length === 10 ? value + 'T12:00:00' : value
  );
  return Number.isNaN(dt.getTime())
    ? 'No date'
    : dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
export function dayKey(date = new Date(), offset = 0) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}
export const statuses = { none: 'To do', in_progress: 'In progress', closed: 'Done' };
export const statusLabels = { new: 'New', ongoing: 'Ongoing', completed: 'Completed' };
export const normalize = (v) =>
  String(v || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
export const empty = (s) => el('div', 'pv-blank', s);
export const heading = (k, name, a, t, other) =>
  el('div', 'pv-cardhead', el('h2', '', icon(k, 18), name), other, a && small(a, 'plus', t));
export const footer = (a, t) => button(a, 'pv-link', t, icon('arrow', 15));
function badge(p) {
  return tinted(el('span', 'pv-mini pv-trunc', icon('folder', 14), p.name), p);
}
export function taskRow(t, extra = false, board = false) {
  const done = t.status === 'closed',
    priority = t.priority === 'high';
  const end = (t.end_date || t.deadline || '').slice(0, 10),
    date = new Date(),
    today = dayKey(date);
  const deadline = end === today ? 'Today' : end === dayKey(date, 1) ? 'Tomorrow' : when(end);
  const check = button('finish', 'pv-check', done && icon('tick', 13));
  check.title = done ? 'Reopen task' : 'Mark as done';
  check.setAttribute('aria-label', check.title);
  const state = Object.hasOwn(statuses, t.status) ? t.status : 'none';
  const info = el(
    'div',
    'pv-info',
    !board && el('span', 'pv-state ' + state, el('i'), statuses[state]),
    priority && el('span', 'pv-critical', icon('flag', 13), 'High'),
    extra && badge(t.p),
    t.reminder_enabled && icon('cal', 13)
  );
  const row = el(
    'article',
    'pv-task',
    check,
    el('div', 'pv-taskbody', button('task', 'pv-title', t.title || t.text || 'Task'), info),
    el(
      'span',
      'pv-when' + (!done && end && end <= today ? (end === today ? ' today' : ' late') : ''),
      icon('cal', 14),
      deadline
    ),
    small('tMenu', 'dots', 'Task actions')
  );
  row.classList.toggle('pv-board-task', board);
  row.classList.toggle('pv-done', done);
  row.draggable = board;
  Object.assign(row.dataset, { pid: t.p.id, tid: t.id });
  return row;
}
export function noteRow(n, multi, pinned) {
  const [title, ...rest] = (n.text || '').trim().split('\n');
  const row = el(
    'article',
    'pv-note',
    el(
      'div',
      'pv-notetop',
      button('note', 'pv-title', title || 'Note'),
      small('pinN', 'pin', pinned ? 'Unpin note' : 'Pin note', pinned)
    ),
    rest.length ? el('p', '', rest.join(' ')) : null,
    el(
      'div',
      'pv-notefoot',
      multi ? badge(n.p) : when(n.updated_at),
      small('editN', 'edit', 'Edit note'),
      small('nMenu', 'dots', 'Note actions')
    )
  );
  row.classList.toggle('pinned', pinned);
  row.style.setProperty('--tint', color(n.color));
  Object.assign(row.dataset, { pid: n.p.id, nid: n.id });
  return row;
}
export function fileRow(f, extra = false, full = false) {
  const ext = f.type,
    abbr =
      new Map([
        ['docx', 'doc'],
        ['xlsx', 'xls'],
        ['pptx', 'ppt'],
      ]).get(ext) ||
      ext.slice(0, 3) ||
      'file';
  const folder =
    [extra && f.p.name, full && f.path.split('/').slice(0, -1).join('/')]
      .filter(Boolean)
      .join(' / ') || 'Root';
  const label = el('span', 'pv-trunc', f.name, (extra || full) && el('small', 'pv-trunc', folder));
  const kind = ['pdf', 'xlsx', 'png', 'jpg'].includes(ext) ? ' pv-' + ext : '';
  const b = button(
    'file',
    'pv-file',
    el('span', 'pv-ext' + kind, abbr),
    label,
    full && el('small', '', when(f.modified)),
    icon('open', 15)
  );
  b.title = f.path;
  Object.assign(b.dataset, { pid: f.p.id, path: f.path });
  return b;
}
export function sortedTasks(tasks) {
  return [...tasks].sort((a, b) =>
    (a.end_date || a.deadline || '9999').localeCompare(b.end_date || b.deadline || '9999')
  );
}
export function groupDay(tasks, date = new Date()) {
  const today = dayKey(date),
    next = dayKey(date, 7);
  const groups = { Overdue: [], 'Due today': [], 'Next 7 days': [], Later: [], 'No due date': [] };
  for (const task of tasks) {
    if (task.status === 'closed') continue;
    const date = (task.end_date || task.deadline || '').slice(0, 10);
    const key = !date
      ? 'No due date'
      : date < today
        ? 'Overdue'
        : date === today
          ? 'Due today'
          : date <= next
            ? 'Next 7 days'
            : 'Later';
    groups[key].push(task);
  }
  return Object.entries(groups).filter(([name, list]) => list.length || name === 'Due today');
}
export function across(tasks, board) {
  if (board) {
    const columns = el('div', 'pv-columns');
    for (const [state, label] of Object.entries(statuses)) {
      const list = tasks.filter((t) => (t.status || 'none') === state);
      const lane = el(
        'section',
        'pv-lane',
        el(
          'div',
          'pv-lanehead',
          el('span', 'pv-state ' + state, el('i'), label),
          el('span', 'pv-n', list.length)
        ),
        list.length ? list.map((t) => taskRow(t, true, true)) : empty('Drop a task here')
      );
      lane.dataset.lane = state;
      columns.append(lane);
    }
    return columns;
  }
  return el(
    'div',
    'pv-day',
    groupDay(tasks).map(([name, list]) =>
      el(
        'section',
        'pv-card',
        heading('cal', name, null, null, el('span', 'pv-n', list.length)),
        list.length ? list.map((t) => taskRow(t, true)) : empty('Nothing due today')
      )
    )
  );
}
export function overview(tasks, notes, multi, isPinned) {
  const open = sortedTasks(tasks.filter((t) => t.status !== 'closed')),
    done = tasks.length - open.length,
    pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  const progress = el('progress');
  progress.max = 100;
  progress.value = pct;
  progress.setAttribute('aria-label', 'Tasks completed');
  const taskPanel = el(
    'section',
    'pv-card pv-tasks',
    heading('task', 'Tasks', 'newTask', 'New task'),
    el(
      'div',
      'pv-progress',
      el('div', '', done + ' of ' + tasks.length + ' completed ', el('b', '', pct + '%')),
      progress
    ),
    open.length
      ? open.slice(0, 6).map((t) => taskRow(t, multi))
      : empty(tasks.length ? 'All tasks completed' : 'No tasks yet'),
    footer('tasks', 'View all tasks (' + open.length + ')')
  );
  const notePanel = el(
    'section',
    'pv-card',
    heading('note', 'Notes', 'newNote', 'New note'),
    notes.length
      ? notes.slice(0, 2).map((n) => noteRow(n, multi, isPinned(n)))
      : empty('No notes yet'),
    footer('notes', 'View all notes (' + notes.length + ')')
  );
  const docs = el('section', 'pv-card');
  docs.id = 'pv-recent';
  return el('div', 'pv-over', taskPanel, el('div', 'pv-side', notePanel, docs));
}
export function addCardDetail(node, record, project) {
  if (node.querySelector('.pv-excerpt')) return;
  const detail = el('div', 'pv-excerpt', record.text || '');
  if (node.dataset.entryType === 'note' || node.dataset.linkedNote) {
    const [label, ...rest] = (record.text || '').split('\n');
    node.querySelector('.projects-preview-card-title')?.before(el('div', 'pv-headline', label));
    detail.textContent = rest.join(' ');
  }
  node.querySelector('.projects-preview-card-header')?.after(detail);
  const parts = [
    project?.name,
    node.dataset.path === '.' ? 'Root' : node.dataset.path,
    record.updated_at && when(record.updated_at),
  ];
  node
    .querySelector('.projects-preview-card-meta')
    ?.append(el('span', 'pv-dateinfo', parts.filter(Boolean).join('  ·  ')));
}
