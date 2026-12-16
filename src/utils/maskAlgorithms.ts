export interface Point2D {
  x: number;
  y: number;
}

export interface CheckerboardDetectionResult {
  mask: Uint8Array;
  detected: boolean;
  removedPixels: number;
  tileSize: number;
  colors: [[number, number, number], [number, number, number]] | null;
}

function colorDistSq(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return dr * dr + dg * dg + db * db;
}

/**
 * Magic Wand / Flood Fill operating non-destructively on an alpha mask.
 * Contiguous mode uses iterative BFS so interior matching areas (e.g. white T-shirts, eyes) remain protected.
 */
export function floodFillMask(
  rgba: Uint8ClampedArray,
  mask: Uint8Array,
  width: number,
  height: number,
  startX: number,
  startY: number,
  tolerance: number,
  contiguous: boolean
): Uint8Array {
  const next = new Uint8Array(mask);
  const sx = Math.max(0, Math.min(width - 1, Math.floor(startX)));
  const sy = Math.max(0, Math.min(height - 1, Math.floor(startY)));
  const seedIdx = (sy * width + sx) * 4;
  const sr = rgba[seedIdx];
  const sg = rgba[seedIdx + 1];
  const sb = rgba[seedIdx + 2];

  // Scale tolerance (0..100) into RGB Euclidean threshold (max ~441)
  const maxDist = (tolerance / 100) * 260 + 4;
  const maxDistSq = maxDist * maxDist;

  if (!contiguous) {
    const total = width * height;
    for (let i = 0; i < total; i++) {
      if (next[i] === 0) continue;
      const p = i * 4;
      if (colorDistSq(rgba[p], rgba[p + 1], rgba[p + 2], sr, sg, sb) <= maxDistSq) {
        next[i] = 0;
      }
    }
    return next;
  }

  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const startPos = sy * width + sx;
  queue[tail++] = startPos;
  visited[startPos] = 1;

  while (head < tail) {
    const pos = queue[head++];
    const p = pos * 4;
    const dSq = colorDistSq(rgba[p], rgba[p + 1], rgba[p + 2], sr, sg, sb);
    if (dSq > maxDistSq) continue;

    // Soft feathering right near tolerance boundary
    if (dSq > maxDistSq * 0.72) {
      const ratio = (Math.sqrt(dSq) - Math.sqrt(maxDistSq * 0.72)) / (maxDist * (1 - Math.sqrt(0.72)));
      const softAlpha = Math.round(next[pos] * Math.min(1, Math.max(0, ratio)));
      next[pos] = Math.min(next[pos], softAlpha);
    } else {
      next[pos] = 0;
    }

    const x = pos % width;
    const y = (pos - x) / width;

    if (x > 0) {
      const n = pos - 1;
      if (!visited[n]) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
    if (x < width - 1) {
      const n = pos + 1;
      if (!visited[n]) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
    if (y > 0) {
      const n = pos - width;
      if (!visited[n]) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
    if (y < height - 1) {
      const n = pos + width;
      if (!visited[n]) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
  }

  return next;
}

function isNeutralCheckerColor(r: number, g: number, b: number): boolean {
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  // Checkerboards are low-saturation grays/whites (allow slight warm/cool tint up to 34)
  return maxC - minC <= 34;
}

interface ColorCluster {
  r: number;
  g: number;
  b: number;
  count: number;
}

/**
 * Finds the two dominant alternating neutral checkerboard colors and approximate tile size
 * either around a clicked point or along outer image borders.
 */
function findCheckerboardPair(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  seedX?: number,
  seedY?: number
): {
  c1: [number, number, number];
  c2: [number, number, number];
  tileSize: number;
} | null {
  const sampleCoords: Array<{ x: number; y: number }> = [];

  if (seedX !== undefined && seedY !== undefined) {
    const sx = Math.max(0, Math.min(width - 1, Math.floor(seedX)));
    const sy = Math.max(0, Math.min(height - 1, Math.floor(seedY)));
    const radius = 48;
    const minX = Math.max(0, sx - radius);
    const maxX = Math.min(width - 1, sx + radius);
    const minY = Math.max(0, sy - radius);
    const maxY = Math.min(height - 1, sy + radius);
    for (let y = minY; y <= maxY; y += 2) {
      for (let x = minX; x <= maxX; x += 2) {
        sampleCoords.push({ x, y });
      }
    }
  } else {
    // Sample outer borders (top, bottom, left, right strips)
    const strip = Math.min(32, Math.floor(Math.min(width, height) / 4));
    for (let y = 0; y < height; y += 3) {
      for (let x = 0; x < width; x += 3) {
        if (y < strip || y >= height - strip || x < strip || x >= width - strip) {
          sampleCoords.push({ x, y });
        }
      }
    }
  }

  const clusters: ColorCluster[] = [];
  const clusterMergeSq = 18 * 18;

  for (const pt of sampleCoords) {
    const p = (pt.y * width + pt.x) * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    if (!isNeutralCheckerColor(r, g, b)) continue;

    let matched = false;
    for (const c of clusters) {
      if (colorDistSq(r, g, b, c.r, c.g, c.b) <= clusterMergeSq) {
        const nextCount = c.count + 1;
        c.r = (c.r * c.count + r) / nextCount;
        c.g = (c.g * c.count + g) / nextCount;
        c.b = (c.b * c.count + b) / nextCount;
        c.count = nextCount;
        matched = true;
        break;
      }
    }
    if (!matched && clusters.length < 24) {
      clusters.push({ r, g, b, count: 1 });
    }
  }

  clusters.sort((a, b) => b.count - a.count);
  if (clusters.length < 2) return null;

  // Find two top clusters with noticeable luminance separation (classic checkerboard contrast)
  let bestPair: [ColorCluster, ColorCluster] | null = null;
  for (let i = 0; i < Math.min(4, clusters.length); i++) {
    for (let j = i + 1; j < Math.min(6, clusters.length); j++) {
      const a = clusters[i];
      const b = clusters[j];
      const distSq = colorDistSq(a.r, a.g, a.b, b.r, b.g, b.b);
      if (distSq >= 12 * 12 && a.count >= 4 && b.count >= 4) {
        bestPair = [a, b];
        break;
      }
    }
    if (bestPair) break;
  }

  if (!bestPair) return null;

  const c1: [number, number, number] = [
    Math.round(bestPair[0].r),
    Math.round(bestPair[0].g),
    Math.round(bestPair[0].b),
  ];
  const c2: [number, number, number] = [
    Math.round(bestPair[1].r),
    Math.round(bestPair[1].g),
    Math.round(bestPair[1].b),
  ];

  // Verify periodic alternation along a scanline and estimate tileSize
  const runLengths: number[] = [];
  const checkRows =
    seedY !== undefined
      ? [Math.max(0, Math.min(height - 1, Math.floor(seedY)))]
      : [Math.min(4, height - 1), Math.max(0, height - 5)];

  let alternations = 0;
  for (const row of checkRows) {
    let lastBucket = -1;
    let run = 0;
    const xStart = seedX !== undefined ? Math.max(0, Math.floor(seedX) - 64) : 0;
    const xEnd = seedX !== undefined ? Math.min(width, Math.floor(seedX) + 64) : width;
    for (let x = xStart; x < xEnd; x++) {
      const p = (row * width + x) * 4;
      const d1 = colorDistSq(rgba[p], rgba[p + 1], rgba[p + 2], c1[0], c1[1], c1[2]);
      const d2 = colorDistSq(rgba[p], rgba[p + 1], rgba[p + 2], c2[0], c2[1], c2[2]);
      const bucket = d1 <= 36 * 36 ? 0 : d2 <= 36 * 36 ? 1 : -1;
      if (bucket === -1) {
        run = 0;
        lastBucket = -1;
        continue;
      }
      if (bucket === lastBucket) {
        run++;
      } else {
        if (lastBucket !== -1 && run >= 3 && run <= 64) {
          runLengths.push(run);
          alternations++;
        }
        lastBucket = bucket;
        run = 1;
      }
    }
  }

  if (alternations < 2) return null;

  runLengths.sort((a, b) => a - b);
  const medianTile = runLengths[Math.floor(runLengths.length / 2)] || 8;

  return { c1, c2, tileSize: medianTile };
}

/**
 * Anti-Checkerboard algorithm: detects periodic two-tone gray/white checkerboard patterns
 * (e.g. 8x8 or 16x16) and flood-fills across connected exterior cells without harming interior subject pixels.
 */
export function detectAndRemoveCheckerboard(
  rgba: Uint8ClampedArray,
  mask: Uint8Array,
  width: number,
  height: number,
  seedX?: number,
  seedY?: number,
  tolerance = 28
): CheckerboardDetectionResult {
  const pair = findCheckerboardPair(rgba, width, height, seedX, seedY);
  if (!pair) {
    return {
      mask: new Uint8Array(mask),
      detected: false,
      removedPixels: 0,
      tileSize: 0,
      colors: null,
    };
  }

  const next = new Uint8Array(mask);
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const maxDistSq = tolerance * tolerance * 1.65;
  const matchesPair = (pos: number): boolean => {
    const p = pos * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const d1 = colorDistSq(r, g, b, pair.c1[0], pair.c1[1], pair.c1[2]);
    if (d1 <= maxDistSq) return true;
    const d2 = colorDistSq(r, g, b, pair.c2[0], pair.c2[1], pair.c2[2]);
    return d2 <= maxDistSq;
  };

  if (seedX !== undefined && seedY !== undefined) {
    const sx = Math.max(0, Math.min(width - 1, Math.floor(seedX)));
    const sy = Math.max(0, Math.min(height - 1, Math.floor(seedY)));
    const startPos = sy * width + sx;
    if (matchesPair(startPos)) {
      queue[tail++] = startPos;
      visited[startPos] = 1;
    }
  } else {
    // Seed from all 4 image edges for automatic exterior checkerboard removal
    for (let x = 0; x < width; x++) {
      const top = x;
      if (!visited[top] && matchesPair(top)) {
        visited[top] = 1;
        queue[tail++] = top;
      }
      const bot = (height - 1) * width + x;
      if (!visited[bot] && matchesPair(bot)) {
        visited[bot] = 1;
        queue[tail++] = bot;
      }
    }
    for (let y = 1; y < height - 1; y++) {
      const left = y * width;
      if (!visited[left] && matchesPair(left)) {
        visited[left] = 1;
        queue[tail++] = left;
      }
      const right = y * width + (width - 1);
      if (!visited[right] && matchesPair(right)) {
        visited[right] = 1;
        queue[tail++] = right;
      }
    }
  }

  let removedPixels = 0;
  while (head < tail) {
    const pos = queue[head++];
    if (next[pos] !== 0) {
      next[pos] = 0;
      removedPixels++;
    }

    const x = pos % width;
    const y = (pos - x) / width;

    const neighbors = [
      x > 0 ? pos - 1 : -1,
      x < width - 1 ? pos + 1 : -1,
      y > 0 ? pos - width : -1,
      y < height - 1 ? pos + width : -1,
    ];

    for (let i = 0; i < 4; i++) {
      const n = neighbors[i];
      if (n !== -1 && !visited[n]) {
        visited[n] = 1;
        if (matchesPair(n)) {
          queue[tail++] = n;
        }
      }
    }
  }

  return {
    mask: next,
    detected: removedPixels > 0,
    removedPixels,
    tileSize: pair.tileSize,
    colors: [pair.c1, pair.c2],
  };
}

/**
 * Applies a Freehand or Polygon Lasso selection to the mask.
 * 'remove' clears alpha inside the polygon; 'keep' restores alpha inside the polygon.
 */
export function rasterizeLassoMask(
  mask: Uint8Array,
  width: number,
  height: number,
  polygon: Point2D[],
  mode: 'remove' | 'keep'
): Uint8Array {
  const next = new Uint8Array(mask);
  if (polygon.length < 3) return next;

  let minX = width;
  let maxX = 0;
  let minY = height;
  let maxY = 0;
  for (const pt of polygon) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }

  const startX = Math.max(0, Math.floor(minX));
  const endX = Math.min(width - 1, Math.ceil(maxX));
  const startY = Math.max(0, Math.floor(minY));
  const endY = Math.min(height - 1, Math.ceil(maxY));

  const n = polygon.length;
  const targetAlpha = mode === 'remove' ? 0 : 255;

  for (let y = startY; y <= endY; y++) {
    const py = y + 0.5;
    const intersections: number[] = [];
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const yi = polygon[i].y;
      const yj = polygon[j].y;
      const xi = polygon[i].x;
      const xj = polygon[j].x;
      if ((yi > py) !== (yj > py)) {
        const xInt = xi + ((py - yi) * (xj - xi)) / (yj - yi);
        intersections.push(xInt);
      }
    }
    intersections.sort((a, b) => a - b);
    for (let k = 0; k + 1 < intersections.length; k += 2) {
      const x0 = Math.max(startX, Math.ceil(intersections[k] - 0.5));
      const x1 = Math.min(endX, Math.floor(intersections[k + 1] - 0.5));
      const rowOffset = y * width;
      for (let x = x0; x <= x1; x++) {
        next[rowOffset + x] = targetAlpha;
      }
    }
  }

  return next;
}

/**
 * Stamps soft-edged circular brush strokes onto the alpha mask.
 * hardness (0..1): 1 = hard circle, 0 = smooth radial feather falloff.
 */
export function applyBrushStroke(
  mask: Uint8Array,
  width: number,
  height: number,
  points: Point2D[],
  radius: number,
  hardness: number,
  mode: 'erase' | 'restore'
): Uint8Array {
  const next = new Uint8Array(mask);
  if (points.length === 0 || radius <= 0) return next;

  const r = Math.max(1, radius);
  const rSq = r * r;
  const hardRatio = Math.max(0, Math.min(1, hardness));
  const innerR = r * hardRatio;
  const step = Math.max(1, r * 0.25);

  const stamp = (cx: number, cy: number) => {
    const minX = Math.max(0, Math.floor(cx - r));
    const maxX = Math.min(width - 1, Math.ceil(cx + r));
    const minY = Math.max(0, Math.floor(cy - r));
    const maxY = Math.min(height - 1, Math.ceil(cy + r));

    for (let y = minY; y <= maxY; y++) {
      const dy = y - cy;
      const dySq = dy * dy;
      const rowOffset = y * width;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        const distSq = dx * dx + dySq;
        if (distSq > rSq) continue;

        let strength = 1;
        if (hardRatio < 0.99) {
          const dist = Math.sqrt(distSq);
          if (dist > innerR) {
            const t = (dist - innerR) / Math.max(0.0001, r - innerR);
            // Smoothstep falloff
            strength = 1 - t * t * (3 - 2 * t);
          }
        }

        const idx = rowOffset + x;
        const current = next[idx];
        if (mode === 'erase') {
          const target = Math.round(current * (1 - strength));
          if (target < current) next[idx] = target;
        } else {
          const target = Math.round(current + (255 - current) * strength);
          if (target > current) next[idx] = target;
        }
      }
    }
  };

  stamp(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    const p0 = points[i - 1];
    const p1 = points[i];
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const dist = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.ceil(dist / step));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      stamp(p0.x + dx * t, p0.y + dy * t);
    }
  }

  return next;
}

