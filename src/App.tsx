import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AiModelId,
  InferenceBackend,
  LoadedImageDocument,
  ModelCacheState,
  ModelDownloadProgress,
} from './types/editor';
import {
  createAutostartTestDocument,
  isSupportedImageFile,
  loadImageFileToDocument,
} from './utils/canvasRender';
import {
  AI_MODELS,
  canShowPrivacyNudge,
  clearAllModelCaches,
  getCachedModelInfo,
  readPrivacyNudgeState,
  recordPrivacyNudgeShown,
} from './utils/modelCache';
import { aiSegmentationClient } from './utils/aiSegmentationClient';
import { StartScreen } from './components/StartScreen';
import { EditorWorkspace } from './components/EditorWorkspace';
import { PrivacyStatusBar } from './components/PrivacyStatusBar';
import { PrivacyModal } from './components/PrivacyModal';
import { AiDownloadModal } from './components/AiDownloadModal';
import { BatchModal } from './components/BatchModal';

export function App() {
  const [doc, setDoc] = useState<LoadedImageDocument | null>(null);
  const [history, setHistory] = useState<Uint8Array[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [startError, setStartError] = useState<string | null>(null);

  // Privacy & AI Cache State (0 MB loaded initially!)
  const [selectedModelId, setSelectedModelId] = useState<AiModelId>('isnet');
  const [cacheState, setCacheState] = useState<ModelCacheState>('unknown');
  const [cachedBytes, setCachedBytes] = useState(0);
  const [backend, setBackend] = useState<InferenceBackend>('unknown');
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [showNudge, setShowNudge] = useState(false);

  // AI Download / Inference state
  const [aiDialogOpen, setAiDialogOpen] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiProgress, setAiProgress] = useState<ModelDownloadProgress>({
    loadedBytes: 0,
    totalBytes: AI_MODELS.isnet.approxBytes,
    percent: 0,
    phase: 'downloading',
  });
  const [statusBanner, setStatusBanner] = useState<{
    kind: 'info' | 'success' | 'warning';
    text: string;
  } | null>(null);

  // Batch modal
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchInitialFiles, setBatchInitialFiles] = useState<File[] | undefined>(
    undefined
  );

  const nudgeTimerRef = useRef<number | null>(null);

  const refreshCacheInfo = useCallback(async () => {
    const info = await getCachedModelInfo();
    if (info.cached) {
      setCacheState('cached');
      setCachedBytes(info.size);
    } else {
      setCacheState('not-cached');
      setCachedBytes(0);
    }
  }, []);

  // Check IndexedDB cache metadata only (does not download anything!)
  useEffect(() => {
    void refreshCacheInfo();
  }, [refreshCacheInfo]);

  // Optional ?autostart=1 test entry for automated verification
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      const demo = createAutostartTestDocument();
      setDoc(demo);
      setHistory([new Uint8Array(demo.baseMask)]);
      setHistoryIndex(0);
    }
  }, []);

  const handleLoadFile = useCallback(async (file: File) => {
    if (!isSupportedImageFile(file)) {
      setStartError(
        'Dateiformat wird nicht unterstützt. Bitte PNG, JPG, WebP, AVIF, BMP oder SVG wählen.'
      );
      return;
    }
    setStartError(null);
    setStatusBanner(null);
    try {
      const loaded = await loadImageFileToDocument(file);
      setDoc(loaded);
      setHistory([new Uint8Array(loaded.baseMask)]);
      setHistoryIndex(0);
    } catch (err) {
      setStartError(
        err instanceof Error ? err.message : 'Bild konnte nicht geladen werden.'
      );
    }
  }, []);

  // Global Strg+V / Cmd+V clipboard paste handler
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void handleLoadFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleLoadFile]);

  const handleUpdateMask = useCallback(
    (nextMask: Uint8Array) => {
      setDoc((prev) => (prev ? { ...prev, baseMask: nextMask } : prev));
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIndex + 1);
        sliced.push(new Uint8Array(nextMask));
        return sliced;
      });
      setHistoryIndex((idx) => idx + 1);
    },
    [historyIndex]
  );

  const handleUndo = useCallback(() => {
    if (historyIndex <= 0) return;
    const nextIdx = historyIndex - 1;
    const restored = new Uint8Array(history[nextIdx]);
    setHistoryIndex(nextIdx);
    setDoc((prev) => (prev ? { ...prev, baseMask: restored } : prev));
  }, [history, historyIndex]);

  const handleRedo = useCallback(() => {
    if (historyIndex >= history.length - 1) return;
    const nextIdx = historyIndex + 1;
    const restored = new Uint8Array(history[nextIdx]);
    setHistoryIndex(nextIdx);
    setDoc((prev) => (prev ? { ...prev, baseMask: restored } : prev));
  }, [history, historyIndex]);

  const clearNudgeTimer = () => {
    if (nudgeTimerRef.current !== null) {
      window.clearTimeout(nudgeTimerRef.current);
      nudgeTimerRef.current = null;
    }
  };

  const handleRunAiRemoval = async () => {
    if (!doc || aiBusy) return;
    const modelCfg = AI_MODELS[selectedModelId];
    const specificCache = await getCachedModelInfo(selectedModelId);

    setAiBusy(true);
    setAiDialogOpen(true);
    setStatusBanner(null);

    if (!specificCache.cached) {
      setCacheState('downloading');
      setAiProgress({
        loadedBytes: 0,
        totalBytes: modelCfg.approxBytes,
        percent: 0,
        phase: 'downloading',
      });
    } else {
      setAiProgress({
        loadedBytes: specificCache.size || modelCfg.approxBytes,
        totalBytes: specificCache.size || modelCfg.approxBytes,
        percent: 100,
        phase: 'inferring',
      });
    }

    // Trigger waiting-time attention impulse if operation takes > 900ms (rate-limited)
    clearNudgeTimer();
    nudgeTimerRef.current = window.setTimeout(() => {
      const state = readPrivacyNudgeState();
      if (canShowPrivacyNudge(Date.now(), state)) {
        recordPrivacyNudgeShown(Date.now());
        setShowNudge(true);
      }
    }, 900);

    try {
      const res = await aiSegmentationClient.runSegmentation({
        modelId: selectedModelId,
        rgba: doc.workRgba,
        width: doc.workWidth,
        height: doc.workHeight,
        onProgress: (p) => setAiProgress(p),
        onModelCached: () => {
          void refreshCacheInfo();
        },
        onBackendDetected: (b) => setBackend(b),
      });

      handleUpdateMask(res.mask);
      void refreshCacheInfo();
      setStatusBanner({
        kind: 'success',
        text: `Motiv lokal mit ${AI_MODELS[res.modelId].shortLabel} über ${
          res.backend === 'webgpu' ? 'WebGPU' : 'WebAssembly (Single-Thread)'
        } freigestellt — 0 Bytes Bilddaten gesendet.`,
      });
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      if (isAbort) {
        setStatusBanner({
          kind: 'info',
          text: 'Download abgebrochen (keine Datenreste im Cache). Tipp: Zauberstab, Schachbrett-Entferner und Lasso funktionieren sofort und ganz ohne Download.',
        });
      } else {
        setStatusBanner({
          kind: 'warning',
          text:
            err instanceof Error
              ? err.message
              : 'KI-Freistellung konnte nicht ausgeführt werden. Du kannst Zauberstab, Schachbrett-Entferner oder Lasso nutzen.',
        });
      }
      await refreshCacheInfo();
    } finally {
      clearNudgeTimer();
      setAiBusy(false);
      setAiDialogOpen(false);
    }
  };

  const handleCancelAi = () => {
    clearNudgeTimer();
    aiSegmentationClient.cancelActive();
    setAiDialogOpen(false);
    setAiBusy(false);
  };

  const handleClearCache = async () => {
    await clearAllModelCaches();
    aiSegmentationClient.resetSession();
    setCacheState('not-cached');
    setCachedBytes(0);
    setBackend('unknown');
  };

  const interactionBlocked = aiDialogOpen || privacyOpen || batchOpen;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0b0d10] text-slate-100">
      {!doc ? (
        <StartScreen
          onSelectFile={(file) => void handleLoadFile(file)}
          onOpenBatch={(files) => {
            setBatchInitialFiles(files);
            setBatchOpen(true);
          }}
          errorMessage={startError}
        />
      ) : (
        <EditorWorkspace
          doc={doc}
          onUpdateMask={handleUpdateMask}
          onUndo={handleUndo}
          onRedo={handleRedo}
          canUndo={historyIndex > 0}
          canRedo={historyIndex < history.length - 1}
          selectedModelId={selectedModelId}
          onSelectModelId={setSelectedModelId}
          onRunAiRemoval={() => void handleRunAiRemoval()}
          aiBusy={aiBusy}
          interactionBlocked={interactionBlocked}
          statusBanner={statusBanner}
          onDismissBanner={() => setStatusBanner(null)}
          onLoadNewImage={(file) => void handleLoadFile(file)}
          onOpenBatch={() => {
            setBatchInitialFiles(undefined);
            setBatchOpen(true);
          }}
        />
      )}

      <PrivacyStatusBar
        cacheState={cacheState}
        cachedBytes={cachedBytes}
        backend={backend}
        showNudge={showNudge}
        onDismissNudge={() => setShowNudge(false)}
        onOpenPrivacy={() => {
          setShowNudge(false);
          setPrivacyOpen(true);
        }}
        onClearCache={() => void handleClearCache()}
      />

      <AiDownloadModal
        open={aiDialogOpen}
        modelId={selectedModelId}
        progress={aiProgress}
        onCancel={handleCancelAi}
      />

      <PrivacyModal
        open={privacyOpen}
        onClose={() => setPrivacyOpen(false)}
        cacheState={cacheState}
        cachedBytes={cachedBytes}
        onClearCache={handleClearCache}
      />

      <BatchModal
        open={batchOpen}
        onClose={() => {
          setBatchOpen(false);
          setBatchInitialFiles(undefined);
        }}
        onModelCached={() => {
          void refreshCacheInfo();
        }}
        initialFiles={batchInitialFiles}
      />
    </div>
  );
}

export default App;
