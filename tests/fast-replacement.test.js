import test from 'node:test';
import assert from 'node:assert/strict';

import {
  makeCanonicalVocabId,
  shouldSkipIdenticalUpload,
  buildReplacementPublicId,
  applyFastImageReplacement,
  restoreHistoryImage,
  refreshSessionRowsFromLibrary,
  planLocalToCloudSync,
  mergeCloudCatalogIntoLocal,
  checkImageUrlHealth,
} from '../src/catalog-sync.js';
import { buildPreparationMatchPlan } from '../src/vocab-rename.js';
import { matchWordList, rowsFromEnglishPaste } from '../src/library-match.js';
import { readyRowsToWaygroundQuestions } from '../src/vocabulary-output.js';
import { makeTinyTestPngBytes } from '../src/cloudinary-upload.js';
import { validateImageBytes } from '../src/image-processing.js';

const HASH_A = '1'.repeat(64);
const HASH_B = '2'.repeat(64);
const URL_A = 'https://res.cloudinary.com/bipmcpxx/image/upload/v1/apple.png';
const URL_B = 'https://res.cloudinary.com/bipmcpxx/image/upload/v2/replace-20261216-22222222/apple.png';

function makeFakeFile(name, bytes = makeTinyTestPngBytes(), contentHash = '') {
  return { name, size: bytes.length, contentHash, getBytes: async () => bytes };
}

// 1. apple/quả táo has A -> uploading B replaces immediately without popup, keeps ONE row, archives A to history
test('FR1: fast replacement keeps one row, activates B immediately, archives A into history, and supports instant restore', () => {
  const initialLib = [{
    id: 'v_apple',
    english: 'apple',
    vietnamese: 'quả táo',
    ipa: '/ˈæp.əl/',
    imageUrl: URL_A,
    contentHash: HASH_A,
    imageMeta: { publicId: 'apple', vocabFilename: 'apple.png', contentHash: HASH_A, bytes: 100 },
    imageHistory: [],
    historyCount: 0,
    version: 1,
  }];

  const prep = buildPreparationMatchPlan(
    [{ rowId: 'r1', english: 'apple', vietnamese: 'quả táo', sourceImageId: '20' }],
    [makeFakeFile('20.png', makeTinyTestPngBytes(), HASH_B)],
    initialLib,
    { fastReplace: true },
  );
  assert.equal(prep.items[0].status, 'ready-replace');
  assert.equal(prep.items[0].canApprove, true);
  assert.equal(prep.items[0].selected, true);

  // Replacement public_id is non-destructive (distinct from old 'apple')
  const replacePubId = buildReplacementPublicId('apple', HASH_B, Date.UTC(2026, 11, 16, 12, 0, 0));
  assert.notEqual(replacePubId, 'apple');
  assert.match(replacePubId, /^replace-20261216120000-22222222\/apple$/);

  const replaced = applyFastImageReplacement(initialLib, {
    targetId: 'v_apple',
    english: 'apple',
    vietnamese: 'quả táo',
    remoteResult: {
      publicUrl: URL_B,
      publicId: replacePubId,
      contentHash: HASH_B,
      vocabFilename: 'apple.png',
      format: 'png',
      bytes: 120,
    },
    replacedBy: 'uid_teacher1',
  });

  // Still ONE row (no "apple 1", no duplicate apple row)
  assert.equal(replaced.library.length, 1);
  assert.equal(replaced.action, 'replaced');
  assert.equal(replaced.record.english, 'apple');
  assert.equal(replaced.record.imageUrl, URL_B);
  assert.equal(replaced.record.version, 2);
  assert.equal(replaced.record.imageHistory.length, 1);
  assert.equal(replaced.record.imageHistory[0].imageUrl, URL_A);

  // Restore A via "Dùng ảnh này" without re-uploading -> A active again, B archived in history
  const restored = restoreHistoryImage(replaced.library, 'v_apple', replaced.record.imageHistory[0], { replacedBy: 'uid_owner' });
  assert.equal(restored.library.length, 1);
  assert.equal(restored.record.imageUrl, URL_A);
  assert.equal(restored.record.imageHistory[0].imageUrl, URL_B);
});