/**
 * Separable 1D min/max morphological pass (choke) + separable box blur (feather).
 * Non-destructive: computes refined alpha from baseMask without altering baseMask.
 */
export function refineMask(
  baseMask: Uint8Array,
  width: number,
  height: number,
  choke: number,
  feather: number
): Uint8Array {
  let current = new Uint8Array(baseMask);
  const chokeRadius = Math.round(choke);

  if (chokeRadius !== 0) {
    const rad = Math.abs(chokeRadius);
    const erode = chokeRadius < 0;
    const horiz = new Uint8Array(current.length);

    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        let val = erode ? 255 : 0;
        const x0 = Math.max(0, x - rad);
        const x1 = Math.min(width - 1, x + rad);
        for (let k = x0; k <= x1; k++) {
          const v = current[row + k];
          if (erode ? v < val : v > val) val = v;
        }
        horiz[row + x] = val;
      }
    }

    const vert = new Uint8Array(current.length);
    for (let y = 0; y < height; y++) {
      const y0 = Math.max(0, y - rad);
      const y1 = Math.min(height - 1, y + rad);
      const row = y * width;
      for (let x = 0; x < width; x++) {
        let val = erode ? 255 : 0;
        for (let k = y0; k <= y1; k++) {
          const v = horiz[k * width + x];
          if (erode ? v < val : v > val) val = v;
        }
        vert[row + x] = val;
      }
    }
    current = vert;
  }

  const blurRad = Math.round(feather);
  if (blurRad > 0) {
    const horiz = new Uint8Array(current.length);
    const win = blurRad * 2 + 1;

    for (let y = 0; y < height; y++) {
      const row = y * width;
      let sum = 0;
      for (let k = -blurRad; k <= blurRad; k++) {
        const sx = Math.max(0, Math.min(width - 1, k));
        sum += current[row + sx];
      }
      horiz[row] = Math.round(sum / win);

      for (let x = 1; x < width; x++) {
        const addX = Math.min(width - 1, x + blurRad);
        const remX = Math.max(0, x - blurRad - 1);
        sum += current[row + addX] - current[row + remX];
        horiz[row + x] = Math.round(sum / win);
      }
    }

    const vert = new Uint8Array(current.length);
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = -blurRad; k <= blurRad; k++) {
        const sy = Math.max(0, Math.min(height - 1, k));
        sum += horiz[sy * width + x];
      }
      vert[x] = Math.round(sum / win);

      for (let y = 1; y < height; y++) {
        const addY = Math.min(height - 1, y + blurRad);
        const remY = Math.max(0, y - blurRad - 1);
        sum += horiz[addY * width + x] - horiz[remY * width + x];
        vert[y * width + x] = Math.round(sum / win);
      }
    }
    current = vert;
  }

  return current;
}

