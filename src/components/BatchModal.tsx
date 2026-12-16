import React, { useState } from 'react';
import {
  X,
  Upload,
  Download,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Grid,
  Wand2,
} from 'lucide-react';
import { BatchItem } from '../types/editor';
import {
  canvasToPngUint8Array,
  isSupportedImageFile,
  loadImageFileToDocument,
  renderFinalCompositionCanvas,
} from '../utils/canvasRender';
import {
  detectAndRemoveCheckerboard,
  floodFillMask,
} from '../utils/maskAlgorithms';
import { aiSegmentationClient } from '../utils/aiSegmentationClient';
import { createZipBlob } from '../utils/batchZip';

type BatchStrategy = 'ai' | 'checkerboard' | 'white-wand';

interface BatchModalProps {
  open: boolean;
  onClose: () => void;
  onModelCached: (size: number) => void;
  initialFiles?: File[];
}

export const BatchModal: React.FC<BatchModalProps> = ({
  open,
  onClose,
  onModelCached,
  initialFiles,
}) => {
  const [items, setItems] = useState<BatchItem[]>([]);
  const [strategy, setStrategy] = useState<BatchStrategy>('ai');
  const [running, setRunning] = useState(false);

  React.useEffect(() => {
    if (open && initialFiles && initialFiles.length > 0) {
      addFiles(initialFiles);
    }
  }, [open, initialFiles]);

  if (!open) return null;

  const addFiles = (files: FileList | File[]) => {
    const list = Array.from(files).filter(isSupportedImageFile);
    if (list.length === 0) return;
    const mapped: BatchItem[] = list.map((file, idx) => ({
      id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      name: file.name,
      file,
      width: 0,
      height: 0,
      status: 'pending',
    }));
    setItems((prev) => [...prev, ...mapped]);
  };

  const runBatch = async () => {
    if (running || items.length === 0) return;
    setRunning(true);

    for (const item of items) {
      if (item.status === 'done') continue;
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id ? { ...it, status: 'processing' } : it
        )
      );

      try {
        const doc = await loadImageFileToDocument(item.file);
        let mask = doc.baseMask;

        if (strategy === 'ai') {
          const res = await aiSegmentationClient.runSegmentation({
            modelId: 'isnet',
            rgba: doc.workRgba,
            width: doc.workWidth,
            height: doc.workHeight,
            onProgress: () => {},
            onModelCached,
            onBackendDetected: () => {},
          });
          mask = res.mask;
        } else if (strategy === 'checkerboard') {
          const res = detectAndRemoveCheckerboard(
            doc.workRgba,
            doc.baseMask,
            doc.workWidth,
            doc.workHeight
          );
          mask = res.mask;
        } else {
          // Corner flood fill for white/solid background
          mask = floodFillMask(
            doc.workRgba,
            doc.baseMask,
            doc.workWidth,
            doc.workHeight,
            0,
            0,
            24,
            true
          );
        }

        const nextDoc = { ...doc, baseMask: mask };
        const finalCanvas = await renderFinalCompositionCanvas(
          nextDoc,
          { feather: 1, choke: 0, decontaminate: 35 },
          { autoTrim: false, padding: 0, aspect: 'original' },
          {
            dropShadow: false,
            shadowBlur: 16,
            shadowOffsetY: 8,
            shadowOpacity: 0.35,
            outline: false,
            outlineSize: 6,
            outlineColor: '#ffffff',
            backgroundType: 'transparent',
            solidColor: '#ffffff',
            gradientFrom: '#0f172a',
            gradientTo: '#1e293b',
            backgroundImageUrl: null,
          },
          true
        );

        const pngBytes = await canvasToPngUint8Array(finalCanvas);
        const previewBlob = new Blob([new Uint8Array(pngBytes)], {
          type: 'image/png',
        });
        const previewUrl = URL.createObjectURL(previewBlob);

        setItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  width: doc.originalWidth,
                  height: doc.originalHeight,
                  status: 'done',
                  resultPng: pngBytes,
                  previewUrl,
                }
              : it
          )
        );
      } catch (err) {
        setItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  status: 'error',
                  errorMessage:
                    err instanceof Error ? err.message : 'Fehler beim Verarbeiten',
                }
              : it
          )
        );
      }
    }

    setRunning(false);
  };

  const downloadZip = () => {
    const ready = items.filter((it) => it.status === 'done' && it.resultPng);
    if (ready.length === 0) return;
    const zipBlob = createZipBlob(
      ready.map((it) => ({
        name: it.name.replace(/\.[^.]+$/, '') + '-freigestellt.png',
        data: it.resultPng!,
      }))
    );
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'schulhub-freisteller-stapel.zip';
    a.click();
    URL.revokeObjectURL(url);
  };

  const doneCount = items.filter((i) => i.status === 'done').length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-[#12161e] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2
              id="batch-modal-title"
              className="font-display text-base font-semibold text-slate-100"
            >
              Lokale Stapelverarbeitung (Batch-Export als ZIP)
            </h2>
            <p className="text-xs text-slate-400">
              Alle Bilder werden nacheinander lokal im Browser freigestellt und als ZIP gepackt.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Stapelverarbeitung schließen"
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Strategy Selector */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-300 mr-1">
              Methode:
            </span>
            <button
              type="button"
              onClick={() => setStrategy('ai')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                strategy === 'ai'
                  ? 'border-sky-500 bg-sky-500/15 text-sky-200'
                  : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:text-white'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              KI-Freistellung
            </button>
            <button
              type="button"
              onClick={() => setStrategy('checkerboard')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                strategy === 'checkerboard'
                  ? 'border-sky-500 bg-sky-500/15 text-sky-200'
                  : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:text-white'
              }`}
            >
              <Grid className="h-3.5 w-3.5" />
              Schachbrett-Entferner
            </button>
            <button
              type="button"
              onClick={() => setStrategy('white-wand')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                strategy === 'white-wand'
                  ? 'border-sky-500 bg-sky-500/15 text-sky-200'
                  : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:text-white'
              }`}
            >
              <Wand2 className="h-3.5 w-3.5" />
              Außenfarbe (Ecke)
            </button>
          </div>

          {/* File picker */}
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-700 bg-[#0d1016] px-4 py-6 text-center transition-colors hover:border-sky-500/70">
            <Upload className="h-6 w-6 text-sky-400" />
            <span className="mt-2 text-sm font-medium text-slate-200">
              Mehrere Bilder auswählen (PNG, JPG, WebP, AVIF, BMP, SVG)
            </span>
            <input
              type="file"
              multiple
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) addFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </label>

          {items.length > 0 && (
            <ul className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-[#0e1218]">
              {items.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {item.previewUrl ? (
                      <img
                        src={item.previewUrl}
                        alt={item.name}
                        className="h-9 w-9 rounded border border-slate-700 object-contain checkerboard-bg shrink-0"
                      />
                    ) : (
                      <div className="h-9 w-9 rounded border border-slate-800 bg-slate-900 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-200">
                        {item.name}
                      </p>
                      <p className="font-mono-tabular text-[11px] text-slate-400">
                        {item.width > 0
                          ? `${item.width} × ${item.height} px`
                          : `${Math.round(item.file.size / 1024)} KB`}
                      </p>
                    </div>
                  </div>

                  <div className="shrink-0">
                    {item.status === 'pending' && (
                      <span className="text-slate-400">Wartend</span>
                    )}
                    {item.status === 'processing' && (
                      <span className="inline-flex items-center gap-1.5 text-sky-400">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Läuft …
                      </span>
                    )}
                    {item.status === 'done' && (
                      <span className="inline-flex items-center gap-1 text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Fertig
                      </span>
                    )}
                    {item.status === 'error' && (
                      <span className="inline-flex items-center gap-1 text-rose-400">
                        <AlertCircle className="h-3.5 w-3.5" />
                        {item.errorMessage || 'Fehler'}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-800 bg-[#0d1016] px-5 py-3">
          <button
            type="button"
            onClick={() => setItems([])}
            disabled={running || items.length === 0}
            className="text-xs text-slate-400 hover:text-slate-200 disabled:opacity-40"
          >
            Liste leeren
          </button>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={runBatch}
              disabled={running || items.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 border border-slate-700 px-3.5 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-40"
            >
              {running ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-sky-400" />
              )}
              Alle freistellen ({items.length})
            </button>

            <button
              type="button"
              onClick={downloadZip}
              disabled={doneCount === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              Als ZIP laden ({doneCount})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
