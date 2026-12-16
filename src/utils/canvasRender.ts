import {
  CreativeExtrasSettings,
  CropSettings,
  LoadedImageDocument,
  MaskRefinementSettings,
} from '../types/editor';
import {
  computeAspectTarget,
  computeTrimBounds,
  decontaminateColors,
  refineMask,
  resizeMaskBilinear,
} from './maskAlgorithms';

const MAX_WORK_EDGE = 1280;

export const ACCEPTED_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/svg+xml',
];

export function isSupportedImageFile(file: File): boolean {
  if (ACCEPTED_IMAGE_MIME_TYPES.includes(file.type)) return true;
  return /\.(png|jpe?g|webp|avif|bmp|svg)$/i.test(file.name);
}

export async function loadImageFileToDocument(
  file: File
): Promise<LoadedImageDocument> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error('Bilddatei konnte im Browser nicht dekodiert werden.'));
      el.src = objectUrl;
    });

    const originalWidth = Math.max(1, img.naturalWidth || img.width || 800);
    const originalHeight = Math.max(1, img.naturalHeight || img.height || 600);

    const sourceCanvas = document.createElement('canvas');
    sourceCanvas.width = originalWidth;
    sourceCanvas.height = originalHeight;
    const sCtx = sourceCanvas.getContext('2d');
    if (!sCtx) throw new Error('Canvas-Kontext nicht verfügbar.');
    sCtx.drawImage(img, 0, 0, originalWidth, originalHeight);

    const scale = Math.min(1, MAX_WORK_EDGE / Math.max(originalWidth, originalHeight));
    const workWidth = Math.max(1, Math.round(originalWidth * scale));
    const workHeight = Math.max(1, Math.round(originalHeight * scale));

    const workCanvas = document.createElement('canvas');
    workCanvas.width = workWidth;
    workCanvas.height = workHeight;
    const wCtx = workCanvas.getContext('2d');
    if (!wCtx) throw new Error('Arbeits-Canvas nicht verfügbar.');
    wCtx.drawImage(sourceCanvas, 0, 0, workWidth, workHeight);

    const workImgData = wCtx.getImageData(0, 0, workWidth, workHeight);
    const workRgba = new Uint8ClampedArray(workImgData.data);

    // Initialize non-destructive mask from original alpha channel
    const baseMask = new Uint8Array(workWidth * workHeight);
    for (let i = 0; i < baseMask.length; i++) {
      baseMask[i] = workRgba[i * 4 + 3];
    }

    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: file.name || 'bild.png',
      originalWidth,
      originalHeight,
      workWidth,
      workHeight,
      sourceCanvas,
      workRgba,
      baseMask,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Generates an in-memory test document ONLY when ?autostart=1 is explicitly present.
 * Never shown on the normal start screen (which stays clean without sample images).
 */
export function createAutostartTestDocument(): LoadedImageDocument {
  const width = 640;
  const height = 480;
  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = width;
  sourceCanvas.height = height;
  const ctx = sourceCanvas.getContext('2d')!;

  // Fake checkerboard backdrop in outer region so anti-checkerboard & magic wand can be verified
  const tile = 16;
  for (let y = 0; y < height; y += tile) {
    for (let x = 0; x < width; x += tile) {
      const even = ((x / tile) + (y / tile)) % 2 === 0;
      ctx.fillStyle = even ? '#f3f4f6' : '#d1d5db';
      ctx.fillRect(x, y, tile, tile);
    }
  }

  // Crisp foreground subject: school backpack / geometric studio badge with white highlight inside
  ctx.fillStyle = '#0f4c81';
  ctx.beginPath();
  ctx.roundRect(190, 110, 260, 260, 48);
  ctx.fill();

  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.arc(320, 210, 56, 0, Math.PI * 2);
  ctx.fill();

  // Interior white shape (must stay protected by contiguous Magic Wand!)
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(250, 280, 140, 52, 16);
  ctx.fill();

  const imgData = ctx.getImageData(0, 0, width, height);
  const workRgba = new Uint8ClampedArray(imgData.data);
  const baseMask = new Uint8Array(width * height);
  baseMask.fill(255);

  return {
    id: 'autostart-demo',
    name: 'schul-testmotiv.png',
    originalWidth: width,
    originalHeight: height,
    workWidth: width,
    workHeight: height,
    sourceCanvas,
    workRgba,
    baseMask,
  };
}

