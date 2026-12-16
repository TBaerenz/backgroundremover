import type * as OrtType from 'onnxruntime-web';
import { AiModelId } from '../types/editor';
import {
  AI_MODELS,
  MODEL_DB_NAME,
  MODEL_STORE_NAME,
} from '../utils/modelCache';

interface RunInferenceMessage {
  type: 'run';
  jobId: string;
  modelId: AiModelId;
  rgba: ArrayBuffer;
  width: number;
  height: number;
  modelUrl: string;
  modelUrls?: string[];
  ortBaseUrl: string;
}

interface CancelMessage {
  type: 'cancel';
  jobId?: string;
}

type WorkerInMessage = RunInferenceMessage | CancelMessage;

let activeAbortController: AbortController | null = null;
const cachedSessions = new Map<AiModelId, OrtType.InferenceSession>();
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

async function readModelFromIdb(cacheKey: string): Promise<ArrayBuffer | null> {
  try {
    const db = await openWorkerDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(MODEL_STORE_NAME, 'readonly');
      const store = tx.objectStore(MODEL_STORE_NAME);
      const req = store.get(cacheKey);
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

async function writeModelToIdb(cacheKey: string, bytes: ArrayBuffer): Promise<void> {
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
        cacheKey
      );
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Ignore storage quota errors
  }
}

async function fetchModelWithProgress(
  modelUrls: string[],
  approxBytes: number,
  jobId: string,
  signal: AbortSignal
): Promise<ArrayBuffer> {
  const chunks: Uint8Array[] = [];
  let loadedBytes = 0;
  const totalBytes = approxBytes > 0 ? approxBytes : 1;

  for (const partUrl of modelUrls) {
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const response = await fetch(partUrl, { signal, cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`Modell konnte nicht geladen werden (HTTP ${response.status} für ${partUrl}).`);
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      throw new Error(
        `Modelldatei fehlt auf dem Server (HTML-Antwort statt ONNX für ${partUrl}). Bitte Seite neu laden (Strg+F5) oder Deployment aktualisieren.`
      );
    }

    if (!response.body) {
      const buf = await response.arrayBuffer();
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const arr = new Uint8Array(buf);
      chunks.push(arr);
      loadedBytes += arr.byteLength;
      self.postMessage({
        type: 'progress',
        jobId,
        loadedBytes,
        totalBytes: Math.max(totalBytes, loadedBytes),
        percent: Math.min(99, Math.round((loadedBytes / Math.max(totalBytes, loadedBytes)) * 100)),
        phase: 'downloading',
      });
      continue;
    }

    const reader = response.body.getReader();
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
        const effectiveTotal = Math.max(totalBytes, loadedBytes);
        const percent = Math.min(99, Math.round((loadedBytes / effectiveTotal) * 100));
        self.postMessage({
          type: 'progress',
          jobId,
          loadedBytes,
          totalBytes: effectiveTotal,
          percent,
          phase: 'downloading',
        });
      }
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

async function ensureOrt(ortBaseUrl: string): Promise<{
  ort: typeof OrtType;
  backend: 'webgpu' | 'wasm-single';
}> {
  if (cachedOrt) {
    return { ort: cachedOrt, backend: activeBackend };
  }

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
      cachedOrt = webgpuOrt;
      activeBackend = 'webgpu';
      return { ort: webgpuOrt, backend: 'webgpu' };
    } catch {
      // Fall back cleanly to WASM
    }
  }

  const wasmOrt = (await import('onnxruntime-web/wasm')) as unknown as typeof OrtType;
  wasmOrt.env.wasm.wasmPaths = ortBaseUrl;
  wasmOrt.env.wasm.numThreads = 1;
  wasmOrt.env.wasm.simd = true;
  wasmOrt.env.wasm.proxy = false;
  cachedOrt = wasmOrt;
  activeBackend = 'wasm-single';
  return { ort: wasmOrt, backend: 'wasm-single' };
}

