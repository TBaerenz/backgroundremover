import React, { useRef, useState } from 'react';
import { Upload, Clipboard, Layers, ShieldCheck } from 'lucide-react';
import { isSupportedImageFile } from '../utils/canvasRender';

interface StartScreenProps {
  onSelectFile: (file: File) => void;
  onOpenBatch: (files?: File[]) => void;
  errorMessage: string | null;
}

export const StartScreen: React.FC<StartScreenProps> = ({
  onSelectFile,
  onOpenBatch,
  errorMessage,
}) => {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const valid = Array.from(fileList).filter(isSupportedImageFile);
    if (valid.length === 0) return;
    if (valid.length > 1) {
      onOpenBatch(valid);
    } else {
      onSelectFile(valid[0]);
    }
  };

  return (
    <main className="flex flex-1 flex-col items-center justify-center px-4 py-10 sm:px-8">
      <div className="w-full max-w-2xl">
        {/* Subtle Trust Header */}
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-emerald-400">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>100 % lokal auf deinem Gerät · Keine Server-Uploads</span>
          </div>
          <h1 className="mt-3 font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-50 text-balance">
            Schul-Hub Freisteller
          </h1>
          <p className="mt-2 max-w-lg text-sm leading-relaxed text-slate-400">
            Entferne Bildhintergründe direkt im Arbeitsspeicher deines Browsers — per
            lokaler KI, Zauberstab, Schachbrett-Entferner oder Lasso.
          </p>
        </div>

        {/* Generous Drag & Drop Target (deliberately no sample images) */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
          className={`rounded-2xl border-2 border-dashed p-8 sm:p-12 text-center transition-colors ${
            dragging
              ? 'border-sky-400 bg-sky-500/10'
              : 'border-slate-700/90 bg-[#12161d] hover:border-slate-600'
          }`}
        >
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-xl border border-slate-700/80 bg-[#181d27] text-sky-400">
            <Upload className="h-6 w-6" />
          </div>

          <p className="mt-5 font-display text-lg font-semibold text-slate-100">
            Bild hierher ziehen oder aus der Zwischenablage einfügen
          </p>

          <p className="mt-1.5 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Clipboard className="h-3.5 w-3.5 text-slate-300" />
              <span className="font-mono-tabular text-slate-200">Strg+V</span> /{' '}
              <span className="font-mono-tabular text-slate-200">Cmd+V</span> für
              Screenshots
            </span>
            <span aria-hidden="true">·</span>
            <span>PNG, JPG, WebP, AVIF, BMP, SVG</span>
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 whitespace-nowrap"
            >
              <Upload className="h-4 w-4" />
              Bild auswählen
            </button>

            <button
              type="button"
              onClick={() => onOpenBatch()}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-[#181d27] px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800 whitespace-nowrap"
            >
              <Layers className="h-4 w-4 text-slate-400" />
              Stapelverarbeitung (ZIP)
            </button>
          </div>

          <input
            ref={inputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,image/avif,image/bmp,image/svg+xml"
            aria-label="Bilddatei auswählen"
            className="hidden"
            onChange={(e) => {
              handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-2.5 text-center text-xs text-rose-200"
          >
            {errorMessage}
          </div>
        )}
      </div>
    </main>
  );
};
