import test from 'node:test';
import assert from 'node:assert/strict';
import XLSX from 'xlsx';
import { rowsFromImportedObjects, mergeLibraryRecords, createBackup, parseBackup } from '../src/library-store.js';
import { makeInputTemplate } from '../src/input-template.js';
import { matchZipImages } from '../src/image-match.js';

test('real four-column Vietnamese headers preserve Viet and ID_Anh through merge and backup', () => {
  const source = Array.from({ length: 39 }, (_, index) => ({ STT: index + 1, English: `word-${index + 1}`, Viet: `nghĩa ${index + 1}`, ID_Anh: index + 1 }));
  const draft = rowsFromImportedObjects(source);
  assert.equal(draft.length, 39);
  assert.deepEqual(draft[0], { stt: '1', english: 'word-1', vietnamese: 'nghĩa 1', imageId: '1', ipa: '', imageUrl: '' });
  const merged = mergeLibraryRecords([], draft, (() => { let i = 0; return () => `id-${++i}`; })());
  assert.equal(merged.library[38].imageId, '39');
  const recovered = parseBackup(createBackup(merged.library, []));
  assert.equal(recovered.library[0].vietnamese, 'nghĩa 1');
  assert.equal(recovered.library[38].imageId, '39');
});

test('Excel template round-trips through the real importer and guidance is separate', () => {
  const workbook = makeInputTemplate(XLSX);
  assert.deepEqual(workbook.SheetNames, ['Nhap_tu_vung', 'Huong_dan']);
  const imported = rowsFromImportedObjects(XLSX.utils.sheet_to_json(workbook.Sheets.Nhap_tu_vung, { defval: '' }));
  assert.equal(imported.length, 3);
  assert.deepEqual(imported.map((row) => row.imageId), ['1', '2', '3']);
  assert.equal(imported[0].vietnamese, 'quả táo');
});

test('ZIP images match explicit ID_Anh, not row position, and expose missing/extra/duplicates', () => {
  const rows = [{ id: 'apple', imageId: '1' }, { id: 'cat', imageId: '3' }, { id: 'book', imageId: '2' }];
  const result = matchZipImages(rows, ['3.jpg', '1.jpg', '2.jpg']);
  assert.deepEqual(result.mapped.map((item) => [item.recordId, item.file]), [['apple', '1.jpg'], ['cat', '3.jpg'], ['book', '2.jpg']]);
  assert.equal(result.missing.length, 0);
  const flawed = matchZipImages(rows, ['1.jpg', '1.png', '5.webp', 'readme.txt']);
  assert.deepEqual(flawed.missing.sort(), ['2', '3']);
  assert.deepEqual(flawed.duplicateIds, ['1']);
  assert.deepEqual(flawed.unmatched, ['5']);
  assert.deepEqual(flawed.invalid, ['readme.txt']);
});
