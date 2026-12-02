import test from 'node:test';
import assert from 'node:assert/strict';

import { parseQuestionPaste } from '../src/paste-import.js';

test('imports headerless tab-separated MC rows with correct answer and three wrong answers', () => {
  const rows = parseQuestionPaste(
    "mc\tHow are you?\tI'm fine\tI'm 8\tI can eat\tI like apples\n",
  );

  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, 'mc');
  assert.equal(rows[0].question, 'How are you?');
  assert.deepEqual(rows[0].wrongAnswers, ["I'm 8", 'I can eat', 'I like apples']);
});

test('imports FITB alternatives without treating them as wrong answers', () => {
  const rows = parseQuestionPaste('fitb\tYesterday, I _____ to school.\twent\tI went\n');

  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].acceptedAlternatives, ['I went']);
  assert.deepEqual(rows[0].wrongAnswers, []);
});

test('skips a recognized header row and blank rows', () => {
  const rows = parseQuestionPaste('Type\tQuestion\tCorrect answer\n\nfitb\tSpell apple.\tapple\n');

  assert.equal(rows.length, 1);
  assert.equal(rows[0].question, 'Spell apple.');
});
