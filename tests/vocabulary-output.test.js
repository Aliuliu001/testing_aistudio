import test from 'node:test';
import assert from 'node:assert/strict';

import {
  readyRowsToWaygroundQuestions,
  readyRowsToWaygroundMultipleChoiceQuestions,
  readyRowsToBlooketQuestions,
  buildMultipleChoicePreview,
  buildBlooketImageHelperRows,
} from '../src/vocabulary-output.js';
import { areWordsConflicting, selectDistractorsForBatch } from '../src/distractor-engine.js';
import { toWaygroundRows } from '../src/wayground.js';
import { toBlooketCsv } from '../src/exporters.js';

test('Wayground FITB defaults to verbatim Viet as Question Text and English as Option 1 without template wording', () => {
  const fitb = readyRowsToWaygroundQuestions([
    { english: 'spaghetti', ipa: '/spəˈɡeti/', vietnamese: 'Mì Ý', imageUrl: 'https://images.example/spaghetti.png', status: 'ready' },
    { english: 'activity', ipa: '/ækˈtɪvəti/', vietnamese: 'hoạt động', imageUrl: 'https://images.example/activity.png', status: 'ready' },
  ]);

  assert.deepEqual(fitb, [
    {
      type: 'fitb',
      question: 'Mì Ý',
      correctAnswer: 'spaghetti',
      acceptedAlternatives: [],
      seconds: 20,
      imageUrl: 'https://images.example/spaghetti.png',
      explanation: 'IPA: /spəˈɡeti/',
    },
    {
      type: 'fitb',
      question: 'hoạt động',
      correctAnswer: 'activity',
      acceptedAlternatives: [],
      seconds: 20,
      imageUrl: 'https://images.example/activity.png',
      explanation: 'IPA: /ækˈtɪvəti/',
    },
  ]);

  const [, row1] = toWaygroundRows(fitb);
  assert.equal(row1[0], 'Mì Ý');
  assert.equal(row1[1], 'Fill-in-the-Blank');
  assert.equal(row1[2], 'spaghetti');
  assert.equal(row1[8], 20);
  assert.equal(row1[9], 'https://images.example/spaghetti.png');
});

test('Wayground FITB supports optional en-to-vi reverse direction with verbatim English question', () => {
  const fitb = readyRowsToWaygroundQuestions([
    { english: 'duck', ipa: '/dʌk/', vietnamese: 'con vịt', imageUrl: 'https://images.example/duck.png', status: 'ready' },
  ], { direction: 'en-to-vi', seconds: 30 });

  assert.deepEqual(fitb, [{
    type: 'fitb',
    question: 'duck',
    correctAnswer: 'con vịt',
    acceptedAlternatives: [],
    seconds: 30,
    imageUrl: 'https://images.example/duck.png',
    explanation: 'IPA: /dʌk/',
  }]);
});

test('unresolved vocabulary rows are excluded only when the caller explicitly requests ready output', () => {
  const rows = [
    { english: 'duck', ipa: '', vietnamese: 'con vịt', imageUrl: 'https://images.example/duck.png', status: 'ready' },
    { english: 'dog', ipa: '', vietnamese: '', imageUrl: '', status: 'missing-word' },
  ];
  assert.equal(readyRowsToWaygroundQuestions(rows).length, 1);
});

