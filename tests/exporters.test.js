import test from 'node:test';
import assert from 'node:assert/strict';

import { createQuestion } from '../src/model.js';
import { toBlooketCsv, toGimkitCsv, toWordwallText } from '../src/exporters.js';

const mc = createQuestion({
  type: 'mc',
  question: 'How are you?',
  correctAnswer: "I'm fine, thank you",
  wrongAnswers: ["I'm 8.", 'I can eat', 'I like apples.'],
  seconds: 20,
});
const fitb = createQuestion({
  type: 'fitb',
  question: 'Yesterday, I _____ to school.',
  correctAnswer: 'went',
  acceptedAlternatives: ['I went'],
});

test('Blooket CSV preserves Vietnamese text, puts correct answer first and index 1', () => {
  const vietnamese = createQuestion({
    type: 'mc', question: 'Quả táo tiếng Anh là gì?', correctAnswer: 'apple',
    wrongAnswers: ['orange', 'banana', 'grape'], seconds: 30,
  });
  const output = toBlooketCsv([vietnamese]);

  assert.match(output, /Quả táo tiếng Anh là gì\?/);
  assert.match(output, /"apple","orange","banana","grape","30","1"/);
});

test('Gimkit CSV has question, correct answer then three wrong answers', () => {
  const output = toGimkitCsv([mc]);
  assert.equal(output.split('\r\n')[1], '"How are you?","I\'m fine, thank you","I\'m 8.","I can eat","I like apples."');
});

test('Wordwall MC text marks only the correct answer with AA', () => {
  assert.equal(toWordwallText([mc]), "1. How are you?\r\nAA. I'm fine, thank you  B. I'm 8.  C. I can eat  D. I like apples.");
});

test('Wordwall FITB text does not invent distractors', () => {
  assert.equal(toWordwallText([fitb]), '1. Yesterday, I _____ to school.\r\nAnswer: went');
});

test('MC-only exports reject FITB rows instead of inventing answers', () => {
  assert.throws(() => toBlooketCsv([fitb]), /điền khuyết/i);
  assert.throws(() => toGimkitCsv([fitb]), /điền khuyết/i);
});
