import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createCanvaBatch,
  previewCanvaZip,
  buildRenamedZipEntries,
  parseCanvaPageNumber,
} from '../src/canva-zip.js';

test('Canva manifest assigns independent page numbers to only missing-image rows', () => {
  const batch = createCanvaBatch('BATCH-A', [
    { id: 'duck', english: 'duck', vietnamese: 'con vịt', imageUrl: 'https://img/duck.png' },
    { id: 'dog', english: 'dog', vietnamese: 'con chó', imageUrl: '' },
    { id: 'bat', english: 'bat', vietnamese: 'con dơi', imageUrl: '' },
  ]);
  assert.deepEqual(batch.items.map(({ page, id }) => ({ page, id })), [{ page: 1, id: 'dog' }, { page: 2, id: 'bat' }]);
});

test('ZIP preview maps page filenames numerically and rejects missing, extra, duplicate or unreadable pages', () => {
  const batch = { batchId: 'BATCH-A', items: [{ page: 1, id: 'dog', english: 'dog', vietnamese: 'con chó' }, { page: 2, id: 'bat', english: 'bat', vietnamese: 'con dơi' }, { page: 10, id: 'apple', english: 'apple', vietnamese: 'quả táo' }] };
  const preview = previewCanvaZip(batch, ['10.png', '2.png', '1.png']);
  assert.deepEqual(preview.mapped.map((row) => row.file), ['1.png', '2.png', '10.png']);
  assert.deepEqual(preview.errors, []);
  const bad = previewCanvaZip(batch, ['1.png', '1.jpg', 'unexpected.png']);
  assert.match(bad.errors.join(' '), /trùng số trang/);
  assert.match(bad.errors.join(' '), /thiếu trang/);
  assert.match(bad.errors.join(' '), /không đọc được/);
  assert.equal(parseCanvaPageNumber('Page 12.png'), 12);
});

test('renamed ZIP entries use a collision-safe readable name and retain original source mapping', () => {
  const entries = buildRenamedZipEntries([
    { page: 1, id: 'bat-animal', english: 'bat', vietnamese: 'con dơi', file: '1.png' },
    { page: 2, id: 'bat-sport', english: 'bat', vietnamese: 'cây gậy', file: '2.png' },
  ]);
  assert.deepEqual(entries.map((entry) => entry.target), ['bat--con-doi--bat-animal.png', 'bat--cay-gay--bat-sport.png']);
  assert.ok(entries.every((entry) => entry.target.includes(entry.id)), 'stable record ID prevents same-English collisions');
  assert.deepEqual(entries.map((entry) => entry.source), ['1.png', '2.png']);
});