// 2. Previously exported quiz keeps URL A while open draft refreshes to URL B before export
test('FR2: exported quiz keeps URL A while open draft refreshes immediately to URL B before next export', () => {
  const libV1 = [{ id: 'v_apple', english: 'apple', vietnamese: 'quả táo', imageUrl: URL_A, contentHash: HASH_A }];
  const openDraft = matchWordList(rowsFromEnglishPaste('apple'), libV1);
  const exportedBefore = readyRowsToWaygroundQuestions(openDraft);
  assert.equal(exportedBefore[0].imageUrl, URL_A);

  const { library: libV2 } = applyFastImageReplacement(libV1, {
    english: 'apple',
    vietnamese: 'quả táo',
    remoteResult: { publicUrl: URL_B, contentHash: HASH_B },
  });

  // Previously exported artifact stays immutable at URL A
  assert.equal(exportedBefore[0].imageUrl, URL_A);

  // Open draft refreshes right before export -> gets URL B immediately!
  const refreshedDraft = refreshSessionRowsFromLibrary(openDraft, libV2);
  const exportedAfter = readyRowsToWaygroundQuestions(refreshedDraft);
  assert.equal(exportedAfter[0].imageUrl, URL_B);
});

// 3. SHA-256 identical skip vs same-filename different-bytes NOT skipped + missing hash never guessed
test('FR3: skips identical SHA-256 content, never skips same filename with different content, never guesses when old hash missing', () => {
  const recWithHash = { id: 'v_apple', english: 'apple', vietnamese: 'quả táo', imageUrl: URL_B, contentHash: HASH_B };
  const recWithoutHash = { id: 'v_apple', english: 'apple', vietnamese: 'quả táo', imageUrl: URL_B, contentHash: '' };

  assert.equal(shouldSkipIdenticalUpload(recWithHash, HASH_B), true);
  assert.equal(shouldSkipIdenticalUpload(recWithHash, HASH_A), false); // Different bytes even if filename is identical!
  assert.equal(shouldSkipIdenticalUpload(recWithoutHash, HASH_B), false); // Legacy record without hash -> NEVER guess

  const planSkip = buildPreparationMatchPlan(
    [{ rowId: 'r1', english: 'apple', vietnamese: 'quả táo', sourceImageId: '20' }],
    [makeFakeFile('20.png', makeTinyTestPngBytes(), HASH_B)],
    [recWithHash],
    { fastReplace: true },
  );
  assert.equal(planSkip.items[0].status, 'identical-skip');
  assert.equal(planSkip.items[0].selected, false);
  assert.equal(planSkip.summary.identicalSkipped, 1);

  const planDifferent = buildPreparationMatchPlan(
    [{ rowId: 'r1', english: 'apple', vietnamese: 'quả táo', sourceImageId: '20' }],
    [makeFakeFile('20.png', makeTinyTestPngBytes(), HASH_A)],
    [recWithHash],
    { fastReplace: true },
  );
  assert.equal(planDifferent.items[0].status, 'ready-replace');
  assert.equal(planDifferent.items[0].selected, true);
});

// 4. Two different files targeting apple in the SAME batch -> single conflict table without blocking other words
test('FR4: two different files for same word+meaning in one batch are grouped into conflictGroups without blocking unrelated words', () => {
  const prepRows = [
    { rowId: 'r1', english: 'apple', vietnamese: 'quả táo', sourceImageId: '10' },
    { rowId: 'r2', english: 'apple', vietnamese: 'quả táo', sourceImageId: '11' },
    { rowId: 'r3', english: 'banana', vietnamese: 'quả chuối', sourceImageId: '12' },
  ];
  const files = [
    makeFakeFile('10.png', makeTinyTestPngBytes(), HASH_A),
    makeFakeFile('11.png', makeTinyTestPngBytes(), HASH_B),
    makeFakeFile('12.png', makeTinyTestPngBytes(), '3'.repeat(64)),
  ];

  const plan = buildPreparationMatchPlan(prepRows, files, [], { fastReplace: true });
  assert.equal(plan.conflictGroups.length, 1);
  assert.equal(plan.summary.batchConflicts, 1);
  assert.equal(plan.items[0].status, 'batch-conflict');
  assert.equal(plan.items[1].status, 'batch-conflict');
  // Unrelated word "banana" is NOT blocked!
  assert.equal(plan.items[2].status, 'ready');
  assert.equal(plan.items[2].selected, true);

  // After user picks r2 inline in the conflict table -> r2 uploads, r1 skipped cleanly
  const key = plan.conflictGroups[0].canonicalKey;
  const resolved = buildPreparationMatchPlan(prepRows, files, [], {
    fastReplace: true,
    resolvedConflictWinners: { [key]: 'r2' },
  });
  assert.equal(resolved.summary.batchConflicts, 0);
  assert.equal(resolved.items[0].status, 'batch-conflict-skipped');
  assert.equal(resolved.items[0].selected, false);
  assert.equal(resolved.items[1].status, 'ready');
  assert.equal(resolved.items[1].selected, true);
  assert.equal(resolved.items[2].status, 'ready');
});

