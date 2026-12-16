import React, { useState, useRef, useEffect } from 'react';
import { HelpCircle, X } from 'lucide-react';

interface ToolHelpPopoverProps {
  title: string;
  techType: 'Neuronales Netz (KI)' | 'Klassischer Pixel-Algorithmus';
  explanation: string;
  tip: string;
}

export const ToolHelpPopover: React.FC<ToolHelpPopoverProps> = ({
  title,
  techType,
  explanation,
  tip,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClickOutside);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label={`Unter der Haube: ${title}`}
        aria-expanded={open}
        className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-800 hover:text-sky-300 focus-visible:outline-2 focus-visible:outline-sky-400"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={`Info zu ${title}`}
          className="fixed left-4 right-4 bottom-16 z-50 md:absolute md:left-full md:right-auto md:bottom-auto md:top-0 md:ml-2.5 md:w-80 rounded-lg border border-slate-700 bg-[#141820] p-3.5 text-left shadow-xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-medium text-sky-400">{techType}</p>
              <h4 className="font-display text-sm font-semibold text-slate-100">
                {title}
              </h4>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Info schließen"
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-300">
            {explanation}
          </p>
          <p className="mt-2.5 border-t border-slate-800 pt-2 text-[11px] leading-relaxed text-slate-400">
            <strong className="text-slate-200">Selbst prüfen:</strong> {tip}
          </p>
        </div>
      )}
    </div>
  );
};