/**
 * Computes the refined foreground Canvas (with feather, choke, and color decontamination)
 * at either working resolution (fast preview) or full original resolution (lossless PNG export).
 */
export function buildForegroundCanvas(
  doc: LoadedImageDocument,
  refinement: MaskRefinementSettings,
  fullResolution: boolean
): HTMLCanvasElement {
  const targetW = fullResolution ? doc.originalWidth : doc.workWidth;
  const targetH = fullResolution ? doc.originalHeight : doc.workHeight;

  let workingMask = refineMask(
    doc.baseMask,
    doc.workWidth,
    doc.workHeight,
    refinement.choke,
    refinement.feather
  );

  if (fullResolution && (targetW !== doc.workWidth || targetH !== doc.workHeight)) {
    workingMask = resizeMaskBilinear(
      workingMask,
      doc.workWidth,
      doc.workHeight,
      targetW,
      targetH
    );
  }

  let sourceRgba: Uint8ClampedArray;
  if (fullResolution) {
    const sCtx = doc.sourceCanvas.getContext('2d')!;
    sourceRgba = new Uint8ClampedArray(
      sCtx.getImageData(0, 0, targetW, targetH).data
    );
  } else {
    sourceRgba = new Uint8ClampedArray(doc.workRgba);
  }

  if (refinement.decontaminate > 0) {
    sourceRgba = decontaminateColors(
      sourceRgba,
      workingMask,
      targetW,
      targetH,
      refinement.decontaminate
    );
  }

  for (let i = 0; i < workingMask.length; i++) {
    sourceRgba[i * 4 + 3] = workingMask[i];
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const outCtx = outCanvas.getContext('2d')!;
  const outImgData = new ImageData(new Uint8ClampedArray(sourceRgba), targetW, targetH);
  outCtx.putImageData(outImgData, 0, 0);
  return outCanvas;
}

/**
 * Renders the final exportable composition (Auto-Trim, Aspect Ratio, Creative Background,
 * Sticker Outline, and Drop Shadow) into an HTMLCanvasElement.
 */
export async function renderFinalCompositionCanvas(
  doc: LoadedImageDocument,
  refinement: MaskRefinementSettings,
  crop: CropSettings,
  extras: CreativeExtrasSettings,
  fullResolution: boolean
): Promise<HTMLCanvasElement> {
  const fgCanvas = buildForegroundCanvas(doc, refinement, fullResolution);
  const w = fgCanvas.width;
  const h = fgCanvas.height;
  const fgCtx = fgCanvas.getContext('2d')!;
  const fgData = fgCtx.getImageData(0, 0, w, h).data;

  const alpha = new Uint8Array(w * h);
  for (let i = 0; i < alpha.length; i++) {
    alpha[i] = fgData[i * 4 + 3];
  }

  const scaleFactor = fullResolution
    ? doc.originalWidth / Math.max(1, doc.workWidth)
    : 1;
  const padPx = Math.round(crop.padding * scaleFactor);
  const bounds = crop.autoTrim
    ? computeTrimBounds(alpha, w, h, padPx) ?? { x: 0, y: 0, width: w, height: h }
    : { x: 0, y: 0, width: w, height: h };

  const extraMargin =
    (extras.outline ? Math.ceil(extras.outlineSize * scaleFactor) + 2 : 0) +
    (extras.dropShadow ? Math.ceil((extras.shadowBlur + Math.abs(extras.shadowOffsetY)) * scaleFactor) + 4 : 0);

  const contentW = bounds.width + extraMargin * 2;
  const contentH = bounds.height + extraMargin * 2;
  const aspectBox = computeAspectTarget(contentW, contentH, crop.aspect);

  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = Math.max(1, aspectBox.width);
  finalCanvas.height = Math.max(1, aspectBox.height);
  const ctx = finalCanvas.getContext('2d')!;

  // 1. Optional Custom Background
  if (extras.backgroundType === 'solid') {
    ctx.fillStyle = extras.solidColor;
    ctx.fillRect(0, 0, finalCanvas.width, finalCanvas.height);
  } else if (extras.backgroundType === 'gradient') {
    const grad = ctx.createLinearGradient(0, 0, finalCanvas.width, finalCanvas.height);
    grad.addColorStop(0, extras.gradientFrom);
    grad.addColorStop(1, extras.gradientTo);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, finalCanvas.width, finalCanvas.height);
  } else if (extras.backgroundType === 'image' && extras.backgroundImageUrl) {
    try {
      const bgImg = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = extras.backgroundImageUrl!;
      });
      const scaleCover = Math.max(
        finalCanvas.width / bgImg.width,
        finalCanvas.height / bgImg.height
      );
      const dw = bgImg.width * scaleCover;
      const dh = bgImg.height * scaleCover;
      ctx.drawImage(
        bgImg,
        (finalCanvas.width - dw) / 2,
        (finalCanvas.height - dh) / 2,
        dw,
        dh
      );
    } catch {
      // Fallback cleanly to transparent if local bg fails
    }
  }

  const drawX = aspectBox.offsetX + extraMargin;
  const drawY = aspectBox.offsetY + extraMargin;

  // 2. Optional Drop Shadow
  if (extras.dropShadow) {
    ctx.save();
    ctx.shadowColor = `rgba(0, 0, 0, ${extras.shadowOpacity})`;
    ctx.shadowBlur = extras.shadowBlur * scaleFactor;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = extras.shadowOffsetY * scaleFactor;
    ctx.drawImage(
      fgCanvas,
      bounds.x,
      bounds.y,
      bounds.width,
      bounds.height,
      drawX,
      drawY,
      bounds.width,
      bounds.height
    );
    ctx.restore();
  }

  // 3. Optional Sticker Outline
  if (extras.outline && extras.outlineSize > 0) {
    const outlineCanvas = document.createElement('canvas');
    outlineCanvas.width = bounds.width + extraMargin * 2;
    outlineCanvas.height = bounds.height + extraMargin * 2;
    const oCtx = outlineCanvas.getContext('2d')!;
    const r = Math.max(1, Math.round(extras.outlineSize * scaleFactor));
    const steps = 16;
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      oCtx.drawImage(
        fgCanvas,
        bounds.x,
        bounds.y,
        bounds.width,
        bounds.height,
        extraMargin + Math.cos(angle) * r,
        extraMargin + Math.sin(angle) * r,
        bounds.width,
        bounds.height
      );
    }
    oCtx.globalCompositeOperation = 'source-in';
    oCtx.fillStyle = extras.outlineColor;
    oCtx.fillRect(0, 0, outlineCanvas.width, outlineCanvas.height);

    ctx.drawImage(outlineCanvas, aspectBox.offsetX, aspectBox.offsetY);
  }

  // 4. Crisp Foreground Subject
  ctx.drawImage(
    fgCanvas,
    bounds.x,
    bounds.y,
    bounds.width,
    bounds.height,
    drawX,
    drawY,
    bounds.width,
    bounds.height
  );

  return finalCanvas;
}

export function canvasToPngUint8Array(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) {
        reject(new Error('PNG-Export fehlgeschlagen.'));
        return;
      }
      const buf = await blob.arrayBuffer();
      resolve(new Uint8Array(buf));
    }, 'image/png');
  });
}
