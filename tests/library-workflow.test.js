import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeHeader,
  rowsFromImportedObjects,
  mergeLibraryRecords,
  createBackup,
  previewBackupMerge,
  restoreBackupMerge,
  deleteLibraryRecord,
  deleteLibraryRecords,
  undoDelete,
  selectionState,
  toggleScopeSelection,
} from '../src/library-store.js';

test('library import accepts Vietnamese and common English header aliases including STT', () => {
  const rows = rowsFromImportedObjects([{
    ' STT ': 7,
    'Từ tiếng Anh': 'Duck',
    'Phiên âm': '/dʌk/',
    'Nghĩa tiếng Việt': 'con vịt',
    'Link ảnh': 'https://img.example/duck.png',
  }]);
  assert.equal(normalizeHeader('Số thứ tự'), 'stt');
  assert.deepEqual(rows, [{ stt: '7', english: 'Duck', vietnamese: 'con vịt', imageId: '', ipa: '/dʌk/', imageUrl: 'https://img.example/duck.png' }]);
});

test('merge preserves existing nonblank fields when an imported draft leaves them blank', () => {
  const original = [{ id: 'duck-1', english: 'duck', ipa: '/dʌk/', vietnamese: 'con vịt', imageUrl: 'https://img.example/duck.png' }];
  const { library, added, updated } = mergeLibraryRecords(original, [{ id: '', english: 'duck', ipa: '', vietnamese: 'con vịt', imageUrl: '' }]);
  assert.equal(added, 0);
  assert.equal(updated, 1);
  assert.deepEqual(library, [{ ...original[0], imageId: '' }]);
});

test('backup preview reports additions and updates without mutating the live library, then restore merges', () => {
  const current = [{ id: 'duck-1', english: 'duck', ipa: '', vietnamese: 'con vịt', imageUrl: '' }];
  const backup = createBackup([{ id: 'duck-1', english: 'duck', ipa: '/dʌk/', vietnamese: 'con vịt', imageUrl: 'https://img.example/duck.png' }, { id: 'dog-1', english: 'dog', ipa: '', vietnamese: 'con chó', imageUrl: '' }], []);
  const preview = previewBackupMerge(current, backup);
  assert.equal(preview.added, 1);
  assert.equal(preview.updated, 1);
  assert.deepEqual(current, [{ id: 'duck-1', english: 'duck', ipa: '', vietnamese: 'con vịt', imageUrl: '' }]);
  const restored = restoreBackupMerge(current, backup);
  assert.equal(restored.library.length, 2);
  assert.equal(restored.library[0].imageUrl, 'https://img.example/duck.png');
});

test('delete produces a persisted undo payload that restores the exact record', () => {
  const records = [{ id: 'duck-1', english: 'duck', ipa: '', vietnamese: 'con vịt', imageUrl: '' }, { id: 'dog-1', english: 'dog', ipa: '', vietnamese: 'con chó', imageUrl: '' }];
  const deleted = deleteLibraryRecord(records, 'duck-1');
  assert.deepEqual(deleted.library.map((row) => row.id), ['dog-1']);
  assert.equal(deleted.undo.record.english, 'duck');
  assert.deepEqual(undoDelete(deleted.library, deleted.undo).map((row) => row.id), ['duck-1', 'dog-1']);
});

test('header selection chooses or clears only the filtered scope and exposes partial state', () => {
  const selected = new Set(['hidden']);
  const scope = ['a', 'b'];
  assert.equal(selectionState(selected, scope), 'none');
  const all = toggleScopeSelection(selected, scope);
  assert.deepEqual([...all].sort(), ['a', 'b', 'hidden']);
  assert.equal(selectionState(all, scope), 'all');
  const partial = new Set(['a', 'hidden']);
  assert.equal(selectionState(partial, scope), 'partial');
  assert.deepEqual([...toggleScopeSelection(partial, scope)].sort(), ['a', 'b', 'hidden']);
  assert.deepEqual([...toggleScopeSelection(all, scope)], ['hidden']);
});

test('range deletion freezes checked IDs and undo restores their original positions', () => {
  const library = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, english: id }));
  const result = deleteLibraryRecords(library, ['b', 'd']);
  assert.deepEqual(result.library.map((row) => row.id), ['a', 'c', 'e']);
  assert.deepEqual(undoDelete(result.library, result.undo).map((row) => row.id), ['a', 'b', 'c', 'd', 'e']);
});