/**
 * Removes background color halos from semi-transparent edge pixels (0 < alpha < 240)
 * by sampling nearby solid foreground pixels and pulling RGB values inward.
 */
export function decontaminateColors(
  rgba: Uint8ClampedArray,
  alphaMask: Uint8Array,
  width: number,
  height: number,
  strengthPercent: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  const strength = Math.max(0, Math.min(1, strengthPercent / 100));
  if (strength <= 0) return out;

  const searchRadius = 3;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const idx = row + x;
      const a = alphaMask[idx];
      if (a === 0 || a >= 242) continue;

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let weightSum = 0;

      const y0 = Math.max(0, y - searchRadius);
      const y1 = Math.min(height - 1, y + searchRadius);
      const x0 = Math.max(0, x - searchRadius);
      const x1 = Math.min(width - 1, x + searchRadius);

      for (let ny = y0; ny <= y1; ny++) {
        const nRow = ny * width;
        for (let nx = x0; nx <= x1; nx++) {
          const nIdx = nRow + nx;
          const na = alphaMask[nIdx];
          if (na >= 235) {
            const p = nIdx * 4;
            sumR += rgba[p];
            sumG += rgba[p + 1];
            sumB += rgba[p + 2];
            weightSum += 1;
          }
        }
      }

      if (weightSum > 0) {
        const p = idx * 4;
        const fgR = sumR / weightSum;
        const fgG = sumG / weightSum;
        const fgB = sumB / weightSum;
        const blend = strength * (1 - a / 255) * 0.95 + strength * 0.25;
        const clampedBlend = Math.min(1, blend);
        out[p] = Math.round(rgba[p] * (1 - clampedBlend) + fgR * clampedBlend);
        out[p + 1] = Math.round(rgba[p + 1] * (1 - clampedBlend) + fgG * clampedBlend);
        out[p + 2] = Math.round(rgba[p + 2] * (1 - clampedBlend) + fgB * clampedBlend);
      }
    }
  }

  return out;
}

