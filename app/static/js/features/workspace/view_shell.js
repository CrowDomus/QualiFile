const icons = {
  panel: 'M3 4h18v16H3zM9 4v16m6-16v16',
  review: 'M3 4h18v16H3zM9 4v16M3 10h6M3 15h6',
  files: 'M3 4h18v16H3zM3 10h18M3 15h18M9 4v16',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  folder: 'M3 8V5a1 1 0 0 1 1-1h5l3 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8zm0 2h18',
  plusFolder:
    'M3 8V5a1 1 0 0 1 1-1h5l3 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8zm6 6h6m-3-3v6',
  plusFile: 'M14 3H5v18h14V8zM14 3v6h5M9 14h6m-3-3v6',
  star: 'm12 2 3.1 6.4 7 1-5.1 5 1.2 7L12 18l-6.2 3.4 1.2-7-5.1-5 7-1z',
  note: 'M15 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10zm0 0v-6h6M7 8h10M7 12h5',
  file: 'M14 3H5v18h14V8zM14 3v6h5M8 13h8m-8 4h5',
  down: 'm6 9 6 6 6-6',
  close: 'M6 6l12 12M6 18 18 6',
  edit: 'M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4',
  dots: 'M5 12h.2M12 12h.2M19 12h.2',
  capture: 'M3 8h3l2-4h8l2 4h3v12H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  imp: 'M3 14v6h18v-6M12 3v12m-5-5 5 5 5-5',
  trash: 'M3 6h18m-15 0 1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  list: 'M4 6h1m4 0h11m-16 6h1m4 0h11m-16 6h1m4 0h11',
  clock: 'M3 12a9 9 0 1 0 2-5L2 10m0-5v5h5m5-3v5l4 2',
  right: 'm9 6 6 6-6 6',
  left: 'm15 6-6 6 6 6',
  full: 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.4',
  tag: 'M3 3h9l9 9-9 9-9-9zm4 5h.2',
  up: 'm5 14 7-7 7 7',
  tick: 'M5 12l5 5L20 6',
  tune: 'M3 7h3m4 0h11M3 17h11m4 0h3m-11-10a2 2 0 1 1-4 0 2 2 0 1 1 4 0m8 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
};

