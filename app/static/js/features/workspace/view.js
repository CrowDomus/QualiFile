import { fetchList, handleError } from '../../shared/api.js';
import {
  state,
  selectionArray,
  clearSelection,
  setSelection,
  updateCurrentPath,
  persistPreferences,
} from '../../shared/state.js';
import {
  applyViewFilters,
  renderList,
  toggleAdvancedTag,
  resetAdvancedFilters,
  activeAdvancedFilterCount,
  applyColumnVisibility,
  syncSelectionState,
} from '../../shared/list.js';
import { formatSize, formatDate } from '../../shared/list_helpers.js';
import { showToast } from '../../shared/ui.js';
import {
  updateRecents,
  visiblePanes,
  workspacePath,
  workspacePreferences,
  workspaceView,
} from '../../shared/workspace_view.js';
import { button, element, icon, createWorkspaceShell } from './view_shell.js';

const byId = (id) => document.getElementById(id);
const basename = (path) => (path === '.' ? 'Root' : path.split('/').pop());
const parent = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.');
const pressed = (node, value) => node.setAttribute('aria-pressed', String(value));
const allPanes = () => Object.values(state.layout).every(Boolean);

function drawShortcuts(id, items, removable) {
  const panel = byId('qx-' + id + '-list');
  panel.replaceChildren();
  for (const item of items) {
    const row = element('div', 'qx-short');
    row.dataset.pathref = item.path;
    row.dataset.directory = String(item.directory);
    const name = element('span', '', basename(item.path));
    row.append(
      button(
        'shortcut',
        item.directory ? 'folder' : 'file',
        item.path === '.' ? 'Root' : item.path,
        name
      )
    );
    if (removable) row.append(button('unpin', 'close', 'Unpin ' + basename(item.path)));
    panel.append(row);
  }
  if (!items.length)
    panel.append(
      element('small', '', removable ? 'Use the star to pin a file or folder.' : 'No recent files')
    );
}

function drawTags() {
  const panel = byId('qx-tag-list');
  const active = state.filters.tags;
  const counts = new Map();
  for (const item of state.items) {
    for (const id of item.tags || []) counts.set(id, (counts.get(id) || 0) + 1);
  }
  panel.replaceChildren();
  for (const tag of state.tags) {
    const chip = button('tag', '', tag.name);
    chip.dataset.id = tag.id;
    chip.className = 'qx-label';
    const chosen = active.includes(tag.id);
    pressed(chip, chosen);
    const dot = element('i');
    dot.style.backgroundColor = tag.color || '#0d9488';
    const total = element('small');
    total.append(chosen ? icon('tick', 14) : String(counts.get(tag.id) || 0));
    chip.append(dot, element('span', '', tag.name), total);
    panel.append(chip);
  }
  if (!state.tags.length) panel.append(button('manageTags', 'tag', 'Manage tags', 'Manage tags'));
}

function drawPath(crumbs) {
  const parts = state.currentPath === '.' ? [] : workspacePath(state.currentPath).split('/');
  crumbs.replaceChildren();
  for (const [index, name] of ['Root', ...parts].entries()) {
    const step = button('path', '', 'Open ' + name, name);
    step.dataset.to = index ? parts.slice(0, index).join('/') : '.';
    if (index) crumbs.append(icon('right', 13));
    crumbs.append(step);
  }
  crumbs.lastElementChild.title = ['Root', ...parts].join(' / ');
}

function setStar(node, pinned, kind) {
  pressed(node, pinned);
  node.title = (pinned ? 'Unpin ' : 'Pin ') + kind;
  node.setAttribute('aria-label', node.title);
}