async function ensureSession(
  modelId: AiModelId,
  modelUrls: string[],
  ortBaseUrl: string,
  jobId: string,
  signal: AbortSignal
): Promise<{ session: OrtType.InferenceSession; ort: typeof OrtType }> {
  const existing = cachedSessions.get(modelId);
  if (existing && cachedOrt) {
    return { session: existing, ort: cachedOrt };
  }

  const cfg = AI_MODELS[modelId];
  let modelBytes = await readModelFromIdb(cfg.cacheKey);
  if (!modelBytes) {
    modelBytes = await fetchModelWithProgress(
      modelUrls,
      cfg.approxBytes,
      jobId,
      signal
    );
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    await writeModelToIdb(cfg.cacheKey, modelBytes);
    self.postMessage({
      type: 'cached',
      modelId,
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

  const { ort, backend } = await ensureOrt(ortBaseUrl);
  let session: OrtType.InferenceSession;
  try {
    session = await ort.InferenceSession.create(modelBytes, {
      executionProviders: [backend === 'webgpu' ? 'webgpu' : 'wasm'],
      graphOptimizationLevel: 'all',
    });
  } catch {
    // Fallback to WASM if WebGPU fails on a specific quantized op
    const wasmOrt = (await import('onnxruntime-web/wasm')) as unknown as typeof OrtType;
    wasmOrt.env.wasm.wasmPaths = ortBaseUrl;
    wasmOrt.env.wasm.numThreads = 1;
    wasmOrt.env.wasm.simd = true;
    wasmOrt.env.wasm.proxy = false;
    cachedOrt = wasmOrt;
    activeBackend = 'wasm-single';
    session = await wasmOrt.InferenceSession.create(modelBytes, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
  }

  cachedSessions.set(modelId, session);
  return { session, ort: cachedOrt! };
}

/**
 * True bilinear downsampling + model-specific normalization for clean edges and accurate saliency.
 */
function preprocessToTensor(
  ort: typeof OrtType,
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  modelId: AiModelId
): OrtType.Tensor {
  const cfg = AI_MODELS[modelId];
  const size = cfg.inputSize;
  const chw = new Float32Array(1 * 3 * size * size);
  const [meanR, meanG, meanB] = cfg.mean;
  const [stdR, stdG, stdB] = cfg.std;
  const plane = size * size;

  for (let y = 0; y < size; y++) {
    const sy = ((y + 0.5) * srcH) / size - 0.5;
    const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));

    for (let x = 0; x < size; x++) {
      const sx = ((x + 0.5) * srcW) / size - 0.5;
      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));

      const p00 = (y0 * srcW + x0) * 4;
      const p10 = (y0 * srcW + x1) * 4;
      const p01 = (y1 * srcW + x0) * 4;
      const p11 = (y1 * srcW + x1) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const r =
        (rgba[p00] * w00 + rgba[p10] * w10 + rgba[p01] * w01 + rgba[p11] * w11) /
        255;
      const g =
        (rgba[p00 + 1] * w00 +
          rgba[p10 + 1] * w10 +
          rgba[p01 + 1] * w01 +
          rgba[p11 + 1] * w11) /
        255;
      const b =
        (rgba[p00 + 2] * w00 +
          rgba[p10 + 2] * w10 +
          rgba[p01 + 2] * w01 +
          rgba[p11 + 2] * w11) /
        255;

      const outIdx = y * size + x;
      chw[outIdx] = (r - meanR) / stdR;
      chw[plane + outIdx] = (g - meanG) / stdG;
      chw[plane * 2 + outIdx] = (b - meanB) / stdB;
    }
  }

  return new ort.Tensor('float32', chw, [1, 3, size, size]);
}

/**
 * Postprocesses model probability map [0..1] into a crisp yet anti-aliased alpha mask:
 * avoids turning uncertain foreground areas semi-transparent while removing background haze.
 */
function postprocessOutput(
  outputData: Float32Array,
  modelSize: number,
  outW: number,
  outH: number
): Uint8Array {
  const total = modelSize * modelSize;
  let minVal = Infinity;
  let maxVal = -Infinity;

  for (let i = 0; i < total; i++) {
    const v = outputData[i];
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }

  const range = maxVal - minVal;
  const norm = new Uint8Array(total);

  // Only normalize if dynamic range is meaningful; preserve solid foreground confidence
  const useMinMax = range > 0.15 && maxVal <= 1.05 && minVal >= -0.05;
  for (let i = 0; i < total; i++) {
    let p = useMinMax ? (outputData[i] - minVal) / range : outputData[i];
    p = Math.max(0, Math.min(1, p));
    // Soft foreground-preserving contrast ramp:
    // < 0.08 -> 0 (clean background), > 0.78 -> 255 (solid foreground, no holes!)
    let alpha: number;
    if (p <= 0.08) {
      alpha = 0;
    } else if (p >= 0.78) {
      alpha = 1;
    } else {
      const t = (p - 0.08) / (0.78 - 0.08);
      alpha = t * t * (3 - 2 * t);
    }
    norm[i] = Math.round(alpha * 255);
  }

  // Bilinear resize from modelSize x modelSize to outW x outH
  const mask = new Uint8Array(outW * outH);
  for (let y = 0; y < outH; y++) {
    const sy = ((y + 0.5) * modelSize) / outH - 0.5;
    const y0 = Math.max(0, Math.min(modelSize - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(modelSize - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));

    for (let x = 0; x < outW; x++) {
      const sx = ((x + 0.5) * modelSize) / outW - 0.5;
      const x0 = Math.max(0, Math.min(modelSize - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(modelSize - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));

      const v00 = norm[y0 * modelSize + x0];
      const v10 = norm[y0 * modelSize + x1];
      const v01 = norm[y1 * modelSize + x0];
      const v11 = norm[y1 * modelSize + x1];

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
    const modelId: AiModelId = msg.modelId || 'isnet';
    const cfg = AI_MODELS[modelId];

    try {
      const modelUrls =
        msg.modelUrls && msg.modelUrls.length > 0 ? msg.modelUrls : [msg.modelUrl];
      const { session, ort } = await ensureSession(
        modelId,
        modelUrls,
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
        loadedBytes: cfg.approxBytes,
        totalBytes: cfg.approxBytes,
        percent: 100,
        phase: 'inferring',
        backend: activeBackend,
      });

      const rgba = new Uint8ClampedArray(msg.rgba);
      const inputTensor = preprocessToTensor(
        ort,
        rgba,
        msg.width,
        msg.height,
        modelId
      );
      const inputName = session.inputNames[0] || 'input';
      const feeds: Record<string, OrtType.Tensor> = { [inputName]: inputTensor };
      const results = await session.run(feeds);

      if (controller.signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const outputName = session.outputNames[0];
      const outputTensor = results[outputName];
      const mask = postprocessOutput(
        outputTensor.data as Float32Array,
        cfg.inputSize,
        msg.width,
        msg.height
      );

      const maskBuffer = mask.buffer;
      (self as unknown as Worker).postMessage(
        {
          type: 'result',
          jobId: msg.jobId,
          modelId,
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
