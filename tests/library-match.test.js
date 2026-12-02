import test from 'node:test';
import assert from 'node:assert/strict';

import { matchWordList, normalizeEnglish, rowsFromEnglishPaste } from '../src/library-match.js';

test('normalization ignores only outer whitespace and letter case', () => {
  assert.equal(normalizeEnglish('  Ice Cream  '), 'ice cream');
  assert.notEqual(normalizeEnglish('an apple'), normalizeEnglish('apple'));
  assert.notEqual(normalizeEnglish('apples'), normalizeEnglish('apple'));
});

test('pasted word list preserves phrase, order and duplicate lines', () => {
  assert.deepEqual(rowsFromEnglishPaste('duck\ndog\nan apple\nice cream\nduck\n'), [
    { sourceIndex: 1, english: 'duck' },
    { sourceIndex: 2, english: 'dog' },
    { sourceIndex: 3, english: 'an apple' },
    { sourceIndex: 4, english: 'ice cream' },
    { sourceIndex: 5, english: 'duck' },
  ]);
});

test('one matching library record fills IPA, meaning and permanent image URL', () => {
  const [row] = matchWordList([{ sourceIndex: 1, english: ' Duck ' }], [{
    id: 'duck-bird', english: 'duck', ipa: '/dʌk/', vietnamese: 'con vịt', imageUrl: 'https://images.example/duck.png',
  }]);
  assert.equal(row.status, 'ready');
  assert.equal(row.ipa, '/dʌk/');
  assert.equal(row.vietnamese, 'con vịt');
  assert.equal(row.imageUrl, 'https://images.example/duck.png');
});

test('multiple meanings need a choice and missing image never silently substitutes another image', () => {
  const rows = matchWordList([
    { sourceIndex: 1, english: 'bat' },
    { sourceIndex: 2, english: 'dog' },
  ], [
    { id: 'bat-animal', english: 'bat', vietnamese: 'con dơi', imageUrl: 'https://images.example/bat.png' },
    { id: 'bat-sport', english: 'bat', vietnamese: 'cây gậy', imageUrl: 'https://images.example/bat-sport.png' },
    { id: 'dog-no-image', english: 'dog', ipa: '/dɒɡ/', vietnamese: 'con chó', imageUrl: '' },
  ]);
  assert.equal(rows[0].status, 'choose');
  assert.equal(rows[0].choices.length, 2);
  assert.equal(rows[1].status, 'missing-image');
  assert.equal(rows[1].imageUrl, '');
});
