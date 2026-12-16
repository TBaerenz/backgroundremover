import React, { useEffect, useState } from 'react';
import {
  X,
  Trash2,
  ExternalLink,
  Plane,
  Eye,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { ModelCacheState } from '../types/editor';
import { formatMegabytes } from '../utils/modelCache';

interface PrivacySection {
  id: string;
  legalTitle: string;
  legalText: string;
  plainTitle: string;
  schoolExample: string;
  othersDo: string;
  isOpenSourceSection?: boolean;
}

const PRIVACY_SECTIONS: PrivacySection[] = [
  {
    id: 'responsible',
    legalTitle: '1. Verantwortliche Stelle & Zweck (Art. 4 Nr. 7 DSGVO)',
    legalText:
      'Dieses Angebot wird als nicht-kommerzielles, öffentliches Bildungswerkzeug für den Schul-Hub bereitgestellt. Es verfolgt ausschließlich den Zweck, Bilder im Unterricht und Schulalltag lokal auf dem Endgerät freizustellen und digitale Medienkompetenz zu fördern. Eine Registrierung oder Nutzerkonten existieren nicht.',
    plainTitle: 'Wer steckt dahinter & warum gibt es die App?',
    schoolExample:
      'Für dein Referat, das Schulplakat oder den Schülerausweis brauchst du ein freigestelltes Foto. Du kannst sofort loslegen – ohne E-Mail-Adresse, ohne Passwort und ohne Bezahlschranke.',
    othersDo:
      'Kommerzielle Anbieter verlangen oft nach 1–2 Bildern ein Konto, beschränken kostenlose Downloads auf niedrige Auflösung oder blenden Abos ein.',
  },
  {
    id: 'local-processing',
    legalTitle: '2. Rein lokale Client-Side-Verarbeitung (Art. 5, 25 DSGVO)',
    legalText:
      'Sämtliche geladenen Bilddateien sowie die daraus berechneten Transparenzmasken und Exporte werden ausschließlich flüchtig im Arbeitsspeicher (RAM) des lokalen Browsers mittels HTML5 Canvas, WebGPU bzw. WebAssembly verarbeitet. Es findet zu keinem Zeitpunkt ein Upload, eine Zwischenspeicherung oder eine serverseitige Auswertung von Bilddaten statt.',
    plainTitle: 'Deine Fotos verlassen niemals dein Gerät',
    schoolExample:
      'Wenn du ein Klassenfoto oder ein eigenes Kunstwerk einfügst, rechnet allein dein Laptop, Tablet oder Smartphone. Das kannst du sofort testen: Schalte nach dem Laden der Seite das WLAN aus (Flugmodus) – alle Werkzeuge funktionieren weiter!',
    othersDo:
      'Klassische Online-Freisteller laden dein Originalbild über das Internet auf fremde Cloud-Server, rechnen dort und speichern Dateien teils 24 Stunden oder nutzen Motive für eigenes KI-Training.',
  },
  {
    id: 'hosting-logfiles',
    legalTitle: '3. Statisches Hosting über GitHub Pages (Art. 6 Abs. 1 lit. f DSGVO)',
    legalText:
      'Die Auslieferung der statischen Web-Dateien (HTML, JavaScript, CSS) sowie auf aktiven Abruf der leeren KI-Gewichtsdatei (isnet-rmbg.onnx bzw. u2netp.onnx) erfolgt über GitHub Pages (GitHub Inc., USA). Dabei fallen aus technischen Gründen kurzzeitig Server-Logdaten (IP-Adresse, Zeitstempel, Browser-Kennung) beim Abruf der Programmdateien an – niemals jedoch Bildinhalte.',
    plainTitle: 'Ehrlich erklärt: Was passiert beim Öffnen der Webseite?',
    schoolExample:
      'Damit dein Browser die App überhaupt anzeigen kann, muss er sie einmal vom GitHub-Server abholen – genau wie beim Aufruf eines Schul-Wikis. Dein Bild wird dabei aber nicht mitgeschickt: Der Server sieht nur, dass jemand das Programm geöffnet hat.',
    othersDo:
      'Viele Web-Apps binden zusätzlich externe Drittanbieter-CDNs, Schrift-Server oder Analyse-Skripte ein, die deinen Besuch über verschiedene Websites hinweg verfolgen.',
  },
  {
    id: 'cookies-cache',
    legalTitle: '4. Verzicht auf Tracking-Cookies & lokaler KI-Cache (§ 25 TDDDG)',
    legalText:
      'Diese Anwendung setzt keinerlei Werbe-, Analyse- oder Tracking-Cookies ein. Lediglich auf ausdrücklichen Klick auf „Automatisch entfernen“ wird das Open-Source-KI-Modell lokal über IndexedDB im Browser zwischengespeichert, um wiederholte Downloads im Schulnetz zu vermeiden. Dieser Speicher ist rein funktional (§ 25 Abs. 2 Nr. 2 TDDDG) und jederzeit löschbar.',
    plainTitle: 'Kein Cookie-Banner nötig & sparsam fürs Schul-WLAN',
    schoolExample:
      'Erst wenn du die KI-Freistellung wirklich nutzt, lädt das gewählte Modell (4,4 MB bei U²-Netp oder 42,3 MB bei IS-Net) einmalig auf dein Gerät. Beim nächsten Unterrichtsprojekt ist es schon da und belastet das Schul-WLAN nicht erneut. Per Klick kannst du den Speicher jederzeit wieder leeren.',
    othersDo:
      'Kommerzielle Portale begrüßen dich oft mit unübersichtlichen Cookie-Bannern („Alle akzeptieren“), weil Dutzende Werbe-Tracker im Hintergrund mitlesen.',
  },
  {
    id: 'opensource',
    legalTitle: '5. Öffentlicher Quellcode & Nachprüfbarkeit (GitHub-Repository)',
    legalText:
      'Der vollständige Quellcode dieser Anwendung ist öffentlich unter github.com/TBaerenz/backgroundremover einsehbar (Open Source). Alle verwendeten Open-Source-Komponenten (u. a. IS-Net / RMBG-1.4 sowie U²-Netp unter Apache-2.0-Lizenz) sind transparent dokumentiert und können unabhängig auf Netzwerkanfragen geprüft werden.',
    plainTitle: 'Open Source statt „Blackbox“ – jeder darf reinschauen',
    schoolExample:
      'Lehrkräfte, Informatik-Kurse und du selbst können im öffentlichen GitHub-Code nachlesen, dass kein versteckter Upload existiert. Oder drücke F12 im Browser und schau im Tab „Netzwerk“ zu: Während du freistellst, gehen genau 0 Bytes an irgendeinen Server.',
    othersDo:
      'Bei geschlossenen Firmen-Websites siehst du nie, was auf dem Server passiert – du musst den Versprechen einfach blind vertrauen.',
    isOpenSourceSection: true,
  },
  {
    id: 'rights',
    legalTitle: '6. Betroffenenrechte (Art. 15–21 DSGVO)',
    legalText:
      'Da die Anwendung keine personenbezogenen Nutzerprofile, Konten oder Bilddaten speichert, liegen auf Anwendungsseite keine auskunftspflichtigen Nutzerdaten vor. Lokal im Browser gespeicherte Modell-Daten können jederzeit über den Button unten oder die Browser-Einstellungen gelöscht werden.',
    plainTitle: 'Volle Kontrolle über deinen Browser-Speicher',
    schoolExample:
      'Weil wir gar keine Daten über dich sammeln, müssen wir auch nichts speichern oder löschen. Alles, was je im Browser lag, gehört dir – und mit einem Klick räumst du den KI-Cache auf dem Schul-Tablet wieder komplett auf.',
    othersDo:
      'Bei Cloud-Konten musst du oft erst umständlich per E-Mail die Löschung deines Profils beantragen.',
  },
];

interface PrivacyModalProps {
  open: boolean;
  onClose: () => void;
  cacheState: ModelCacheState;
  cachedBytes: number;
  onClearCache: () => Promise<void>;
}

export const PrivacyModal: React.FC<PrivacyModalProps> = ({
  open,
  onClose,
  cacheState,
  cachedBytes,
  onClearCache,
}) => {
  const [highlightDifferences, setHighlightDifferences] = useState(false);
  const [clearedFeedback, setClearedFeedback] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleClear = async () => {
    await onClearCache();
    setClearedFeedback(true);
    window.setTimeout(() => setClearedFeedback(false), 3000);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-6 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-700/80 bg-[#11151c] text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-col gap-3 border-b border-slate-800 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2
                id="privacy-modal-title"
                className="font-display text-lg sm:text-xl font-semibold text-slate-50"
              >
                Datenschutz &amp; Transparenz — Gesetzestext vs. Klartext
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Dein aktuell geladenes Bild bleibt im Editor erhalten, während du liest.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Datenschutz-Popup schließen"
              className="inline-flex sm:hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-800/60 text-slate-300 transition-colors hover:bg-slate-700 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setHighlightDifferences((v) => !v)}
              aria-pressed={highlightDifferences}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                highlightDifferences
                  ? 'border-sky-500/70 bg-sky-500/15 text-sky-200'
                  : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:border-slate-600 hover:text-slate-100'
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              Unterschiede zu anderen Websites hervorheben
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Datenschutz-Popup schließen"
              className="hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-800/60 text-slate-300 transition-colors hover:bg-slate-700 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Column headers on desktop */}
        <div className="hidden md:grid md:grid-cols-[1fr_56px_1fr] border-b border-slate-800/80 bg-[#0d1016] px-6 py-2.5 text-xs font-semibold text-slate-400">
          <div>Linke Spalte · Rechtstext nach DSGVO / TDDDG</div>
          <div aria-hidden="true" className="text-center">
            {'}'} ─▶
          </div>
          <div>Rechte Spalte · Einfache Sprache, Schul-Beispiel &amp; Vergleich</div>
        </div>

        {/* Scrollable Two-Column Content */}
        <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6 space-y-6">
          {/* Quick verification banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#161b24] px-4 py-3 text-xs">
            <div className="flex items-start gap-2.5 text-slate-300">
              <Plane className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
              <div>
                <span className="font-semibold text-slate-100">
                  Flugmodus-Test &amp; F12-Check:
                </span>{' '}
                Öffne die Entwicklertools (<span className="font-mono-tabular">F12</span> →{' '}
                <em>Netzwerk</em>) oder schalte das WLAN aus. Beim Freistellen werden exakt{' '}
                <span className="font-mono-tabular text-emerald-400">0 Bytes</span> Bilddaten übertragen.
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleClear}
                disabled={cacheState !== 'cached'}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition-colors hover:border-rose-500/60 hover:bg-rose-950/40 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                {cacheState === 'cached'
                  ? `Lokalen KI-Cache jetzt löschen (${formatMegabytes(cachedBytes)})`
                  : 'Lokaler KI-Cache ist bereits leer'}
              </button>
              {clearedFeedback && (
                <span className="inline-flex items-center gap-1 text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Gelöscht
                </span>
              )}
            </div>
          </div>

          {/* Sections */}
          <div className="divide-y divide-slate-800/80">
            {PRIVACY_SECTIONS.map((sec) => (
              <div
                key={sec.id}
                className="py-5 first:pt-1 last:pb-1 grid grid-cols-1 md:grid-cols-[1fr_56px_1fr] gap-3 md:gap-0 items-stretch"
              >
                {/* Left Column: Legal Text */}
                <div className="rounded-lg border border-slate-800 bg-[#151a22] p-4">
                  <h3 className="font-display text-sm font-semibold text-slate-100">
                    {sec.legalTitle}
                  </h3>
                  <p className="mt-2 text-[13px] leading-relaxed text-slate-300">
                    {sec.legalText}
                  </p>
                  {sec.isOpenSourceSection && (
                    <a
                      href="https://github.com/TBaerenz/backgroundremover"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 underline underline-offset-4"
                    >
                      github.com/TBaerenz/backgroundremover öffnen
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>

                {/* Desktop Connector: Curly Brace } + Arrow ─▶ */}
                <div
                  aria-hidden="true"
                  className="hidden md:flex flex-col items-center justify-center select-none text-sky-400/80"
                >
                  <div className="flex items-center gap-0.5 font-mono text-lg leading-none">
                    <span className="text-3xl font-light text-slate-600">{'}'}</span>
                    <span className="text-xs tracking-tighter text-sky-400">─▶</span>
                  </div>
                </div>

                {/* Mobile Connector: ↓ Arrow */}
                <div
                  aria-hidden="true"
                  className="flex md:hidden items-center justify-center py-0.5 text-xs font-medium text-sky-400"
                >
                  ↓ Einfach erklärt
                </div>

                {/* Right Column: Plain Language, School Example & Comparison */}
                <div
                  className={`rounded-lg border p-4 transition-colors ${
                    sec.isOpenSourceSection
                      ? 'border-sky-500/40 bg-[#131c29]'
                      : 'border-slate-800 bg-[#151a22]'
                  }`}
                >
                  <h4 className="font-display text-sm font-semibold text-sky-300">
                    {sec.plainTitle}
                  </h4>
                  <p className="mt-2 text-[13px] leading-relaxed text-slate-200">
                    <strong className="text-slate-100">Schul-Beispiel:</strong>{' '}
                    {sec.schoolExample}
                  </p>
                  <div
                    className={`mt-3 rounded-md border px-3 py-2 text-xs leading-relaxed transition-all ${
                      highlightDifferences
                        ? 'border-amber-500/70 bg-amber-500/15 text-amber-100'
                        : 'border-slate-800 bg-[#0e1218] text-slate-300'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 font-semibold text-amber-300">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Was andere Websites machen:
                    </span>{' '}
                    {sec.othersDo}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-800 bg-[#0d1016] px-5 py-3">
          <span className="text-xs text-slate-400">
            Offenes Schul-Werkzeug · Verarbeitung 100 % auf dem Endgerät
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-sky-500 whitespace-nowrap"
          >
            Zurück zum Editor
          </button>
        </div>
      </div>
    </div>
  );
};
