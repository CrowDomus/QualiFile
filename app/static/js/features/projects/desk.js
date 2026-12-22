import { requestJson } from '../../shared/api.js';
import { showToast } from '../../shared/ui.js';
import { updateProjectEntry } from './entries.js';
import {
  across,
  addCardDetail,
  button,
  el,
  empty,
  fileRow,
  footer,
  heading,
  icon,
  input,
  normalize,
  overview,
  pressed,
  select,
  small,
  sortedTasks,
  statuses,
  statusLabels,
  tab,
  tinted,
} from './desk_views.js';

const byId = (id) => document.getElementById(id);
const viewKey = 'qualifile.projects.desk.v1';
const toggle = (arr, id) => (arr.includes(id) ? arr.filter((k) => k !== id) : [id, ...arr]);
const isIds = (v) => Array.isArray(v) && v.every((item) => typeof item === 'string');
function readPrefs() {
  try {
    return JSON.parse(localStorage.getItem(viewKey)) || {};
  } catch {
    return {};
  }
}
function savePrefs(prefs) {
  try {
    localStorage.setItem(viewKey, JSON.stringify(prefs));
  } catch {
    showToast('View preferences could not be saved in this browser.', true);
  }
}

/** Navigation for the project dashboard. All writes and dialogs use the classic project actions. */
export function createProjectDesk(api) {
  const body = document.body,
    previewList = byId('projects-preview-list');
  const prefs = readPrefs(),
    params = new URLSearchParams(location.search);
  const requested = params.get('project'),
    taskId = params.get('task');
  let ids = isIds(prefs.ids) ? prefs.ids : [],
    mode = ['day', 'board', 'classic'].includes(prefs.mode) ? prefs.mode : 'project';
  let tabName = ['tasks', 'notes', 'timeline', 'docs'].includes(prefs.tab) ? prefs.tab : 'overview';
  let closeRail = !!prefs.fold,
    scope = typeof prefs.scope === 'string' ? prefs.scope : 'all';
  let pins = isIds(prefs.pins) ? prefs.pins : [],
    starNotes = isIds(prefs.starNotes) ? prefs.starNotes : [];
  const grid = { tasks: !!prefs.taskCards, notes: prefs.noteCards !== false };
  let query = '',
    docQuery = '',
    tag = '',
    openOnly = false,
    drag = null,
    loaded = false;
  const compact = window.matchMedia('(max-width: 1150px)');
  const active = () => mode !== 'classic';
  const isNative = () =>
    mode === 'project' && current() && ['tasks', 'notes', 'timeline'].includes(tabName);
  const projects = () => api.projects();
  const all = () => projects().filter((p) => !p.archived || api.showArchived());
  const selected = () => ids.map((id) => api.byId(id)).filter(Boolean);
  const current = () => api.byId(ids[0]);
  const entries = (p) => api.entries(p.id) || { tasks: [], notes: [] };
  const collect = (arr, k) => arr.flatMap((p) => entries(p)[k].map((row) => ({ ...row, p })));
  const scoped = () => projects().filter((p) => !p.archived && (scope === 'all' || p.id === scope));
  const isPinned = (n) => starNotes.includes(n.id);
  const fail = (err) => showToast(err?.message || 'Unable to update project.', true);
  const strip = el('div', 'pv');
  strip.id = 'pv-strip';
  const rail = el('aside', 'pv');
  rail.id = 'pv-rail';
  rail.setAttribute('aria-label', 'My projects');
  const head = el('div', 'pv');
  head.id = 'pv-head';
  const dash = el('div', 'pv');
  dash.id = 'pv-content';
  const projectsList = el('div');
  projectsList.id = 'pv-projects';
  const archiveButton = button('archive', '', 'Archived'),
    allButton = button('all', '', 'Select all');
  rail.append(
    el('div', 'pv-blocktop', el('strong', '', 'My projects'), small('newP', 'plus', 'New project')),
    input('pv-filter', 'Find a project'),
    projectsList,
    el('div', 'pv-foot', archiveButton, allButton)
  );
  document.querySelector('.projects-toolbar').before(strip);
  document.querySelector('main').prepend(rail, head, dash);
  const nativeTools = el('div', 'pv');
  nativeTools.id = 'pv-tools';
  const cards = button('cards', 'pv-button', icon('overview', 15), 'Cards');
  cards.id = 'pv-cards';
  nativeTools.append(input('pv-search', 'Search tasks and notes'), cards);
  byId('projects-preview-filters-toggle').before(nativeTools);
  const search = byId('pv-search'),
    missing = empty('No matching entries');
  missing.hidden = true;
  previewList.before(missing);
  const keywords = { tasks: '', notes: '' };
  const loadingErrors = new Set();
  let docsKey = '',
    docController = null,
    docStatus = '',
    files = [],
    limit = 150,
    drawTimer = 0;
  function commit() {
    savePrefs({
      mode,
      tab: tabName,
      ids,
      scope,
      fold: closeRail,
      pins,
      starNotes,
      taskCards: grid.tasks,
      noteCards: grid.notes,
    });
  }
  function validate() {
    const visible = all(),
      known = new Set(visible.map((p) => p.id));
    ids = ids.filter((id) => known.has(id));
    if (!ids.length && visible.length) ids = [visible[0].id];
    if (scope !== 'all' && !projects().some((p) => p.id === scope && !p.archived)) scope = 'all';
  }
  function drawRail() {
    const list = all().filter((p) =>
      normalize(p.name + ' ' + (p.root_path || '')).includes(normalize(query))
    );
    const build = (name, arr) => {
      if (!arr.length) return [];
      return [
        el('div', 'pv-label', name),
        ...arr.map((p) => {
          const count = entries(p).tasks.filter((t) => t.status !== 'closed').length;
          const choice = pressed(
            button(
              'choose',
              'pv-choice',
              tinted(el('span', 'pv-folder', icon('folder', 16)), p),
              el('span', 'pv-trunc', p.name),
              el('span', 'pv-total', count || '')
            ),
            ids.includes(p.id)
          );
          choice.dataset.pid = p.id;
          choice.title = p.name + ' · Ctrl + click to select several';
          return choice;
        }),
      ];
    };
    projectsList.replaceChildren(
      ...build(
        'Pinned',
        list.filter((p) => pins.includes(p.id) && !p.archived)
      ),
      ...build(
        pins.length ? 'Other projects' : 'Projects',
        list.filter((p) => !pins.includes(p.id) && !p.archived)
      ),
      ...build(
        'Archived',
        list.filter((p) => p.archived)
      )
    );
    if (!list.length) projectsList.append(empty(query ? 'No matches' : 'No projects yet'));
    pressed(archiveButton, api.showArchived());
    allButton.textContent = ids.length > 1 ? 'Select one' : 'Select all';
  }
  function drawStrip() {
    strip.replaceChildren(
      el('span', 'pv-route', 'Projects'),
      tab('project', 'folder', 'By project', mode === 'project'),
      tab('day', 'day', 'My day', mode === 'day'),
      tab('board', 'board', 'Board', mode === 'board'),
      tab('classic', 'classic', 'Classic', !active())
    );
  }
  function drawHead() {
    const p = current(),
      ps = selected(),
      multi = ps.length > 1,
      byProject = mode === 'project';
    const buttons = el(
      'div',
      'pv-controls',
      byProject &&
        !multi &&
        p?.root_path &&
        button('open', 'pv-button pv-work', icon('open', 16), 'Workspace'),
      byProject && !multi && p && small('pMenu', 'dots', 'Project actions'),
      button('new', 'pv-button pv-new', icon('plus', 18), 'New', icon('down', 14))
    );
    const title =
      mode === 'day'
        ? 'My day'
        : mode === 'board'
          ? 'Task board'
          : multi
            ? ps.length + ' projects'
            : p?.name || 'My projects';
    const status = !p
      ? ''
      : multi
        ? 'Combined view'
        : p.archived
          ? 'Archived'
          : statusLabels[p.status] || p.status;
    const caption = el('div', 'pv-sub');
    if (mode === 'day')
      caption.textContent = new Date().toLocaleDateString('en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      });
    else if (mode === 'board') caption.textContent = 'Drag a task to change its status';
    else if (p) {
      caption.append(el('span', 'pv-badge', el('i'), status));
      if (multi) caption.append(button('single', 'pv-path', 'Clear selection'));
      else if (p.root_path)
        caption.append(button('open', 'pv-path pv-trunc', icon('folder', 14), p.root_path));
    }
    const titleText = el('h1', 'pv-trunc', title);
    titleText.title = title;
    const heading = el(
      'div',
      'pv-heading',
      byProject && small('rail', 'panel', 'Toggle project list'),
      titleText,
      byProject &&
        !multi &&
        p &&
        small(
          'pin',
          'star',
          pins.includes(p.id) ? 'Unpin project' : 'Pin project',
          pins.includes(p.id)
        )
    );
    head.replaceChildren(
      el('div', 'pv-hero', el('div', 'pv-hero-text', heading, caption), buttons)
    );
    if (byProject && p) {
      const tabs = el(
        'div',
        'pv-tabs',
        tab('overview', 'overview', 'Overview', tabName === 'overview'),
        tab(
          'tasks',
          'task',
          'Tasks',
          tabName === 'tasks',
          collect(ps, 'tasks').filter((t) => t.status !== 'closed').length
        ),
        tab('notes', 'note', 'Notes', tabName === 'notes', collect(ps, 'notes').length),
        tab(
          'docs',
          'folder',
          'Documents',
          tabName === 'docs',
          docsKey === selectionKey() ? files.length : null
        ),
        tab('timeline', 'timeline', 'Timeline', tabName === 'timeline')
      );
      head.append(tabs);
    } else if (!byProject) {
      const options = [
        ['all', 'All active projects'],
        ...projects()
          .filter((p) => !p.archived)
          .map((p) => [p.id, p.name]),
      ];
      head.append(
        el(
          'div',
          'pv-options',
          select('pv-scope', 'Filter by project', options, scope),
          pressed(button('priority', 'pv-button', icon('flag', 15), 'High priority'), openOnly)
        )
      );
    }
  }
  function nativeList() {
    const activeList = isNative() && tabName !== 'timeline';
    const isNotes = tabName === 'notes',
      asCards = activeList && grid[tabName];
    body.classList.toggle('pv-cards', !!asCards);
    body.classList.toggle('pv-reading', !!(activeList && isNotes));
    search.placeholder = isNotes ? 'Search notes or filenames' : 'Search tasks';
    search.value = activeList ? keywords[tabName] : '';
    pressed(cards, !!asCards);
    const term = normalize(search.value.trim());
    let hits = 0;
    for (const node of previewList.querySelectorAll('.projects-preview-card')) {
      const record = node.pvRecord || {},
        project = api.byId(node.dataset.projectId);
      const full = [
        record.title,
        record.text,
        node.dataset.path,
        project?.name,
        record.priority,
      ].join(' ');
      const hit = normalize(full).includes(term);
      if (hit) hits++;
      node.classList.toggle('pv-skip', !hit);
      if (asCards) addCardDetail(node, record, ids.length > 1 ? project : null);
    }
    missing.hidden = !activeList || !term || hits > 0;
  }
  new MutationObserver(nativeList).observe(previewList, { childList: true });
  search.oninput = () => {
    keywords[tabName] = search.value;
    nativeList();
  };
  cards.onclick = () => {
    grid[tabName] = !grid[tabName];
    commit();
    nativeList();
  };
  function layout() {
    body.classList.toggle('pv-on', active());
    body.classList.toggle('pv-classic', !active());
    body.classList.toggle('pv-index', mode === 'project');
    body.classList.toggle('pv-fold', closeRail);
    body.classList.toggle('pv-native', !!isNative());
    body.classList.toggle('pv-time', !!isNative() && tabName === 'timeline');
    nativeList();
  }
  function selectionKey() {
    return JSON.stringify(selected().map((p) => [p.id, p.root_path]));
  }
  function drawFiles() {
    const rows = byId('pv-filerows'),
      recent = byId('pv-recent');
    if (recent) {
      recent.replaceChildren(
        heading(
          'folder',
          'Recent documents',
          null,
          null,
          small('reloadDocs', 'reload', 'Refresh documents')
        ),
        ...files.slice(0, 3).map((f) => fileRow(f, ids.length > 1))
      );
      if (docStatus || !files.length) recent.append(empty(docStatus || 'No documents available'));
      if (files.length) recent.append(footer('docs', 'View all documents (' + files.length + ')'));
    }
    if (!rows) return;
    const families = [...new Set(files.map((f) => f.type))].filter(Boolean).sort();
    if (!families.includes(tag)) tag = '';
    const options = [['', 'All file types'], ...families.map((f) => [f, f.toUpperCase()])];
    byId('pv-types').replaceWith(select('pv-types', 'File type', options, tag));
    const term = normalize(docQuery);
    const matches = files.filter(
      (f) => (!tag || f.type === tag) && normalize(f.path).includes(term)
    );
    rows.replaceChildren(...matches.slice(0, limit).map((f) => fileRow(f, ids.length > 1, true)));
    if (docStatus || !matches.length)
      rows.append(
        empty(
          docStatus ||
            (current()?.root_path || ids.length > 1
              ? 'No matching documents'
              : 'This project has no linked folder.')
        )
      );
    if (matches.length > limit)
      rows.append(footer('moreDocs', 'Show more (' + (matches.length - limit) + ')'));
  }
  function renderDocuments() {
    const field = input('pv-docquery', 'Find a file or folder');
    field.querySelector('input').value = docQuery;
    const bar = el(
      'div',
      'pv-docbar',
      field,
      select('pv-types', 'File type', [], ''),
      small('reloadDocs', 'reload', 'Refresh documents')
    );
    const rows = el('div');
    rows.id = 'pv-filerows';
    return el('section', 'pv-card pv-docs', bar, rows);
  }
  async function loadDocuments() {
    const key = selectionKey();
    if (key === docsKey) return;
    docsKey = key;
    docController?.abort();
    docController = new AbortController();
    const signal = docController.signal;
    files = [];
    limit = 150;
    const linked = selected().filter((p) => p.root_path);
    if (!linked.length) {
      docStatus = '';
      return;
    }
    docStatus = 'Loading documents…';
    let skipped = 0;
    for (const project of linked) {
      if (signal.aborted) return;
      try {
        const { results } = await requestJson(
          '/api/projects/' + encodeURIComponent(project.id) + '/browse?documents=1',
          { signal, onProgress: () => {} }
        );
        if (signal.aborted) return;
        for (const batch of results) {
          skipped += batch.skipped || 0;
          for (const f of batch.files) {
            const name = f.path.split('/').pop();
            files.push({
              ...f,
              p: project,
              name,
              type: name.includes('.') ? name.split('.').pop().toLowerCase() : '',
            });
          }
        }
      } catch (err) {
        if (signal.aborted) return;
        skipped++;
      }
    }
    files.sort((a, b) => b.modified - a.modified);
    docStatus = skipped ? 'Some folders could not be read.' : '';
    if (mode === 'project') {
      drawFiles();
      drawHead();
    }
  }
  function draw() {
    layout();
    drawStrip();
    if (!active()) return;
    if (mode === 'project') drawRail();
    drawHead();
    if (isNative()) {
      dash.replaceChildren();
      return;
    }
    const ps = mode === 'project' ? selected() : scoped();
    const tasks = collect(ps, 'tasks');
    const notes = collect(ps, 'notes').sort(
      (a, b) =>
        Number(isPinned(b)) - Number(isPinned(a)) ||
        String(b.updated_at || '').localeCompare(String(a.updated_at || ''))
    );
    const pending = ps.some((p) => !api.entries(p.id) && !loadingErrors.has(p.id));
    const failed = ps.some((p) => loadingErrors.has(p.id));
    if (mode === 'project' && current()) void loadDocuments();
    const content =
      mode !== 'project'
        ? across(
            sortedTasks(tasks.filter((t) => !openOnly || t.priority === 'high')),
            mode === 'board'
          )
        : !current()
          ? el(
              'section',
              'pv-card pv-empty',
              el('h2', '', 'No projects yet'),
              button('newP', 'pv-button pv-new', icon('plus'), 'New project')
            )
          : tabName === 'docs'
            ? renderDocuments()
            : overview(tasks, notes, ps.length > 1, isPinned);
    dash.replaceChildren(content);
    if (failed) dash.prepend(button('retry', 'pv-button', 'Some entries are unavailable. Retry'));
    else if (pending && tabName !== 'docs')
      dash.prepend(el('div', 'pv-loading', 'Loading entries…'));
    drawFiles();
  }
  function refresh() {
    if (drawTimer) return;
    drawTimer = requestAnimationFrame(() => {
      drawTimer = 0;
      if (!active()) return;
      if (isNative() || (mode === 'project' && tabName === 'docs')) {
        drawHead();
        drawRail();
        return;
      }
      draw();
    });
  }
  function enter(next, tab = tabName) {
    api.hideMenu();
    body.classList.remove('pv-drawer');
    if (!active() && next !== 'classic') {
      const sel = api.selection();
      if (sel.length) ids = sel;
    }
    mode = next;
    tabName = tab;
    validate();
    commit();
    draw();
    api.select(ids, active());
    if (active()) void populate();
    dash.scrollTop = 0;
    window.dispatchEvent(new Event('resize'));
  }
  let population = 0;
  async function populate() {
    const token = ++population;
    const queue = [...new Set([...ids, ...all().map((p) => p.id)])].filter(
      (id) => !api.entries(id) && !loadingErrors.has(id)
    );
    async function worker() {
      while (queue.length && token === population) {
        const id = queue.shift();
        await api.loadEntries([id]);
        if (!api.entries(id)) loadingErrors.add(id);
      }
    }
    await Promise.all(Array.from({ length: Math.min(queue.length, 4) }, worker));
    if (token === population && queue.length === 0) refresh();
  }
  function context(e, items) {
    api.hideMenu();
    api.renderMenu(items);
    const b = e.target.closest('button')?.getBoundingClientRect();
    const popup = e.type !== 'contextmenu' && b;
    api.positionMenu(popup ? b.left : e.clientX, popup ? b.bottom + 4 : e.clientY);
  }
  function create(p, type) {
    if (!p) return api.edit(null);
    if (api.inline()) {
      ids = [p.id];
      enter('project', type === 'task' ? 'tasks' : 'notes');
    }
    api.create(p, type);
  }
  function add(e, type) {
    const ps = mode === 'project' ? selected() : scoped();
    if (ps.length <= 1) return create(ps[0], type);
    context(
      e,
      ps.map((p) => ({ label: p.name, action: () => create(p, type) }))
    );
  }
  function projectMenu(e, p) {
    const items = api.projectMenu(p).map((item) => {
      if (item.label === 'Manage Tasks / Notes')
        return {
          ...item,
          action: () => {
            ids = [p.id];
            enter('project', 'tasks');
          },
        };
      if (item.label === 'Add Task' || item.label === 'Add Note')
        return { ...item, action: () => create(p, item.label === 'Add Task' ? 'task' : 'note') };
      return item;
    });
    context(e, items);
  }
  function entryMenu(e, p, item, kind) {
    const items = kind === 'task' ? api.taskMenu(p.id, item) : api.noteMenu(p.id, item);
    for (const row of items) {
      if (row.label?.startsWith('Filter by')) {
        const action = row.action;
        row.action = () => {
          ids = [p.id];
          enter('project', kind + 's');
          api.showFilters();
          action();
        };
      }
    }
    if (kind === 'task' && mode === 'board')
      items.push(
        'divider',
        ...Object.entries(statuses)
          .filter(([k]) => k !== item.status)
          .map(([k, t]) => ({ label: 'Move to ' + t, action: () => move(p, item, k) }))
      );
    context(e, items);
  }
  async function move(p, t, status) {
    if (!t || t.status === status || !Object.hasOwn(statuses, status)) return;
    try {
      await updateProjectEntry(p.id, t.id, { status, type: 'task' });
      await api.reload([p.id], true);
      refresh();
    } catch (err) {
      fail(err);
    }
  }
  function identify(node) {
    const card = node.closest('[data-pid]')?.dataset || {},
      p = api.byId(card.pid) || current();
    const item =
      p &&
      (card.tid
        ? entries(p).tasks.find((t) => t.id === card.tid)
        : entries(p).notes.find((n) => n.id === card.nid));
    return { card, p, item };
  }
  function action(e) {
    const b = e.target.closest('[data-pv]');
    if (!b) return;
    const a = b.dataset.pv,
      { card, p, item } = identify(b);
    if ((card.tid || card.nid) && !item) return;
    if (['tasks', 'notes', 'docs', 'timeline', 'overview'].includes(a)) return enter('project', a);
    if (['project', 'classic', 'day', 'board'].includes(a)) return enter(a);
    switch (a) {
      case 'choose':
        docQuery = '';
        tag = '';
        if (e.ctrlKey || e.metaKey) {
          ids = toggle(ids, p.id);
          if (!ids.length) ids = [p.id];
        } else ids = [p.id];
        enter('project', tabName);
        break;
      case 'rail':
        if (compact.matches) body.classList.toggle('pv-drawer');
        else {
          closeRail = !closeRail;
          commit();
          layout();
          window.dispatchEvent(new Event('resize'));
        }
        break;
      case 'archive':
        api.setArchived(!api.showArchived());
        enter('project');
        break;
      case 'single':
      case 'all':
        ids = ids.length > 1 || a === 'single' ? [ids[0]] : all().map((p) => p.id);
        enter('project');
        break;
      case 'pin':
        pins = toggle(pins, p.id);
        commit();
        draw();
        break;
      case 'pinN':
        starNotes = toggle(starNotes, item.id);
        commit();
        draw();
        break;
      case 'open':
        api.open(p);
        break;
      case 'file':
        api.reveal(p.id, { path: b.dataset.path, is_dir: false });
        break;
      case 'task':
        api.showTask(item, p.id);
        break;
      case 'note':
        api.showNote(item, p);
        break;
      case 'editN':
        api.editEntry(p.id, item, 'note');
        break;
      case 'finish':
        move(p, item, item.status === 'closed' ? 'in_progress' : 'closed');
        break;
      case 'pMenu':
        projectMenu(e, p);
        break;
      case 'tMenu':
      case 'nMenu':
        entryMenu(e, p, item, a === 'tMenu' ? 'task' : 'note');
        break;
      case 'priority':
        openOnly = !openOnly;
        draw();
        break;
      case 'newP':
        api.edit(null);
        break;
      case 'newTask':
      case 'newNote':
        add(e, a === 'newTask' ? 'task' : 'note');
        break;
      case 'new':
        context(e, [
          ...(p
            ? [
                { label: 'New task', action: () => add(e, 'task') },
                { label: 'New note', action: () => add(e, 'note') },
                'divider',
              ]
            : []),
          { label: 'New project', action: () => api.edit(null) },
        ]);
        break;
      case 'moreDocs':
        limit += 150;
        drawFiles();
        break;
      case 'reloadDocs':
        docsKey = '';
        void loadDocuments();
        drawFiles();
        break;
      case 'retry':
        loadingErrors.clear();
        void populate();
        draw();
        break;
    }
  }
  for (const node of [rail, head, dash, strip]) node.addEventListener('click', action);
  for (const node of [rail, dash])
    node.addEventListener('contextmenu', (e) => {
      if (e.target.closest('input,select')) return;
      const { p, card, item } = identify(e.target);
      if (item) {
        e.preventDefault();
        entryMenu(e, p, item, card.tid ? 'task' : 'note');
      } else if (node === rail) {
        e.preventDefault();
        if (card.pid) projectMenu(e, p);
        else context(e, api.emptyMenu());
      }
    });
  byId('pv-filter').oninput = (e) => {
    query = e.target.value;
    drawRail();
  };
  head.addEventListener('change', (e) => {
    if (e.target.id === 'pv-scope') {
      scope = e.target.value;
      commit();
      draw();
    }
  });
  dash.addEventListener('input', (e) => {
    if (e.target.id === 'pv-docquery') {
      docQuery = e.target.value;
      limit = 150;
      drawFiles();
    }
  });
  dash.addEventListener('change', (e) => {
    if (e.target.id === 'pv-types') {
      tag = e.target.value;
      limit = 150;
      drawFiles();
    }
  });
  dash.addEventListener('dragstart', (e) => {
    const target = e.target.closest('.pv-board-task');
    if (!target) return;
    drag = identify(target);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', drag.item.id);
  });
  function clearDrag() {
    dash.querySelectorAll('.pv-drop').forEach((l) => l.classList.remove('pv-drop'));
  }
  dash.addEventListener('dragover', (e) => {
    const lane = e.target.closest('[data-lane]');
    if (!drag || !lane) return;
    e.preventDefault();
    clearDrag();
    lane.classList.add('pv-drop');
  });
  dash.addEventListener('drop', (e) => {
    const lane = e.target.closest('[data-lane]');
    if (!drag || !lane) return;
    e.preventDefault();
    move(drag.p, drag.item, lane.dataset.lane);
    clearDrag();
    drag = null;
  });
  dash.addEventListener('dragend', () => {
    clearDrag();
    drag = null;
  });
  document.addEventListener('pointerdown', (e) => {
    if (!rail.contains(e.target) && !e.target.closest('[data-pv=rail]'))
      body.classList.remove('pv-drawer');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') body.classList.remove('pv-drawer');
  });
  function sync(added) {
    const first = !loaded;
    loaded = true;
    if (first && requested && api.byId(requested)) {
      ids = [requested];
      mode = 'project';
      tabName = 'tasks';
      if (api.byId(requested).archived) api.setArchived(true);
    }
    if (active() && added) {
      ids = [added];
      mode = 'project';
      tabName = 'overview';
      query = '';
      byId('pv-filter').value = '';
    }
    docsKey = '';
    if (!active()) {
      layout();
      drawStrip();
      return;
    }
    enter(mode, tabName);
    if (first && taskId && requested) {
      api.loadEntries([requested]).then(() => {
        const task = api.entries(requested)?.tasks.find((t) => t.id === taskId);
        if (task) api.showTask(task, requested);
      });
    }
  }
  return {
    sync,
    refresh,
    active,
    previewMode: () => (active() ? (tabName === 'notes' ? 'note' : 'task') : null),
    placement: () => (active() ? (isNative() ? 'right' : 'hidden') : null),
    auxTab: () => (active() ? (tabName === 'timeline' ? 'timeline' : 'tasks') : null),
  };
}
