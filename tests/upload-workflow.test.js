import test from 'node:test';
import assert from 'node:assert/strict';
import XLSX from 'xlsx';

import {
  buildImageMatchPreview,
  resolveScopedRows,
  bindPreviewItemToRecord,
} from '../src/image-match.js';
import {
  mergeLibraryRecords,
  attachRemoteImage,
  deleteLibraryRecords,
  undoDelete,
  createBackup,
  restoreBackupMerge,
} from '../src/library-store.js';
import { matchWordList, chooseMatch } from '../src/library-match.js';
import { assertAllRowsReadyForExport, readyRowsToWaygroundQuestions } from '../src/vocabulary-output.js';
import { makeWaygroundWorkbook } from '../src/wayground-xlsx.js';
import { prepareImageForUpload } from '../src/image-processing.js';
import {
  makeTinyTestPngBytes,
  uploadImageToCloudinary,
} from '../src/cloudinary-upload.js';
import {
  makeJournalKey,
  findCompletedJournalEntry,
  findJournalEntry,
  runSafeUploadBatch,
  mergeJournals,
} from '../src/upload-journal.js';

function makeUniquePng(seed) {
  const base = makeTinyTestPngBytes();
  const out = new Uint8Array(base.length + 4);
  out.set(base, 0);
  out[base.length] = seed & 0xff;
  out[base.length + 1] = (seed >> 8) & 0xff;
  out[base.length + 2] = 0x57;
  out[base.length + 3] = 0x57;
  return out;
}

test('scoped mapping isolates reused 1.jpg across separate batches so Batch 2 never binds to Batch 1', () => {
  let seq = 0;
  const nextId = () => `rec_${++seq}`;

  // Batch 1 imported earlier with ID_Anh = 1, 2
  const b1 = mergeLibraryRecords([], [
    { english: 'apple', vietnamese: 'quả táo', imageId: '1', imageUrl: 'https://res.cloudinary.com/bipmcpxx/image/upload/v1/old_apple.png' },
    { english: 'an apple', vietnamese: 'một quả táo', imageId: '2' },
  ], nextId);

  // Batch 2 imported later ALSO reusing ID_Anh = 1, 2
  const b2 = mergeLibraryRecords(b1.library, [
    { english: 'cat', vietnamese: 'con mèo', imageId: '1' },
    { english: 'dog', vietnamese: 'con chó', imageId: '2' },
  ], nextId);

  assert.equal(b2.library.length, 4);
  assert.deepEqual(b2.latestImportIds, ['rec_3', 'rec_4']);

  // Scope 'auto' prioritizes latest batch -> 1.jpg binds ONLY to rec_3 ('cat'), NEVER rec_1 ('apple')!
  const scoped = resolveScopedRows('auto', {
    library: b2.library,
    latestImportIds: b2.latestImportIds,
    draft: [],
  });
  assert.equal(scoped.scope, 'latest');
  const preview = buildImageMatchPreview(scoped.rows, ['1.jpg', '2.jpg']);
  assert.equal(preview.hasMismatch, false);
  assert.equal(preview.items[0].recordId, 'rec_3');
  assert.equal(preview.items[0].english, 'cat');
  assert.equal(preview.items[1].recordId, 'rec_4');
  assert.equal(preview.items[1].english, 'dog');

  // If user switches scope to 'all', duplicate ID_Anh = 1 across batches is marked ambiguous (never guesses!)
  const allScope = resolveScopedRows('all', {
    library: b2.library,
    latestImportIds: b2.latestImportIds,
    draft: [],
  });
  const allPreview = buildImageMatchPreview(allScope.rows, ['1.jpg']);
  assert.equal(allPreview.items[0].status, 'ambiguous');
  assert.equal(allPreview.items[0].canUpload, false);
  assert.equal(allPreview.items[0].selected, false);
});