/**
 * Computes tight bounding box of non-transparent pixels (alpha > 8) with optional padding.
 */
export function computeTrimBounds(
  alphaMask: Uint8Array,
  width: number,
  height: number,
  padding = 0
): { x: number; y: number; width: number; height: number } | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (alphaMask[row + x] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  const pad = Math.max(0, Math.round(padding));
  const x = Math.max(0, minX - pad);
  const y = Math.max(0, minY - pad);
  const right = Math.min(width - 1, maxX + pad);
  const bottom = Math.min(height - 1, maxY + pad);

  return {
    x,
    y,
    width: right - x + 1,
    height: bottom - y + 1,
  };
}

/**
 * Computes centered target canvas dimensions for aspect ratio presets (e.g. 1:1 profile pictures).
 */
export function computeAspectTarget(
  contentWidth: number,
  contentHeight: number,
  aspect: 'original' | '1:1' | '4:3' | '16:9'
): { width: number; height: number; offsetX: number; offsetY: number } {
  if (aspect === 'original') {
    return { width: contentWidth, height: contentHeight, offsetX: 0, offsetY: 0 };
  }

  const ratioMap: Record<'1:1' | '4:3' | '16:9', number> = {
    '1:1': 1,
    '4:3': 4 / 3,
    '16:9': 16 / 9,
  };
  const targetRatio = ratioMap[aspect];
  const currentRatio = contentWidth / Math.max(1, contentHeight);

  let targetW = contentWidth;
  let targetH = contentHeight;

  if (currentRatio < targetRatio) {
    targetW = Math.round(contentHeight * targetRatio);
  } else {
    targetH = Math.round(contentWidth / targetRatio);
  }

  return {
    width: targetW,
    height: targetH,
    offsetX: Math.round((targetW - contentWidth) / 2),
    offsetY: Math.round((targetH - contentHeight) / 2),
  };
}

/**
 * Upsamples or downsamples a single-channel alpha mask using bilinear interpolation.
 * Used when transferring a working-resolution mask to full original export resolution.
 */
export function resizeMaskBilinear(
  mask: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8Array {
  if (srcW === dstW && srcH === dstH) return new Uint8Array(mask);
  const out = new Uint8Array(dstW * dstH);

  for (let y = 0; y < dstH; y++) {
    const sy = ((y + 0.5) * srcH) / dstH - 0.5;
    const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));

    for (let x = 0; x < dstW; x++) {
      const sx = ((x + 0.5) * srcW) / dstW - 0.5;
      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));

      const v00 = mask[y0 * srcW + x0];
      const v10 = mask[y0 * srcW + x1];
      const v01 = mask[y1 * srcW + x0];
      const v11 = mask[y1 * srcW + x1];

      const top = v00 * (1 - fx) + v10 * fx;
      const bot = v01 * (1 - fx) + v11 * fx;
      out[y * dstW + x] = Math.round(top * (1 - fy) + bot * fy);
    }
  }

  return out;
}
