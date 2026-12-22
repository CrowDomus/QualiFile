/** Native PDF rendering through a bounded document with an opaque origin. */
export const MAX_PDF_PREVIEW_BYTES = 32 * 1024 * 1024;

export async function loadPdfBytes(url, { signal, fetchImpl = fetch } = {}) {
  const source = new URL(url, window.location.href);
  if (source.origin !== window.location.origin) {
    throw new Error('PDF preview source must belong to this application.');
  }
  const response = await fetchImpl(source.href, {
    signal,
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
  });
  const mime = (response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (!response.ok || mime !== 'application/pdf' || !response.body) {
    await response.body?.cancel();
    throw new Error('The selected document is not a valid PDF preview.');
  }
  if (Number(response.headers.get('Content-Length')) > MAX_PDF_PREVIEW_BYTES) {
    await response.body.cancel();
    throw new Error(
      'PDF previews are limited to 32 MiB. Use Open to view this document externally.'
    );
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (let reading = true; reading; ) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      reading = !done;
      if (done) break;
      size += value.byteLength;
      if (size > MAX_PDF_PREVIEW_BYTES) {
        throw new Error(
          'PDF previews are limited to 32 MiB. Use Open to view this document externally.'
        );
      }
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  signal?.throwIfAborted();
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') {
    throw new Error('The selected document is not a valid PDF preview.');
  }
  return bytes;
}

// Kept for callers that need a portable data representation, not frame navigation.
export async function loadPdfDataUrl(url, options) {
  const bytes = await loadPdfBytes(url, options);
  const chunks = [];
  for (let index = 0; index < bytes.length; index += 24576) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(index, index + 24576))));
  }
  return `data:application/pdf;base64,${chunks.join('')}`;
}

/** Return a disposer owned by the enclosing preview lifecycle. */
export function attachPdfFrame(frame, url, { page = 1 } = {}) {
  const pageNumber = Number.isInteger(page) && page > 0 ? page : 1;
  const controller = new AbortController();
  let disposed = false;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
    showError(new Error('PDF preview timed out. Use Open to view this document externally.'));
  }, 20000);
  frame.referrerPolicy = 'no-referrer';
  let receive;
  const cleanup = () => {
    if (receive) window.removeEventListener('message', receive);
  };
  const showError = (error) => {
    cleanup();
    clearTimeout(timer);
    if (!disposed && frame.isConnected) {
      const notice = document.createElement('div');
      notice.className = 'alert alert-warning preview-pdf-notice';
      notice.role = 'status';
      notice.textContent = timedOut
        ? 'PDF preview timed out. Use Open to view this document externally.'
        : error.message;
      frame.replaceWith(notice);
    }
  };
  void loadPdfBytes(url, { signal: controller.signal })
    .then((bytes) => {
      if (controller.signal.aborted || !frame.isConnected) return;
      // Create the object URL inside an opaque document so PDF content never
      // inherits application authority. Transfer bytes instead of a huge URL.
      const nonce = document.querySelector('script[nonce]')?.nonce || '';
      const token = crypto.randomUUID();
      const script = `addEventListener('message', function receive(event) {
        if (event.source !== parent || event.data?.token !== ${JSON.stringify(token)}) return;
        removeEventListener('message', receive);
        location.replace(URL.createObjectURL(new Blob([event.data.bytes], {type:'application/pdf'})) + '#toolbar=0&navpanes=0&view=FitH&page=${pageNumber}');
      }); parent.postMessage({token:${JSON.stringify(token)}}, '*');`;
      receive = (event) => {
        if (
          event.source !== frame.contentWindow ||
          event.origin !== 'null' ||
          event.data?.token !== token
        )
          return;
        cleanup();
        clearTimeout(timer);
        if (!disposed) frame.contentWindow.postMessage({ token, bytes }, '*', [bytes.buffer]);
      };
      window.addEventListener('message', receive);
      const html = `<script nonce="${nonce}">${script}</script>`;
      frame.src = `data:text/html;base64,${btoa(html)}`;
    })
    .catch(showError);
  return () => {
    disposed = true;
    cleanup();
    controller.abort();
    clearTimeout(timer);
    frame.removeAttribute('src');
  };
}
