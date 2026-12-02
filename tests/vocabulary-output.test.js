import test from 'node:test';
import assert from 'node:assert/strict';

import { readyRowsToWaygroundQuestions } from '../src/vocabulary-output.js';

test('ready vocabulary rows become Wayground fill-in-the-blank questions with image URL', () => {
  assert.deepEqual(readyRowsToWaygroundQuestions([{
    english: 'duck', ipa: '/dʌk/', vietnamese: 'con vịt', imageUrl: 'https://images.example/duck.png', status: 'ready',
  }]), [{
    type: 'fitb', question: 'What is the Vietnamese meaning of “duck”?', correctAnswer: 'con vịt',
    acceptedAlternatives: [], seconds: 20, imageUrl: 'https://images.example/duck.png', explanation: 'IPA: /dʌk/',
  }]);
});

test('unresolved vocabulary rows are excluded only when the caller explicitly requests ready output', () => {
  const rows = [
    { english: 'duck', ipa: '', vietnamese: 'con vịt', imageUrl: 'https://images.example/duck.png', status: 'ready' },
    { english: 'dog', ipa: '', vietnamese: '', imageUrl: '', status: 'missing-word' },
  ];
  assert.equal(readyRowsToWaygroundQuestions(rows).length, 1);
});
