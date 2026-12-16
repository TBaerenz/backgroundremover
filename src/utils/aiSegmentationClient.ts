import {
  AiModelId,
  InferenceBackend,
  ModelDownloadProgress,
} from '../types/editor';
import { AI_MODELS } from './modelCache';

export interface RunSegmentationOptions {
  modelId?: AiModelId;
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  onProgress: (progress: ModelDownloadProgress) => void;
  onModelCached: (sizeBytes: number) => void;
  onBackendDetected: (backend: InferenceBackend) => void;
}

function getAppRootUrl(): string {
  if (import.meta.env.PROD) {
    return new URL('../', import.meta.url).href;
  }
  return new URL('/', window.location.href).href;
}

class AiSegmentationClient {
  private worker: Worker | null = null;
  private activeJobId: string | null = null;
  private activeReject: ((err: Error) => void) | null = null;

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(
        new URL('../workers/aiWorker.ts', import.meta.url),
        { type: 'module' }
      );
    }
    return this.worker;
  }

  public runSegmentation(options: RunSegmentationOptions): Promise<{
    mask: Uint8Array;
    backend: InferenceBackend;
    modelId: AiModelId;
  }> {
    const worker = this.ensureWorker();
    const modelId: AiModelId = options.modelId || 'isnet';
    const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    this.activeJobId = jobId;

    const appRoot = getAppRootUrl();
    const modelCfg = AI_MODELS[modelId];
    const modelUrls = (
      modelCfg.parts && modelCfg.parts.length > 0 ? modelCfg.parts : [modelCfg.path]
    ).map((p) => new URL(p.replace(/^\.\//, ''), appRoot).href);
    const modelUrl = modelUrls[0];
    const ortBaseUrl = new URL('ort/', appRoot).href;
    const rgbaCopy = new Uint8ClampedArray(options.rgba);

    return new Promise((resolve, reject) => {
      this.activeReject = reject;

      const handleMessage = (event: MessageEvent) => {
        const data = event.data;
        if (!data) return;

        if (data.type === 'cached') {
          options.onModelCached(data.size);
          return;
        }

        if (data.jobId !== jobId) return;

        if (data.type === 'progress') {
          if (data.backend) {
            options.onBackendDetected(data.backend);
          }
          options.onProgress({
            loadedBytes: data.loadedBytes,
            totalBytes: data.totalBytes,
            percent: data.percent,
            phase: data.phase,
          });
        } else if (data.type === 'result') {
          cleanup();
          options.onBackendDetected(data.backend || 'wasm-single');
          resolve({
            mask: new Uint8Array(data.mask as ArrayBuffer),
            backend: data.backend || 'wasm-single',
            modelId: data.modelId || modelId,
          });
        } else if (data.type === 'aborted') {
          cleanup();
          const abortErr = new Error('ABORTED');
          abortErr.name = 'AbortError';
          reject(abortErr);
        } else if (data.type === 'error') {
          cleanup();
          reject(new Error(data.message || 'KI-Berechnung fehlgeschlagen.'));
        }
      };

      const handleError = (err: ErrorEvent) => {
        cleanup();
        reject(new Error(err.message || 'Web Worker konnte nicht gestartet werden.'));
      };

      const cleanup = () => {
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
        if (this.activeJobId === jobId) {
          this.activeJobId = null;
          this.activeReject = null;
        }
      };

      worker.addEventListener('message', handleMessage);
      worker.addEventListener('error', handleError);

      worker.postMessage(
        {
          type: 'run',
          jobId,
          modelId,
          rgba: rgbaCopy.buffer,
          width: options.width,
          height: options.height,
          modelUrl,
          modelUrls,
          ortBaseUrl,
        },
        [rgbaCopy.buffer]
      );
    });
  }

  public cancelActive(): void {
    if (this.worker && this.activeJobId) {
      this.worker.postMessage({ type: 'cancel', jobId: this.activeJobId });
    }
    if (this.activeReject) {
      const err = new Error('ABORTED');
      err.name = 'AbortError';
      this.activeReject(err);
      this.activeReject = null;
      this.activeJobId = null;
    }
  }

  public resetSession(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.activeJobId = null;
    this.activeReject = null;
  }
}

export const aiSegmentationClient = new AiSegmentationClient();
