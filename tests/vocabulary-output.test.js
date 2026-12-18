import test from 'node:test';
import assert from 'node:assert/strict';

import { readyRowsToWaygroundQuestions, readyRowsToBlooketQuestions } from '../src/vocabulary-output.js';
import { toBlooketCsv } from '../src/exporters.js';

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

test('readyRowsToBlooketQuestions builds 4-choice MC CSV from 4+ distinct Vietnamese meanings and rejects <4 or unresolved rows', () => {
  const rows = [
    { english: 'apple', vietnamese: 'quả táo', imageUrl: 'https://images.example/apple.png', status: 'ready' },
    { english: 'banana', vietnamese: 'quả chuối', imageUrl: 'https://images.example/banana.png', status: 'ready' },
    { english: 'cat', vietnamese: 'con mèo', imageUrl: 'https://images.example/cat.png', status: 'ready' },
    { english: 'dog', vietnamese: 'con chó', imageUrl: 'https://images.example/dog.png', status: 'ready' },
  ];
  const mc = readyRowsToBlooketQuestions(rows);
  assert.equal(mc.length, 4);
  mc.forEach((q) => {
    assert.equal(q.type, 'mc');
    assert.equal(q.wrongAnswers.length, 3);
    assert.ok(!q.wrongAnswers.includes(q.correctAnswer));
  });
  const csv = toBlooketCsv(mc);
  assert.match(csv, /^"Question #","Question Text","Answer 1","Answer 2","Answer 3","Answer 4","Time Limit \(sec\)","Correct Answer\(s\)"/);
  assert.match(csv, /What is the Vietnamese meaning of “apple”\?/);

  assert.throws(() => readyRowsToBlooketQuestions(rows.slice(0, 3)), /4 từ có nghĩa tiếng Việt khác nhau/i);
  assert.throws(() => readyRowsToBlooketQuestions([
    ...rows,
    { english: 'bird', vietnamese: '', imageUrl: '', status: 'missing-meaning' },
  ]), /không tự bỏ dòng/i);
});

