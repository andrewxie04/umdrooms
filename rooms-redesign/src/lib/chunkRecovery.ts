const CHUNK_RELOAD_KEY = 'rooms:chunk-reload-ts';
const CHUNK_RELOAD_COOLDOWN_MS = 30_000;

const CHUNK_ERROR_PATTERNS = [
  'importing a module script failed',
  'failed to fetch dynamically imported module',
  'error loading dynamically imported module',
  'unable to preload css',
  'loading chunk',
  'loading css chunk',
];

/** Returns true when an error came from a stale/missing lazy-loaded asset after a deploy. */
export function isChunkLoadError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: unknown; message?: unknown };
  if (err.name === 'ChunkLoadError') return true;
  if (typeof err.message !== 'string') return false;
  const lower = err.message.toLowerCase();
  return CHUNK_ERROR_PATTERNS.some((pattern) => lower.includes(pattern));
}

/**
 * Reloads the page at most once per cooldown window so stale deploy tabs
 * pick up the latest index.html without looping when offline.
 */
export function reloadOnceForChunkError(now = Date.now()): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(CHUNK_RELOAD_KEY);
    const lastTs = raw ? Number(raw) : NaN;
    if (Number.isFinite(lastTs) && now - lastTs <= CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}
