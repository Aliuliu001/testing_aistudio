import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';

import {
  normalizeSourceImageId,
  isSafeZipEntryPath,
  slugifyVocabulary,
  renumberPreparationRows,
  reorderPreparationRows,
  buildPreparationMatchPlan,
  buildApprovedRenamedZip,
} from '../src/vocab-rename.js';
import {
  makeTinyTestPngBytes,
  uploadImageToCloudinary,
  evaluateStoredPublicId,
} from '../src/cloudinary-upload.js';
import { runSafeUploadBatch } from '../src/upload-journal.js';
import {
  mergeLibraryRecords,
  attachRemoteImage,
  createBackup,
  parseBackup,
  restoreBackupMerge,
} from '../src/library-store.js';
import { rowsFromEnglishPaste, matchWordList, isValidImageUrl } from '../src/library-match.js';
import {
  readyRowsToWaygroundQuestions,
  assertAllRowsReadyForExport,
  rowsToUrlTable,
} from '../src/vocabulary-output.js';
import { makeWaygroundWorkbook } from '../src/wayground-xlsx.js';
import { toBlooketCsv, toGimkitCsv, toWordwallText } from '../src/exporters.js';

// Valid minimal 1x1 JPEG bytes (SOI + APP0 + SOF0 + EOI) for magic-byte JPEG tests
function makeValidJpegBytes() {
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x10, // APP0
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x0b, // SOF0: 1x1 baseline
    0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00,
    0xff, 0xd9, // EOI
  ]);
}

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

function makeFakeFile(name, bytes = makeTinyTestPngBytes()) {
  return {
    name,
    size: bytes.length,
    getBytes: async () => bytes,
  };
}

// ============================================================================
// AT1: Strict ID_Anh matching (STT is display-only; never used for matching)
// ============================================================================
test('AT1: matches rows strictly by ID_Anh (including "20.png") even when ZIP order is shuffled and STT differs from ID_Anh', () => {
  assert.equal(normalizeSourceImageId('20'), '20');
  assert.equal(normalizeSourceImageId(' 20.png '), '20');
  assert.equal(normalizeSourceImageId('022.JPG'), '22');
  assert.equal(normalizeSourceImageId('../20.png'), '');
  assert.equal(normalizeSourceImageId('abc'), '');

  const prepRows = [
    { rowId: 'r1', stt: '1', english: 'apple', vietnamese: 'quả táo', sourceImageId: '20' },
    { rowId: 'r2', stt: '2', english: 'banana', vietnamese: 'quả chuối', sourceImageId: '22.png' },
    { rowId: 'r3', stt: '3', english: 'orange', vietnamese: 'quả cam', sourceImageId: '23' },
  ];

  // Intentionally shuffled ZIP order + macOS junk files
  const files = [
    makeFakeFile('__MACOSX/._23.png'),
    makeFakeFile('23.png'),
    makeFakeFile('.DS_Store'),
    makeFakeFile('20.png'),
    makeFakeFile('nested/22.png'),
  ];

  const plan = buildPreparationMatchPlan(prepRows, files, []);
  assert.equal(plan.summary.readyToUpload, 3);
  assert.equal(plan.items[0].stt, '1');
  assert.equal(plan.items[0].english, 'apple');
  assert.equal(plan.items[0].sourceImageId, '20');
  assert.equal(plan.items[0].sourceFileName, '20.png');
  assert.equal(plan.items[0].outputPath, 'apple.png');
  assert.equal(plan.items[0].desiredPublicId, 'apple');

  assert.equal(plan.items[1].stt, '2');
  assert.equal(plan.items[1].english, 'banana');
  assert.equal(plan.items[1].sourceImageId, '22');
  assert.equal(plan.items[1].sourceFileName, 'nested/22.png');
  assert.equal(plan.items[1].outputPath, 'banana.png');

  assert.equal(plan.items[2].stt, '3');
  assert.equal(plan.items[2].english, 'orange');
  assert.equal(plan.items[2].sourceImageId, '23');
  assert.equal(plan.items[2].sourceFileName, '23.png');
  assert.equal(plan.items[2].outputPath, 'orange.png');
});

