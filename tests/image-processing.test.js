import test from 'node:test';
import assert from 'node:assert/strict';

import {
  IMAGE_LIMITS,
  detectImageFormat,
  validateImageBytes,
  inspectZipBudget,
  prepareImageForUpload,
} from '../src/image-processing.js';
import { runUploadQueue } from '../src/image-hosting.js';

function makeMinimalPng(width = 2, height = 3) {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8); // IHDR
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes[24] = 8; // bit depth
  bytes[25] = 6; // RGBA
  return bytes;
}

function makeMinimalGif(width = 4, height = 5) {
  const bytes = new Uint8Array(14);
  bytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0); // GIF89a
  const view = new DataView(bytes.buffer);
  view.setUint16(6, width, true);
  view.setUint16(8, height, true);
  return bytes;
}

function makeMinimalJpeg(width = 16, height = 12) {
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xc0, 0x00, 0x0b, 0x08, // SOF0
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00,
    0xff, 0xd9, // EOI
  ]);
}

function makeMinimalWebp(width = 8, height = 6) {
  const bytes = new Uint8Array(30);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  bytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  bytes.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
  const w = width - 1;
  const h = height - 1;
  bytes[24] = w & 0xff;
  bytes[25] = (w >> 8) & 0xff;
  bytes[26] = (w >> 16) & 0xff;
  bytes[27] = h & 0xff;
  bytes[28] = (h >> 8) & 0xff;
  bytes[29] = (h >> 16) & 0xff;
  return bytes;
}

test('detectImageFormat validates real PNG/JPEG/GIF/WebP magic bytes and rejects SVG/HTML/spoofed files', () => {
  assert.deepEqual(detectImageFormat(makeMinimalPng(120, 80)), { mimeType: 'image/png', ext: 'png', width: 120, height: 80 });
  assert.deepEqual(detectImageFormat(makeMinimalJpeg(320, 240)), { mimeType: 'image/jpeg', ext: 'jpg', width: 320, height: 240 });
  assert.deepEqual(detectImageFormat(makeMinimalWebp(64, 48)), { mimeType: 'image/webp', ext: 'webp', width: 64, height: 48 });
  const gif = detectImageFormat(makeMinimalGif(50, 50));
  assert.equal(gif.mimeType, 'image/gif');
  assert.equal(gif.preserveAnimation, true);

  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const html = new TextEncoder().encode('<!doctype html><html><body>not an image</body></html>');
  const randomText = new TextEncoder().encode('fake png file content pretending to be image');
  assert.equal(detectImageFormat(svg), null);
  assert.equal(detectImageFormat(html), null);
  assert.equal(detectImageFormat(randomText), null);
  assert.equal(validateImageBytes(svg).ok, false);
});

test('validateImageBytes enforces max byte size and max pixel dimensions', () => {
  const hugeDims = makeMinimalPng(IMAGE_LIMITS.MAX_DIMENSION_PX + 1, 100);
  assert.equal(validateImageBytes(hugeDims).ok, false);

  const bigBuffer = new Uint8Array(IMAGE_LIMITS.MAX_IMAGE_BYTES + 1);
  bigBuffer.set(makeMinimalPng(10, 10), 0);
  assert.equal(validateImageBytes(bigBuffer).ok, false);
});

test('inspectZipBudget blocks oversized compressed ZIP, uncompressed ZIP bombs, and >200 files before inflation', () => {
  assert.equal(inspectZipBudget(IMAGE_LIMITS.MAX_ZIP_COMPRESSED_BYTES + 1, []).ok, false);

  const tooMany = Array.from({ length: IMAGE_LIMITS.MAX_FILES_PER_BATCH + 1 }, (_, i) => ({ name: `${i + 1}.png`, uncompressedSize: 1024 }));
  assert.equal(inspectZipBudget(1000, tooMany).ok, false);

  const zipBomb = Array.from({ length: 40 }, (_, i) => ({ name: `${i + 1}.png`, uncompressedSize: 6 * 1024 * 1024 }));
  assert.equal(inspectZipBudget(100_000, zipBomb).ok, false);

  const okBatch = Array.from({ length: 39 }, (_, i) => ({ name: `${i + 1}.png`, uncompressedSize: 200_000 }));
  assert.equal(inspectZipBudget(5_000_000, okBatch).ok, true);
});

test('prepareImageForUpload preserves GIF without converting and hashes bytes deterministically', async () => {
  const gifBytes = makeMinimalGif(32, 32);
  const prepared = await prepareImageForUpload(gifBytes, 'anim.gif');
  assert.equal(prepared.mimeType, 'image/gif');
  assert.equal(prepared.compressed, false);
  assert.equal(prepared.contentHash.length, 64);

  const pngBytes = makeMinimalPng(20, 20);
  const p1 = await prepareImageForUpload(pngBytes, '1.png');
  const p2 = await prepareImageForUpload(pngBytes, 'copy.png');
  assert.equal(p1.contentHash, p2.contentHash);
});

test('runUploadQueue bounds concurrency to 3, keeps partial successes, and honors pause/cancel', async () => {
  let active = 0;
  let peak = 0;
  const settledSuccess = [];
  const items = Array.from({ length: 10 }, (_, i) => ({ id: i + 1 }));

  const run1 = await runUploadQueue({
    items,
    concurrency: 5, // must clamp to max 3
    processItem: async (item) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 8));
      active -= 1;
      if (item.id === 4 || item.id === 7) throw new Error(`Network failed on ${item.id}`);
      return { publicUrl: `https://pub.example.r2.dev/${item.id}.webp` };
    },
    onSettled: (entry) => {
      if (entry.ok) settledSuccess.push(entry.item.id);
    },
  });

  assert.equal(peak <= 3, true);
  assert.equal(run1.succeeded, 8);
  assert.equal(run1.failed, 2);
  assert.equal(settledSuccess.length, 8);

  // Pause/cancel stops scheduling new work after 2 settled items
  let stop = false;
  const run2 = await runUploadQueue({
    items,
    concurrency: 2,
    shouldStop: () => stop,
    processItem: async (item) => {
      await new Promise((r) => setTimeout(r, 5));
      if (item.id >= 2) stop = true;
      return { ok: true };
    },
  });
  assert.equal(run2.skipped > 0, true);
  assert.equal(run2.completed + run2.skipped, items.length);
});
