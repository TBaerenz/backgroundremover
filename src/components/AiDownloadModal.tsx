import React from 'react';
import { Cpu, ShieldCheck, X, Sparkles } from 'lucide-react';
import { AiModelId, ModelDownloadProgress } from '../types/editor';
import { AI_MODELS, formatMegabytes } from '../utils/modelCache';

interface AiDownloadModalProps {
  open: boolean;
  modelId: AiModelId;
  progress: ModelDownloadProgress;
  onCancel: () => void;
}

export const AiDownloadModal: React.FC<AiDownloadModalProps> = ({
  open,
  modelId,
  progress,
  onCancel,
}) => {
  if (!open) return null;

  const modelName = AI_MODELS[modelId].shortLabel;
  const phaseText =
    progress.phase === 'downloading'
      ? `KI-Modell (${modelName}) wird einmalig heruntergeladen …`
      : progress.phase === 'initializing'
      ? 'Lokale Laufzeitumgebung (WebGPU / WebAssembly) wird gestartet …'
      : `Motiv wird mit ${modelName} lokal freigestellt …`;

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby="ai-download-title"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="pointer-events-none fixed inset-x-0 top-0 bottom-14 z-30 flex items-center justify-center p-4"
    >
      <div
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className="pointer-events-auto w-full max-w-md rounded-xl border border-slate-700 bg-[#141820]/95 p-5 shadow-2xl backdrop-blur-md"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
              {progress.phase === 'inferring' ? (
                <Sparkles className="h-4 w-4" />
              ) : (
                <Cpu className="h-4 w-4" />
              )}
            </div>
            <div>
              <h3
                id="ai-download-title"
                className="font-display text-base font-semibold text-slate-100"
              >
                Lokale KI-Freistellung
              </h3>
              <p className="text-xs text-slate-400">{phaseText}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Vorgang abbrechen"
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Progress Bar */}
        <div className="mt-5">
          <div className="mb-1.5 flex items-center justify-between text-xs font-mono-tabular">
            <span className="text-slate-300">
              {formatMegabytes(progress.loadedBytes)} /{' '}
              {formatMegabytes(progress.totalBytes)}
            </span>
            <span className="font-semibold text-sky-400">{progress.percent} %</span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-sky-500 transition-[width] duration-150"
              style={{ width: `${Math.max(4, progress.percent)}%` }}
            />
          </div>
        </div>

        {/* Transparency Note */}
        <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-slate-800 bg-[#0e1218] p-3 text-xs leading-relaxed text-slate-300">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          <div>
            Das KI-Modell wird <strong className="text-slate-100">einmalig</strong> in
            deinen lokalen Browser-Cache geladen (spart Schul-WLAN) und läuft im
            Hintergrund. <strong className="text-slate-100">Kein Bild</strong> verlässt
            dein Gerät.
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-400">
            Bei Abbruch bleiben keine Datenreste im Cache.
          </span>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-slate-100 transition-colors hover:border-rose-500/60 hover:bg-rose-950/40 whitespace-nowrap shrink-0"
          >
            Abbrechen
          </button>
        </div>
      </div>
    </div>
  );
};