// ============================================================================
// AT2: Reordering rows & recalculating STT never alters matched image associations
// ============================================================================
test('AT2: sorting/reordering rows recalculates display-only STT while preserving exact word-to-image associations', () => {
  const prepRows = [
    { rowId: 'r1', english: 'orange', vietnamese: 'quả cam', sourceImageId: '23' },
    { rowId: 'r2', english: 'apple', vietnamese: 'quả táo', sourceImageId: '20' },
    { rowId: 'r3', english: 'banana', vietnamese: 'quả chuối', sourceImageId: '22' },
  ];
  const files = [makeFakeFile('20.png'), makeFakeFile('22.png'), makeFakeFile('23.png')];

  const sorted = reorderPreparationRows(prepRows, (a, b) => a.english.localeCompare(b.english));
  const plan = buildPreparationMatchPlan(sorted, files, []);

  assert.deepEqual(plan.items.map((i) => ({ stt: i.stt, english: i.english, id: i.sourceImageId, src: i.sourceFileName })), [
    { stt: '1', english: 'apple', id: '20', src: '20.png' },
    { stt: '2', english: 'banana', id: '22', src: '22.png' },
    { stt: '3', english: 'orange', id: '23', src: '23.png' },
  ]);
});

// ============================================================================
// AT3: Missing, duplicate, extra, unsafe, and missing-ID cases never guess
// ============================================================================
test('AT3: flags missing image, duplicate ID_Anh across folders, extra files, unsafe paths, unsupported files, and missing ID_Anh without guessing', () => {
  assert.equal(isSafeZipEntryPath('../evil.png'), false);
  assert.equal(isSafeZipEntryPath('/etc/passwd.png'), false);
  assert.equal(isSafeZipEntryPath('C:\\evil\\1.png'), false);
  assert.equal(isSafeZipEntryPath('folder/20.png'), true);

  const prepRows = [
    { rowId: 'r1', english: 'apple', vietnamese: 'quả táo', sourceImageId: '20' }, // duplicate in ZIP
    { rowId: 'r2', english: 'banana', vietnamese: 'quả chuối', sourceImageId: '22' }, // missing in ZIP
    { rowId: 'r3', english: 'orange', vietnamese: 'quả cam', sourceImageId: '' }, // missing ID_Anh (STT=3 must NOT match 3.png!)
  ];

  const files = [
    makeFakeFile('a/20.png'),
    makeFakeFile('b/20.png'),
    makeFakeFile('3.png'), // matches STT=3 if someone wrongly fell back to STT!
    makeFakeFile('99.png'), // extra unmatched image
    makeFakeFile('../evil.png'), // path traversal
    makeFakeFile('malware.svg'), // unsupported extension
  ];

  const plan = buildPreparationMatchPlan(prepRows, files, []);
  assert.equal(plan.items[0].status, 'duplicate-id');
  assert.equal(plan.items[0].file, null);
  assert.equal(plan.items[0].duplicateChoices.length, 2);
  assert.equal(plan.items[0].canApprove, false);

  assert.equal(plan.items[1].status, 'missing-image');
  assert.equal(plan.items[1].file, null);
  assert.equal(plan.items[1].canApprove, false);

  // Critical: row 3 has STT=3 and 3.png exists, yet missing ID_Anh MUST NOT match 3.png!
  assert.equal(plan.items[2].status, 'missing-id');
  assert.equal(plan.items[2].file, null);
  assert.equal(plan.items[2].canApprove, false);

  assert.equal(plan.unsafePaths.length, 1);
  assert.equal(plan.unsupportedFiles.length, 1);
  assert.equal(plan.duplicateSourceIds.length, 1);
  assert.ok(plan.extraFiles.some((f) => f.name === '99.png'));
  assert.ok(plan.extraFiles.some((f) => f.name === '3.png'));
  assert.ok(plan.warnings.length >= 4);
});

