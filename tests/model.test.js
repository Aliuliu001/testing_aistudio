import test from 'node:test';
import assert from 'node:assert/strict';

import { createQuestion } from '../src/model.js';

test('MC question retains answer text and puts the correct answer first', () => {
  const row = createQuestion({
    type: 'mc',
    question: 'How are you?',
    correctAnswer: "I'm fine, thank you",
    wrongAnswers: ["I'm 8.", 'I can eat.', 'I like apples.'],
  });

  assert.equal(row.type, 'mc');
  assert.equal(row.correctAnswer, "I'm fine, thank you");
  assert.deepEqual(row.wrongAnswers, ["I'm 8.", 'I can eat.', 'I like apples.']);
  assert.deepEqual(row.answersForMultipleChoice(), [
    "I'm fine, thank you",
    "I'm 8.",
    'I can eat.',
    'I like apples.',
  ]);
});

test('FITB keeps accepted alternatives separate from wrong answers', () => {
  const row = createQuestion({
    type: 'fitb',
    question: 'Yesterday, I _____ to school.',
    correctAnswer: 'went',
    acceptedAlternatives: ['I went'],
  });

  assert.equal(row.type, 'fitb');
  assert.deepEqual(row.acceptedAlternatives, ['I went']);
  assert.deepEqual(row.wrongAnswers, []);
});

test('question rows receive a stable non-empty id when one is not supplied', () => {
  const row = createQuestion({
    type: 'fitb',
    question: 'Spell apple.',
    correctAnswer: 'apple',
  });

  assert.match(row.id, /^q_[a-z0-9]+$/);
});
