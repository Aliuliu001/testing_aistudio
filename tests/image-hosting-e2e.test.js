import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import XLSX from 'xlsx';

import { buildImageMatchPreview, isIgnoredArchiveEntry } from '../src/image-match.js';
import { inspectZipBudget, prepareImageForUpload, IMAGE_LIMITS } from '../src/image-processing.js';
import { loginWorker, lookupRemoteImages, uploadSingleImage, runUploadQueue } from '../src/image-hosting.js';
import { mergeLibraryRecords, attachRemoteImage, createBackup, restoreBackupMerge } from '../src/library-store.js';
import { matchWordList } from '../src/library-match.js';
import { readyRowsToWaygroundQuestions } from '../src/vocabulary-output.js';
import { makeWaygroundWorkbook } from '../src/wayground-xlsx.js';
import { createWorkerHandler } from '../worker/src/index.js';

function makeDistinctPng(seed, width = 12, height = 12) {
  const bytes = new Uint8Array(36);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes[24] = 8;
  bytes[25] = 6;
  view.setUint16(33, seed & 0xffff, false);
  return bytes;
}

function createInMemoryR2() {
  const store = new Map();
  let imagePutCount = 0;
  return {
    store,
    get imagePutCount() { return imagePutCount; },
    async put(key, value, opts) {
      if (key.startsWith('images/')) imagePutCount += 1;
      store.set(key, { value, opts });
    },
    async get(key) {
      const entry = store.get(key);
      if (!entry) return null;
      return {
        async text() {
          return typeof entry.value === 'string' ? entry.value : new TextDecoder().decode(entry.value);
        },
      };
    },
    async head(key) {
      return store.has(key) ? { key } : null;
    },
  };
}

function makeWorkerFetch(handler, env, { failPredicate = null } = {}) {
  return async (url, init = {}) => {
    if (failPredicate && failPredicate(url, init)) {
      throw new Error('Mất kết nối mạng giữa chừng (simulated network drop)');
    }
    const headers = new Headers(init.headers || {});
    headers.set('Origin', 'https://aliuliu001.github.io');
    headers.set('CF-Connecting-IP', '203.0.113.10');
    const req = new Request(url, { ...init, headers });
    return handler(req, env);
  };
}