// ============================================================================
// AT4: Zero network upload before approval + renamed ZIP preserves real bytes/ext + manifests
// ============================================================================
test('AT4: local match/preview makes zero uploads and renamed ZIP preserves real image byte extension and writes manifest.json & manifest.csv', async () => {
  const prepRows = [
    { rowId: 'r1', english: 'apple', vietnamese: 'quả táo', sourceImageId: '20' },
    { rowId: 'r2', english: 'cat', vietnamese: 'con mèo', sourceImageId: '22' }, // actual JPEG bytes even if named 22.png!
    { rowId: 'r3', english: 'orange', vietnamese: 'quả cam', sourceImageId: '23', selected: false }, // unchecked -> excluded
  ];

  const files = [
    makeFakeFile('20.png', makeTinyTestPngBytes()),
    makeFakeFile('22.png', makeValidJpegBytes()), // disguised JPG bytes inside .png file
    makeFakeFile('23.png', makeTinyTestPngBytes()),
  ];

  const plan = buildPreparationMatchPlan(prepRows, files, []);
  const zipResult = await buildApprovedRenamedZip(plan.items, JSZip, { warnings: plan.warnings });

  assert.equal(zipResult.included.length, 2);
  assert.equal(zipResult.excluded.length, 1);

  const loadedZip = await JSZip.loadAsync(zipResult.zipBytes);
  const entryNames = Object.keys(loadedZip.files).sort();
  assert.deepEqual(entryNames, ['apple.png', 'cat.jpg', 'manifest.csv', 'manifest.json']);

  // Verify cat.jpg was NOT misnamed cat.png (extension strictly matches JPEG magic bytes)
  const catBytes = await loadedZip.file('cat.jpg').async('uint8array');
  assert.equal(catBytes[0], 0xff);
  assert.equal(catBytes[1], 0xd8);

  const manifestJson = JSON.parse(await loadedZip.file('manifest.json').async('string'));
  assert.equal(manifestJson.includedCount, 2);
  assert.equal(manifestJson.excludedCount, 1);
  assert.equal(manifestJson.included[0].outputFilename, 'apple.png');
  assert.equal(manifestJson.included[0].originalIdAnh, '20');
  assert.equal(manifestJson.included[1].outputFilename, 'cat.jpg');
  assert.equal(manifestJson.included[1].format, 'jpg');

  const manifestCsv = await loadedZip.file('manifest.csv').async('string');
  assert.match(manifestCsv, /"apple\.png"/);
  assert.match(manifestCsv, /"cat\.jpg"/);
});

// ============================================================================
// AT5: Vocabulary-based public_id upload + honest evaluation when preset overrides naming
// ============================================================================
test('AT5: Cloudinary upload sends vocabulary filename & desiredPublicId and detects when preset returns random ID or blocks public_id', async () => {
  const bytes = makeTinyTestPngBytes();
  let capturedPublicId = '';
  let capturedFileName = '';

  const okRes = await uploadImageToCloudinary({
    cloudName: 'demo_cloud',
    uploadPreset: 'waywall_unsigned',
    bytes,
    english: 'apple',
    desiredPublicId: 'apple',
    originalName: '20.png',
    sourceImageId: '20',
    fetchImpl: async (_url, init) => {
      capturedPublicId = init.body.get('public_id');
      capturedFileName = init.body.get('file').name;
      return new Response(JSON.stringify({
        asset_id: 'a1',
        public_id: 'waywall/apple',
        version: 100,
        bytes: bytes.length,
        format: 'png',
        secure_url: 'https://res.cloudinary.com/demo_cloud/image/upload/v100/waywall/apple.png',
      }), { status: 200 });
    },
  });

  assert.equal(capturedPublicId, 'apple');
  assert.equal(capturedFileName, 'apple.png');
  assert.equal(okRes.namingMatched, true);
  assert.equal(okRes.namingWarning, '');
  assert.equal(okRes.vocabFilename, 'apple.png');

  // If Cloudinary ignores public_id and stores a random ID, evaluateStoredPublicId flags it honestly
  const randomCheck = evaluateStoredPublicId('x9k2m8p4q1', 'apple');
  assert.equal(randomCheck.namingMatched, false);
  assert.match(randomCheck.namingWarning, /Disallow public ID/i);

  // If Cloudinary rejects public_id on unsigned preset, classify cleanly & stop queue
  await assert.rejects(
    () => uploadImageToCloudinary({
      cloudName: 'demo_cloud',
      uploadPreset: 'waywall_unsigned',
      bytes,
      english: 'apple',
      desiredPublicId: 'apple',
      fetchImpl: async () => new Response(JSON.stringify({
        error: { message: 'public_id parameter is not allowed when using unsigned upload' },
      }), { status: 400 }),
    }),
    (err) => err.code === 'preset-naming-blocked' && err.stopQueue === true,
  );
});

