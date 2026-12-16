import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Sparkles,
  Wand2,
  Grid,
  Lasso,
  Pentagon,
  Eraser,
  Paintbrush,
  Hand,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Download,
  ImagePlus,
  Layers,
  Columns2,
  Eye,
  SlidersHorizontal,
  X,
  Check,
  RotateCcw,
  ArrowRight,
  Lightbulb,
} from 'lucide-react';
import {
  AiModelId,
  AspectPreset,
  CreativeExtrasSettings,
  CropSettings,
  CustomBackgroundType,
  LoadedImageDocument,
  MaskRefinementSettings,
  PreviewBackground,
  ToolMode,
} from '../types/editor';
import {
  applyBrushStroke,
  detectAndRemoveCheckerboard,
  floodFillMask,
  Point2D,
  rasterizeLassoMask,
} from '../utils/maskAlgorithms';
import {
  canvasToPngUint8Array,
  renderFinalCompositionCanvas,
} from '../utils/canvasRender';
import { AI_MODELS } from '../utils/modelCache';
import { ToolHelpPopover } from './ToolHelpPopover';

interface EditorWorkspaceProps {
  doc: LoadedImageDocument;
  onUpdateMask: (nextMask: Uint8Array) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  selectedModelId: AiModelId;
  onSelectModelId: (id: AiModelId) => void;
  onRunAiRemoval: () => void;
  aiBusy: boolean;
  interactionBlocked: boolean;
  statusBanner: { kind: 'info' | 'success' | 'warning'; text: string } | null;
  onDismissBanner: () => void;
  onLoadNewImage: (file: File) => void;
  onOpenBatch: () => void;
  onModelCached?: (size: number) => void;
}

const DEFAULT_REFINEMENT: MaskRefinementSettings = {
  feather: 1,
  choke: 0,
  decontaminate: 25,
};

const DEFAULT_CROP: CropSettings = {
  autoTrim: false,
  padding: 12,
  aspect: 'original',
};

const DEFAULT_EXTRAS: CreativeExtrasSettings = {
  dropShadow: false,
  shadowBlur: 18,
  shadowOffsetY: 8,
  shadowOpacity: 0.38,
  outline: false,
  outlineSize: 6,
  outlineColor: '#ffffff',
  backgroundType: 'transparent',
  solidColor: '#ffffff',
  gradientFrom: '#0f172a',
  gradientTo: '#0284c7',
  backgroundImageUrl: null,
};

