import test from 'node:test';
import assert from 'node:assert/strict';
import XLSX from 'xlsx';

import { createQuestion } from '../src/model.js';
import { makeWaygroundWorkbook } from '../src/wayground-xlsx.js';

test('Wayground workbook parses back with fixed A:K headers and FITB blank correct index', () => {
  const mc = createQuestion({ type: 'mc', question: 'How are you?', correctAnswer: 'Fine', wrongAnswers: ['Eight', 'Hungry', 'Blue'] });
  const fitb = createQuestion({ type: 'fitb', question: 'I _____ home.', correctAnswer: 'went', acceptedAlternatives: ['go'] });
  const workbook = makeWaygroundWorkbook([mc, fitb], XLSX);
  const bytes = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  const reread = XLSX.read(bytes, { type: 'buffer' });
  const rows = XLSX.utils.sheet_to_json(reread.Sheets.Wayground, { header: 1, raw: true });

  assert.equal(rows[0].length, 11);
  assert.equal(rows[1][6], '');
  assert.equal(rows[1][7], 1);
  assert.equal(rows[2][1], 'Fill-in-the-Blank');
  assert.equal(rows[2][7], '');
});