test('synonym blocker prevents asleep, sleep, go to bed, and go to sleep from appearing together', () => {
  const sleepCluster = [
    { english: 'sleep', vietnamese: 'ngủ', imageUrl: 'https://images.example/sleep.png', status: 'ready' },
    { english: 'asleep', vietnamese: 'đang ngủ', imageUrl: 'https://images.example/asleep.png', status: 'ready' },
    { english: 'go to bed', vietnamese: 'đi ngủ', imageUrl: 'https://images.example/bed.png', status: 'ready' },
    { english: 'go to sleep', vietnamese: 'đi ngủ', imageUrl: 'https://images.example/gosleep.png', status: 'ready' },
  ];
  const nonSynonyms = [
    { english: 'wake up', vietnamese: 'thức dậy', imageUrl: 'https://images.example/wake.png', status: 'ready' },
    { english: 'eat lunch', vietnamese: 'ăn trưa', imageUrl: 'https://images.example/lunch.png', status: 'ready' },
    { english: 'read', vietnamese: 'đọc sách', imageUrl: 'https://images.example/read.png', status: 'ready' },
    { english: 'swim', vietnamese: 'bơi lội', imageUrl: 'https://images.example/swim.png', status: 'ready' },
    { english: 'brush teeth', vietnamese: 'đánh răng', imageUrl: 'https://images.example/brush.png', status: 'ready' },
  ];

  // Pairwise check across every pair inside the sleep cluster
  for (let i = 0; i < sleepCluster.length; i += 1) {
    for (let j = i + 1; j < sleepCluster.length; j += 1) {
      assert.equal(areWordsConflicting(sleepCluster[i], sleepCluster[j]), true);
    }
  }

  // Unrelated words sharing Vietnamese classifier (quả táo vs quả chuối) must NOT conflict
  assert.equal(
    areWordsConflicting(
      { english: 'apple', vietnamese: 'quả táo' },
      { english: 'banana', vietnamese: 'quả chuối' },
    ),
    false,
  );

  const batch = [...sleepCluster, ...nonSynonyms];
  const sleepEnglishSet = new Set(sleepCluster.map((w) => w.english));

  const mcQuestions = readyRowsToWaygroundMultipleChoiceQuestions(batch);
  mcQuestions.forEach((q) => {
    const allChoices = [q.correctAnswer, ...q.wrongAnswers];
    assert.equal(new Set(allChoices.map((c) => c.toLowerCase())).size, 4);
    const sleepHits = allChoices.filter((c) => sleepEnglishSet.has(c));
    assert.ok(
      sleepHits.length <= 1,
      `Câu "${q.question}" không được chứa >=2 từ đồng nghĩa nhóm sleep, nhưng lại có: ${sleepHits.join(', ')}`,
    );
  });
});

test('Wayground MC puts Viet verbatim in Question Text, English in Option 1, blank Option 5, Correct Answer = 1, Time = 20', () => {
  const rows = [
    { english: 'spaghetti', ipa: '/spəˈɡeti/', vietnamese: 'Mì Ý', imageUrl: 'https://images.example/spaghetti.png', status: 'ready' },
    { english: 'sandwich', ipa: '', vietnamese: 'bánh mì kẹp', imageUrl: 'https://images.example/sandwich.png', status: 'ready' },
    { english: 'pancake', ipa: '', vietnamese: 'bánh kếp', imageUrl: 'https://images.example/pancake.png', status: 'ready' },
    { english: 'salad', ipa: '', vietnamese: 'rau trộn', imageUrl: 'https://images.example/salad.png', status: 'ready' },
  ];

  const mc = readyRowsToWaygroundMultipleChoiceQuestions(rows);
  const waygroundRows = toWaygroundRows(mc);
  assert.equal(waygroundRows.length, 5); // header + 4 questions
  const first = waygroundRows[1];
  assert.equal(first[0], 'Mì Ý'); // Question Text
  assert.equal(first[1], 'Multiple Choice'); // Question Type
  assert.equal(first[2], 'spaghetti'); // Option 1 (always correct)
  assert.equal(first[6], ''); // Option 5 blank
  assert.equal(first[7], 1); // Correct Answer = 1
  assert.equal(first[8], 20); // Time in seconds = 20
  assert.equal(first[9], 'https://images.example/spaghetti.png'); // Image Link
  assert.equal(first[10], 'IPA: /spəˈɡeti/');
});

test('Blooket CSV uses verbatim Viet Question Text, Answer 1 = English correct answer, Correct Answer(s) = 1, Time = 20', () => {
  const rows = [
    { english: 'apple', vietnamese: 'quả táo', imageUrl: '', status: 'missing-image' },
    { english: 'banana', vietnamese: 'quả chuối', imageUrl: '', status: 'missing-image' },
    { english: 'orange', vietnamese: 'quả cam', imageUrl: '', status: 'missing-image' },
    { english: 'grape', vietnamese: 'quả nho', imageUrl: '', status: 'missing-image' },
  ];

  const mc = readyRowsToBlooketQuestions(rows);
  assert.equal(mc.length, 4);
  mc.forEach((q) => {
    assert.equal(q.type, 'mc');
    assert.equal(q.wrongAnswers.length, 3);
    assert.ok(!q.wrongAnswers.includes(q.correctAnswer));
    assert.equal(q.seconds, 20);
  });

  const csv = toBlooketCsv(mc);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], '"Question #","Question Text","Answer 1","Answer 2","Answer 3","Answer 4","Time Limit (sec)","Correct Answer(s)"');
  assert.match(lines[1], /^"1","quả táo","apple",.*"20","1"$/);

  assert.throws(() => readyRowsToBlooketQuestions(rows.slice(0, 3)), /3 đáp án nhiễu không đồng nghĩa/i);
  assert.throws(() => readyRowsToBlooketQuestions([
    ...rows,
    { english: 'bird', vietnamese: '', imageUrl: '', status: 'missing-meaning' },
  ]), /không tự bỏ dòng/i);
});