export const EditorWorkspace: React.FC<EditorWorkspaceProps> = ({
  doc,
  onUpdateMask,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  selectedModelId,
  onSelectModelId,
  onRunAiRemoval,
  aiBusy,
  interactionBlocked,
  statusBanner,
  onDismissBanner,
  onLoadNewImage,
  onOpenBatch,
}) => {
  const [tool, setTool] = useState<ToolMode | null>('wand');
  const [previewBg, setPreviewBg] = useState<PreviewBackground>('checkerboard');

  // Tool options
  const [wandTolerance, setWandTolerance] = useState(24);
  const [wandContiguous, setWandContiguous] = useState(true);
  const [checkerTolerance, setCheckerTolerance] = useState(28);
  const [lassoMode, setLassoMode] = useState<'remove' | 'keep'>('remove');
  const [brushSize, setBrushSize] = useState(26);
  const [brushHardness, setBrushHardness] = useState(75);

  // Non-destructive refinements, crop & creative extras
  const [refinement, setRefinement] =
    useState<MaskRefinementSettings>(DEFAULT_REFINEMENT);
  const [crop, setCrop] = useState<CropSettings>(DEFAULT_CROP);
  const [extras, setExtras] = useState<CreativeExtrasSettings>(DEFAULT_EXTRAS);

  // Viewport transform & inspection
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [spacePressed, setSpacePressed] = useState(false);
  const [holdCompareOriginal, setHoldCompareOriginal] = useState(false);
  const [splitCompare, setSplitCompare] = useState(false);
  const [splitPercent, setSplitPercent] = useState(50);
  const [inspectorOpenMobile, setInspectorOpenMobile] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [refinementHintDismissed, setRefinementHintDismissed] = useState(false);
  const [highlightRefinement, setHighlightRefinement] = useState(false);

  // Interactive stroke / lasso state
  const [lassoPoints, setLassoPoints] = useState<Point2D[]>([]);
  const [hoverPoint, setHoverPoint] = useState<Point2D | null>(null);
  const [loupeActive, setLoupeActive] = useState(false);
  const isDrawingRef = useRef(false);
  const isPanningRef = useRef(false);
  const isDraggingSplitRef = useRef(false);
  const panStartRef = useRef({ clientX: 0, clientY: 0, panX: 0, panY: 0 });
  const strokePointsRef = useRef<Point2D[]>([]);
  const previewMaskRef = useRef<Uint8Array | null>(null);

  const viewportRef = useRef<HTMLDivElement>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement>(null);
  const newImageInputRef = useRef<HTMLInputElement>(null);
  const bgImageInputRef = useRef<HTMLInputElement>(null);

  const [renderedSize, setRenderedSize] = useState({
    width: doc.workWidth,
    height: doc.workHeight,
  });

  // Fit image nicely in viewport on initial image load
  const fitToViewport = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    const availW = Math.max(200, rect.width - 64);
    const availH = Math.max(200, rect.height - 64);
    const scale = Math.min(availW / doc.workWidth, availH / doc.workHeight, 1.4);
    setZoom(Number(Math.max(0.2, scale).toFixed(2)));
    setPan({ x: 0, y: 0 });
  }, [doc.workWidth, doc.workHeight]);

  useEffect(() => {
    fitToViewport();
  }, [doc.id, fitToViewport]);

  // Render preview canvas whenever doc, refinement, crop, extras, or holdCompareOriginal changes
  const renderPreview = useCallback(
    async (overrideMask?: Uint8Array) => {
      const canvas = displayCanvasRef.current;
      if (!canvas) return;
      const targetDoc = overrideMask ? { ...doc, baseMask: overrideMask } : doc;
      const composed = await renderFinalCompositionCanvas(
        targetDoc,
        refinement,
        crop,
        extras,
        false
      );

      canvas.width = composed.width;
      canvas.height = composed.height;
      setRenderedSize({ width: composed.width, height: composed.height });
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (holdCompareOriginal) {
        ctx.drawImage(doc.sourceCanvas, 0, 0, canvas.width, canvas.height);
        return;
      }

      ctx.drawImage(composed, 0, 0);

      if (splitCompare) {
        const splitX = Math.round((splitPercent / 100) * canvas.width);
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, splitX, canvas.height);
        ctx.clip();
        ctx.drawImage(doc.sourceCanvas, 0, 0, canvas.width, canvas.height);
        ctx.restore();

        // Crisp split line
        ctx.save();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(splitX, 0);
        ctx.lineTo(splitX, canvas.height);
        ctx.stroke();
        ctx.restore();
      }
    },
    [doc, refinement, crop, extras, holdCompareOriginal, splitCompare, splitPercent]
  );

  useEffect(() => {
    void renderPreview();
  }, [renderPreview]);

  // Draw overlay (Lasso path, Brush preview ring)
  useEffect(() => {
    const overlay = overlayCanvasRef.current;
    if (!overlay) return;
    overlay.width = renderedSize.width;
    overlay.height = renderedSize.height;
    const ctx = overlay.getContext('2d')!;
    ctx.clearRect(0, 0, overlay.width, overlay.height);

    // Draw Lasso points
    if (
      (tool === 'lasso-free' || tool === 'lasso-poly') &&
      lassoPoints.length > 0
    ) {
      ctx.save();
      ctx.strokeStyle = lassoMode === 'remove' ? '#f43f5e' : '#34d399';
      ctx.fillStyle =
        lassoMode === 'remove'
          ? 'rgba(244, 63, 94, 0.16)'
          : 'rgba(52, 211, 153, 0.16)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(lassoPoints[0].x, lassoPoints[0].y);
      for (let i = 1; i < lassoPoints.length; i++) {
        ctx.lineTo(lassoPoints[i].x, lassoPoints[i].y);
      }
      if (tool === 'lasso-poly' && hoverPoint) {
        ctx.lineTo(hoverPoint.x, hoverPoint.y);
      }
      if (lassoPoints.length >= 3) {
        ctx.closePath();
        ctx.fill();
      }
      ctx.stroke();

      if (tool === 'lasso-poly') {
        ctx.setLineDash([]);
        for (const pt of lassoPoints) {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Draw Brush cursor circle
    if ((tool === 'erase' || tool === 'restore') && hoverPoint) {
      ctx.save();
      ctx.strokeStyle = tool === 'erase' ? '#fb7185' : '#34d399';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(hoverPoint.x, hoverPoint.y, brushSize / 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }, [
    renderedSize,
    tool,
    lassoPoints,
    lassoMode,
    hoverPoint,
    brushSize,
  ]);

  // Draw Touch/Pointer Offset Loupe when brushing
  useEffect(() => {
    if (!loupeActive || !hoverPoint || !displayCanvasRef.current || !loupeCanvasRef.current) {
      return;
    }
    const lCtx = loupeCanvasRef.current.getContext('2d');
    if (!lCtx) return;
    const size = 112;
    const sampleSize = 48;
    const sx = Math.max(
      0,
      Math.min(displayCanvasRef.current.width - sampleSize, hoverPoint.x - sampleSize / 2)
    );
    const sy = Math.max(
      0,
      Math.min(displayCanvasRef.current.height - sampleSize, hoverPoint.y - sampleSize / 2)
    );

    lCtx.clearRect(0, 0, size, size);
    lCtx.fillStyle = '#11151c';
    lCtx.fillRect(0, 0, size, size);
    lCtx.imageSmoothingEnabled = false;
    lCtx.drawImage(
      displayCanvasRef.current,
      sx,
      sy,
      sampleSize,
      sampleSize,
      0,
      0,
      size,
      size
    );

    // Brush indicator crosshair in loupe
    const cx = ((hoverPoint.x - sx) / sampleSize) * size;
    const cy = ((hoverPoint.y - sy) / sampleSize) * size;
    const r = ((brushSize / 2) / sampleSize) * size;
    lCtx.strokeStyle = tool === 'erase' ? '#fb7185' : '#34d399';
    lCtx.lineWidth = 1.5;
    lCtx.beginPath();
    lCtx.arc(cx, cy, Math.max(3, r), 0, Math.PI * 2);
    lCtx.stroke();
  }, [loupeActive, hoverPoint, brushSize, tool]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (interactionBlocked) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) onRedo();
        else onUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        onRedo();
      } else if (e.key.toLowerCase() === 'w') {
        setTool('wand');
      } else if (e.key.toLowerCase() === 'e') {
        setTool('erase');
      } else if (e.key.toLowerCase() === 'b') {
        setTool('restore');
      } else if (e.key.toLowerCase() === 'l') {
        setTool('lasso-free');
      } else if (e.key === 'Enter' && tool === 'lasso-poly' && lassoPoints.length >= 3) {
        const next = rasterizeLassoMask(
          doc.baseMask,
          doc.workWidth,
          doc.workHeight,
          lassoPoints,
          lassoMode
        );
        onUpdateMask(next);
        setLassoPoints([]);
      } else if (e.key === 'Escape') {
        if (lassoPoints.length > 0) {
          setLassoPoints([]);
        } else {
          isDrawingRef.current = false;
          setLoupeActive(false);
          setTool(null);
        }
      } else if (
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown'
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 96 : 36;
        const maxPanX = Math.max(400, doc.workWidth * zoom);
        const maxPanY = Math.max(400, doc.workHeight * zoom);
        setPan((prev) => {
          const dx =
            e.key === 'ArrowLeft' ? step : e.key === 'ArrowRight' ? -step : 0;
          const dy =
            e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0;
          return {
            x: Math.max(-maxPanX, Math.min(maxPanX, prev.x + dx)),
            y: Math.max(-maxPanY, Math.min(maxPanY, prev.y + dy)),
          };
        });
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePressed(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    interactionBlocked,
    onUndo,
    onRedo,
    tool,
    lassoPoints,
    doc.baseMask,
    doc.workWidth,
    doc.workHeight,
    lassoMode,
    onUpdateMask,
    zoom,
  ]);

  const clientToImagePoint = (
    clientX: number,
    clientY: number,
    requireInside = false
  ): Point2D | null => {
    const canvas = displayCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    if (
      requireInside &&
      (clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom)
    ) {
      return null;
    }
    const x = ((clientX - rect.left) / rect.width) * doc.workWidth;
    const y = ((clientY - rect.top) / rect.height) * doc.workHeight;
    return {
      x: Math.max(0, Math.min(doc.workWidth - 1, x)),
      y: Math.max(0, Math.min(doc.workHeight - 1, y)),
    };
  };

  const commitPolygonLasso = () => {
    if (lassoPoints.length < 3) return;
    const next = rasterizeLassoMask(
      doc.baseMask,
      doc.workWidth,
      doc.workHeight,
      lassoPoints,
      lassoMode
    );
    onUpdateMask(next);
    setLassoPoints([]);
  };

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (interactionBlocked) return;

    if (
      splitCompare &&
      e.target instanceof HTMLElement &&
      e.target.dataset.splitHandle === 'true'
    ) {
      isDraggingSplitRef.current = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic pointer events
      }
      return;
    }

    if (spacePressed || tool === 'pan' || e.button === 1) {
      isPanningRef.current = true;
      panStartRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        panX: pan.x,
        panY: pan.y,
      };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic pointer events
      }
    }
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (interactionBlocked) return;
    if (spacePressed || tool === 'pan' || e.button === 1) {
      // Allow viewport pan handler to pick this up
      return;
    }
    if (e.button !== 0 || tool === null) return;

    const pt = clientToImagePoint(e.clientX, e.clientY, true);
    if (!pt) return;

    e.stopPropagation();

    if (tool === 'wand') {
      const next = floodFillMask(
        doc.workRgba,
        doc.baseMask,
        doc.workWidth,
        doc.workHeight,
        pt.x,
        pt.y,
        wandTolerance,
        wandContiguous
      );
      onUpdateMask(next);
      return;
    }

    if (tool === 'checkerboard') {
      const res = detectAndRemoveCheckerboard(
        doc.workRgba,
        doc.baseMask,
        doc.workWidth,
        doc.workHeight,
        pt.x,
        pt.y,
        checkerTolerance
      );
      if (res.detected) {
        onUpdateMask(res.mask);
      }
      return;
    }

    if (tool === 'lasso-poly') {
      setLassoPoints((prev) => [...prev, pt]);
      return;
    }

    if (tool === 'lasso-free') {
      isDrawingRef.current = true;
      setLassoPoints([pt]);
      try {
        viewportRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic pointer events
      }
      return;
    }

    if (tool === 'erase' || tool === 'restore') {
      isDrawingRef.current = true;
      setLoupeActive(true);
      strokePointsRef.current = [pt];
      const next = applyBrushStroke(
        doc.baseMask,
        doc.workWidth,
        doc.workHeight,
        [pt],
        brushSize / 2,
        brushHardness / 100,
        tool
      );
      previewMaskRef.current = next;
      void renderPreview(next);
      try {
        viewportRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic pointer events
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (interactionBlocked) return;

    if (isDraggingSplitRef.current && displayCanvasRef.current) {
      const rect = displayCanvasRef.current.getBoundingClientRect();
      const pct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
      setSplitPercent(Math.max(5, Math.min(95, Math.round(pct))));
      return;
    }

    if (isPanningRef.current) {
      setPan({
        x: panStartRef.current.panX + (e.clientX - panStartRef.current.clientX),
        y: panStartRef.current.panY + (e.clientY - panStartRef.current.clientY),
      });
      return;
    }

    const insidePt = clientToImagePoint(e.clientX, e.clientY, true);
    if (!isDrawingRef.current) {
      setHoverPoint(insidePt);
      return;
    }

    const clampedPt = clientToImagePoint(e.clientX, e.clientY, false);
    if (!clampedPt) return;
    setHoverPoint(clampedPt);

    if (tool === 'lasso-free') {
      setLassoPoints((prev) => [...prev, clampedPt]);
    } else if (tool === 'erase' || tool === 'restore') {
      strokePointsRef.current.push(clampedPt);
      const base = previewMaskRef.current ?? doc.baseMask;
      const lastTwo = strokePointsRef.current.slice(-2);
      const next = applyBrushStroke(
        base,
        doc.workWidth,
        doc.workHeight,
        lastTwo,
        brushSize / 2,
        brushHardness / 100,
        tool
      );
      previewMaskRef.current = next;
      void renderPreview(next);
    }
  };

  const handlePointerUp = () => {
    if (isDraggingSplitRef.current) {
      isDraggingSplitRef.current = false;
      return;
    }
    if (isPanningRef.current) {
      isPanningRef.current = false;
      return;
    }
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    setLoupeActive(false);

    if (tool === 'lasso-free') {
      if (lassoPoints.length >= 3) {
        const next = rasterizeLassoMask(
          doc.baseMask,
          doc.workWidth,
          doc.workHeight,
          lassoPoints,
          lassoMode
        );
        onUpdateMask(next);
      }
      setLassoPoints([]);
    } else if ((tool === 'erase' || tool === 'restore') && previewMaskRef.current) {
      onUpdateMask(previewMaskRef.current);
      previewMaskRef.current = null;
      strokePointsRef.current = [];
    }
  };

  const handleAutoCheckerboard = () => {
    const res = detectAndRemoveCheckerboard(
      doc.workRgba,
      doc.baseMask,
      doc.workWidth,
      doc.workHeight,
      undefined,
      undefined,
      checkerTolerance
    );
    if (res.detected) {
      onUpdateMask(res.mask);
    } else {
      setTool('checkerboard');
    }
  };

  const handleExportPng = async () => {
    setExporting(true);
    try {
      const fullCanvas = await renderFinalCompositionCanvas(
        doc,
        refinement,
        crop,
        extras,
        true
      );
      const pngBytes = await canvasToPngUint8Array(fullCanvas);
      const blob = new Blob([new Uint8Array(pngBytes)], { type: 'image/png' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${doc.name.replace(/\.[^.]+$/, '')}-freigestellt.png`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  };

  const previewBgClass = useMemo(() => {
    if (previewBg === 'checkerboard') return 'checkerboard-bg';
    if (previewBg === 'black') return 'bg-black';
    if (previewBg === 'white') return 'bg-white';
    return 'bg-[#39FF14]';
  }, [previewBg]);

  const toolItems: Array<{
    id: ToolMode;
    label: string;
    icon: React.ReactNode;
    helpTitle: string;
    helpTech: 'Neuronales Netz (KI)' | 'Klassischer Pixel-Algorithmus';
    helpText: string;
    helpTip: string;
  }> = [
    {
      id: 'wand',
      label: 'Zauberstab',
      icon: <Wand2 className="h-4 w-4" />,
      helpTitle: 'Zauberstab (Flood Fill)',
      helpTech: 'Klassischer Pixel-Algorithmus',
      helpText:
        'Vergleicht benachbarte Pixel ausgehend von deinem Klickpunkt. Im Modus „Zusammenhängend“ stoppt der Algorithmus an Objektkanten, sodass weiße T-Shirts oder Augen geschützt bleiben.',
      helpTip:
        'Funktioniert komplett ohne Download (0 MB) und sogar im Flugmodus.',
    },
    {
      id: 'checkerboard',
      label: 'Schachbrett',
      icon: <Grid className="h-4 w-4" />,
      helpTitle: 'Fake-Schachbrett-Entferner',
      helpTech: 'Klassischer Pixel-Algorithmus',
      helpText:
        'Erkennt ein fest eingebranntes grau-weißes Karomuster (z. B. 8×8 oder 16×16 Pixel) im Außenbereich und entfernt alle verbundenen Rasterfelder auf einmal.',
      helpTip:
        'Prüfe im Browser mit F12 → Netzwerk: Auch hier werden 0 Bytes gesendet.',
    },
    {
      id: 'lasso-free',
      label: 'Freihand-Lasso',
      icon: <Lasso className="h-4 w-4" />,
      helpTitle: 'Freihand-Lasso',
      helpTech: 'Klassischer Pixel-Algorithmus',
      helpText:
        'Kreise Bereiche frei mit Maus, Stift oder Finger ein und entscheide, ob sie aus der Maske entfernt oder geschützt (wiederhergestellt) werden sollen.',
      helpTip:
        'Alle Maskenänderungen sind nicht-destruktiv: Mit Undo kannst du jeden Schritt zurücknehmen.',
    },
    {
      id: 'lasso-poly',
      label: 'Polygon-Lasso',
      icon: <Pentagon className="h-4 w-4" />,
      helpTitle: 'Polygon-Lasso',
      helpTech: 'Klassischer Pixel-Algorithmus',
      helpText:
        'Setze einzelne Eckpunkte für gerade Kanten (z. B. bei Gebäuden, Schildern oder Blättern) und schließe die Auswahl per Doppelklick oder Enter.',
      helpTip: 'Läuft rein mathematisch über Punkt-in-Polygon-Prüfung im Browser.',
    },
    {
      id: 'erase',
      label: 'Radiergummi',
      icon: <Eraser className="h-4 w-4" />,
      helpTitle: 'Radiergummi-Pinsel',
      helpTech: 'Klassischer Pixel-Algorithmus',
      helpText:
        'Malt Transparenz direkt in die Arbeitsmaske. Über die Kantenweichheit (Hardness) steuerst du harte Schnitte oder sanfte Übergänge.',
      helpTip:
        'Auf Touchscreens blendet die Ecke automatisch eine Versatz-Lupe ein.',
    },
    {
      id: 'restore',
      label: 'Wiederherstellen',
      icon: <Paintbrush className="h-4 w-4" />,
      helpTitle: 'Wiederherstellen-Pinsel',
      helpTech: 'Klassischer Pixel-Algorithmus',
      helpText:
        'Holt versehentlich entfernte Details zurück, weil das Originalbild im Arbeitsspeicher nie überschrieben wird.',
      helpTip:
        'Probiere den Vergleichs-Slider oben, um Original und Maske direkt abzugleichen.',
    },
    {
      id: 'pan',
      label: 'Verschieben',
      icon: <Hand className="h-4 w-4" />,
      helpTitle: 'Ansicht verschieben',
      helpTech: 'Klassischer Pixel-Algorithmus',
      helpText:
        'Verschiebt den gezoomten Bildausschnitt. Auf dem Desktop kannst du jederzeit auch einfach die Leertaste gedrückt halten und ziehen.',
      helpTip: 'Zoomen geht flüssig über das Mausrad oder die Zoom-Leiste oben.',
    },
  ];

  return (
    <div className="flex flex-1 flex-col min-h-0 overflow-hidden bg-[#0b0d10]">
      {/* Top Studio Header Bar (Clean single row) */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-[#11151c] px-4 py-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-display text-sm font-bold tracking-tight text-slate-50 whitespace-nowrap shrink-0">
            Hintergrundentferner
          </span>
          <span aria-hidden="true" className="text-slate-700 hidden sm:inline">
            ·
          </span>
          <span className="hidden sm:inline truncate max-w-[200px] text-xs text-slate-300">
            {doc.name}
          </span>
          <span className="hidden md:inline font-mono-tabular text-xs text-slate-400 whitespace-nowrap">
            {doc.originalWidth} × {doc.originalHeight} px
          </span>
        </div>

        {/* Center Viewport Controls: Undo/Redo, Preview Background, Compare, Zoom */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-slate-800 bg-[#0b0e13] p-0.5">
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              aria-label="Rückgängig"
              title="Rückgängig (Strg+Z)"
              className="rounded-md p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-35"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              aria-label="Wiederholen"
              title="Wiederholen (Strg+Y)"
              className="rounded-md p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-35"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Preview Background Switcher */}
          <div
            role="group"
            aria-label="Vorschau-Hintergrund"
            className="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0b0e13] p-1"
          >
            {(
              [
                { id: 'checkerboard', label: 'Schachbrett', swatch: 'checkerboard-bg' },
                { id: 'black', label: 'Schwarz', swatch: 'bg-black' },
                { id: 'white', label: 'Weiß', swatch: 'bg-white' },
                { id: 'neongreen', label: 'Neongrün', swatch: 'bg-[#39FF14]' },
              ] as const
            ).map((bg) => (
              <button
                key={bg.id}
                type="button"
                onClick={() => setPreviewBg(bg.id)}
                aria-label={`Vorschau-Hintergrund: ${bg.label}`}
                aria-pressed={previewBg === bg.id}
                title={`Hintergrund prüfen: ${bg.label}`}
                className={`h-5 w-5 rounded border transition-transform ${bg.swatch} ${
                  previewBg === bg.id
                    ? 'border-sky-400 scale-110 ring-1 ring-sky-400'
                    : 'border-slate-700 opacity-80 hover:opacity-100'
                }`}
              />
            ))}
          </div>

          {/* Before/After Compare */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onPointerDown={() => setHoldCompareOriginal(true)}
              onPointerUp={() => setHoldCompareOriginal(false)}
              onPointerLeave={() => setHoldCompareOriginal(false)}
              aria-pressed={holdCompareOriginal}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0b0e13] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-700 hover:text-white whitespace-nowrap"
            >
              <Eye className="h-3.5 w-3.5" />
              Original
            </button>
            <button
              type="button"
              onClick={() => setSplitCompare((v) => !v)}
              aria-pressed={splitCompare}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                splitCompare
                  ? 'border-sky-500/70 bg-sky-500/15 text-sky-200'
                  : 'border-slate-800 bg-[#0b0e13] text-slate-300 hover:border-slate-700 hover:text-white'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" />
              Split
            </button>
          </div>

          {/* Zoom */}
          <div className="hidden lg:flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0b0e13] px-1.5 py-0.5 text-xs">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.2, Number((z - 0.15).toFixed(2))))}
              aria-label="Verkleinern"
              className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="font-mono-tabular w-12 text-center text-slate-300">
              {Math.round(zoom * 100)} %
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(4, Number((z + 0.15).toFixed(2))))}
              aria-label="Vergrößern"
              className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={fitToViewport}
              aria-label="Ansicht einpassen"
              title="Einpassen"
              className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Right Primary Actions */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setInspectorOpenMobile((v) => !v)}
            className="inline-flex lg:hidden items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 whitespace-nowrap"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Kanten
          </button>

          <button
            type="button"
            onClick={onOpenBatch}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap"
          >
            <Layers className="h-3.5 w-3.5" />
            Stapel
          </button>

          <button
            type="button"
            onClick={() => newImageInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            Neues Bild
          </button>
          <input
            ref={newImageInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onLoadNewImage(f);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            onClick={handleExportPng}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-sky-500 disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            {exporting ? 'Exportiert …' : 'PNG exportieren'}
          </button>
        </div>
      </header>

      {/* Main 3-Column Editor Workspace (stacks cleanly on mobile) */}
      <div className="relative flex flex-1 flex-col md:flex-row min-h-0 overflow-hidden">
        {/* Left Tool Rail (horizontal compact strip on mobile, 224px vertical rail on desktop) */}
        <aside
          aria-label="Werkzeugleiste"
          className="flex w-full md:w-56 shrink-0 flex-col border-b md:border-b-0 md:border-r border-slate-800 bg-[#11151c] md:overflow-y-auto p-2.5 md:p-3 space-y-2 md:space-y-4"
        >
          {/* Primary AI Action */}
          <div className="space-y-1.5 md:space-y-2">
            <div className="hidden md:flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-400">
                KI-Freistellung
              </span>
              <ToolHelpPopover
                title="Automatische KI-Freistellung"
                techType="Neuronales Netz (KI)"
                explanation="Ein lokales neuronales Netz (IS-Net / RMBG-1.4 mit 1024×1024 px oder das ultraleichte U²-Netp) trennt Motiv und Hintergrund direkt auf deinem Gerät über WebGPU oder WebAssembly."
                tip="Erst beim Klick auf „Automatisch entfernen“ wird das gewählte Modell einmalig von derselben Domain geladen."
              />
            </div>

            {/* AI Model Switcher */}
            <div
              role="group"
              aria-label="KI-Modell wählen"
              className="hidden md:grid grid-cols-2 gap-1 rounded-lg border border-slate-800 bg-[#0b0e13] p-1"
            >
              {(['isnet', 'u2netp'] as AiModelId[]).map((mId) => (
                <button
                  key={mId}
                  type="button"
                  onClick={() => onSelectModelId(mId)}
                  title={AI_MODELS[mId].description}
                  className={`rounded-md px-1.5 py-1 text-[10px] font-medium transition-colors ${
                    selectedModelId === mId
                      ? 'bg-slate-800 text-sky-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {mId === 'isnet' ? 'IS-Net (42 MB)' : 'U²-Netp (4 MB)'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onRunAiRemoval}
              disabled={aiBusy}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-3 py-2 md:py-2.5 text-xs font-semibold text-white transition-colors hover:bg-sky-500 disabled:opacity-50 whitespace-nowrap"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              {aiBusy ? 'KI rechnet …' : 'Automatisch entfernen'}
            </button>
          </div>

          <div className="md:border-t md:border-slate-800/80 md:pt-3">
            <span className="hidden md:block px-1 mb-1.5 text-[11px] font-semibold text-slate-400">
              Werkzeuge (ohne Download)
            </span>

            <div className="flex flex-row md:flex-col gap-1.5 overflow-x-auto pb-0.5 md:pb-0">
              {toolItems.map((item) => (
                <div
                  key={item.id}
                  className={`flex shrink-0 items-center justify-between rounded-lg border transition-colors ${
                    tool === item.id
                      ? 'border-sky-500/60 bg-sky-500/12 text-sky-200'
                      : 'border-slate-800/80 md:border-transparent text-slate-300 hover:bg-slate-800/60 hover:text-white'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setTool((curr) => (curr === item.id ? null : item.id));
                      setLassoPoints([]);
                    }}
                    aria-pressed={tool === item.id}
                    title={
                      tool === item.id
                        ? 'Erneut klicken oder Esc zum Abwählen'
                        : `${item.label} auswählen`
                    }
                    className="flex flex-1 items-center gap-2 px-2.5 py-1.5 md:py-2 text-left text-xs font-medium whitespace-nowrap"
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                  <div className="hidden md:block pr-1.5">
                    <ToolHelpPopover
                      title={item.helpTitle}
                      techType={item.helpTech}
                      explanation={item.helpText}
                      tip={item.helpTip}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Contextual Tool Settings (Desktop sidebar; compact on mobile) */}
          <div className="hidden md:block border-t border-slate-800/80 pt-3 space-y-3 text-xs">
            {tool === null && (
              <p className="rounded-lg border border-slate-800 bg-[#0b0e13] p-2.5 text-[11px] leading-relaxed text-slate-400">
                Kein Werkzeug aktiv. Wähle ein Werkzeug aus oder drücke{' '}
                <span className="font-mono-tabular text-slate-200">W / L / E / B</span>.
                Klicks aufs Bild ändern jetzt nichts.
              </p>
            )}

            {tool === 'wand' && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-slate-300 font-medium">Zauberstab-Modus</span>
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#0b0e13] p-1 border border-slate-800">
                  <button
                    type="button"
                    onClick={() => setWandContiguous(true)}
                    className={`rounded-md py-1 text-[11px] font-medium transition-colors ${
                      wandContiguous
                        ? 'bg-slate-800 text-sky-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Zusammenh.
                  </button>
                  <button
                    type="button"
                    onClick={() => setWandContiguous(false)}
                    className={`rounded-md py-1 text-[11px] font-medium transition-colors ${
                      !wandContiguous
                        ? 'bg-slate-800 text-sky-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Global
                  </button>
                </div>
                <label className="block space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">Toleranz</span>
                    <span className="font-mono-tabular text-slate-200">
                      {wandTolerance}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={80}
                    value={wandTolerance}
                    onChange={(e) => setWandTolerance(Number(e.target.value))}
                    className="w-full accent-sky-500"
                  />
                </label>
                <p className="text-[11px] leading-relaxed text-slate-400">
                  Klicke auf eine Hintergrundfarbe im Bild. „Zusammenh.“ schützt
                  weiße Bereiche im Motiv.
                </p>
              </>
            )}

            {tool === 'checkerboard' && (
              <>
                <button
                  type="button"
                  onClick={handleAutoCheckerboard}
                  className="w-full rounded-lg border border-sky-500/50 bg-sky-500/15 px-3 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/25"
                >
                  Außen-Karomuster entfernen
                </button>
                <label className="block space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">Raster-Toleranz</span>
                    <span className="font-mono-tabular text-slate-200">
                      {checkerTolerance}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={8}
                    max={60}
                    value={checkerTolerance}
                    onChange={(e) => setCheckerTolerance(Number(e.target.value))}
                    className="w-full accent-sky-500"
                  />
                </label>
                <p className="text-[11px] leading-relaxed text-slate-400">
                  Klicke direkt auf das falsche Schachbrett oder nutze den Button oben
                  für die Außenbereiche.
                </p>
              </>
            )}

            {(tool === 'lasso-free' || tool === 'lasso-poly') && (
              <>
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#0b0e13] p-1 border border-slate-800">
                  <button
                    type="button"
                    onClick={() => setLassoMode('remove')}
                    className={`rounded-md py-1 text-[11px] font-medium ${
                      lassoMode === 'remove'
                        ? 'bg-rose-500/20 text-rose-200'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Entfernen
                  </button>
                  <button
                    type="button"
                    onClick={() => setLassoMode('keep')}
                    className={`rounded-md py-1 text-[11px] font-medium ${
                      lassoMode === 'keep'
                        ? 'bg-emerald-500/20 text-emerald-200'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Schützen
                  </button>
                </div>
                {tool === 'lasso-poly' && lassoPoints.length >= 3 && (
                  <button
                    type="button"
                    onClick={commitPolygonLasso}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Polygon anwenden ({lassoPoints.length})
                  </button>
                )}
              </>
            )}

            {(tool === 'erase' || tool === 'restore') && (
              <>
                <label className="block space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">Pinselgröße</span>
                    <span className="font-mono-tabular text-slate-200">
                      {brushSize} px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={120}
                    value={brushSize}
                    onChange={(e) => setBrushSize(Number(e.target.value))}
                    className="w-full accent-sky-500"
                  />
                </label>
                <label className="block space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">Kantenweichheit (Härte)</span>
                    <span className="font-mono-tabular text-slate-200">
                      {brushHardness} %
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={brushHardness}
                    onChange={(e) => setBrushHardness(Number(e.target.value))}
                    className="w-full accent-sky-500"
                  />
                </label>
              </>
            )}

            {/* Quick Mask Reset */}
            <button
              type="button"
              onClick={() => {
                const full = new Uint8Array(doc.workWidth * doc.workHeight).fill(255);
                onUpdateMask(full);
              }}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-800 bg-[#0b0e13] px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:border-slate-700 hover:text-white"
            >
              <RotateCcw className="h-3 w-3" />
              Maske zurücksetzen
            </button>
          </div>
        </aside>

        {/* Center Interactive Viewport */}
        <section
          ref={viewportRef}
          data-testid="editor-canvas-viewport"
          aria-label="Arbeitsfläche"
          onWheel={(e) => {
            if (interactionBlocked) return;
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.1 : -0.1;
            setZoom((z) =>
              Math.max(0.2, Math.min(4, Number((z + delta).toFixed(2))))
            );
          }}
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={(e) => {
            if (interactionBlocked) return;
            if (e.target === displayCanvasRef.current && tool === 'lasso-poly') {
              commitPolygonLasso();
            }
          }}
          className={`relative flex flex-1 items-center justify-center overflow-hidden bg-[#0a0c10] select-none touch-none ${
            spacePressed || tool === 'pan'
              ? 'cursor-grab active:cursor-grabbing'
              : 'cursor-default'
          }`}
        >
          {/* Status Toast Banner (e.g. Cancel fallback notice) */}
          {statusBanner && (
            <div
              role="status"
              data-testid="status-banner"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className="absolute top-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2.5 rounded-lg border border-slate-700 bg-[#151a23]/95 px-4 py-2 text-xs text-slate-100 shadow-lg max-w-lg"
            >
              <span>{statusBanner.text}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismissBanner();
                }}
                aria-label="Hinweis schließen"
                className="rounded p-0.5 text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Dismissible Hint Popup ("Hinweisschild") for right-hand refinement settings */}
          {canUndo && !refinementHintDismissed && (
            <aside
              role="note"
              data-testid="refinement-hint-popup"
              aria-label="Tipp zur Nachbearbeitung"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className="absolute top-3 right-3 z-20 w-72 rounded-xl border border-sky-500/45 bg-[#151c27]/95 p-3 text-xs text-slate-200 shadow-xl backdrop-blur-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-sky-300">
                  <Lightbulb className="h-3.5 w-3.5 shrink-0" />
                  <span>Noch nicht ganz perfekt?</span>
                </div>
                <button
                  type="button"
                  onClick={() => setRefinementHintDismissed(true)}
                  aria-label="Hinweisschild schließen"
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="mt-1.5 leading-relaxed text-slate-300">
                Wenn du mit dem Ergebnis (z. B. vom Zauberstab oder der KI) noch
                nicht ganz zufrieden bist, kannst du{' '}
                <span className="font-medium text-slate-100">
                  rechts unter „Kanten- &amp; Farbkorrektur“
                </span>{' '}
                Ränder glätten, einziehen oder Farbsäume entfernen.
              </p>
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setInspectorOpenMobile(true);
                    setHighlightRefinement(true);
                    window.setTimeout(() => setHighlightRefinement(false), 1800);
                    setRefinementHintDismissed(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-sky-600/25 border border-sky-500/40 px-2.5 py-1 text-[11px] font-medium text-sky-200 hover:bg-sky-600/40"
                >
                  <span>Einstellungen rechts</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setRefinementHintDismissed(true)}
                  className="text-[11px] text-slate-400 hover:text-slate-200"
                >
                  Verstanden
                </button>
              </div>
            </aside>
          )}

          {/* Transformable Canvas Stage */}
          <div
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: 'center center',
            }}
            className={`relative shadow-2xl ring-1 ring-slate-700/80 ${previewBgClass}`}
          >
            <canvas
              ref={displayCanvasRef}
              data-testid="editor-main-canvas"
              onPointerDown={handleCanvasPointerDown}
              className={`block max-w-none ${
                spacePressed || tool === 'pan'
                  ? 'cursor-grab active:cursor-grabbing'
                  : tool !== null
                  ? 'cursor-crosshair'
                  : 'cursor-default'
              }`}
            />
            <canvas
              ref={overlayCanvasRef}
              className="pointer-events-none absolute inset-0 h-full w-full"
            />

            {splitCompare && (
              <div
                data-split-handle="true"
                style={{ left: `${splitPercent}%` }}
                className="absolute inset-y-0 -ml-3 w-6 cursor-ew-resize flex items-center justify-center"
                title="Ziehen für Vorher-/Nachher-Vergleich"
              >
                <div
                  data-split-handle="true"
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-sky-400 bg-[#0b0e13] text-sky-300 shadow"
                >
                  <Columns2 className="h-3.5 w-3.5 pointer-events-none" />
                </div>
              </div>
            )}
          </div>

          {/* Offset Touch / Brush Loupe */}
          {loupeActive && (
            <div className="pointer-events-none absolute top-4 left-4 z-20 overflow-hidden rounded-full border-2 border-sky-400 bg-[#11151c] shadow-xl">
              <canvas ref={loupeCanvasRef} width={112} height={112} />
            </div>
          )}
        </section>

        {/* Right Inspector Panel (Edge Refinement, Crop, Creative Extras) */}
        <aside
          aria-label="Kanten, Zuschnitt & Extras"
          className={`${
            inspectorOpenMobile ? 'flex absolute right-0 top-0 bottom-0 z-30' : 'hidden'
          } lg:flex w-72 shrink-0 flex-col border-l border-slate-800 bg-[#11151c] overflow-y-auto p-4 space-y-5 text-xs transition-colors ${
            highlightRefinement ? 'ring-2 ring-inset ring-sky-400/80' : ''
          }`}
        >
          <div className="flex items-center justify-between lg:hidden">
            <span className="font-display text-sm font-semibold text-slate-100">
              Verfeinerung &amp; Extras
            </span>
            <button
              type="button"
              onClick={() => setInspectorOpenMobile(false)}
              className="rounded p-1 text-slate-400 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Kanten & Farbkorrektur */}
          <section className="space-y-3">
            <h3 className="font-display text-xs font-semibold text-slate-200">
              Kanten- &amp; Farbkorrektur
            </h3>

            <label className="block space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Kantenglättung (Feathering)</span>
                <span className="font-mono-tabular text-slate-200">
                  {refinement.feather} px
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={12}
                value={refinement.feather}
                onChange={(e) =>
                  setRefinement((r) => ({ ...r, feather: Number(e.target.value) }))
                }
                className="w-full accent-sky-500"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Kante verschieben (Choke)</span>
                <span className="font-mono-tabular text-slate-200">
                  {refinement.choke > 0 ? `+${refinement.choke}` : refinement.choke} px
                </span>
              </div>
              <input
                type="range"
                min={-6}
                max={6}
                value={refinement.choke}
                onChange={(e) =>
                  setRefinement((r) => ({ ...r, choke: Number(e.target.value) }))
                }
                className="w-full accent-sky-500"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Farbsaum-Entfernung</span>
                <span className="font-mono-tabular text-slate-200">
                  {refinement.decontaminate} %
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={refinement.decontaminate}
                onChange={(e) =>
                  setRefinement((r) => ({
                    ...r,
                    decontaminate: Number(e.target.value),
                  }))
                }
                className="w-full accent-sky-500"
              />
            </label>
          </section>

          {/* Zuschnitt & Seitenverhältnis */}
          <section className="border-t border-slate-800/80 pt-4 space-y-3">
            <h3 className="font-display text-xs font-semibold text-slate-200">
              Zuschnitt &amp; Format
            </h3>

            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-slate-300">Auto-Crop / Trim</span>
              <input
                type="checkbox"
                checked={crop.autoTrim}
                onChange={(e) =>
                  setCrop((c) => ({ ...c, autoTrim: e.target.checked }))
                }
                className="h-4 w-4 accent-sky-500 rounded"
              />
            </label>

            {crop.autoTrim && (
              <label className="block space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-400">Abstand (Padding)</span>
                  <span className="font-mono-tabular text-slate-200">
                    {crop.padding} px
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={64}
                  value={crop.padding}
                  onChange={(e) =>
                    setCrop((c) => ({ ...c, padding: Number(e.target.value) }))
                  }
                  className="w-full accent-sky-500"
                />
              </label>
            )}

            <div className="space-y-1.5">
              <span className="block text-[11px] text-slate-400">
                Seitenverhältnis (Zentrieren)
              </span>
              <div className="grid grid-cols-4 gap-1 rounded-lg border border-slate-800 bg-[#0b0e13] p-1">
                {(['original', '1:1', '4:3', '16:9'] as AspectPreset[]).map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => setCrop((c) => ({ ...c, aspect: a }))}
                    className={`rounded-md py-1 text-[11px] font-medium transition-colors ${
                      crop.aspect === a
                        ? 'bg-slate-800 text-sky-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {a === 'original' ? 'Orig.' : a}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Kreativ-Extras */}
          <section className="border-t border-slate-800/80 pt-4 space-y-3">
            <h3 className="font-display text-xs font-semibold text-slate-200">
              Kreativ-Extras (im PNG-Export)
            </h3>

            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-slate-300">Schlagschatten (Drop Shadow)</span>
              <input
                type="checkbox"
                checked={extras.dropShadow}
                onChange={(e) =>
                  setExtras((ex) => ({ ...ex, dropShadow: e.target.checked }))
                }
                className="h-4 w-4 accent-sky-500 rounded"
              />
            </label>

            {extras.dropShadow && (
              <label className="block space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-400">Schatten-Weichheit</span>
                  <span className="font-mono-tabular text-slate-200">
                    {extras.shadowBlur} px
                  </span>
                </div>
                <input
                  type="range"
                  min={4}
                  max={40}
                  value={extras.shadowBlur}
                  onChange={(e) =>
                    setExtras((ex) => ({
                      ...ex,
                      shadowBlur: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-sky-500"
                />
              </label>
            )}

            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-slate-300">Sticker-Kontur (Outline)</span>
              <input
                type="checkbox"
                checked={extras.outline}
                onChange={(e) =>
                  setExtras((ex) => ({ ...ex, outline: e.target.checked }))
                }
                className="h-4 w-4 accent-sky-500 rounded"
              />
            </label>

            {extras.outline && (
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={2}
                  max={20}
                  value={extras.outlineSize}
                  onChange={(e) =>
                    setExtras((ex) => ({
                      ...ex,
                      outlineSize: Number(e.target.value),
                    }))
                  }
                  className="flex-1 accent-sky-500"
                />
                <input
                  type="color"
                  aria-label="Konturfarbe"
                  value={extras.outlineColor}
                  onChange={(e) =>
                    setExtras((ex) => ({ ...ex, outlineColor: e.target.value }))
                  }
                  className="h-7 w-9 cursor-pointer rounded border border-slate-700 bg-transparent"
                />
              </div>
            )}

            {/* Background fill options */}
            <div className="space-y-1.5">
              <span className="block text-[11px] text-slate-400">
                Neuer Hintergrund
              </span>
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-800 bg-[#0b0e13] p-1">
                {(
                  [
                    { id: 'transparent', label: 'Transparent' },
                    { id: 'solid', label: 'Volltonfarbe' },
                    { id: 'gradient', label: 'Farbverlauf' },
                    { id: 'image', label: 'Eigenes Bild' },
                  ] as Array<{ id: CustomBackgroundType; label: string }>
                ).map((bg) => (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() => {
                      if (bg.id === 'image' && !extras.backgroundImageUrl) {
                        bgImageInputRef.current?.click();
                      }
                      setExtras((ex) => ({ ...ex, backgroundType: bg.id }));
                    }}
                    className={`rounded-md py-1 text-[11px] font-medium transition-colors ${
                      extras.backgroundType === bg.id
                        ? 'bg-slate-800 text-sky-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {bg.label}
                  </button>
                ))}
              </div>

              {extras.backgroundType === 'solid' && (
                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-slate-400">Farbe wählen</span>
                  <input
                    type="color"
                    aria-label="Hintergrundfarbe"
                    value={extras.solidColor}
                    onChange={(e) =>
                      setExtras((ex) => ({ ...ex, solidColor: e.target.value }))
                    }
                    className="h-7 w-12 cursor-pointer rounded border border-slate-700 bg-transparent"
                  />
                </div>
              )}

              {extras.backgroundType === 'gradient' && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-slate-400">Verlauf</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      aria-label="Verlauf Startfarbe"
                      value={extras.gradientFrom}
                      onChange={(e) =>
                        setExtras((ex) => ({
                          ...ex,
                          gradientFrom: e.target.value,
                        }))
                      }
                      className="h-7 w-10 cursor-pointer rounded border border-slate-700 bg-transparent"
                    />
                    <input
                      type="color"
                      aria-label="Verlauf Endfarbe"
                      value={extras.gradientTo}
                      onChange={(e) =>
                        setExtras((ex) => ({
                          ...ex,
                          gradientTo: e.target.value,
                        }))
                      }
                      className="h-7 w-10 cursor-pointer rounded border border-slate-700 bg-transparent"
                    />
                  </div>
                </div>
              )}

              <input
                ref={bgImageInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    const url = URL.createObjectURL(file);
                    setExtras((ex) => ({
                      ...ex,
                      backgroundType: 'image',
                      backgroundImageUrl: url,
                    }));
                  }
                  e.target.value = '';
                }}
              />
            </div>
          </section>

          {/* Desktop Keyboard Shortcuts */}
          <section className="border-t border-slate-800/80 pt-4 text-[11px] text-slate-400 space-y-1">
            <h3 className="font-display text-xs font-semibold text-slate-300 mb-1.5">
              Tastenkürzel
            </h3>
            <div className="flex justify-between">
              <span>Rückgängig / Wiederholen</span>
              <span className="font-mono-tabular text-slate-300">Strg+Z / Y</span>
            </div>
            <div className="flex justify-between">
              <span>Zauberstab / Lasso</span>
              <span className="font-mono-tabular text-slate-300">W / L</span>
            </div>
            <div className="flex justify-between">
              <span>Radierer / Pinsel</span>
              <span className="font-mono-tabular text-slate-300">E / B</span>
            </div>
            <div className="flex justify-between">
              <span>Ansicht verschieben</span>
              <span className="font-mono-tabular text-slate-300">Pfeiltasten / Leertaste</span>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
};
