import { fetchPreview } from '../../shared/api.js';
import { warnDiagnostic } from '../../shared/diagnostics.js';

const CHUNK_BYTES = 64 * 1024;

function sizeLabel(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Read progressively while keeping one scroll surface and bounded network requests. */
export function mountTextReader(host, { path, data, contentClass }) {
  const controller = new AbortController();
  const root = document.createElement('div');
  root.className = 'preview-document';
  const viewport = document.createElement('div');
  viewport.className = 'preview-document-scroll';
  viewport.tabIndex = 0;
  viewport.setAttribute('role', 'region');
  viewport.setAttribute('aria-label', 'File content');
  const pre = document.createElement('pre');
  pre.className = `preview-document-content ${contentClass || ''}`;
  const footer = document.createElement('div');
  footer.className = 'preview-document-footer';
  const status = document.createElement('span');
  status.className = 'preview-document-status text-muted small';
  status.setAttribute('role', 'status');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-sm btn-outline-secondary';
  button.textContent = 'Load more';
  footer.append(status, button);
  viewport.appendChild(pre);
  root.append(viewport, footer);
  host.appendChild(root);
  let offset = 0;
  let total = 0;
  let more = false;
  let revision = data.revision;
  let busy = false;
  let disposed = false;
  let failed = false;
  let changed = false;
  let frame = 0;

  function append(chunk) {
    const text = String(chunk.content || '');
    if (chunk.type === 'code') {
      const language = /^[a-z0-9-]+$/i.test(chunk.language) ? chunk.language : 'plain';
      const code = document.createElement('code');
      code.className = `language-${language}`;
      code.textContent = text;
      pre.appendChild(code);
      try {
        window.Prism?.highlightElement?.(code);
      } catch (error) {
        code.textContent = text;
        warnDiagnostic('SyntaxHighlightFailure', error);
      }
    } else {
      pre.appendChild(document.createTextNode(text));
    }
    offset = chunk.next_offset ?? new TextEncoder().encode(text).length;
    total = chunk.total_size ?? offset;
    more = chunk.has_more === true;
    status.textContent = more
      ? `${sizeLabel(offset)} of ${sizeLabel(total)}`
      : `Complete · ${sizeLabel(total)}`;
    status.classList.remove('text-danger');
    button.hidden = !more;
    button.textContent = 'Load more';
  }

  async function loadNext(restart = false) {
    if (disposed || busy || (!more && !restart)) return;
    busy = true;
    failed = false;
    button.disabled = true;
    button.textContent = 'Loading...';
    root.setAttribute('aria-busy', 'true');
    try {
      const next = await fetchPreview(path, {
        offset: restart ? 0 : offset,
        length: CHUNK_BYTES,
        signal: controller.signal,
      });
      if (disposed) return;
      if (!restart && revision && next.revision !== revision) {
        changed = true;
        throw new Error('The file changed. Reload to continue.');
      }
      if (
        !['text', 'code'].includes(next.type) ||
        next.next_offset < (restart ? 0 : offset) ||
        (next.has_more && next.next_offset <= (restart ? 0 : offset))
      ) {
        throw new Error('Unable to read the next part of this file.');
      }
      if (restart) {
        pre.replaceChildren();
        viewport.scrollTop = 0;
        viewport.scrollLeft = 0;
        revision = next.revision;
        changed = false;
      }
      append(next);
    } catch (error) {
      if (disposed || controller.signal.aborted) return;
      failed = true;
      changed ||= error.payload?.code === 'preview-changed';
      status.textContent = changed
        ? 'The file changed. Reload to continue.'
        : 'Unable to load more. Try again.';
      status.classList.add('text-danger');
      button.hidden = false;
      button.textContent = changed ? 'Reload' : 'Retry';
    } finally {
      busy = false;
      button.disabled = false;
      root.removeAttribute('aria-busy');
      if (!failed && !disposed) scheduleCheck();
    }
  }

  function scheduleCheck() {
    if (!frame && !disposed) frame = requestAnimationFrame(checkScroll);
  }

  function checkScroll() {
    frame = 0;
    if (!more || busy || failed || disposed || !viewport.isConnected || !viewport.clientHeight)
      return;
    const vertical = viewport.scrollHeight > viewport.clientHeight + 1;
    const remaining = vertical
      ? viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop
      : viewport.scrollWidth - viewport.clientWidth - viewport.scrollLeft;
    if (remaining < 250) void loadNext();
  }

  button.addEventListener('click', () => void loadNext(changed));
  viewport.addEventListener('scroll', scheduleCheck, { passive: true });
  const observer = new ResizeObserver(scheduleCheck);
  observer.observe(viewport);
  append(data);
  scheduleCheck();
  return {
    viewport,
    contentElement: pre,
    dispose() {
      disposed = true;
      controller.abort();
      observer.disconnect();
      viewport.removeEventListener('scroll', scheduleCheck);
      if (frame) cancelAnimationFrame(frame);
    },
  };
}
