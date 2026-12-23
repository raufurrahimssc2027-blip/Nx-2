/**
 * Lightweight Stale-While-Revalidate (SWR) client cache for instant, 0ms screen rendering.
 *
 * Design goals:
 * - Synchronous O(1) reads from an in-memory Map backed by localStorage (survives reloads & APK restarts).
 * - Deferred, debounced idle writes so JSON.stringify never drops frames during scroll or navigation.
 * - Strict key scoping:
 *     - `pub:*`   — public catalog/config data (shared across reloads, preserved across logout)
 *     - `u:<uid>:*` / `admin:<uid>:*` — private user/admin data (automatically wiped on logout/account switch)
 * - Uses `nexora_swr_v1_` prefix so Firebase project-switch cleanup in `firebase.ts` clears it automatically.
 */

export const APP_VIEW_CACHE_PREFIX = 'nexora_swr_v1_';
const MAX_ENTRY_CHARS = 1_800_000;
const IDLE_WRITE_TIMEOUT_MS = 1200;
const FALLBACK_WRITE_DELAY_MS = 120;

interface CacheEnvelope<T = unknown> {
  ts: number;
  data: T;
}

const memoryCache = new Map<string, CacheEnvelope<unknown>>();
const pendingWriteCancels = new Map<string, () => void>();

function getSafeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore restricted WebView / private browsing storage errors
  }
  return null;
}

function toStorageKey(key: string): string {
  return `${APP_VIEW_CACHE_PREFIX}${key}`;
}

export function isScopedUserCacheKey(key: string): boolean {
  return key.startsWith('u:') || key.startsWith('admin:');
}

/**
 * Schedules low-priority work when the browser main thread is idle.
 * Returns a cancellation callback.
 */
export function scheduleIdleTask(fn: () => void, timeoutMs: number = IDLE_WRITE_TIMEOUT_MS): () => void {
  if (typeof window === 'undefined') {
    const t = setTimeout(fn, 0);
    return () => clearTimeout(t);
  }

  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };

  if (typeof win.requestIdleCallback === 'function') {
    const id = win.requestIdleCallback(fn, { timeout: timeoutMs });
    return () => {
      try {
        win.cancelIdleCallback?.(id);
      } catch {
        // Ignore cancellation errors
      }
    };
  }

  const id = window.setTimeout(fn, Math.min(FALLBACK_WRITE_DELAY_MS, timeoutMs));
  return () => window.clearTimeout(id);
}

/**
 * Returns true when the user has enabled Data Saver or is on a very slow 2G connection,
 * so we skip speculative heavy JS chunk prefetching (e.g., PDF.js) while keeping normal navigation instant.
 */
export function shouldAvoidHeavyPrefetch(): boolean {
  try {
    const nav = typeof navigator !== 'undefined'
      ? (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } })
      : null;
    const conn = nav?.connection;
    if (!conn) return false;
    if (conn.saveData) return true;
    return conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g';
  } catch {
    return false;
  }
}

function readEnvelopeSync<T>(key: string): CacheEnvelope<T> | null {
  if (!key) return null;
  if (memoryCache.has(key)) {
    return memoryCache.get(key) as CacheEnvelope<T>;
  }

  const storage = getSafeStorage();
  if (!storage) return null;

  try {
    const raw = storage.getItem(toStorageKey(key));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CacheEnvelope<T>> | null;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.ts !== 'number' || !('data' in parsed)) {
      return null;
    }
    const envelope: CacheEnvelope<T> = { ts: parsed.ts, data: parsed.data as T };
    memoryCache.set(key, envelope);
    return envelope;
  } catch {
    return null;
  }
}

function evictOldestEntries(storage: Storage, excludeFullKey: string, count: number = 4): void {
  try {
    const candidates: Array<{ fullKey: string; ts: number }> = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k || !k.startsWith(APP_VIEW_CACHE_PREFIX) || k === excludeFullKey) continue;
      let ts = 0;
      try {
        const raw = storage.getItem(k);
        if (raw) {
          const match = raw.match(/"ts"\s*:\s*(\d+)/);
          if (match) ts = Number(match[1]) || 0;
        }
      } catch {
        ts = 0;
      }
      candidates.push({ fullKey: k, ts });
    }
    candidates.sort((a, b) => a.ts - b.ts);
    for (let i = 0; i < Math.min(count, candidates.length); i++) {
      storage.removeItem(candidates[i].fullKey);
    }
  } catch {
    // Ignore eviction failures
  }
}

