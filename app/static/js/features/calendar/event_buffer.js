const DAY = 86400000;
const TTL = 90000;
export function covers(outer, inner) {
  return Boolean(
    outer &&
    inner &&
    Date.parse(outer.start) <= Date.parse(inner.start) &&
    Date.parse(outer.end) >= Date.parse(inner.end)
  );
}
export function bufferedRange(range) {
  return {
    start: new Date(Date.parse(range.start) - 42 * DAY).toISOString(),
    end: new Date(Date.parse(range.end) + 42 * DAY).toISOString(),
  };
}
export function createEventBuffer(fetcher, now = Date.now) {
  let identity = '',
    profile = null,
    sources = null,
    cache = null,
    pending = null,
    epoch = 0;
  const nearEdge = (range) =>
    !cache ||
    Date.parse(range.start) - Date.parse(cache.start) < 14 * DAY ||
    Date.parse(cache.end) - Date.parse(range.end) < 14 * DAY;
  return {
    reset(scope, revision, allowedSources = null) {
      const next = JSON.stringify([scope, revision]);
      if (identity !== next) {
        if (profile !== scope) cache = null;
        else if (cache) {
          cache.fresh = false;
          cache.loaded = 0;
          if (allowedSources)
            cache.events = cache.events.filter((event) => {
              const key = JSON.stringify([event.account_id, event.calendar_id]);
              return allowedSources.has(key) && sources?.get(key) === allowedSources.get(key);
            });
        }
        identity = next;
        profile = scope;
        sources = allowedSources;
        pending = null;
        epoch += 1;
      }
    },
    peek(range) {
      return covers(cache, range) ? cache.events : null;
    },
    range(range) {
      return covers(cache, range) && !nearEdge(range)
        ? { start: cache.start, end: cache.end }
        : bufferedRange(range);
    },
    async load(range, revalidate = false) {
      if (
        !revalidate &&
        covers(cache, range) &&
        !nearEdge(range) &&
        cache.fresh &&
        now() - cache.loaded < TTL
      )
        return cache.events;
      if (pending && covers(pending.range, range)) return pending.promise;
      const requested = this.range(range),
        current = ++epoch;
      const promise = fetcher(requested)
        .then((result) => {
          if (current !== epoch) return null;
          if (
            result.cache_scope &&
            JSON.stringify([result.cache_scope, result.cache_revision]) !== identity
          )
            return null;
          if (!Array.isArray(result.events))
            throw new Error('Calendar events could not be read. Try refreshing.');
          // The local snapshot is authoritative even while remote synchronization is incomplete.
          const combined = result.events.filter((event) => {
            const start = Date.parse(event.start),
              end = Date.parse(event.end);
            return (
              !event.start ||
              (start < Date.parse(requested.end) &&
                (end > Date.parse(requested.start) ||
                  (end === start && start >= Date.parse(requested.start))))
            );
          });
          cache = {
            ...requested,
            events: combined,
            fresh: result.coverage?.fresh === true,
            loaded: now(),
          };
          return cache.events;
        })
        .finally(() => {
          if (pending?.promise === promise) pending = null;
        });
      pending = { range: requested, promise };
      return promise;
    },
  };
}
