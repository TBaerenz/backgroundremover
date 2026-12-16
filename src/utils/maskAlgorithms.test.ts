import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBrushStroke,
  computeAspectTarget,
  computeTrimBounds,
  decontaminateColors,
  detectAndRemoveCheckerboard,
  floodFillMask,
  rasterizeLassoMask,
  refineMask,
  resizeMaskBilinear,
} from './maskAlgorithms';

function createSolidRgba(
  w: number,
  h: number,
  r: number,
  g: number,
  b: number,
  a = 255
): Uint8ClampedArray {
  const arr = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    arr[i * 4] = r;
    arr[i * 4 + 1] = g;
    arr[i * 4 + 2] = b;
    arr[i * 4 + 3] = a;
  }
  return arr;
}

function paintRect(
  rgba: Uint8ClampedArray,
  w: number,
  x0: number,
  y0: number,
  rw: number,
  rh: number,
  r: number,
  g: number,
  b: number
): void {
  for (let y = y0; y < y0 + rh; y++) {
    for (let x = x0; x < x0 + rw; x++) {
      const p = (y * w + x) * 4;
      rgba[p] = r;
      rgba[p + 1] = g;
      rgba[p + 2] = b;
      rgba[p + 3] = 255;
    }
  }
}

test('floodFillMask contiguous protects enclosed matching areas (e.g. white shirt inside dark outline)', () => {
  const w = 20;
  const h = 20;
  // White background everywhere
  const rgba = createSolidRgba(w, h, 255, 255, 255);
  // Dark blue box border from (4,4) to (15,15)
  paintRect(rgba, w, 4, 4, 12, 12, 20, 40, 120);
  // White interior shirt from (7,7) to (12,12)
  paintRect(rgba, w, 7, 7, 6, 6, 255, 255, 255);

  const mask = new Uint8Array(w * h).fill(255);
  const result = floodFillMask(rgba, mask, w, h, 0, 0, 15, true);

  // Exterior background pixel is removed
  assert.equal(result[0], 0);
  // Interior white pixel is protected!
  assert.equal(result[9 * w + 9], 255);
  // Global mode should remove both exterior and interior white
  const globalResult = floodFillMask(rgba, mask, w, h, 0, 0, 15, false);
  assert.equal(globalResult[9 * w + 9], 0);
});

test('detectAndRemoveCheckerboard removes periodic 8x8 exterior checkerboard while preserving centered object', () => {
  const w = 48;
  const h = 48;
  const rgba = new Uint8ClampedArray(w * h * 4);
  const tile = 8;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const even = (Math.floor(x / tile) + Math.floor(y / tile)) % 2 === 0;
      const val = even ? 245 : 200;
      const p = (y * w + x) * 4;
      rgba[p] = val;
      rgba[p + 1] = val;
      rgba[p + 2] = val;
      rgba[p + 3] = 255;
    }
  }
  // Colored object in center (16..31)
  paintRect(rgba, w, 16, 16, 16, 16, 30, 120, 220);

  const mask = new Uint8Array(w * h).fill(255);
  const res = detectAndRemoveCheckerboard(rgba, mask, w, h);

  assert.equal(res.detected, true);
  assert.ok(res.tileSize >= 6 && res.tileSize <= 10);
  assert.equal(res.mask[0], 0);
  assert.equal(res.mask[47 * w + 47], 0);
  // Object center stays opaque
  assert.equal(res.mask[24 * w + 24], 255);
});

test('rasterizeLassoMask removes and restores interior pixels accurately', () => {
  const w = 20;
  const h = 20;
  const mask = new Uint8Array(w * h).fill(255);
  const square = [
    { x: 5, y: 5 },
    { x: 15, y: 5 },
    { x: 15, y: 15 },
    { x: 5, y: 15 },
  ];

  const removed = rasterizeLassoMask(mask, w, h, square, 'remove');
  assert.equal(removed[10 * w + 10], 0);
  assert.equal(removed[2 * w + 2], 255);

  const restored = rasterizeLassoMask(removed, w, h, square, 'keep');
  assert.equal(restored[10 * w + 10], 255);
});

test('applyBrushStroke erases and restores along stroke', () => {
  const w = 30;
  const h = 30;
  const mask = new Uint8Array(w * h).fill(255);

  const erased = applyBrushStroke(
    mask,
    w,
    h,
    [
      { x: 10, y: 15 },
      { x: 20, y: 15 },
    ],
    3,
    1,
    'erase'
  );
  assert.equal(erased[15 * w + 15], 0);
  assert.equal(erased[2 * w + 2], 255);

  const restored = applyBrushStroke(
    erased,
    w,
    h,
    [{ x: 15, y: 15 }],
    3,
    1,
    'restore'
  );
  assert.equal(restored[15 * w + 15], 255);
});

test('refineMask choke erodes edge and feather softens transition', () => {
  const w = 20;
  const h = 20;
  const mask = new Uint8Array(w * h).fill(0);
  for (let y = 5; y < 15; y++) {
    for (let x = 5; x < 15; x++) {
      mask[y * w + x] = 255;
    }
  }

  const eroded = refineMask(mask, w, h, -1, 0);
  // Boundary pixel (5,5) becomes 0, interior (10,10) stays 255
  assert.equal(eroded[5 * w + 5], 0);
  assert.equal(eroded[10 * w + 10], 255);

  const feathered = refineMask(mask, w, h, 0, 2);
  // Boundary pixel gets intermediate alpha
  assert.ok(feathered[5 * w + 5] > 0 && feathered[5 * w + 5] < 255);
});

test('decontaminateColors pulls semi-transparent halo RGB toward solid foreground color', () => {
  const w = 5;
  const h = 5;
  // White background everywhere except blue center pixel
  const rgba = createSolidRgba(w, h, 255, 255, 255);
  const mask = new Uint8Array(w * h).fill(0);
  // Center (2,2) solid blue foreground
  const centerP = (2 * w + 2) * 4;
  rgba[centerP] = 10;
  rgba[centerP + 1] = 40;
  rgba[centerP + 2] = 200;
  mask[2 * w + 2] = 255;

  // Adjacent pixel (1,2) has semi-transparent white halo
  mask[2 * w + 1] = 100;

  const clean = decontaminateColors(rgba, mask, w, h, 100);
  const edgeP = (2 * w + 1) * 4;
  // Red channel should drop significantly from 255 toward foreground blue
  assert.ok(clean[edgeP] < 180);
  assert.ok(clean[edgeP + 2] > clean[edgeP]);
});

test('computeTrimBounds & computeAspectTarget compute tight crop with padding and 1:1 centering', () => {
  const w = 40;
  const h = 20;
  const mask = new Uint8Array(w * h).fill(0);
  for (let y = 5; y < 15; y++) {
    for (let x = 10; x < 20; x++) {
      mask[y * w + x] = 255;
    }
  }

  const bounds = computeTrimBounds(mask, w, h, 2);
  assert.deepEqual(bounds, { x: 8, y: 3, width: 14, height: 14 });

  const rectBounds = computeTrimBounds(mask, w, h, 0);
  assert.deepEqual(rectBounds, { x: 10, y: 5, width: 10, height: 10 });

  const aspect16_9 = computeAspectTarget(100, 100, '16:9');
  assert.equal(aspect16_9.height, 100);
  assert.ok(aspect16_9.width > 170);
  assert.ok(aspect16_9.offsetX > 30);

  const upsampled = resizeMaskBilinear(mask, w, h, 80, 40);
  assert.equal(upsampled.length, 80 * 40);
  assert.equal(upsampled[20 * 80 + 30], 255);
});