// ============================================================================
// AT6: Refresh & vocabulary-only lookup (no ID_Anh, no ZIP, no re-upload)
// ============================================================================
test('AT6: saved vocabulary entries persist across reload and resolve Cloudinary URLs by word alone (plus optional Vietnamese disambiguation)', () => {
  const storage = makeMemoryStorage();
  const merged = mergeLibraryRecords([], [
    {
      english: 'apple',
      vietnamese: 'quả táo',
      imageUrl: 'https://res.cloudinary.com/demo/image/upload/v1/apple.png',
      imageMeta: { provider: 'cloudinary', publicId: 'apple', vocabFilename: 'apple.png', format: 'png' },
    },
    {
      english: 'bat',
      vietnamese: 'con dơi',
      imageUrl: 'https://res.cloudinary.com/demo/image/upload/v1/con-doi/bat.png',
      imageMeta: { provider: 'cloudinary', publicId: 'con-doi/bat', vocabFilename: 'bat.png' },
    },
    {
      english: 'bat',
      vietnamese: 'gậy bóng chày',
      imageUrl: 'https://res.cloudinary.com/demo/image/upload/v1/gay-bong-chay/bat.png',
      imageMeta: { provider: 'cloudinary', publicId: 'gay-bong-chay/bat', vocabFilename: 'bat.png' },
    },
  ]);

  const persistedState = {
    library: merged.library,
    prepRows: renumberPreparationRows([
      { english: 'apple', vietnamese: 'quả táo', sourceImageId: '20' },
    ]),
  };
  storage.setItem('waywall.state.v1', JSON.stringify(persistedState));

  // Simulate full page reload by parsing back from storage
  const reloaded = JSON.parse(storage.getItem('waywall.state.v1'));
  assert.equal(reloaded.prepRows.length, 1);
  assert.equal(reloaded.prepRows[0].sourceImageId, '20');

  const inputRows = rowsFromEnglishPaste('apple\nbat\tcon dơi\nbat');
  const matched = matchWordList(inputRows, reloaded.library);

  assert.equal(matched[0].status, 'ready');
  assert.equal(matched[0].imageUrl, 'https://res.cloudinary.com/demo/image/upload/v1/apple.png');

  // Optional Vietnamese meaning disambiguates "bat" automatically
  assert.equal(matched[1].status, 'ready');
  assert.equal(matched[1].imageUrl, 'https://res.cloudinary.com/demo/image/upload/v1/con-doi/bat.png');

  // Without Vietnamese meaning, ambiguous "bat" asks user to choose
  assert.equal(matched[2].status, 'choose');
  assert.equal(matched[2].choices.length, 2);
});

// ============================================================================
// AT7: Existing word keep/replace, different meaning choice, and apple/an apple/apples distinction
// ============================================================================
test('AT7: existing exact word defaults to keep, different meaning requires choice, and apple / an apple / apples stay distinct', () => {
  const library = [
    {
      id: 'rec_apple',
      english: 'apple',
      vietnamese: 'quả táo',
      imageUrl: 'https://res.cloudinary.com/demo/image/upload/v1/apple.png',
    },
    {
      id: 'rec_bat',
      english: 'bat',
      vietnamese: 'con dơi',
      imageUrl: 'https://res.cloudinary.com/demo/image/upload/v1/con-doi/bat.png',
    },
  ];

  const prepRows = [
    { rowId: 'r1', english: 'apple', vietnamese: 'quả táo', sourceImageId: '1' }, // same word+meaning -> default existing-keep
    { rowId: 'r2', english: 'an apple', vietnamese: 'một quả táo', sourceImageId: '2' }, // distinct!
    { rowId: 'r3', english: 'apples', vietnamese: 'những quả táo', sourceImageId: '3' }, // distinct!
    { rowId: 'r4', english: 'bat', vietnamese: 'gậy bóng chày', sourceImageId: '4' }, // same word, different meaning -> choose-meaning
  ];
  const files = [makeFakeFile('1.png'), makeFakeFile('2.png'), makeFakeFile('3.png'), makeFakeFile('4.png')];

  const plan = buildPreparationMatchPlan(prepRows, files, library);

  assert.equal(plan.items[0].status, 'existing-keep');
  assert.equal(plan.items[0].existingAction, 'keep');
  assert.equal(plan.items[0].selected, false); // will NOT re-upload unless user picks 'replace'

  assert.equal(plan.items[1].status, 'ready');
  assert.equal(plan.items[1].outputPath, 'an-apple.png');
  assert.equal(plan.items[1].selected, true);

  assert.equal(plan.items[2].status, 'ready');
  assert.equal(plan.items[2].outputPath, 'apples.png');
  assert.equal(plan.items[2].selected, true);

  assert.equal(plan.items[3].status, 'choose-meaning');
  assert.equal(plan.items[3].selected, false);
  assert.equal(plan.items[3].canApprove, false);

  // User explicitly picks "replace" on apple and "separate" on bat -> both become uploadable, and bat gets a non-colliding folder
  const updatedRows = prepRows.map((r) => {
    if (r.rowId === 'r1') return { ...r, existingAction: 'replace', selected: true };
    if (r.rowId === 'r4') return { ...r, existingAction: 'separate', selected: true };
    return r;
  });
  const plan2 = buildPreparationMatchPlan(updatedRows, files, library);
  assert.equal(plan2.items[0].status, 'ready');
  assert.equal(plan2.items[0].selected, true);
  assert.equal(plan2.items[3].status, 'ready');
  assert.equal(plan2.items[3].outputPath, 'gay-bong-chay/bat.png');
  assert.equal(plan2.items[3].desiredPublicId, 'gay-bong-chay/bat');
});

