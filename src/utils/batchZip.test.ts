import test from 'node:test';
import assert from 'node:assert/strict';
import { buildZipBytes, crc32 } from './batchZip';
import { canShowPrivacyNudge, formatMegabytes } from './modelCache';

test('crc32 matches standard IEEE 802.3 checksum for "123456789"', () => {
  const bytes = new TextEncoder().encode('123456789');
  assert.equal(crc32(bytes), 0xcbf43926);
});

test('buildZipBytes generates valid ZIP headers and EOCD signature', () => {
  const data1 = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const data2 = new TextEncoder().encode('hello');
  const zip = buildZipBytes([
    { name: 'bild1.png', data: data1 },
    { name: 'bild2.png', data: data2 },
  ]);

  const view = new DataView(zip.buffer);
  // First local file header signature PK\x03\x04
  assert.equal(view.getUint32(0, true), 0x04034b50);
  // End of central directory signature PK\x05\x06 at tail
  assert.equal(view.getUint32(zip.length - 22, true), 0x06054b50);
  // Total entries count = 2
  assert.equal(view.getUint16(zip.length - 12, true), 2);
});

test('formatMegabytes formats German decimal MB labels', () => {
  assert.equal(formatMegabytes(4_574_861), '4,4 MB');
  assert.equal(formatMegabytes(0), '0,0 MB');
});

test('canShowPrivacyNudge rate-limits waiting-time impulses', () => {
  const now = 1_000_000;
  assert.equal(canShowPrivacyNudge(now, { shownCount: 0, lastShownAt: 0 }), true);
  assert.equal(
    canShowPrivacyNudge(now, { shownCount: 1, lastShownAt: now - 10_000 }),
    false
  );
  assert.equal(
    canShowPrivacyNudge(now, { shownCount: 1, lastShownAt: now - 400_000 }),
    true
  );
  assert.equal(
    canShowPrivacyNudge(now, { shownCount: 2, lastShownAt: 0 }),
    false
  );
});
