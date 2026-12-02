import test from 'node:test';
import assert from 'node:assert/strict';

import { createQuestion } from '../src/model.js';
import { validateQuestion } from '../src/validation.js';

test('MC export is blocked unless it has exactly three non-empty wrong answers', () => {
  const row = createQuestion({
    type: 'mc',
    question: 'How are you?',
    correctAnswer: 'Fine',
    wrongAnswers: ['Eight', 'Hungry'],
  });

  assert.deepEqual(validateQuestion(row), [
    'Trắc nghiệm cần đúng 3 đáp án sai (tổng 4 đáp án).',
  ]);
});

test('FITB validates the question and primary accepted answer', () => {
  const row = createQuestion({ type: 'fitb', question: '', correctAnswer: '' });

  assert.deepEqual(validateQuestion(row), [
    'Cần nhập câu hỏi.',
    'Cần nhập đáp án đúng.',
  ]);
});

test('valid question has no export warnings', () => {
  const row = createQuestion({
    type: 'mc',
    question: 'How are you?',
    correctAnswer: 'Fine',
    wrongAnswers: ['Eight', 'Hungry', 'Blue'],
  });

  assert.deepEqual(validateQuestion(row), []);
});