test('E2E: 39-image Canva ZIP -> preview -> partial failure + reload -> retry failed -> duplicate ZIP -> Wayground XLSX -> backup/restore', async () => {
  const bucket = createInMemoryR2();
  const handler = createWorkerHandler();
  const env = {
    IMAGES_BUCKET: bucket,
    UPLOAD_PASSPHRASE: 'owner-strong-passphrase-2026',
    SESSION_SECRET: 'e2e-session-secret-0123456789abcdef',
    ALLOWED_ORIGINS: 'https://aliuliu001.github.io',
    PUBLIC_IMAGE_BASE_URL: 'https://pub-test123.r2.dev',
    UPLOAD_MAX_PER_MINUTE: '500',
  };

  // Seed 39 words including "apple" and "an apple"
  const seedRows = Array.from({ length: 39 }, (_, i) => ({
    english: i === 0 ? 'apple' : i === 1 ? 'an apple' : `word-${i + 1}`,
    vietnamese: i === 0 ? 'quả táo' : i === 1 ? 'một quả táo' : `nghĩa ${i + 1}`,
    imageId: String(i + 1),
    ipa: i === 0 ? '/ˈæp.əl/' : '',
  }));
  let seq = 0;
  let library = mergeLibraryRecords([], seedRows, () => `w_${++seq}`).library;
  assert.equal(library.length, 39);

  // Build real 39-image Canva ZIP in shuffled order
  const zip = new JSZip();
  for (let i = 39; i >= 1; i -= 1) {
    zip.file(`Page ${i}.png`, makeDistinctPng(i));
  }
  const zipBytes = await zip.generateAsync({ type: 'uint8array' });

  // Inspect ZIP budget & build preview
  const loadedZip = await JSZip.loadAsync(zipBytes);
  const rawEntries = Object.values(loadedZip.files).filter((x) => !x.dir && !isIgnoredArchiveEntry(x.name));
  const budget = inspectZipBudget(zipBytes.length, rawEntries, IMAGE_LIMITS);
  assert.equal(budget.ok, true);

  const files = rawEntries.map((entry) => ({
    name: entry.name,
    size: Number(entry?._data?.uncompressedSize ?? 36),
    getBytes: () => entry.async('uint8array'),
  }));
  const preview = buildImageMatchPreview(library, files);
  assert.equal(preview.hasMismatch, false);
  assert.equal(preview.items.length, 39);
  // Verified numeric order 1, 2, 3...10...39
  assert.deepEqual(preview.items.slice(0, 10).map((i) => i.numericKey), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
  assert.equal(preview.items[0].english, 'apple');
  assert.equal(preview.items[1].english, 'an apple');

  // Login to Worker
  const baseFetch = makeWorkerFetch(handler, env);
  const auth = await loginWorker('https://worker.example', env.UPLOAD_PASSPHRASE, baseFetch);
  assert.ok(auth.token);

  // First batch: simulate network drop after 30 upload calls
  let uploadCalls = 0;
  const flakyFetch = makeWorkerFetch(handler, env, {
    failPredicate: (url) => {
      if (String(url).endsWith('/api/images')) {
        uploadCalls += 1;
        return uploadCalls > 30;
      }
      return false;
    },
  });

  // Simulate persisted browser storage (JSON snapshot saved after each settled success)
  let persistedStorage = JSON.stringify(library);

  const firstRun = await runUploadQueue({
    items: preview.items,
    concurrency: 3,
    processItem: async (item) => {
      const bytes = await item.file.getBytes();
      const prepared = await prepareImageForUpload(bytes, item.fileName);
      return uploadSingleImage({
        workerUrl: 'https://worker.example',
        token: auth.token,
        bytes: prepared.bytes,
        mimeType: prepared.mimeType,
        ext: prepared.ext,
        imageId: item.recordId,
        originalName: item.fileName,
        fetchImpl: flakyFetch,
      });
    },
    onSettled: (entry) => {
      if (entry.ok) {
        library = attachRemoteImage(library, entry.item.recordId, entry.value);
        persistedStorage = JSON.stringify(library);
      }
    },
  });

  assert.equal(firstRun.succeeded, 30);
  assert.equal(firstRun.failed, 9);

  // Simulate full page reload from persistedStorage -> 30 successes MUST survive!
  library = JSON.parse(persistedStorage);
  assert.equal(library.filter((r) => r.imageUrl.startsWith('https://pub-test123.r2.dev/')).length, 30);

  // Retry ONLY the 9 failed items with healthy network
  const failedItems = firstRun.results.filter((r) => !r.ok).map((r) => r.item);
  assert.equal(failedItems.length, 9);
  const retryRun = await runUploadQueue({
    items: failedItems,
    concurrency: 3,
    processItem: async (item) => {
      const bytes = await item.file.getBytes();
      const prepared = await prepareImageForUpload(bytes, item.fileName);
      return uploadSingleImage({
        workerUrl: 'https://worker.example',
        token: auth.token,
        bytes: prepared.bytes,
        mimeType: prepared.mimeType,
        ext: prepared.ext,
        imageId: item.recordId,
        originalName: item.fileName,
        fetchImpl: baseFetch,
      });
    },
    onSettled: (entry) => {
      if (entry.ok) {
        library = attachRemoteImage(library, entry.item.recordId, entry.value);
      }
    },
  });
  assert.equal(retryRun.succeeded, 9);
  assert.equal(retryRun.failed, 0);
  assert.equal(library.filter((r) => r.imageUrl.startsWith('https://pub-test123.r2.dev/')).length, 39);
  assert.equal(bucket.imagePutCount, 39);

  // Re-upload same ZIP a second time -> deduplicates via lookup/Worker, no duplicate library entries, no extra R2 image writes
  const secondRun = await runUploadQueue({
    items: preview.items,
    concurrency: 3,
    processItem: async (item) => {
      const bytes = await item.file.getBytes();
      const prepared = await prepareImageForUpload(bytes, item.fileName);
      const found = await lookupRemoteImages('https://worker.example', auth.token, [prepared.contentHash], baseFetch);
      assert.ok(found[prepared.contentHash]?.publicUrl);
      return { ...found[prepared.contentHash], deduplicated: true };
    },
    onSettled: (entry) => {
      if (entry.ok) library = attachRemoteImage(library, entry.item.recordId, entry.value);
    },
  });
  assert.equal(secondRun.succeeded, 39);
  assert.equal(library.length, 39);
  assert.equal(bucket.imagePutCount, 39);

  // Lookup words & export Wayground XLSX
  const matched = matchWordList(
    [{ sourceIndex: 1, english: 'apple' }, { sourceIndex: 2, english: 'an apple' }, { sourceIndex: 3, english: 'word-39' }],
    library,
  );
  assert.equal(matched.every((r) => r.status === 'ready'), true);
  assert.notEqual(matched[0].imageUrl, matched[1].imageUrl);
  const workbook = makeWaygroundWorkbook(readyRowsToWaygroundQuestions(matched), XLSX);
  const exportedRows = XLSX.utils.sheet_to_json(workbook.Sheets.Wayground, { header: 1 });
  assert.equal(exportedRows.length, 4); // header + 3 questions
  assert.ok(exportedRows[1][9].startsWith('https://pub-test123.r2.dev/images/w_1/'));
  assert.ok(exportedRows[2][9].startsWith('https://pub-test123.r2.dev/images/w_2/'));

  // Backup -> clear local library -> restore -> verify URLs and imageMeta survive
  const backupJson = JSON.stringify(createBackup(library, matched, {
    hostingSettings: { workerUrl: 'https://worker.example', publicImageBaseUrl: 'https://pub-test123.r2.dev' },
  }));
  const clearedLibrary = [];
  const restored = restoreBackupMerge(clearedLibrary, backupJson);
  assert.equal(restored.library.length, 39);
  assert.equal(restored.library[0].english, 'apple');
  assert.equal(restored.library[1].english, 'an apple');
  assert.equal(restored.library[0].imageUrl, library[0].imageUrl);
  assert.equal(restored.library[0].imageMeta.objectKey, library[0].imageMeta.objectKey);
  assert.equal(restored.hostingSettings.workerUrl, 'https://worker.example');
});

test('E2E: 105-image batch uploads cleanly under bounded concurrency without duplicating or dropping rows', async () => {
  const bucket = createInMemoryR2();
  const handler = createWorkerHandler();
  const env = {
    IMAGES_BUCKET: bucket,
    UPLOAD_PASSPHRASE: 'owner-strong-passphrase-2026',
    SESSION_SECRET: 'e2e-session-secret-0123456789abcdef',
    ALLOWED_ORIGINS: 'https://aliuliu001.github.io',
    PUBLIC_IMAGE_BASE_URL: 'https://pub-test123.r2.dev',
    UPLOAD_MAX_PER_MINUTE: '500',
  };
  const baseFetch = makeWorkerFetch(handler, env);
  const auth = await loginWorker('https://worker.example', env.UPLOAD_PASSPHRASE, baseFetch);

  const count = 105;
  let seq = 0;
  let library = mergeLibraryRecords(
    [],
    Array.from({ length: count }, (_, i) => ({ english: `term-${i + 1}`, vietnamese: `nghĩa-${i + 1}`, imageId: String(i + 1) })),
    () => `id_${++seq}`,
  ).library;

  const files = Array.from({ length: count }, (_, i) => ({
    name: `${count - i}.png`,
    size: 36,
    getBytes: async () => makeDistinctPng(count - i),
  }));
  const preview = buildImageMatchPreview(library, files);
  assert.equal(preview.items.length, count);
  assert.equal(preview.items[0].numericKey, '1');
  assert.equal(preview.items[104].numericKey, '105');

  const result = await runUploadQueue({
    items: preview.items,
    concurrency: 3,
    processItem: async (item) => {
      const prepared = await prepareImageForUpload(await item.file.getBytes(), item.fileName);
      return uploadSingleImage({
        workerUrl: 'https://worker.example',
        token: auth.token,
        bytes: prepared.bytes,
        mimeType: prepared.mimeType,
        ext: prepared.ext,
        imageId: item.recordId,
        originalName: item.fileName,
        fetchImpl: baseFetch,
      });
    },
    onSettled: (entry) => {
      if (entry.ok) library = attachRemoteImage(library, entry.item.recordId, entry.value);
    },
  });

  assert.equal(result.succeeded, count);
  assert.equal(result.failed, 0);
  assert.equal(bucket.imagePutCount, count);
  assert.equal(library.filter((r) => r.imageUrl.startsWith('https://pub-test123.r2.dev/')).length, count);
});
