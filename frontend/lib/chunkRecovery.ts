/**
 * Self-healing deploy-crossing recovery for stale Next.js JS chunks.
 *
 * When a user keeps a tab open across a fresh Vercel deployment, navigating or
 * lazy-loading a dynamic import can request a hashed chunk filename from the
 * previous build. Reloading once fetches the new HTML and current manifest;
 * a 15-second sessionStorage cooldown guarantees we never enter a reload loop.
 */

const RELOAD_KEY = 'ultranews:chunk-reload-ts';
const COOLDOWN_MS = 15_000;

const CHUNK_PATTERNS = [
  /ChunkLoadError/i,
  /Loading chunk [\w-]+ failed/i,
  /Loading CSS chunk [\w-]+ failed/i,
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /error loading dynamically imported module/i,
];

export function isChunkLoadError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'string') {
    return CHUNK_PATTERNS.some((re) => re.test(err));
  }
  const obj = err as { name?: unknown; message?: unknown };
  const name = typeof obj.name === 'string' ? obj.name : '';
  const message = typeof obj.message === 'string' ? obj.message : '';
  return CHUNK_PATTERNS.some((re) => re.test(name) || re.test(message));
}

export function attemptChunkRecovery(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY) || '0');
    const now = Date.now();
    if (last && now - last < COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(RELOAD_KEY, String(now));
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}