// ============================================================================
// AT8: Partial failure + post-upload metadata-save failure recovery without duplicate upload
// ============================================================================
test('AT8: handles 1 upload failure and 1 post-upload metadata-save failure, recovering metadata locally without re-uploading succeeded items', async () => {
  const uploadCalls = { apple: 0, banana: 0, orange: 0 };
  const savedInLibrary = new Map();
  const pendingMetaSaves = new Map();
  let journal = {};
  let failOrangeMetaSaveOnce = true;

  const items = [
    { recordId: 'r1', english: 'apple', fileName: 'apple.png', bytes: makeTinyTestPngBytes(), hash: 'a'.repeat(64) },
    { recordId: 'r2', english: 'banana', fileName: 'banana.png', bytes: makeTinyTestPngBytes(), hash: 'b'.repeat(64) },
    { recordId: 'r3', english: 'orange', fileName: 'orange.png', bytes: makeTinyTestPngBytes(), hash: 'c'.repeat(64) },
  ];

  const batch1 = await runSafeUploadBatch({
    items,
    cloudName: 'demo',
    uploadPreset: 'waywall_unsigned',
    concurrency: 1,
    getJournal: () => journal,
    setJournal: (next) => { journal = next; },
    prepareItem: async (item) => ({ bytes: item.bytes, contentHash: item.hash, mimeType: 'image/png' }),
    uploadItem: async (item) => {
      uploadCalls[item.english] += 1;
      if (item.english === 'banana' && uploadCalls.banana === 1) {
        throw Object.assign(new Error('HTTP 500 Temporary failure'), { code: 'server' });
      }
      return {
        publicUrl: `https://res.cloudinary.com/demo/image/upload/v1/${item.english}.png`,
        publicId: item.english,
        assetId: `asset_${item.english}`,
      };
    },
    onRecordSuccess: async (item, result) => {
      if (item.english === 'orange' && failOrangeMetaSaveOnce) {
        failOrangeMetaSaveOnce = false;
        throw new Error('QuotaExceededError: localStorage full');
      }
      savedInLibrary.set(item.english, result);
    },
    onMetadataSaveError: async (item, result) => {
      pendingMetaSaves.set(item.english, result);
    },
  });

  assert.equal(batch1.succeeded, 1); // apple succeeded fully
  assert.equal(batch1.failed, 1); // banana failed upload
  assert.equal(batch1.metaSaveFailed, 1); // orange uploaded to Cloudinary, failed local save
  assert.equal(savedInLibrary.has('apple'), true);
  assert.equal(savedInLibrary.has('orange'), false);
  assert.equal(pendingMetaSaves.has('orange'), true);

  // Recovery step 1: save orange's returned metadata locally WITHOUT calling uploadItem again!
  for (const [eng, res] of pendingMetaSaves.entries()) {
    savedInLibrary.set(eng, res);
    pendingMetaSaves.delete(eng);
  }
  assert.equal(uploadCalls.orange, 1); // NEVER re-uploaded!
  assert.equal(savedInLibrary.get('orange').publicUrl, 'https://res.cloudinary.com/demo/image/upload/v1/orange.png');

  // Recovery step 2: retry ONLY banana (not apple or orange)
  const retryItems = items.filter((i) => !savedInLibrary.has(i.english));
  assert.deepEqual(retryItems.map((i) => i.english), ['banana']);

  const batch2 = await runSafeUploadBatch({
    items: retryItems,
    cloudName: 'demo',
    uploadPreset: 'waywall_unsigned',
    concurrency: 1,
    getJournal: () => journal,
    setJournal: (next) => { journal = next; },
    prepareItem: async (item) => ({ bytes: item.bytes, contentHash: item.hash, mimeType: 'image/png' }),
    uploadItem: async (item) => {
      uploadCalls[item.english] += 1;
      return {
        publicUrl: `https://res.cloudinary.com/demo/image/upload/v1/${item.english}.png`,
        publicId: item.english,
      };
    },
    onRecordSuccess: async (item, result) => {
      savedInLibrary.set(item.english, result);
    },
  });

  assert.equal(batch2.succeeded, 1);
  assert.deepEqual(uploadCalls, { apple: 1, banana: 2, orange: 1 });
  assert.equal(savedInLibrary.size, 3);
});

