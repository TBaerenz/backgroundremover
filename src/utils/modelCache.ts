export const MODEL_DB_NAME = 'schulhub-bg-remover-cache';
export const MODEL_STORE_NAME = 'models';
export const MODEL_CACHE_KEY = 'u2netp-v1';
export const MODEL_PATH = './models/u2netp.onnx';
export const MODEL_APPROX_BYTES = 4_574_861;

export function formatMegabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1).replace('.', ',')} MB`;
}

export interface PrivacyNudgeState {
  shownCount: number;
  lastShownAt: number;
}

const NUDGE_STORAGE_KEY = 'schulhub_privacy_nudge_state_v1';
const NUDGE_MAX_COUNT = 2;
const NUDGE_COOLDOWN_MS = 5 * 60 * 1000;

/**
 * Rate-limits the waiting-time attention impulse so students see it at most twice
 * across sessions/cooldowns and never feel nagged on repeat usage.
 */
export function canShowPrivacyNudge(
  nowMs: number,
  state: PrivacyNudgeState
): boolean {
  if (state.shownCount >= NUDGE_MAX_COUNT) return false;
  if (state.lastShownAt > 0 && nowMs - state.lastShownAt < NUDGE_COOLDOWN_MS) {
    return false;
  }
  return true;
}

export function readPrivacyNudgeState(): PrivacyNudgeState {
  try {
    const raw = window.localStorage.getItem(NUDGE_STORAGE_KEY);
    if (!raw) return { shownCount: 0, lastShownAt: 0 };
    const parsed = JSON.parse(raw) as Partial<PrivacyNudgeState>;
    return {
      shownCount: typeof parsed.shownCount === 'number' ? parsed.shownCount : 0,
      lastShownAt: typeof parsed.lastShownAt === 'number' ? parsed.lastShownAt : 0,
    };
  } catch {
    return { shownCount: 0, lastShownAt: 0 };
  }
}

export function recordPrivacyNudgeShown(nowMs = Date.now()): void {
  try {
    const current = readPrivacyNudgeState();
    const next: PrivacyNudgeState = {
      shownCount: current.shownCount + 1,
      lastShownAt: nowMs,
    };
    window.localStorage.setItem(NUDGE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors in private browsing
  }
}

function openModelDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(MODEL_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(MODEL_STORE_NAME)) {
        db.createObjectStore(MODEL_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export interface CachedModelRecord {
  bytes: ArrayBuffer;
  size: number;
  cachedAt: number;
}

export async function getCachedModelInfo(): Promise<{
  cached: boolean;
  size: number;
}> {
  if (typeof indexedDB === 'undefined') return { cached: false, size: 0 };
  try {
    const db = await openModelDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(MODEL_STORE_NAME, 'readonly');
      const store = tx.objectStore(MODEL_STORE_NAME);
      const req = store.get(MODEL_CACHE_KEY);
      req.onsuccess = () => {
        const rec = req.result as CachedModelRecord | undefined;
        if (rec && rec.bytes && rec.bytes.byteLength > 0) {
          resolve({ cached: true, size: rec.size || rec.bytes.byteLength });
        } else {
          resolve({ cached: false, size: 0 });
        }
      };
      req.onerror = () => resolve({ cached: false, size: 0 });
    });
  } catch {
    return { cached: false, size: 0 };
  }
}

export async function clearAllModelCaches(): Promise<void> {
  if (typeof indexedDB !== 'undefined') {
    try {
      const db = await openModelDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(MODEL_STORE_NAME, 'readwrite');
        const store = tx.objectStore(MODEL_STORE_NAME);
        const req = store.delete(MODEL_CACHE_KEY);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {
      // ignore
    }
  }
  if (typeof caches !== 'undefined') {
    try {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.includes('schulhub') || k.includes('model'))
          .map((k) => caches.delete(k))
      );
    } catch {
      // ignore
    }
  }
}