test('draft rows require saving first, and records with valid existing HTTPS URLs default to skipped unless explicitly selected', () => {
  // Draft rows have no stable id -> blocked with needs-save
  const draftPreview = buildImageMatchPreview(
    [{ english: 'sun', vietnamese: 'mặt trời', imageId: '1', imageUrl: '' }],
    ['1.png'],
  );
  assert.equal(draftPreview.items[0].status, 'needs-save');
  assert.equal(draftPreview.items[0].canUpload, false);
  assert.equal(draftPreview.items[0].selected, false);

  // Saved rows: rec_1 already has a valid HTTPS URL -> defaults to skipped (selected: false, status: 'has-url', canUpload: true)
  const savedRows = [
    { id: 'rec_1', english: 'apple', vietnamese: 'quả táo', imageId: '1', imageUrl: 'https://res.cloudinary.com/bipmcpxx/image/upload/v1/existing.png' },
    { id: 'rec_2', english: 'an apple', vietnamese: 'một quả táo', imageId: '2', imageUrl: '' },
  ];
  const preview = buildImageMatchPreview(savedRows, ['1.png', '2.png']);
  assert.equal(preview.items[0].status, 'has-url');
  assert.equal(preview.items[0].hasExistingUrl, true);
  assert.equal(preview.items[0].selected, false);
  assert.equal(preview.items[0].canUpload, true);

  assert.equal(preview.items[1].status, 'ready');
  assert.equal(preview.items[1].hasExistingUrl, false);
  assert.equal(preview.items[1].selected, true);
  assert.equal(preview.items[1].canUpload, true);

  // Manual binding to a record with an existing URL also stays unchecked by default
  const manuallyBound = bindPreviewItemToRecord(preview.items[0], savedRows[0]);
  assert.equal(manuallyBound.recordId, 'rec_1');
  assert.equal(manuallyBound.selected, false);
  assert.equal(manuallyBound.status, 'has-url');
});

