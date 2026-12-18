import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseNumericImageKey,
  sortFilesNaturally,
  buildImageMatchPreview,
} from '../src/image-match.js';
import {
  mergeLibraryRecords,
  attachRemoteImage,
  findTrackedUrlUses,
  createBackup,
  restoreBackupMerge,
} from '../src/library-store.js';

test('natural numeric sorting orders 1, 2, 3...10 numerically instead of lexicographically', () => {
  const files = ['Page 10.png', 'Page 2.png', 'Page 1.png', 'Page 3.png', 'Page 11.png'];
  assert.deepEqual(sortFilesNaturally(files), ['Page 1.png', 'Page 2.png', 'Page 3.png', 'Page 10.png', 'Page 11.png']);
  assert.equal(parseNumericImageKey('01.jpg'), '1');
  assert.equal(parseNumericImageKey('canva/Page 12.webp'), '12');
  assert.equal(parseNumericImageKey('evil.svg'), '');
  assert.equal(parseNumericImageKey('index.html'), '');
});

test('vocabulary matching preserves apple vs an apple, case, punctuation and distinct meanings', () => {
  const merged = mergeLibraryRecords([], [
    { english: 'apple', vietnamese: 'quả táo', imageId: '1' },
    { english: 'an apple', vietnamese: 'một quả táo', imageId: '2' },
    { english: 'Apple!', vietnamese: 'Táo (cảm thán)', imageId: '3' },
    { english: 'bank', vietnamese: 'ngân hàng', imageId: '4' },
    { english: 'bank', vietnamese: 'bờ sông', imageId: '5' },
  ], (() => { let n = 0; return () => `w-${++n}`; })());

  assert.equal(merged.library.length, 5);
  assert.deepEqual(merged.library.map((r) => r.english), ['apple', 'an apple', 'Apple!', 'bank', 'bank']);

  // Attaching identical uploaded image URL/hash to two distinct entries does not merge them
  const sameUpload = {
    imageId: 'img-shared',
    objectKey: 'images/w-1/abc123.webp',
    publicUrl: 'https://pub-demo.r2.dev/images/w-1/abc123.webp',
    originalName: '1.png',
    mimeType: 'image/webp',
    bytes: 1234,
    contentHash: 'a'.repeat(64),
  };
  let next = attachRemoteImage(merged.library, 'w-1', sameUpload);
  next = attachRemoteImage(next, 'w-2', sameUpload);
  assert.equal(next.length, 5);
  assert.equal(next[0].english, 'apple');
  assert.equal(next[1].english, 'an apple');
  assert.equal(next[0].imageUrl, sameUpload.publicUrl);
  assert.equal(next[1].imageUrl, sameUpload.publicUrl);
});

test('attachRemoteImage rejects local blob or data URLs and preserves unrelated fields', () => {
  const lib = [{ id: 'w-1', english: 'An Apple', vietnamese: 'một quả táo', ipa: '/æn ˈæp.əl/', imageId: '1', imageUrl: '' }];
  assert.throws(() => attachRemoteImage(lib, 'w-1', { publicUrl: 'blob:https://example.com/123' }));
  assert.throws(() => attachRemoteImage(lib, 'w-1', { publicUrl: 'data:image/png;base64,AA==' }));

  const updated = attachRemoteImage(lib, 'w-1', {
    imageId: 'w-1',
    objectKey: 'images/w-1/hash.webp',
    publicUrl: 'https://pub-demo.r2.dev/images/w-1/hash.webp',
    originalName: '1.png',
    mimeType: 'image/webp',
    bytes: 4096,
    contentHash: 'b'.repeat(64),
  });
  assert.equal(updated[0].english, 'An Apple');
  assert.equal(updated[0].vietnamese, 'một quả táo');
  assert.equal(updated[0].ipa, '/æn ˈæp.əl/');
  assert.equal(updated[0].imageMeta.objectKey, 'images/w-1/hash.webp');

  const backup = createBackup(updated, [], { hostingSettings: { workerUrl: 'https://upload.example.workers.dev' } });
  assert.equal(backup.backupScope, 'metadata-and-urls-only');
  const restored = restoreBackupMerge([], backup);
  assert.equal(restored.library[0].imageMeta.contentHash, 'b'.repeat(64));
  assert.equal(restored.hostingSettings.workerUrl, 'https://upload.example.workers.dev');
});

test('preview matching never guesses on mismatched counts, missing indexes, or duplicate numbers', () => {
  const rowsNoIds = [
    { id: 'w-1', english: 'apple', vietnamese: 'quả táo', imageId: '', imageUrl: '' },
    { id: 'w-2', english: 'an apple', vietnamese: 'một quả táo', imageId: '', imageUrl: '' },
    { id: 'w-3', english: 'cat', vietnamese: 'con mèo', imageId: '', imageUrl: '' },
  ];

  // Mismatched count (2 images for 3 words) -> blocked, nothing auto-selected
  const mismatch = buildImageMatchPreview(rowsNoIds, ['1.png', '2.png']);
  assert.equal(mismatch.hasMismatch, true);
  assert.equal(mismatch.mode, 'sequence-blocked');
  assert.equal(mismatch.items.every((item) => !item.selected && !item.canUpload), true);

  // Exact 1..3 sequence -> aligned in numeric order
  const exact = buildImageMatchPreview(rowsNoIds, ['Page 3.png', 'Page 1.png', 'Page 2.png']);
  assert.equal(exact.hasMismatch, false);
  assert.deepEqual(exact.items.map((i) => [i.numericKey, i.english]), [
    ['1', 'apple'],
    ['2', 'an apple'],
    ['3', 'cat'],
  ]);

  // Explicit ID_Anh with missing index, duplicate number, and invalid file
  const rowsWithIds = [
    { id: 'w-1', english: 'apple', vietnamese: 'quả táo', imageId: '1', imageUrl: '' },
    { id: 'w-2', english: 'book', vietnamese: 'quyển sách', imageId: '2', imageUrl: '' },
    { id: 'w-3', english: 'cat', vietnamese: 'con mèo', imageId: '10', imageUrl: '' },
  ];
  const explicit = buildImageMatchPreview(rowsWithIds, ['10.png', '1.png', 'Page 1.jpg', '99.png', 'bad.svg', '__MACOSX/._1.png']);
  assert.equal(explicit.hasMismatch, true);
  assert.deepEqual(explicit.duplicateNumbers, ['1']);
  assert.deepEqual(explicit.missingRows.map((r) => r.imageId), ['1', '2']);
  assert.equal(explicit.invalidFiles.length, 1);
  const item10 = explicit.items.find((i) => i.numericKey === '10');
  assert.equal(item10.english, 'cat');
  assert.equal(item10.canUpload, true);
  const dupItems = explicit.items.filter((i) => i.numericKey === '1');
  assert.equal(dupItems.every((i) => i.status === 'duplicate' && !i.canUpload), true);
});

test('findTrackedUrlUses detects locally tracked session rows before replacing an image URL', () => {
  const record = { id: 'w-1', english: 'apple', imageUrl: 'https://pub-demo.r2.dev/old.webp' };
  const session = [
    { sourceIndex: 1, english: 'apple', vietnamese: 'quả táo', selectedId: 'w-1', imageUrl: 'https://pub-demo.r2.dev/old.webp' },
    { sourceIndex: 2, english: 'dog', vietnamese: 'con chó', selectedId: 'w-2', imageUrl: 'https://pub-demo.r2.dev/dog.webp' },
  ];
  const affected = findTrackedUrlUses(record, session);
  assert.equal(affected.length, 1);
  assert.equal(affected[0].english, 'apple');
});