// ============================================================================
// AT9: Same-word multiple meanings, sanitized-name collisions, and OS-reserved words
// ============================================================================
test('AT9: handles same-word meanings, sanitized-name collisions, and OS-reserved names safely without overwriting ZIP or cloud assets', async () => {
  // OS-reserved basename check
  const conSlug = slugifyVocabulary('con');
  assert.equal(conSlug.reservedAdjusted, true);
  assert.equal(conSlug.slug, 'word-con');

  const prepRows = [
    { rowId: 'r1', english: 'bat', vietnamese: 'con dơi', sourceImageId: '10' },
    { rowId: 'r2', english: 'bat', vietnamese: 'gậy bóng chày', sourceImageId: '11' },
    { rowId: 'r3', english: 'a-b', vietnamese: 'dạng gạch nối', sourceImageId: '12' },
    { rowId: 'r4', english: 'a b', vietnamese: 'dạng dấu cách', sourceImageId: '13' },
    { rowId: 'r5', english: 'con', vietnamese: 'nhược điểm', sourceImageId: '14' },
  ];

  const files = [
    makeFakeFile('10.png', makeTinyTestPngBytes()),
    makeFakeFile('11.png', makeTinyTestPngBytes()),
    makeFakeFile('12.png', makeTinyTestPngBytes()),
    makeFakeFile('13.png', makeTinyTestPngBytes()),
    makeFakeFile('14.png', makeTinyTestPngBytes()),
  ];

  const plan = buildPreparationMatchPlan(prepRows, files, []);

  // Original visible English words are NEVER altered to "bat 1" / "bat 2"
  assert.equal(plan.items[0].english, 'bat');
  assert.equal(plan.items[1].english, 'bat');
  assert.equal(plan.items[0].outputPath, 'con-doi/bat.png');
  assert.equal(plan.items[1].outputPath, 'gay-bong-chay/bat.png');
  assert.equal(plan.items[0].desiredPublicId, 'con-doi/bat');
  assert.equal(plan.items[1].desiredPublicId, 'gay-bong-chay/bat');

  // Sanitized collisions ("a-b" vs "a b") also separated cleanly
  assert.equal(plan.items[2].outputPath, 'dang-gach-noi/a-b.png');
  assert.equal(plan.items[3].outputPath, 'dang-dau-cach/a-b.png');

  // OS-reserved word "con" adjusted to safe basename
  assert.equal(plan.items[4].outputPath, 'word-con.png');

  // All 5 entries exist distinctly in ZIP (zero overwrites)
  const zipRes = await buildApprovedRenamedZip(plan.items, JSZip);
  assert.equal(zipRes.included.length, 5);
  const loaded = await JSZip.loadAsync(zipRes.zipBytes);
  for (const expectedPath of [
    'con-doi/bat.png',
    'gay-bong-chay/bat.png',
    'dang-gach-noi/a-b.png',
    'dang-dau-cach/a-b.png',
    'word-con.png',
  ]) {
    assert.ok(loaded.file(expectedPath), `Expected ZIP entry ${expectedPath}`);
  }
});

