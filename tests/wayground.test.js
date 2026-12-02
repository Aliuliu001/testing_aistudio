import test from 'node:test';
import assert from 'node:assert/strict';

import { toWaygroundRows } from '../src/wayground.js';
import { createQuestion } from '../src/model.js';

const header = ['Question Text', 'Question Type', 'Option 1', 'Option 2', 'Option 3', 'Option 4', 'Option 5', 'Correct Answer', 'Time in seconds', 'Image Link', 'Answer explanation'];

test('Wayground MC retains A:K positions, blank option 5, and correct answer index 1', () => {
  const row = createQuestion({
    type: 'mc', question: 'How are you?', correctAnswer: 'Fine',
    wrongAnswers: ['Eight', 'Hungry', 'Blue'], seconds: 30,
    imageUrl: 'https://images.example/24.png', explanation: 'Greeting response.',
  });
  const [actualHeader, actual] = toWaygroundRows([row]);

  assert.deepEqual(actualHeader, header);
  assert.deepEqual(actual, ['How are you?', 'Multiple Choice', 'Fine', 'Eight', 'Hungry', 'Blue', '', 1, 30, 'https://images.example/24.png', 'Greeting response.']);
});

test('Wayground FITB has accepted answers first and blank correct-answer index', () => {
  const row = createQuestion({
    type: 'fitb', question: 'Yesterday I _____ home.', correctAnswer: 'went',
    acceptedAlternatives: ['go'], seconds: 20, imageUrl: 'https://images.example/25.png',
  });
  const [, actual] = toWaygroundRows([row]);

  assert.deepEqual(actual, ['Yesterday I _____ home.', 'Fill-in-the-Blank', 'went', 'go', '', '', '', '', 20, 'https://images.example/25.png', '']);
});

test('Wayground blocks invalid MC rows rather than shifting columns or exporting incomplete answers', () => {
  const row = createQuestion({ type: 'mc', question: 'Q', correctAnswer: 'A', wrongAnswers: ['B'] });
  assert.throws(() => toWaygroundRows([row]), /3 đáp án sai/);
});