export function initWorkspaceView({
  applyLayout,
  navigateToPath,
  handleFolderChange,
  openSettingsModal,
  clearPreview,
  getPreviewedItem,
  showPreview,
  fetchVersions,
  restoreImage,
  supportedImage,
}) {
  function showFile(file) {
    if (!file) return;
    setSelection([file.path]);
    syncSelectionState();
    void showPreview(file);
    const list = state.viewMode === 'grid' ? '.file-card' : '#file-rows tr';
    const node = document.querySelector(list + '[data-path="' + CSS.escape(file.path) + '"]');
    node?.scrollIntoView({ block: 'nearest' });
  }

  function clearFilters() {
    byId('filter-input').value = '';
    resetAdvancedFilters();
    renderList();
  }

  function filterFiles(type, tag) {
    if (tag) toggleAdvancedTag(tag);
    else {
      workspaceView.type = type;
      renderList();
    }
    const paths = new Set(applyViewFilters().map((file) => file.path));
    const keep = selectionArray().filter((path) => paths.has(path));
    if (keep.length !== state.selection.size) {
      setSelection(keep);
      syncSelectionState();
    }
    const preview = getPreviewedItem();
    if (preview && !paths.has(preview.path)) clearPreview();
  }

  // Resolve stored paths against the current workspace before changing the user's selection.
  async function openShortcut(path, directory, showBrowser) {
    const destination = directory ? path : parent(path);
    const origin = state.currentPath;
    if (origin !== destination) {
      const listing = await fetchList(destination, false);
      if (origin !== state.currentPath) return;
      const items = Array.isArray(listing.items) ? listing.items : listing.items.entries;
      if (!directory && !items.some((item) => !item.is_dir && workspacePath(item.path) === path)) {
        showToast('This pinned file is no longer available.', true);
        return;
      }
    }
    clearFilters();
    clearSelection();
    clearPreview();
    if (origin !== destination) {
      updateCurrentPath(destination, false);
      await showBrowser(destination);
    }
    if (workspacePath(state.currentPath) !== destination) return;
    syncSelectionState();
    if (directory) return;
    const target = applyViewFilters().find(
      (file) => !file.is_dir && workspacePath(file.path) === path
    );
    if (!target) {
      showToast('This file is no longer available.', true);
      return;
    }
    showFile(target);
  }

  function drawFacts(facts, file, notes, versions, panel) {
    const kind = (file.type || '').toUpperCase();
    const summary = element(
      'span',
      'qx-data',
      [kind, formatSize(file.size)].filter(Boolean).join(' · ')
    );
    const peek = button('peek', 'note', 'Read notes here', `Notes (${notes.length})`);
    peek.setAttribute('aria-expanded', String(panel === 'peek'));
    facts.replaceChildren(summary, peek);
    if (supportedImage(file.path) || /\.pdf$/i.test(file.path)) {
      const history = button(
        'history',
        'clock',
        'View previous versions',
        versions ? `History (${versions.length})` : 'History'
      );
      history.setAttribute('aria-expanded', String(panel === 'history'));
      facts.append(history);
    }
  }

  function drawPanel(panel, info, notes, versions) {
    const history = panel === 'history';
    const header = element('div', 'qx-minihead');
    const more = button('more', '', '', history ? 'Restore…' : 'Manage notes');
    more.removeAttribute('aria-label');
    more.disabled = history && !versions?.length;
    header.append(
      element('strong', '', history ? 'Previous versions' : 'File notes'),
      more,
      button('hideInfo', 'close', 'Close panel')
    );
    info.replaceChildren(header);
    if (history) {
      if (!versions?.length)
        info.append(element('small', '', versions ? 'No earlier versions' : 'Loading versions…'));
      for (const version of versions || []) {
        const row = element('div', 'qx-note', version.reason);
        row.append(element('small', '', formatDate(version.created_at)));
        info.append(row);
      }
    } else {
      if (!notes.length) info.append(element('small', '', 'No notes yet'));
      for (const note of notes) {
        const row = element('div', 'qx-note');
        const label =
          note.status === 'closed'
            ? 'Completed'
            : note.priority === 'high'
              ? 'High priority'
              : 'Note';
        row.append(element('small', '', label), note.text);
        info.append(row);
      }
    }
  }

  const prefs = workspacePreferences(byId('app').dataset.rootId || state.root);
  const shell = createWorkspaceShell();
  const { crumbs, selected, modes, pager, types, other, empty, count, facts, info } = shell;
  const classic = byId('workspace-classic');
  const filePin = pager.querySelector('[data-qx=pinFile]');
  const folderPin = document.querySelector('[data-qx=pinFolder]');
  const previous = pager.querySelector('[data-qx=previous]');
  const next = pager.querySelector('[data-qx=next]');
  workspaceView.columns = prefs.columns;
  let files = [],
    panel = '',
    currentPath = '',
    versions = null,
    loading = null;
  const pinned = (path) => prefs.pins.some((item) => item.path === workspacePath(path));

  function changePin(rawPath, directory) {
    const path = workspacePath(rawPath);
    if (!path) return;
    if (pinned(path)) prefs.pins = prefs.pins.filter((item) => item.path !== path);
    else prefs.pins.push({ path, directory });
    prefs.save();
    refreshShortcuts();
  }

  function refreshShortcuts() {
    drawShortcuts('pin', prefs.pins, true);
    drawShortcuts('recent', prefs.recent, false);
    setStar(folderPin, pinned(state.currentPath), 'folder');
    setStar(filePin, pinned(currentPath), 'file');
  }

  function refreshPreview() {
    if (prefs.classic) return;
    const file = getPreviewedItem();
    const path = file?.path || '';
    const index = files.findIndex((item) => item.path === path);
    byId('qx-page').textContent = index >= 0 ? `${index + 1} / ${files.length}` : '';
    previous.disabled = index <= 0;
    next.disabled = !files.length || index >= files.length - 1;
    filePin.disabled = !file;
    if (path !== currentPath) {
      loading?.abort();
      loading = null;
      versions = null;
      panel = '';
      currentPath = path;
      if (path) {
        prefs.recent = updateRecents(prefs.recent, path);
        prefs.save();
      }
      refreshShortcuts();
    }
    info.hidden = !file || !panel;
    facts.hidden = !file;
    if (!file) return;
    const notes = file.notes || [];
    drawFacts(facts, file, notes, versions, panel);
    if (!info.hidden) drawPanel(panel, info, notes, versions);
  }

  // The versions endpoint verifies the current file hash. Only invoke it on demand.
  async function showHistory() {
    loading?.abort();
    const request = new AbortController();
    loading = request;
    versions = null;
    refreshPreview();
    try {
      const response = await fetchVersions(currentPath, { signal: request.signal });
      if (!request.signal.aborted) versions = response.versions;
    } catch (error) {
      if (!request.signal.aborted) {
        panel = '';
        handleError(error);
      }
    } finally {
      if (loading === request) {
        loading = null;
        refreshPreview();
      }
    }
  }

  function refreshSelection() {
    if (prefs.classic) return;
    const n = state.selection.size;
    while (selected.childElementCount > 1) selected.lastElementChild.remove();
    if (n) selected.append(button('deselect', 'close', 'Clear selection', n + ' selected'));
    if (activeAdvancedFilterCount() || workspaceView.type !== 'all' || byId('filter-input').value)
      selected.append(button('clear', '', 'Clear filters', 'Clear filters'));
  }

  function refreshList(items) {
    if (prefs.classic) return;
    files = items.filter((file) => !file.is_dir);
    count.textContent = items.length;
    const filtered =
      activeAdvancedFilterCount() || workspaceView.type !== 'all' || byId('filter-input').value;
    empty.hidden = items.length !== 0 || !filtered;
    for (const b of types.querySelectorAll('button'))
      pressed(b, workspaceView.type === b.dataset.kind);
    other.value = ['text', 'folders', 'other'].includes(workspaceView.type)
      ? workspaceView.type
      : '';
    const folders = items.length - files.length;
    selected.replaceChildren(
      element(
        'span',
        '',
        `${files.length} file${files.length === 1 ? '' : 's'} · ${folders} folder${folders === 1 ? '' : 's'}`
      )
    );
    setStar(folderPin, pinned(state.currentPath), 'folder');
    drawPath(crumbs);
    shell.fitPath();
    drawTags();
    refreshSelection();
    refreshPreview();
  }

  function useView(mode, reset = false) {
    if (reset && !allPanes()) {
      state.layout = { tree: true, list: true, preview: true };
      persistPreferences();
    }
    workspaceView.mode = mode;
    document.body.classList.toggle('qx-review', mode === 'review');
    document.body.classList.toggle('qx-files', mode === 'files');
    for (const [key, value] of Object.entries(visiblePanes(state.layout)))
      byId('layout-' + key).checked = value;
    for (const b of modes.querySelectorAll('button'))
      pressed(b, b.dataset.qx === mode && (mode !== 'browse' || allPanes()));
    applyLayout();
    applyColumnVisibility();
    renderList();
    if (mode === 'review' && !getPreviewedItem()) {
      const chosen = files.find((item) => state.selection.has(item.path));
      if (state.selection.size > 1) {
        if (chosen) void showPreview(chosen);
      } else showFile(chosen || files[0]);
    }
  }

  function arrange() {
    prefs.classic = classic.checked;
    shell.arrange(prefs.classic);
    workspaceView.type = 'all';
    panel = '';
    versions = null;
    loading?.abort();
    useView('browse');
    if (!prefs.classic) refreshShortcuts();
  }

  async function activate(target) {
    const command = target.dataset.qx;
    switch (command) {
      case 'review':
      case 'browse':
      case 'files':
        useView(command, command === 'browse' && workspaceView.mode === 'browse');
        break;
      case 'type':
        filterFiles(target.dataset.kind);
        break;
      case 'path':
        clearPreview();
        navigateToPath(target.dataset.to);
        break;
      case 'pinFolder':
        changePin(state.currentPath, true);
        break;
      case 'pinFile':
        changePin(currentPath, false);
        break;
      case 'shortcut': {
        const row = target.closest('.qx-short').dataset;
        if (row.directory !== 'true' && !visiblePanes(state.layout).preview)
          useView('browse', true);
        await openShortcut(row.pathref, row.directory === 'true', (path) =>
          handleFolderChange(path, false, { source: 'nav' })
        );
        break;
      }
      case 'unpin':
        changePin(target.closest('.qx-short').dataset.pathref);
        break;
      case 'tag':
        filterFiles(null, target.dataset.id);
        break;
      case 'new-folder':
        byId('action-new-folder').click();
        break;
      case 'manageTags':
        openSettingsModal('tags');
        break;
      case 'clear':
        clearFilters();
        break;
      case 'deselect':
        clearSelection();
        syncSelectionState();
        clearPreview();
        break;
      case 'previous':
      case 'next': {
        const index = files.findIndex((item) => item.path === currentPath);
        showFile(files[index + (command === 'next' ? 1 : -1)]);
        break;
      }
      case 'peek':
      case 'history':
        panel = panel === command ? '' : command;
        if (panel === 'history') await showHistory();
        else refreshPreview();
        break;
      case 'hideInfo':
        panel = '';
        refreshPreview();
        break;
      case 'more':
        if (panel === 'peek') byId('preview-notes').click();
        else if (currentPath && panel === 'history') await restoreImage(currentPath);
        break;
    }
  }

  document.addEventListener('click', (event) => {
    const target = event.target.closest('button[data-qx]');
    if (target && !target.disabled && !prefs.classic) activate(target).catch(handleError);
  });
  other.addEventListener('change', () => filterFiles(other.value || 'all'));
  document.addEventListener('qualifile:selection-changed', refreshSelection);
  document.addEventListener('qualifile:list-rendered', (event) => refreshList(event.detail.items));
  document.addEventListener('qualifile:preview-changed', refreshPreview);
  document.addEventListener('qualifile:preview-refresh', (event) => {
    if (event.detail?.path && event.detail.path !== currentPath) return;
    panel = '';
    versions = null;
    loading?.abort();
    refreshPreview();
  });
  document.addEventListener('qualifile:files-columns', () => prefs.save());
  document.addEventListener('qualifile:reset-layout', () => useView('browse', true));
  for (const toggle of document.querySelectorAll('.layout-toggle'))
    toggle.addEventListener('change', () => useView('browse'));
  classic.checked = prefs.classic;
  classic.addEventListener('change', () => {
    arrange();
    prefs.save();
  });
  arrange();
}