test('runSafeUploadBatch enforces concurrency <= 2, preserves partial success on reload, retries failed only, and skips completed identical work via journal', async () => {
  let library = [
    { id: 'rec_1', english: 'bank', vietnamese: 'ngân hàng', imageId: '1', ipa: '', imageUrl: '' },
    { id: 'rec_2', english: 'bank', vietnamese: 'bờ sông', imageId: '2', ipa: '', imageUrl: '' },
    { id: 'rec_3', english: 'apple', vietnamese: 'quả táo', imageId: '3', ipa: '', imageUrl: '' },
    { id: 'rec_4', english: 'an apple', vietnamese: 'một quả táo', imageId: '4', ipa: '', imageUrl: '' },
  ];
  let journal = {};

  // Output session has duplicate word 'bank' with user-selected meaning rec_2, and exact word order preserved
  let outputRows = matchWordList(
    [
      { sourceIndex: 1, english: 'an apple' },
      { sourceIndex: 2, english: 'bank' },
      { sourceIndex: 3, english: 'apple' },
    ],
    library,
  );
  assert.equal(outputRows[1].status, 'choose');
  outputRows[1] = chooseMatch(outputRows[1], 'rec_2');
  assert.equal(outputRows[1].selectedId, 'rec_2');

  const rematchOutput = () => {
    const old = outputRows;
    outputRows = matchWordList(
      old.map((r, i) => ({ sourceIndex: r.sourceIndex ?? i + 1, english: r.english })),
      library,
    ).map((r, i) => (r.status === 'choose' && old[i]?.selectedId ? chooseMatch(r, old[i].selectedId) : r));
  };

  const files = [1, 2, 3, 4].map((n) => ({
    name: `${n}.png`,
    size: 72,
    getBytes: async () => makeUniquePng(n),
  }));
  const preview = buildImageMatchPreview(library, files);

  let inFlight = 0;
  let maxObservedInFlight = 0;
  let networkCalls = 0;

  const makeMockFetch = (failRecordIndex = -1) => async (_url, init) => {
    inFlight += 1;
    maxObservedInFlight = Math.max(maxObservedInFlight, inFlight);
    networkCalls += 1;
    const callNo = networkCalls;
    await new Promise((r) => setTimeout(r, 10));
    inFlight -= 1;

    if (callNo === failRecordIndex) {
      return new Response(JSON.stringify({ error: { message: 'Temporary server error' } }), { status: 500 });
    }
    const pub = `auto_${callNo}`;
    return new Response(JSON.stringify({
      asset_id: `asset_${callNo}`,
      public_id: pub,
      version: 100 + callNo,
      bytes: init.body.get('file').size,
      format: 'png',
      created_at: '2026-12-08T03:10:00Z',
      secure_url: `https://res.cloudinary.com/bipmcpxx/image/upload/v${100 + callNo}/${pub}.png`,
    }), { status: 200 });
  };

  // Run 1: item #3 fails with HTTP 500 -> other 3 persist immediately!
  let persistedLibraryJson = '';
  let persistedJournalJson = '';
  const run1 = await runSafeUploadBatch({
    items: preview.items,
    cloudName: 'bipmcpxx',
    uploadPreset: 'waywall_unsigned',
    concurrency: 2,
    maxConcurrency: 3,
    prepareItem: async (item) => prepareImageForUpload(await item.file.getBytes(), item.fileName),
    uploadItem: async (item, prepared) => uploadImageToCloudinary({
      cloudName: 'bipmcpxx',
      uploadPreset: 'waywall_unsigned',
      bytes: prepared.bytes,
      english: item.english,
      originalName: item.fileName,
      contentHash: prepared.contentHash,
      fetchImpl: makeMockFetch(3),
    }),
    hasRecord: (id) => library.some((r) => r.id === id),
    getJournal: () => journal,
    setJournal: (next) => {
      journal = next;
      persistedJournalJson = JSON.stringify(journal);
    },
    onRecordSuccess: (item, remote) => {
      library = attachRemoteImage(library, item.recordId, remote);
      persistedLibraryJson = JSON.stringify(library);
      rematchOutput();
    },
  });

  assert.ok(maxObservedInFlight <= 2, `Expected concurrency <= 2, got ${maxObservedInFlight}`);
  assert.equal(run1.succeeded, 3);
  assert.equal(run1.failed, 1);

  // Output selection (rec_2 for 'bank') and exact word order preserved!
  assert.deepEqual(outputRows.map((r) => r.english), ['an apple', 'bank', 'apple']);
  assert.equal(outputRows[1].selectedId, 'rec_2');
  assert.equal(outputRows[1].vietnamese, 'bờ sông');

  // Simulate full browser reload from persisted JSON
  library = JSON.parse(persistedLibraryJson);
  journal = JSON.parse(persistedJournalJson);
  assert.equal(library.filter((r) => r.imageUrl.startsWith('https://res.cloudinary.com/bipmcpxx/')).length, 3);

  // Retry ONLY the failed item
  const failedItems = run1.results.filter((r) => !r.ok).map((r) => r.item);
  assert.equal(failedItems.length, 1);
  const callsBeforeRetry = networkCalls;

  const run2 = await runSafeUploadBatch({
    items: failedItems,
    cloudName: 'bipmcpxx',
    uploadPreset: 'waywall_unsigned',
    concurrency: 2,
    prepareItem: async (item) => prepareImageForUpload(await item.file.getBytes(), item.fileName),
    uploadItem: async (item, prepared) => uploadImageToCloudinary({
      cloudName: 'bipmcpxx',
      uploadPreset: 'waywall_unsigned',
      bytes: prepared.bytes,
      english: item.english,
      originalName: item.fileName,
      contentHash: prepared.contentHash,
      fetchImpl: makeMockFetch(-1),
    }),
    hasRecord: (id) => library.some((r) => r.id === id),
    getJournal: () => journal,
    setJournal: (next) => { journal = next; },
    onRecordSuccess: (item, remote) => {
      library = attachRemoteImage(library, item.recordId, remote);
      rematchOutput();
    },
  });
  assert.equal(run2.succeeded, 1);
  assert.equal(networkCalls, callsBeforeRetry + 1);

  // Re-running identical files + same recordId + cloud + preset hits journal -> ZERO new network calls!
  const callsBeforeReplay = networkCalls;
  const run3 = await runSafeUploadBatch({
    items: preview.items,
    cloudName: 'bipmcpxx',
    uploadPreset: 'waywall_unsigned',
    concurrency: 2,
    prepareItem: async (item) => prepareImageForUpload(await item.file.getBytes(), item.fileName),
    uploadItem: async () => { throw new Error('Should not upload when journal already has completed entry'); },
    hasRecord: (id) => library.some((r) => r.id === id),
    getJournal: () => journal,
    setJournal: (next) => { journal = next; },
    onRecordSuccess: (item, remote) => {
      library = attachRemoteImage(library, item.recordId, remote);
    },
  });
  assert.equal(run3.succeeded, 4);
  assert.equal(run3.results.every((r) => r.reusedFromJournal), true);
  assert.equal(networkCalls, callsBeforeReplay);

  // Verify journal key sensitivity: changing preset does NOT collide with prior journal entry
  const samplePrepared = await prepareImageForUpload(makeUniquePng(1), '1.png');
  assert.ok(findCompletedJournalEntry(journal, {
    recordId: 'rec_1',
    contentHash: samplePrepared.contentHash,
    cloudName: 'bipmcpxx',
    uploadPreset: 'waywall_unsigned',
  }));
  assert.equal(findCompletedJournalEntry(journal, {
    recordId: 'rec_1',
    contentHash: samplePrepared.contentHash,
    cloudName: 'bipmcpxx',
    uploadPreset: 'different_preset',
  }), null);
  assert.notEqual(
    makeJournalKey({ recordId: 'rec_1', contentHash: samplePrepared.contentHash, cloudName: 'bipmcpxx', uploadPreset: 'waywall_unsigned' }),
    makeJournalKey({ recordId: 'rec_2', contentHash: samplePrepared.contentHash, cloudName: 'bipmcpxx', uploadPreset: 'waywall_unsigned' }),
  );
});