// 5. bat/con dơi & bat/gậy bóng chày remain distinct; missing meaning on ambiguous word flags ONLY that row
test('FR5: bat with distinct meanings auto-separates cleanly while missing meaning flags only ambiguous row', () => {
  const lib = [{ id: 'v_bat1', english: 'bat', vietnamese: 'con dơi', imageUrl: 'https://res.cloudinary.com/bipmcpxx/image/upload/v1/con-doi/bat.png' }];
  const plan = buildPreparationMatchPlan(
    [
      { rowId: 'r1', english: 'bat', vietnamese: 'gậy bóng chày', sourceImageId: '20' }, // valid distinct meaning
      { rowId: 'r2', english: 'bat', vietnamese: '', sourceImageId: '21' }, // ambiguous missing meaning!
      { rowId: 'r3', english: 'orange', vietnamese: 'quả cam', sourceImageId: '22' },
    ],
    [makeFakeFile('20.png'), makeFakeFile('21.png'), makeFakeFile('22.png')],
    lib,
    { fastReplace: true },
  );

  assert.equal(plan.items[0].status, 'ready');
  assert.equal(plan.items[0].existingAction, 'separate');
  assert.equal(plan.items[0].outputPath, 'gay-bong-chay/bat.png');

  assert.equal(plan.items[1].status, 'choose-meaning');
  assert.equal(plan.items[1].isAmbiguousMissingMeaning, true);
  assert.equal(plan.items[1].canApprove, false);

  assert.equal(plan.items[2].status, 'ready');
});

// 6. Clean device cross-device lookup via deterministic canonical vocabId & cloud merge (no JSON/ZIP)
test('FR6: clean browser merges shared cloud catalog deterministically without JSON/ZIP and preserves local-only entries', async () => {
  const idA = await makeCanonicalVocabId('Apple ', 'Quả   Táo');
  const idB = await makeCanonicalVocabId('apple', 'quả táo');
  assert.equal(idA, idB);
  assert.match(idA, /^v_[a-f0-9]{32}$/);

  const cloudRecords = [{ id: idA, english: 'apple', vietnamese: 'quả táo', imageUrl: URL_B, contentHash: HASH_B, version: 2, historyCount: 1 }];
  const cleanDeviceLib = mergeCloudCatalogIntoLocal([], cloudRecords);
  const found = matchWordList(rowsFromEnglishPaste('apple'), cleanDeviceLib);
  assert.equal(found[0].status, 'ready');
  assert.equal(found[0].imageUrl, URL_B);

  // Safe local -> cloud sync planner detects create, fill, synced, and conflicts without deleting old data
  const localRecords = [
    { id: 'loc1', english: 'apple', vietnamese: 'quả táo', imageUrl: URL_A }, // conflict with cloud URL_B
    { id: 'loc2', english: 'mango', vietnamese: 'quả xoài', imageUrl: 'https://res.cloudinary.com/bipmcpxx/image/upload/v1/mango.png' }, // new
  ];
  const syncPlan = planLocalToCloudSync(localRecords, cloudRecords);
  assert.equal(syncPlan.toCreate.length, 1);
  assert.equal(syncPlan.toCreate[0].local.english, 'mango');
  assert.equal(syncPlan.conflicts.length, 1);
  assert.equal(syncPlan.conflicts[0].local.imageUrl, URL_A);
  assert.equal(syncPlan.conflicts[0].cloud.imageUrl, URL_B);
});

// 7. Corrupt file blocked before upload + broken vs unverifiable URL health states are distinct
test('FR7: blocks corrupt file bytes before upload and distinguishes missing, broken, and unverifiable URLs', async () => {
  const corrupt = validateImageBytes(new Uint8Array([0x00, 0x01, 0x02, 0x03]));
  assert.equal(corrupt.ok, false);

  const missingRes = await checkImageUrlHealth('');
  assert.equal(missingRes.status, 'missing');
  assert.equal(missingRes.label, 'thiếu ảnh');

  const blobRes = await checkImageUrlHealth('blob:https://example.com/123');
  assert.equal(blobRes.status, 'invalid');
  assert.equal(blobRes.label, 'không tải được ảnh');

  const brokenRes = await checkImageUrlHealth('https://res.cloudinary.com/bipmcpxx/image/upload/v1/404.png', {
    probeImageImpl: async () => ({ status: 'broken', label: 'không tải được ảnh', detail: 'HTTP 404' }),
  });
  assert.equal(brokenRes.status, 'broken');

  const unverifiableRes = await checkImageUrlHealth('https://example.com/slow.png', {
    probeImageImpl: async () => ({ status: 'unverifiable', label: 'chưa kiểm tra được do kết nối/quyền truy cập', detail: 'Timeout' }),
  });
  assert.equal(unverifiableRes.status, 'unverifiable');
  assert.notEqual(unverifiableRes.status, brokenRes.status);
});
