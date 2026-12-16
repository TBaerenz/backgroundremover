import type * as OrtType from 'onnxruntime-web';
import {
  MODEL_APPROX_BYTES,
  MODEL_CACHE_KEY,
  MODEL_DB_NAME,
  MODEL_STORE_NAME,
} from '../utils/modelCache';

interface RunInferenceMessage {
  type: 'run';
  jobId: string;
  rgba: ArrayBuffer;
  width: number;
  height: number;
  modelUrl: string;
  ortBaseUrl: string;
}

interface CancelMessage {
  type: 'cancel';
  jobId?: string;
}

type WorkerInMessage = RunInferenceMessage | CancelMessage;

let activeAbortController: AbortController | null = null;
let cachedSession: OrtType.InferenceSession | null = null;
let cachedOrt: typeof OrtType | null = null;
let activeBackend: 'webgpu' | 'wasm-single' = 'wasm-single';

function openWorkerDb(): Promise<IDBDatabase> {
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

async function readModelFromIdb(): Promise<ArrayBuffer | null> {
  try {
    const db = await openWorkerDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(MODEL_STORE_NAME, 'readonly');
      const store = tx.objectStore(MODEL_STORE_NAME);
      const req = store.get(MODEL_CACHE_KEY);
      req.onsuccess = () => {
        const rec = req.result as { bytes?: ArrayBuffer } | undefined;
        resolve(rec?.bytes && rec.bytes.byteLength > 0 ? rec.bytes : null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function writeModelToIdb(bytes: ArrayBuffer): Promise<void> {
  try {
    const db = await openWorkerDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MODEL_STORE_NAME, 'readwrite');
      const store = tx.objectStore(MODEL_STORE_NAME);
      const req = store.put(
        {
          bytes,
          size: bytes.byteLength,
          cachedAt: Date.now(),
        },
        MODEL_CACHE_KEY
      );
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Ignore storage quota failures
  }
}

async function fetchModelWithProgress(
  modelUrl: string,
  jobId: string,
  signal: AbortSignal
): Promise<ArrayBuffer> {
  const response = await fetch(modelUrl, { signal, cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Modell konnte nicht geladen werden (HTTP ${response.status}).`);
  }

  const headerLength = Number(response.headers.get('content-length')) || MODEL_APPROX_BYTES;
  const totalBytes = headerLength > 0 ? headerLength : MODEL_APPROX_BYTES;

  if (!response.body) {
    const buf = await response.arrayBuffer();
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    self.postMessage({
      type: 'progress',
      jobId,
      loadedBytes: buf.byteLength,
      totalBytes: buf.byteLength,
      percent: 100,
      phase: 'downloading',
    });
    return buf;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loadedBytes = 0;

  while (true) {
    if (signal.aborted) {
      await reader.cancel();
      throw new DOMException('Aborted', 'AbortError');
    }
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loadedBytes += value.byteLength;
      const percent = Math.min(99, Math.round((loadedBytes / totalBytes) * 100));
      self.postMessage({
        type: 'progress',
        jobId,
        loadedBytes,
        totalBytes,
        percent,
        phase: 'downloading',
      });
    }
  }

  if (signal.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const merged = new Uint8Array(loadedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  self.postMessage({
    type: 'progress',
    jobId,
    loadedBytes,
    totalBytes: loadedBytes,
    percent: 100,
    phase: 'downloading',
  });

  return merged.buffer;
}

async function ensureSession(
  modelUrl: string,
  ortBaseUrl: string,
  jobId: string,
  signal: AbortSignal
): Promise<{ session: OrtType.InferenceSession; ort: typeof OrtType }> {
  if (cachedSession && cachedOrt) {
    return { session: cachedSession, ort: cachedOrt };
  }

  let modelBytes = await readModelFromIdb();
  if (!modelBytes) {
    modelBytes = await fetchModelWithProgress(modelUrl, jobId, signal);
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    await writeModelToIdb(modelBytes);
    self.postMessage({
      type: 'cached',
      size: modelBytes.byteLength,
    });
  }

  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  self.postMessage({
    type: 'progress',
    jobId,
    loadedBytes: modelBytes.byteLength,
    totalBytes: modelBytes.byteLength,
    percent: 100,
    phase: 'initializing',
  });

  let hasWebGpu = false;
  try {
    const nav = self.navigator as Navigator & {
      gpu?: { requestAdapter?: () => Promise<unknown | null> };
    };
    if (nav.gpu?.requestAdapter) {
      const adapter = await nav.gpu.requestAdapter();
      hasWebGpu = Boolean(adapter);
    }
  } catch {
    hasWebGpu = false;
  }

  if (hasWebGpu) {
    try {
      const webgpuOrt = (await import('onnxruntime-web/webgpu')) as unknown as typeof OrtType;
      webgpuOrt.env.wasm.wasmPaths = ortBaseUrl;
      webgpuOrt.env.wasm.numThreads = 1;
      webgpuOrt.env.wasm.proxy = false;
      cachedSession = await webgpuOrt.InferenceSession.create(modelBytes, {
        executionProviders: ['webgpu'],
      });
      cachedOrt = webgpuOrt;
      activeBackend = 'webgpu';
      return { session: cachedSession, ort: cachedOrt };
    } catch {
      // Fall back cleanly to lightweight WASM build
    }
  }

  const wasmOrt = (await import('onnxruntime-web/wasm')) as unknown as typeof OrtType;
  wasmOrt.env.wasm.wasmPaths = ortBaseUrl;
  wasmOrt.env.wasm.numThreads = 1;
  wasmOrt.env.wasm.simd = true;
  wasmOrt.env.wasm.proxy = false;

  cachedSession = await wasmOrt.InferenceSession.create(modelBytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  cachedOrt = wasmOrt;
  activeBackend = 'wasm-single';
  return { session: cachedSession, ort: cachedOrt };
}

function preprocessToU2NetTensor(
  ort: typeof OrtType,
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number
): OrtType.Tensor {
  const size = 320;
  const chw = new Float32Array(1 * 3 * size * size);
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  const plane = size * size;

  for (let y = 0; y < size; y++) {
    const sy = Math.min(srcH - 1, Math.floor(((y + 0.5) * srcH) / size));
    for (let x = 0; x < size; x++) {
      const sx = Math.min(srcW - 1, Math.floor(((x + 0.5) * srcW) / size));
      const p = (sy * srcW + sx) * 4;
      const outIdx = y * size + x;
      chw[outIdx] = (rgba[p] / 255 - mean[0]) / std[0];
      chw[plane + outIdx] = (rgba[p + 1] / 255 - mean[1]) / std[1];
      chw[plane * 2 + outIdx] = (rgba[p + 2] / 255 - mean[2]) / std[2];
    }
  }

  return new ort.Tensor('float32', chw, [1, 3, size, size]);
}

function postprocessU2NetOutput(
  outputData: Float32Array,
  outW: number,
  outH: number
): Uint8Array {
  const size = 320;
  let minVal = Infinity;
  let maxVal = -Infinity;
  const total = size * size;

  for (let i = 0; i < total; i++) {
    const v = outputData[i];
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }

  const range = maxVal - minVal || 1;
  const norm = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const val = (outputData[i] - minVal) / range;
    norm[i] = Math.round(Math.max(0, Math.min(1, val)) * 255);
  }

  const mask = new Uint8Array(outW * outH);
  for (let y = 0; y < outH; y++) {
    const sy = ((y + 0.5) * size) / outH - 0.5;
    const y0 = Math.max(0, Math.min(size - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(size - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));

    for (let x = 0; x < outW; x++) {
      const sx = ((x + 0.5) * size) / outW - 0.5;
      const x0 = Math.max(0, Math.min(size - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(size - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));

      const v00 = norm[y0 * size + x0];
      const v10 = norm[y0 * size + x1];
      const v01 = norm[y1 * size + x0];
      const v11 = norm[y1 * size + x1];

      const top = v00 * (1 - fx) + v10 * fx;
      const bot = v01 * (1 - fx) + v11 * fx;
      mask[y * outW + x] = Math.round(top * (1 - fy) + bot * fy);
    }
  }

  return mask;
}

self.onmessage = async (event: MessageEvent<WorkerInMessage>) => {
  const msg = event.data;

  if (msg.type === 'cancel') {
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
    return;
  }

  if (msg.type === 'run') {
    if (activeAbortController) {
      activeAbortController.abort();
    }
    const controller = new AbortController();
    activeAbortController = controller;

    try {
      const { session, ort } = await ensureSession(
        msg.modelUrl,
        msg.ortBaseUrl,
        msg.jobId,
        controller.signal
      );

      if (controller.signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      self.postMessage({
        type: 'progress',
        jobId: msg.jobId,
        loadedBytes: MODEL_APPROX_BYTES,
        totalBytes: MODEL_APPROX_BYTES,
        percent: 100,
        phase: 'inferring',
        backend: activeBackend,
      });

      const rgba = new Uint8ClampedArray(msg.rgba);
      const inputTensor = preprocessToU2NetTensor(ort, rgba, msg.width, msg.height);
      const inputName = session.inputNames[0] || 'input.1';
      const feeds: Record<string, OrtType.Tensor> = { [inputName]: inputTensor };
      const results = await session.run(feeds);

      if (controller.signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const outputName = session.outputNames[0];
      const outputTensor = results[outputName];
      const mask = postprocessU2NetOutput(
        outputTensor.data as Float32Array,
        msg.width,
        msg.height
      );

      const maskBuffer = mask.buffer;
      (self as unknown as Worker).postMessage(
        {
          type: 'result',
          jobId: msg.jobId,
          mask: maskBuffer,
          backend: activeBackend,
        },
        [maskBuffer]
      );
    } catch (err) {
      const isAbort =
        err instanceof DOMException && err.name === 'AbortError';
      self.postMessage({
        type: isAbort ? 'aborted' : 'error',
        jobId: msg.jobId,
        message: isAbort
          ? 'Download abgebrochen.'
          : err instanceof Error
          ? err.message
          : 'Unbekannter KI-Fehler.',
      });
    } finally {
      if (activeAbortController === controller) {
        activeAbortController = null;
      }
    }
  }
};