test('small batch supplements distractors from local library without synonyms and honors manual overrides', () => {
  const smallBatch = [
    { selectedId: 'w1', english: 'sleep', vietnamese: 'ngủ', imageUrl: 'https://images.example/sleep.png', status: 'ready' },
    { selectedId: 'w2', english: 'asleep', vietnamese: 'đang ngủ', imageUrl: 'https://images.example/asleep.png', status: 'ready' },
  ];
  const library = [
    ...smallBatch,
    { id: 'w3', english: 'go to bed', vietnamese: 'đi ngủ', imageUrl: 'https://images.example/bed.png' }, // synonym — must be skipped!
    { id: 'w4', english: 'dance', vietnamese: 'nhảy múa', imageUrl: 'https://images.example/dance.png' },
    { id: 'w5', english: 'climb', vietnamese: 'leo trèo', imageUrl: 'https://images.example/climb.png' },
    { id: 'w6', english: 'write', vietnamese: 'viết', imageUrl: 'https://images.example/write.png' },
    { id: 'w7', english: 'paint', vietnamese: 'vẽ tranh', imageUrl: 'https://images.example/paint.png' },
  ];

  const preview = buildMultipleChoicePreview(smallBatch, { library });
  assert.equal(preview[0].mcReady, true);
  assert.equal(preview[0].usedLibraryFallback, true);
  assert.ok(!preview[0].wrongAnswers.includes('asleep'));
  assert.ok(!preview[0].wrongAnswers.includes('go to bed'));

  // Teacher manual override applies identically to both Wayground MC and Blooket CSV
  const overrides = { w1: ['paint', 'write', 'climb'] };
  const wgMc = readyRowsToWaygroundMultipleChoiceQuestions(smallBatch, { library, overrides });
  const blMc = readyRowsToBlooketQuestions(smallBatch, { library, overrides });
  assert.deepEqual(wgMc[0].wrongAnswers, ['paint', 'write', 'climb']);
  assert.deepEqual(blMc[0].wrongAnswers, ['paint', 'write', 'climb']);
});

test('plausibility scoring prefers matching phrase/morphology structure and builds ordered Blooket image helper rows', () => {
  const rows = [
    { english: 'swimming', vietnamese: 'bơi lội', imageUrl: 'https://images.example/swim.png', status: 'ready' },
    { english: 'running', vietnamese: 'chạy bộ', imageUrl: 'https://images.example/run.png', status: 'ready' },
    { english: 'reading', vietnamese: 'đọc sách', imageUrl: 'https://images.example/read.png', status: 'ready' },
    { english: 'cooking', vietnamese: 'nấu ăn', imageUrl: 'https://images.example/cook.png', status: 'ready' },
    { english: 'go to school', vietnamese: 'đi học', imageUrl: '', status: 'missing-image' },
    { english: 'have breakfast', vietnamese: 'ăn sáng', imageUrl: 'https://images.example/bf.png', status: 'ready' },
  ];

  const plans = selectDistractorsForBatch(rows, { direction: 'vi-to-en' });
  // For "swimming", the 3 -ing single words (running, reading, cooking) should outrank multi-word phrases
  assert.deepEqual(new Set(plans[0].wrongAnswers), new Set(['running', 'reading', 'cooking']));

  const helper = buildBlooketImageHelperRows(rows, { direction: 'vi-to-en' });
  assert.equal(helper.length, 6);
  assert.equal(helper[0].questionNumber, 1);
  assert.equal(helper[0].question, 'bơi lội');
  assert.equal(helper[0].correctAnswer, 'swimming');
  assert.equal(helper[0].hasValidImage, true);
  assert.equal(helper[4].questionNumber, 5);
  assert.equal(helper[4].hasValidImage, false);
});
