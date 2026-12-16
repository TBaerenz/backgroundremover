import React from 'react';
import { ShieldCheck, Trash2, ExternalLink, Scale, X } from 'lucide-react';
import { InferenceBackend, ModelCacheState } from '../types/editor';
import { formatMegabytes } from '../utils/modelCache';

interface PrivacyStatusBarProps {
  cacheState: ModelCacheState;
  cachedBytes: number;
  backend: InferenceBackend;
  showNudge: boolean;
  onDismissNudge: () => void;
  onOpenPrivacy: () => void;
  onClearCache: () => void;
}

export const PrivacyStatusBar: React.FC<PrivacyStatusBarProps> = ({
  cacheState,
  cachedBytes,
  backend,
  showNudge,
  onDismissNudge,
  onOpenPrivacy,
  onClearCache,
}) => {
  const backendLabel =
    backend === 'webgpu'
      ? 'WebGPU'
      : backend === 'wasm-single'
      ? 'WASM'
      : null;

  const modelStatusText =
    cacheState === 'cached'
      ? `KI-Modell: Im Browser-Cache (${formatMegabytes(cachedBytes)}${backendLabel ? ` · ${backendLabel}` : ''})`
      : cacheState === 'downloading'
      ? 'KI-Modell: Wird lokal geladen …'
      : 'KI-Modell: Nicht geladen (0 MB)';

  return (
    <footer
      aria-label="Status- und Datenschutzleiste"
      className={`relative z-40 border-t border-slate-800/90 bg-[#0e1116] px-4 py-2 text-xs text-slate-300 transition-colors ${
        showNudge ? 'privacy-glow-pulse border-sky-400/70' : ''
      }`}
    >
      {showNudge && (
        <div
          role="status"
          className="absolute bottom-full right-4 mb-2.5 flex max-w-sm items-start gap-2.5 rounded-lg border border-sky-500/40 bg-[#151c26] px-3.5 py-2.5 text-xs text-slate-100 shadow-lg"
        >
          <button
            type="button"
            onClick={() => {
              onDismissNudge();
              onOpenPrivacy();
            }}
            className="text-left leading-relaxed hover:text-sky-200 focus-visible:outline-2 focus-visible:outline-sky-400"
          >
            Wartezeit? Schau dir kurz an, was gerade wirklich mit deinen Daten passiert ↓
          </button>
          <button
            type="button"
            onClick={onDismissNudge}
            aria-label="Hinweis ausblenden"
            className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-x-5 gap-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5 font-medium text-emerald-400 whitespace-nowrap">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            100 % lokal im Browser
          </span>
          <span aria-hidden="true" className="text-slate-600">
            |
          </span>
          <span className="font-mono-tabular text-slate-300 whitespace-nowrap">
            0 Bytes Bilddaten gesendet
          </span>
          <span aria-hidden="true" className="hidden sm:inline text-slate-600">
            ·
          </span>
          <span className="font-mono-tabular text-slate-400 whitespace-nowrap">
            {modelStatusText}
          </span>
          {cacheState === 'cached' && (
            <button
              type="button"
              onClick={onClearCache}
              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-3 w-3" />
              Cache leeren
            </button>
          )}
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <a
            href="https://github.com/TBaerenz/backgroundremover"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-slate-300 underline decoration-slate-700 underline-offset-4 transition-colors hover:text-sky-300 hover:decoration-sky-400 whitespace-nowrap shrink-0"
          >
            GitHub-Quellcode
            <ExternalLink className="h-3 w-3" />
          </a>

          <button
            type="button"
            onClick={onOpenPrivacy}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-[#171c24] px-3 py-1 text-xs font-medium text-slate-100 transition-colors hover:border-sky-500/60 hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Scale className="h-3.5 w-3.5 text-sky-400" />
            Datenschutz &amp; Transparenz
          </button>
        </div>
      </div>
    </footer>
  );
};
