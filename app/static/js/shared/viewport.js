export const VIEWPORT_CHANGE_EVENT = 'qualifile:viewport-change';

const observers = new Set();
let frame = 0;
let resolutionQuery;
let initialized = false;

function refreshViewport() {
  frame = 0;
  const viewport = window.visualViewport;
  const detail = {
    width: viewport?.width || window.innerWidth,
    height: viewport?.height || window.innerHeight,
    pixelRatio: window.devicePixelRatio || 1,
  };
  const height = `${detail.height}px`;
  if (document.documentElement.style.getPropertyValue('--qf-viewport-height') !== height) {
    document.documentElement.style.setProperty('--qf-viewport-height', height);
  }
  document.dispatchEvent(new CustomEvent(VIEWPORT_CHANGE_EVENT, { detail }));
  observers.forEach((observer) => observer(detail));
}

function scheduleViewportRefresh() {
  if (!frame) frame = window.requestAnimationFrame(refreshViewport);
}

function watchResolution() {
  resolutionQuery?.removeEventListener('change', onResolutionChange);
  resolutionQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
  resolutionQuery.addEventListener('change', onResolutionChange);
}

function onResolutionChange() {
  watchResolution();
  scheduleViewportRefresh();
}

export function initViewport() {
  if (initialized) return;
  initialized = true;
  window.addEventListener('resize', scheduleViewportRefresh, { passive: true });
  window.addEventListener('orientationchange', scheduleViewportRefresh, { passive: true });
  window.visualViewport?.addEventListener('resize', scheduleViewportRefresh, { passive: true });
  window.visualViewport?.addEventListener('scroll', scheduleViewportRefresh, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) scheduleViewportRefresh();
  });
  watchResolution();
  scheduleViewportRefresh();
}

/** Observe available space without changing zoom or persisting layout preferences. */
export function observeViewport(element, callback) {
  initViewport();
  observers.add(callback);
  const resizeObserver = new ResizeObserver(scheduleViewportRefresh);
  if (element) resizeObserver.observe(element);
  scheduleViewportRefresh();
  return () => {
    observers.delete(callback);
    resizeObserver.disconnect();
  };
}