test('mid-upload record deletion never assigns URL to another record; lost response marks uncertain; 429 stops remaining queue', async () => {
  let library = [
    { id: 'rec_1', english: 'apple', vietnamese: 'quả táo', imageId: '1', ipa: '', imageUrl: '' },
    { id: 'rec_2', english: 'banana', vietnamese: 'quả chuối', imageId: '2', ipa: '', imageUrl: '' },
    { id: 'rec_3', english: 'cherry', vietnamese: 'quả anh đào', imageId: '3', ipa: '', imageUrl: '' },
  ];
  let journal = {};

  // 1. Delete rec_1 while its upload is in-flight -> rec_2 & rec_3 must NOT receive rec_1's URL
  const singleItem = [{
    recordId: 'rec_1',
    english: 'apple',
    fileName: '1.png',
    file: { getBytes: async () => makeUniquePng(10) },
  }];
  const delRun = await runSafeUploadBatch({
    items: singleItem,
    cloudName: 'bipmcpxx',
    uploadPreset: 'waywall_unsigned',
    concurrency: 1,
    prepareItem: async (item) => prepareImageForUpload(await item.file.getBytes(), item.fileName),
    uploadItem: async (item, prepared) => {
      // Simulate user deleting rec_1 while upload is in-flight!
      library = deleteLibraryRecords(library, ['rec_1']).library;
      return uploadImageToCloudinary({
        cloudName: 'bipmcpxx',
        uploadPreset: 'waywall_unsigned',
        bytes: prepared.bytes,
        english: item.english,
        fetchImpl: async () => new Response(JSON.stringify({
          asset_id: 'a_del',
          public_id: 'p_del',
          version: 1,
          bytes: prepared.bytes.length,
          secure_url: 'https://res.cloudinary.com/bipmcpxx/image/upload/v1/p_del.png',
        }), { status: 200 }),
      });
    },
    hasRecord: (id) => library.some((r) => r.id === id),
    getJournal: () => journal,
    setJournal: (next) => { journal = next; },
    onRecordSuccess: (item, remote) => {
      library = attachRemoteImage(library, item.recordId, remote);
    },
  });
  assert.equal(delRun.failed, 1);
  assert.equal(delRun.results[0].deletedMidUpload, true);
  assert.equal(library.every((r) => r.imageUrl === ''), true);

  // 2. Network drop marks 'uncertain' in journal
  const netItem = [{
    recordId: 'rec_2',
    english: 'banana',
    fileName: '2.png',
    file: { getBytes: async () => makeUniquePng(20) },
  }];
  const prepared20 = await prepareImageForUpload(makeUniquePng(20), '2.png');
  const netRun = await runSafeUploadBatch({
    items: netItem,
    cloudName: 'bipmcpxx',
    uploadPreset: 'waywall_unsigned',
    concurrency: 1,
    prepareItem: async () => prepared20,
    uploadItem: async (item, prepared) => uploadImageToCloudinary({
      cloudName: 'bipmcpxx',
      uploadPreset: 'waywall_unsigned',
      bytes: prepared.bytes,
      english: item.english,
      fetchImpl: async () => { throw new TypeError('network lost'); },
    }),
    hasRecord: (id) => library.some((r) => r.id === id),
    getJournal: () => journal,
    setJournal: (next) => { journal = next; },
  });
  assert.equal(netRun.uncertain, 1);
  assert.equal(netRun.results[0].uncertain, true);
  const journalEntry = findJournalEntry(journal, {
    recordId: 'rec_2',
    contentHash: prepared20.contentHash,
    cloudName: 'bipmcpxx',
    uploadPreset: 'waywall_unsigned',
  });
  assert.equal(journalEntry?.status, 'uncertain');

  // 3. HTTP 429 rate limit stops remaining queued items immediately
  let calls = 0;
  const rateRun = await runSafeUploadBatch({
    items: [
      { recordId: 'rec_2', english: 'banana', fileName: '2.png', file: { getBytes: async () => makeUniquePng(31) } },
      { recordId: 'rec_3', english: 'cherry', fileName: '3.png', file: { getBytes: async () => makeUniquePng(32) } },
      { recordId: 'rec_3', english: 'cherry', fileName: '4.png', file: { getBytes: async () => makeUniquePng(33) } },
    ],
    cloudName: 'bipmcpxx',
    uploadPreset: 'waywall_unsigned',
    concurrency: 1,
    prepareItem: async (item) => prepareImageForUpload(await item.file.getBytes(), item.fileName),
    uploadItem: async (item, prepared) => {
      calls += 1;
      return uploadImageToCloudinary({
        cloudName: 'bipmcpxx',
        uploadPreset: 'waywall_unsigned',
        bytes: prepared.bytes,
        english: item.english,
        fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'Too many requests' } }), { status: 429 }),
      });
    },
    hasRecord: (id) => library.some((r) => r.id === id),
    getJournal: () => journal,
    setJournal: (next) => { journal = next; },
  });
  assert.equal(calls, 1);
  assert.equal(rateRun.stopped, true);
  assert.equal(rateRun.skipped, 2);
});