const byId = (id) => document.getElementById(id);
export function element(tag, className = '', text = '') {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

export function icon(name, size = 16) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const attrs = {
    'aria-hidden': 'true',
    focusable: 'false',
    class: 'qx-svg',
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.75',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  };
  for (const [key, value] of Object.entries(attrs)) svg.setAttribute(key, value);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', icons[name]);
  svg.append(path);
  return svg;
}

export function button(command, name, title, text = '') {
  const el = element('button', 'qx-btn');
  el.type = 'button';
  el.dataset.qx = command;
  el.title = title;
  el.setAttribute('aria-label', title);
  if (name) el.append(icon(name));
  if (text) el.append(text);
  return el;
}

function part(tag, id, ...children) {
  const el = element(tag, 'qx');
  el.id = 'qx-' + id;
  el.append(...children);
  return el;
}

function section(id, name, expanded) {
  const area = part('details', id, element('summary', '', name), part('div', id + '-list'));
  area.open = expanded;
  return area;
}

export function createWorkspaceShell() {
  const toolbar = byId('toolbar-container');
  const nav = byId('toolbar-navigation');
  const root = byId('app');
  const tree = byId('tree-pane');
  const files = byId('list-pane');
  const preview = byId('preview-pane').querySelector('.pane-toolbar');
  const modes = part(
    'div',
    'modes',
    element('strong', '', 'Workspace'),
    button('browse', 'panel', 'Browse', 'Browse'),
    button('review', 'review', 'Review', 'Review'),
    button('files', 'files', 'Files', 'Files')
  );
  toolbar.prepend(modes);
  const project = byId('workspace-linked-project-wrap');
  const crumbs = part('div', 'crumb');
  const parents = part('div', 'parents');
  parents.classList.add('dropdown');
  const toggle = element('button', 'qx-btn', '…');
  toggle.type = 'button';
  toggle.title = 'Parent folders';
  toggle.setAttribute('aria-label', toggle.title);
  toggle.setAttribute('aria-expanded', 'false');
  toggle.dataset.bsToggle = 'dropdown';
  const menu = element('div', 'dropdown-menu');
  parents.append(toggle, menu);
  const path = part(
    'div',
    'path',
    parents,
    crumbs,
    button('pinFolder', 'star', 'Pin current folder')
  );
  // Measure the full trail in its own space. The actions never depend on folder names.
  function fitPath() {
    if (!path.clientWidth) return;
    path.classList.remove('qx-collapsed');
    const collapse = crumbs.childElementCount > 1 && crumbs.scrollWidth > crumbs.clientWidth;
    path.classList.toggle('qx-collapsed', collapse);
    if (!collapse) globalThis.bootstrap?.Dropdown.getInstance(toggle)?.hide();
  }
  new ResizeObserver(fitPath).observe(path);
  toggle.addEventListener('show.bs.dropdown', () => {
    menu.replaceChildren();
    for (const step of crumbs.querySelectorAll('button:not(:last-child)')) {
      const item = step.cloneNode(true);
      item.className = 'dropdown-item';
      menu.append(item);
    }
  });
  const actions = byId('toolbar-actions'),
    status = byId('status-pill');
  const selected = part('span', 'selected');
  const foot = part('div', 'foot', selected);
  const tools = part('div', 'commands');
  document.querySelector('.app-main>nav.navbar').append(tools);
  // Keep the original controls and event handlers in both layouts.
  const positions = new Map();
  const fullscreen = byId('preview-fullscreen'),
    clear = byId('preview-close');
  for (const node of [nav, actions, project, status, fullscreen, clear]) {
    const anchor = document.createComment('workspace layout');
    node.before(anchor);
    positions.set(node, anchor);
  }
  const pager = part(
    'div',
    'pager',
    button('previous', 'left', 'Previous file'),
    part('span', 'page'),
    button('next', 'right', 'Next file'),
    button('pinFile', 'star', 'Pin this file')
  );
  preview.insertBefore(pager, preview.lastElementChild);
  const ribbon = part('div', 'ribbon', path);
  tools.append(ribbon);
  root.after(foot);
  const types = part('div', 'types');
  for (const [kind, label] of Object.entries({
    all: 'All',
    images: 'Images',
    pdf: 'PDF',
    office: 'Office',
  })) {
    const filter = button('type', '', label, label);
    filter.dataset.kind = kind;
    types.append(filter);
  }
  const other = part('select', 'other');
  other.setAttribute('aria-label', 'More file types');
  for (const [key, name] of Object.entries({
    '': 'More',
    text: 'Text & code',
    folders: 'Folders',
    other: 'Other',
  }))
    other.append(new Option(name, key));
  types.append(other);
  files.querySelector('.pane-toolbar').after(types);
  const empty = part(
    'div',
    'empty',
    icon('search', 25),
    element('div', '', 'No items match this view'),
    button('clear', '', 'Clear filters', 'Clear filters')
  );
  types.after(empty);
  empty.hidden = true;
  const side = part(
    'div',
    'shortcuts',
    section('pin', 'Pinned', true),
    section('tag', 'Tags', true),
    section('recent', 'Recently opened', false)
  );
  byId('folder-tree').after(side);
  const create = button('new-folder', 'plusFolder', 'New folder');
  tree.querySelector('.pane-toolbar').append(create);
  const count = part('span', 'count');
  byId('list-pane-title').after(count);
  const facts = part('div', 'facts'),
    info = part('div', 'info');
  byId('preview-content').after(info, facts);
  info.hidden = true;
  facts.hidden = true;
  for (const [id, title] of [
    ['view-mode-grid', 'Grid'],
    ['view-mode-list', 'List'],
    ['list-actions-toggle', 'Actions'],
    ['preview-close', 'Clear preview'],
  ]) {
    const node = byId(id);
    node.title = title;
    node.setAttribute('aria-label', title);
  }
  const extraIcons = {
    'action-new-folder': 'plusFolder',
    'action-new-file': 'plusFile',
    'header-add-note-workspace': 'note',
    'action-rename': 'edit',
    'action-delete': 'trash',
    'action-import': 'imp',
    'action-capture': 'capture',
    'view-mode-grid': 'grid',
    'view-mode-list': 'list',
    'layout-toggle': 'panel',
    'preview-fullscreen': 'full',
    'preview-close': 'close',
    'preview-notes': 'note',
    'advanced-filter-toggle': 'tune',
  };
  const added = [];
  function decorate(node, key) {
    const image = icon(key);
    node.prepend(image);
    added.push(image);
  }
  for (const [id, key] of Object.entries(extraIcons)) decorate(byId(id), key);
  decorate(byId('pdf-tools-group').querySelector('.dropdown-toggle'), 'file');
  fullscreen.title = 'Fullscreen';
  const glass = part('span', 'glass', icon('search'));
  byId('filter-input').before(glass);
  function arrange(classic) {
    document.body.classList.toggle('qx-work', !classic);
    byId('workspace-view-style').disabled = classic;
    for (const node of [
      modes,
      tools,
      ribbon,
      foot,
      pager,
      types,
      side,
      create,
      count,
      glass,
      ...added,
    ]) {
      node.classList.toggle('d-none', classic);
    }
    if (classic) {
      for (const [node, mark] of positions) mark.after(node);
      info.hidden = true;
      empty.hidden = true;
      facts.hidden = true;
    } else {
      tools.append(actions);
      foot.append(status);
      path.prepend(nav);
      ribbon.append(project, path);
      pager.append(fullscreen, clear);
    }
  }
  return {
    crumbs,
    fitPath,
    selected,
    modes,
    pager,
    types,
    other,
    empty,
    count,
    facts,
    info,
    arrange,
  };
}