function persistEnvelopeNow(key: string, envelope: CacheEnvelope<unknown>): void {
  const storage = getSafeStorage();
  if (!storage) return;

  const fullKey = toStorageKey(key);
  let serialized = '';
  try {
    serialized = JSON.stringify(envelope);
  } catch {
    return;
  }
  if (!serialized || serialized.length > MAX_ENTRY_CHARS) {
    return;
  }

  try {
    storage.setItem(fullKey, serialized);
  } catch {
    evictOldestEntries(storage, fullKey, 6);
    try {
      storage.setItem(fullKey, serialized);
    } catch {
      // Keep in-memory cache intact even when localStorage is full
    }
  }
}

/**
 * Synchronous read of cached data. Returns `undefined` on miss or expiry.
 */
export function getCachedViewDataSync<T>(
  key: string,
  options?: { maxAgeMs?: number }
): T | undefined {
  const env = readEnvelopeSync<T>(key);
  if (!env) return undefined;
  if (typeof options?.maxAgeMs === 'number' && options.maxAgeMs >= 0) {
    if (Date.now() - env.ts > options.maxAgeMs) {
      return undefined;
    }
  }
  return env.data;
}

export function hasCachedViewDataSync(
  key: string,
  options?: { maxAgeMs?: number }
): boolean {
  const env = readEnvelopeSync<unknown>(key);
  if (!env) return false;
  if (typeof options?.maxAgeMs === 'number' && options.maxAgeMs >= 0) {
    return Date.now() - env.ts <= options.maxAgeMs;
  }
  return true;
}

export function isCachedViewDataFreshSync(key: string, maxAgeMs: number): boolean {
  return hasCachedViewDataSync(key, { maxAgeMs });
}

/**
 * Updates the in-memory cache synchronously and schedules a debounced idle write to localStorage.
 */
export function setCachedViewData<T>(key: string, data: T): void {
  if (!key) return;
  const envelope: CacheEnvelope<T> = { ts: Date.now(), data };
  memoryCache.set(key, envelope);

  const prevCancel = pendingWriteCancels.get(key);
  if (prevCancel) prevCancel();

  const cancel = scheduleIdleTask(() => {
    pendingWriteCancels.delete(key);
    const latest = memoryCache.get(key);
    if (latest) {
      persistEnvelopeNow(key, latest);
    }
  }, IDLE_WRITE_TIMEOUT_MS);

  pendingWriteCancels.set(key, cancel);
}

export function removeCachedViewData(key: string): void {
  if (!key) return;
  const prevCancel = pendingWriteCancels.get(key);
  if (prevCancel) {
    prevCancel();
    pendingWriteCancels.delete(key);
  }
  memoryCache.delete(key);
  const storage = getSafeStorage();
  try {
    storage?.removeItem(toStorageKey(key));
  } catch {
    // Ignore
  }
}

/**
 * Clears all cached private user & admin entries (both in-memory and localStorage)
 * while leaving public catalog (`pub:*`) entries intact.
 */
export function clearAllUserViewCaches(onlyUid?: string): void {
  const targetUserPrefix = onlyUid ? `u:${onlyUid}:` : 'u:';
  const targetAdminPrefix = onlyUid ? `admin:${onlyUid}:` : 'admin:';
  const matches = (key: string) =>
    key.startsWith(targetUserPrefix) || key.startsWith(targetAdminPrefix);

  for (const [key, cancel] of Array.from(pendingWriteCancels.entries())) {
    if (matches(key)) {
      cancel();
      pendingWriteCancels.delete(key);
    }
  }

  for (const key of Array.from(memoryCache.keys())) {
    if (matches(key)) {
      memoryCache.delete(key);
    }
  }

  const storage = getSafeStorage();
  if (!storage) return;
  try {
    const fullUserPrefix = toStorageKey(targetUserPrefix);
    const fullAdminPrefix = toStorageKey(targetAdminPrefix);
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && (k.startsWith(fullUserPrefix) || k.startsWith(fullAdminPrefix))) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => storage.removeItem(k));
  } catch {
    // Ignore
  }
}
