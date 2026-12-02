import test from 'node:test';
import assert from 'node:assert/strict';

import {
  blankDraftRow, normalizeDraftRows, parseDraftPaste, mergeLibraryRecords, deleteLibraryRecords,
  undoDelete, createBackup, parseBackup,
} from '../src/library-store.js';
import { createCanvaBatch } from '../src/canva-zip.js';
import { matchWordList, chooseMatch } from '../src/library-match.js';

test('import draft retains editable five-column rows and valid rows do not merge until confirmed', () => {
  const rows = normalizeDraftRows([
    { stt: '7', english: ' duck ', ipa: '/dʌk/', vietnamese: ' con vịt ', imageUrl: 'https://img.example/duck.png' },
    blankDraftRow(),
  ]);
  assert.deepEqual(rows, [{ stt: '7', english: 'duck', vietnamese: 'con vịt', imageId: '', ipa: '/dʌk/', imageUrl: 'https://img.example/duck.png' }]);
  const original = [{ id: 'old', english: 'dog', ipa: '', vietnamese: 'con chó', imageUrl: '' }];
  assert.deepEqual(original, [{ id: 'old', english: 'dog', ipa: '', vietnamese: 'con chó', imageUrl: '' }]);
});

test('headerless pasted English rows remain importable as English rather than being discarded', () => {
  assert.deepEqual(parseDraftPaste('duck\ndog').map((row) => row.english), ['duck', 'dog']);
});

test('merge returns actual ordered latest IDs for both additions and updates', () => {
  const merged = mergeLibraryRecords(
    [{ id: 'duck', english: 'duck', ipa: '', vietnamese: 'con vịt', imageUrl: '' }, { id: 'cat', english: 'cat', ipa: '', vietnamese: 'con mèo', imageUrl: '' }],
    [{ english: 'dog', vietnamese: 'con chó' }, { english: 'duck', vietnamese: 'con vịt', imageUrl: 'https://img.example/d.png' }, { english: 'dog', vietnamese: 'con chó', ipa: '/dɒɡ/' }],
    (() => { let n = 0; return () => `new-${++n}`; })(),
  );
  assert.deepEqual(merged.latestImportIds, ['new-1', 'duck']);
  assert.equal(merged.library.find((row) => row.id === 'duck').imageUrl, 'https://img.example/d.png');
});

test('bulk delete uses frozen selected IDs and undo restores exact original locations', () => {
  const records = ['a', 'b', 'c', 'd'].map((id) => ({ id, english: id, ipa: '', vietnamese: id, imageUrl: '' }));
  const deleted = deleteLibraryRecords(records, ['b', 'd']);
  assert.deepEqual(deleted.library.map((row) => row.id), ['a', 'c']);
  assert.deepEqual(deleted.undo.records.map(({ record, index }) => [record.id, index]), [['b', 1], ['d', 3]]);
  assert.deepEqual(undoDelete(deleted.library, deleted.undo).map((row) => row.id), ['a', 'b', 'c', 'd']);
});

test('backup preserves latest IDs, draft, manifest and accepts legacy array backups', () => {
  const backup = createBackup([{ id: 'a', english: 'a' }], [{ english: 'output' }], { latestImportIds: ['a'], draft: [{ stt: '1', english: 'a', ipa: '', vietnamese: '', imageUrl: '' }], manifest: { batchId: 'B', items: [] } });
  assert.deepEqual(backup.latestImportIds, ['a']);
  assert.equal(backup.draft[0].english, 'a');
  assert.equal(backup.manifest.batchId, 'B');
  assert.deepEqual(parseBackup([{ id: 'old', english: 'old' }]).library, [{ id: 'old', english: 'old' }]);
});

test('Canva batches freeze requested source IDs and order rather than only missing library rows', () => {
  const library = [{ id: 'a', english: 'a', vietnamese: 'A', imageUrl: 'https://x/a.png' }, { id: 'b', english: 'b', vietnamese: 'B', imageUrl: '' }, { id: 'c', english: 'c', vietnamese: 'C', imageUrl: '' }];
  const batch = createCanvaBatch('B', library, ['c', 'a']);
  assert.deepEqual(batch.items.map((item) => item.id), ['c', 'a']);
  assert.deepEqual(batch.sourceIds, ['c', 'a']);
});

test('ready requires a meaning and syntactically valid http image URL while IPA remains optional', () => {
  const entries = [
    { id: 'meaning', english: 'meaning', ipa: '', vietnamese: '', imageUrl: 'https://img.example/a.png' },
    { id: 'url', english: 'url', ipa: '', vietnamese: 'nghĩa', imageUrl: 'not-a-url' },
    { id: 'ready', english: 'ready', ipa: '', vietnamese: 'đủ', imageUrl: 'https://img.example/r.png' },
  ];
  const rows = matchWordList(entries.map((entry, index) => ({ sourceIndex: index + 1, english: entry.english })), entries);
  assert.deepEqual(rows.map((row) => row.status), ['missing-meaning', 'missing-image', 'ready']);
  assert.equal(rows[2].ipa, '');
  assert.equal(chooseMatch({ choices: [entries[1]] }, 'url').status, 'missing-image');
});
