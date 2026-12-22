// Files and Review are temporary views. The user's Browse layout stays untouched.
export const workspaceView = {
  mode: 'browse',
  type: 'all',
  columns: { name: true, type: true, size: true, created: false, modified: true },
};

export function visiblePanes(layout, mode = workspaceView.mode) {
  if (mode === 'review') return { tree: false, list: true, preview: true };
  if (mode === 'files') return { tree: true, list: true, preview: false };
  return layout;
}

export function fileKind(item) {
  if (item.is_dir) return 'folders';
  const type = item.type || item.name?.split('.').pop() || '';
  if (/^(png|jpe?g|gif|webp|bmp|tiff?|svg|avif|ico)$/i.test(type)) return 'images';
  if (/^pdf$/i.test(type)) return 'pdf';
  if (/^(docx?|docm|pptx?|pptm|xlsx?|xlsm|od[tsp]|rtf)$/i.test(type)) return 'office';
  if (
    /^(txt|py|csv|json|md|[cm]?jsx?|tsx?|html?|xml|sql|log|ini|css|ya?ml|toml|java|cpp|cs|c|h|sh|ps1|bat|php|go|rs|rb|conf)$/i.test(
      type
    )
  )
    return 'text';
  return 'other';
}

// API listings can use platform separators. Keep relative names, including leading dots.
export function workspacePath(path) {
  return String(path || '').replace(/\\/g, '/');
}

export function validShortcut(item) {
  if (!item || typeof item.directory !== 'boolean' || typeof item.path !== 'string') return false;
  if (item.path === '.') return item.directory;
  return (
    !/[\\:]/.test(item.path) &&
    !item.path.includes('\0') &&
    item.path.split('/').every((part) => part && part !== '.' && part !== '..')
  );
}

export function updateRecents(previous, rawPath) {
  const path = workspacePath(rawPath);
  return [{ path, directory: false }, ...previous.filter((item) => item.path !== path)].slice(0, 6);
}

// Scope local navigation shortcuts to the same workspace identity as folder restoration.
export function workspacePreferences(root) {
  const key = `qualifile.workspace.view.v1.${root}`;
  let stored;
  try {
    stored = JSON.parse(localStorage.getItem(key));
  } catch {
    // All controls still work in memory if the browser blocks storage.
  }
  const shortcuts = (list) => (Array.isArray(list) ? list.filter(validShortcut) : []);
  const columns = { ...workspaceView.columns };
  for (const name of ['type', 'size', 'created', 'modified']) {
    if (typeof stored?.columns?.[name] === 'boolean') columns[name] = stored.columns[name];
  }
  const preferences = {
    pins: shortcuts(stored?.pins),
    recent: shortcuts(stored?.recent).slice(0, 6),
    columns,
    classic: stored?.classic === true,
    save() {
      try {
        localStorage.setItem(key, JSON.stringify(this));
      } catch {
        // Storage is optional for the layout.
      }
    },
  };
  return preferences;
}
