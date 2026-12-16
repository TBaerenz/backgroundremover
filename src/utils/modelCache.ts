import { AiModelId } from '../types/editor';

export const MODEL_DB_NAME = 'schulhub-bg-remover-cache';
export const MODEL_STORE_NAME = 'models';

export interface AiModelConfig {
  id: AiModelId;
  label: string;
  shortLabel: string;
  description: string;
  path: string;
  parts?: string[];
  cacheKey: string;
  approxBytes: number;
  inputSize: number;
  mean: [number, number, number];
  std: [number, number, number];
}

export const AI_MODELS: Record<AiModelId, AiModelConfig> = {
  isnet: {
    id: 'isnet',
    label: 'IS-Net / RMBG-1.4 (Empfohlen · 42,3 MB)',
    shortLabel: 'IS-Net (42,3 MB)',
    description: 'Hohe Präzision (1024×1024) für Personen, Haare, Tiere und komplexe Hintergründe.',
    path: './models/isnet-rmbg-00.onnx',
    parts: [
      './models/isnet-rmbg-00.onnx',
      './models/isnet-rmbg-01.onnx',
      './models/isnet-rmbg-02.onnx',
      './models/isnet-rmbg-03.onnx',
      './models/isnet-rmbg-04.onnx',
      './models/isnet-rmbg-05.onnx',
      './models/isnet-rmbg-06.onnx',
      './models/isnet-rmbg-07.onnx',
      './models/isnet-rmbg-08.onnx',
      './models/isnet-rmbg-09.onnx',
    ],
    cacheKey: 'isnet-rmbg-v1',
    approxBytes: 44_403_226,
    inputSize: 1024,
    mean: [0.5, 0.5, 0.5],
    std: [1, 1, 1],
  },
  u2netp: {
    id: 'u2netp',
    label: 'U²-Netp (Ultraleicht · 4,4 MB)',
    shortLabel: 'U²-Netp (4,4 MB)',
    description: 'Sehr kleiner Download für langsames Schul-WLAN und einfache Objekte.',
    path: './models/u2netp.onnx',
    cacheKey: 'u2netp-v1',
    approxBytes: 4_574_861,
    inputSize: 320,
    mean: [0.485, 0.456, 0.406],
    std: [0.229, 0.224, 0.225],
  },
};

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

export async function getCachedModelInfo(modelId?: AiModelId): Promise<{
  cached: boolean;
  size: number;
}> {
  if (typeof indexedDB === 'undefined') return { cached: false, size: 0 };
  try {
    const db = await openModelDb();
    if (modelId) {
      const key = AI_MODELS[modelId].cacheKey;
      return await new Promise((resolve) => {
        const tx = db.transaction(MODEL_STORE_NAME, 'readonly');
        const store = tx.objectStore(MODEL_STORE_NAME);
        const req = store.get(key);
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
    }

    // Aggregate all cached models if no specific modelId requested
    return await new Promise((resolve) => {
      const tx = db.transaction(MODEL_STORE_NAME, 'readonly');
      const store = tx.objectStore(MODEL_STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result || []) as CachedModelRecord[];
        let total = 0;
        for (const r of rows) {
          if (r?.bytes?.byteLength) total += r.size || r.bytes.byteLength;
        }
        resolve({ cached: total > 0, size: total });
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
        const req = store.clear();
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