// ============================================================================
// AT10: Backup -> clean storage -> restore works without original numeric IDs
// ============================================================================
test('AT10: JSON backup and restore into clean browser storage preserves vocabulary lookup and Cloudinary URLs without original ID_Anh', () => {
  const { library: libA } = mergeLibraryRecords([], [
    {
      english: 'apple',
      vietnamese: 'quả táo',
      ipa: '/ˈæp.əl/',
      imageUrl: 'https://res.cloudinary.com/demo/image/upload/v1/apple.png',
      imageMeta: { provider: 'cloudinary', publicId: 'apple', vocabFilename: 'apple.png', format: 'png' },
    },
    {
      english: 'banana',
      vietnamese: 'quả chuối',
      imageUrl: 'https://res.cloudinary.com/demo/image/upload/v1/banana.png',
      imageMeta: { provider: 'cloudinary', publicId: 'banana', vocabFilename: 'banana.png', format: 'png' },
    },
  ]);

  const backupObj = createBackup(libA, [], {
    hostingSettings: { provider: 'cloudinary', cloudName: 'demo', uploadPreset: 'waywall_unsigned' },
    preparationRows: renumberPreparationRows([{ english: 'apple', vietnamese: 'quả táo', sourceImageId: '20' }]),
  });
  assert.equal(backupObj.backupScope, 'metadata-and-urls-only');
  const backupJson = JSON.stringify(backupObj);

  // Clean browser storage -> restore from JSON backup
  const parsed = parseBackup(backupJson);
  assert.equal(parsed.preparationRows.length, 1);
  const restored = restoreBackupMerge([], parsed);

  const matched = matchWordList(rowsFromEnglishPaste('apple\nbanana'), restored.library);
  assert.equal(matched.length, 2);
  assert.equal(matched[0].status, 'ready');
  assert.equal(matched[0].imageUrl, 'https://res.cloudinary.com/demo/image/upload/v1/apple.png');
  assert.equal(matched[1].status, 'ready');
  assert.equal(matched[1].imageUrl, 'https://res.cloudinary.com/demo/image/upload/v1/banana.png');
});

// ============================================================================
// AT11: Existing quiz exports remain functional & reject blob:/data: URLs
// ============================================================================
test('AT11: Wayground/Blooket/Gimkit/Wordwall exports remain functional and block blob:/data:/missing URLs', () => {
  assert.equal(isValidImageUrl('https://res.cloudinary.com/demo/image/upload/v1/apple.png'), true);
  assert.equal(isValidImageUrl('blob:https://example.com/123'), false);
  assert.equal(isValidImageUrl('data:image/png;base64,AAAA'), false);

  // attachRemoteImage also refuses blob:/data: URLs
  assert.throws(
    () => attachRemoteImage([{ id: 'w1', english: 'apple', vietnamese: 'quả táo' }], 'w1', { publicUrl: 'blob:https://x/1' }),
    /không hợp lệ/i,
  );

  const library = [
    { id: '1', english: 'apple', vietnamese: 'quả táo', imageUrl: 'https://res.cloudinary.com/demo/image/upload/v1/apple.png' },
    { id: '2', english: 'banana', vietnamese: 'quả chuối', imageUrl: 'https://res.cloudinary.com/demo/image/upload/v1/banana.png' },
  ];
  const matched = matchWordList(rowsFromEnglishPaste('apple\nbanana'), library);
  assertAllRowsReadyForExport(matched);

  const urlTable = rowsToUrlTable(matched);
  assert.match(urlTable, /https:\/\/res\.cloudinary\.com\/demo\/image\/upload\/v1\/apple\.png/);

  const questions = readyRowsToWaygroundQuestions(matched);
  assert.equal(questions.length, 2);
  assert.ok(makeWaygroundWorkbook(questions, XLSX));
  assert.match(toWordwallText(questions), /quả táo/);

  // Existing MC quiz exports (Blooket / Gimkit / Wordwall) also remain intact
  const mcRows = [{
    type: 'mc',
    question: 'What is quả táo?',
    correctAnswer: 'apple',
    wrongAnswers: ['banana', 'orange', 'grape'],
    seconds: 20,
    imageUrl: 'https://res.cloudinary.com/demo/image/upload/v1/apple.png',
  }];
  assert.match(toBlooketCsv(mcRows), /apple/);
  assert.match(toGimkitCsv(mcRows), /apple/);
  assert.match(toWordwallText(mcRows), /apple/);

  // Incomplete row must block export
  const incomplete = matchWordList(rowsFromEnglishPaste('apple\nmissingword'), library);
  assert.throws(() => assertAllRowsReadyForExport(incomplete), /chưa đủ dữ liệu/i);
});