test('Wayground XLSX export places exact HTTPS URLs, rejects blob/data/incomplete rows, and backup/restore preserves journal + legacy compatibility', () => {
  const url1 = 'https://res.cloudinary.com/bipmcpxx/image/upload/v1733640000/apple_abc.png';
  const url2 = 'https://res.cloudinary.com/bipmcpxx/image/upload/v1733640000/an_apple_xyz.png';

  const library = [
    {
      id: 'w1',
      english: 'apple',
      vietnamese: 'quả táo',
      ipa: '/ˈæp.əl/',
      imageId: '1',
      imageUrl: url1,
      imageMeta: {
        provider: 'cloudinary',
        cloudName: 'bipmcpxx',
        uploadPreset: 'waywall_unsigned',
        assetId: 'asset_1',
        publicId: 'apple_abc',
        objectKey: 'apple_abc',
        version: '1733640000',
        publicUrl: url1,
        bytes: 1200,
        contentHash: 'a'.repeat(64),
        uploadedAt: '2026-12-08T03:00:00Z',
      },
    },
    {
      id: 'w2',
      english: 'an apple',
      vietnamese: 'một quả táo',
      ipa: '/æn ˈæp.əl/',
      imageId: '2',
      imageUrl: url2,
    },
  ];

  const matched = matchWordList([
    { sourceIndex: 1, english: 'apple' },
    { sourceIndex: 2, english: 'an apple' },
  ], library);
  const questions = readyRowsToWaygroundQuestions(matched);
  const wb = makeWaygroundWorkbook(questions, XLSX);
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const parsedWb = XLSX.read(buf, { type: 'buffer' });
  const rows = XLSX.utils.sheet_to_json(parsedWb.Sheets.Wayground, { header: 1 });
  assert.equal(rows[0][9], 'Image Link');
  assert.equal(rows[1][9], url1);
  assert.equal(rows[2][9], url2);

  // Incomplete rows or blob/data URLs must NEVER be silently omitted or exported
  assert.throws(() => readyRowsToWaygroundQuestions([
    { status: 'ready', english: 'bad', vietnamese: 'xấu', imageUrl: 'blob:https://example.com/123' },
  ]), /URL ảnh|chưa đủ/);
  assert.throws(() => readyRowsToWaygroundQuestions([
    { status: 'ready', english: 'bad2', vietnamese: 'xấu', imageUrl: 'data:image/png;base64,AA==' },
  ]), /URL ảnh|chưa đủ/);
  assert.throws(() => assertAllRowsReadyForExport([
    ...matched,
    { status: 'missing-image', english: 'cat', vietnamese: 'mèo', imageUrl: '' },
  ]), /chưa đủ/);

  // Backup v5 preserves journal, settings, lastTestUpload, and Cloudinary imageMeta
  const journal = {
    [`w1::${'a'.repeat(64)}::bipmcpxx::waywall_unsigned`]: {
      key: `w1::${'a'.repeat(64)}::bipmcpxx::waywall_unsigned`,
      status: 'completed',
      recordId: 'w1',
      contentHash: 'a'.repeat(64),
      cloudName: 'bipmcpxx',
      uploadPreset: 'waywall_unsigned',
      publicUrl: url1,
      assetId: 'asset_1',
      publicId: 'apple_abc',
      version: '1733640000',
      bytes: 1200,
      originalName: '1.png',
      error: '',
      updatedAt: '2026-12-08T03:00:00Z',
    },
  };
  const backup = createBackup(library, matched, {
    hostingSettings: { provider: 'cloudinary', cloudName: 'bipmcpxx', uploadPreset: 'waywall_unsigned' },
    uploadJournal: journal,
    lastTestUpload: { secureUrl: url1, publicId: 'test_1', assetId: 'a_test', cloudName: 'bipmcpxx', uploadPreset: 'waywall_unsigned', bytes: 68 },
  });
  assert.equal(backup.format, 'waywall-library-backup-v4');
  assert.equal(backup.backupScope, 'metadata-and-urls-only');

  const restored = restoreBackupMerge([], backup);
  assert.equal(restored.library.length, 2);
  assert.equal(restored.library[0].imageMeta.assetId, 'asset_1');
  assert.equal(restored.library[0].imageMeta.publicId, 'apple_abc');
  assert.equal(restored.hostingSettings.cloudName, 'bipmcpxx');
  assert.equal(Object.keys(restored.uploadJournal).length, 1);
  assert.equal(restored.lastTestUpload.publicId, 'test_1');

  // Legacy array backup format still restores cleanly
  const legacyRestored = restoreBackupMerge([], JSON.stringify([
    { english: 'legacy', vietnamese: 'cũ', imageUrl: url1 },
  ]));
  assert.equal(legacyRestored.library.length, 1);
  assert.equal(legacyRestored.library[0].english, 'legacy');

  // Merge journals preserves completed status over failed/uncertain
  const mergedJournal = mergeJournals(journal, {
    [`w1::${'a'.repeat(64)}::bipmcpxx::waywall_unsigned`]: {
      status: 'failed',
      recordId: 'w1',
      contentHash: 'a'.repeat(64),
      cloudName: 'bipmcpxx',
      uploadPreset: 'waywall_unsigned',
      error: 'later transient error',
      updatedAt: '2026-12-09T00:00:00Z',
    },
  });
  assert.equal(mergedJournal[`w1::${'a'.repeat(64)}::bipmcpxx::waywall_unsigned`].status, 'completed');

  // Local delete + undo preserves record locally
  const deleted = deleteLibraryRecords(library, ['w1']);
  assert.equal(deleted.library.length, 1);
  const undone = undoDelete(deleted.library, deleted.undo);
  assert.equal(undone.length, 2);
  assert.equal(undone[0].imageUrl, url1);
});
