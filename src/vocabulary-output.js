import { isValidImageUrl } from './library-match.js';
import {
  selectDistractorsForBatch,
  buildQuestionValue,
  buildAnswerValue,
  normalizeEnglish,
  normalizeVietnamese,
} from './distractor-engine.js';

export const DEFAULT_OUTPUT_OPTIONS = {
  direction: 'vi-to-en',
  seconds: 20,
};

function sanitizeDirection(direction) {
  return direction === 'en-to-vi' ? 'en-to-vi' : 'vi-to-en';
}

function sanitizeSeconds(seconds) {
  const num = Number(seconds);
  if (!Number.isFinite(num) || num < 1) return 20;
  return Math.min(300, Math.round(num));
}

export function makeOutputRowKey(row, index) {
  const en = normalizeEnglish(row?.english);
  const vi = normalizeVietnamese(row?.vietnamese);
  return String(row?.selectedId || `${index}:${en}::${vi}`);
}

export function assertAllRowsReadyForExport(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) {
    throw new Error('Chưa có danh sách từ để xuất Wayground.');
  }
  const incomplete = list.filter((row) => row.status !== 'ready' || !isValidImageUrl(row.imageUrl));
  if (incomplete.length) {
    throw new Error(`Còn ${incomplete.length}/${list.length} dòng chưa đủ dữ liệu hoặc URL ảnh HTTP(S) hợp lệ; không tự bỏ dòng.`);
  }
  return list;
}

export function assertAllRowsHaveMeaning(rows, targetName = 'Trắc nghiệm') {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) {
    throw new Error(`Chưa có danh sách từ để xuất ${targetName}.`);
  }
  const unresolved = list.filter(
    (row) => row.status === 'choose' || row.status === 'missing-word' || row.status === 'missing-meaning'
      || !String(row.english ?? '').trim() || !String(row.vietnamese ?? '').trim(),
  );
  if (unresolved.length) {
    throw new Error(`Còn ${unresolved.length}/${list.length} dòng chưa có nghĩa tiếng Việt hoặc chưa chọn nghĩa; không tự bỏ dòng khi xuất ${targetName}.`);
  }
  return list;
}

export function readyRowsToWaygroundQuestions(rows, options = {}) {
  const direction = sanitizeDirection(options.direction);
  const seconds = sanitizeSeconds(options.seconds);
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => row.status === 'ready')
    .map((row) => {
      if (!isValidImageUrl(row.imageUrl)) {
        throw new Error(`Từ "${row.english}" không có URL ảnh HTTP(S) công khai hợp lệ; không xuất URL cục bộ/blob.`);
      }
      const question = buildQuestionValue(row, direction);
      const correctAnswer = buildAnswerValue(row, direction);
      if (!question || !correctAnswer) {
        throw new Error(`Từ "${row.english || row.vietnamese}" thiếu cột English hoặc Viet để tạo câu hỏi.`);
      }
      return {
        type: 'fitb',
        question,
        correctAnswer,
        acceptedAlternatives: [],
        seconds,
        imageUrl: row.imageUrl,
        explanation: row.ipa ? `IPA: ${row.ipa}` : '',
      };
    });
}

export function buildMultipleChoicePreview(rows, options = {}) {
  const direction = sanitizeDirection(options.direction);
  const seconds = sanitizeSeconds(options.seconds);
  const library = Array.isArray(options.library) ? options.library : [];
  const seed = Number(options.seed) || 0;
  const overrides = options.overrides && typeof options.overrides === 'object' ? options.overrides : {};

  const list = Array.isArray(rows) ? rows : [];
  const keyedRows = list.map((row, index) => ({
    ...row,
    rowKey: makeOutputRowKey(row, index),
  }));

  const plans = selectDistractorsForBatch(keyedRows, {
    library,
    direction,
    seed,
    overrides,
  });

  return keyedRows.map((row, index) => {
    const plan = plans[index];
    const hasBothTexts = Boolean(String(row.english ?? '').trim() && String(row.vietnamese ?? '').trim());
    const unresolvedStatus = row.status === 'choose' || row.status === 'missing-word' || row.status === 'missing-meaning';
    const rowWarnings = [];
    if (unresolvedStatus || !hasBothTexts) {
      rowWarnings.push('Chưa đủ từ English và nghĩa tiếng Việt.');
    } else if (plan.warnings.length) {
      rowWarnings.push(...plan.warnings);
    }
    return {
      questionNumber: index + 1,
      rowKey: plan.rowKey,
      english: String(row.english ?? '').trim(),
      vietnamese: String(row.vietnamese ?? '').trim(),
      ipa: String(row.ipa ?? '').trim(),
      imageUrl: String(row.imageUrl ?? '').trim(),
      hasValidImage: isValidImageUrl(row.imageUrl),
      status: row.status,
      question: plan.question,
      correctAnswer: plan.correctAnswer,
      wrongAnswers: plan.wrongAnswers,
      candidateOptions: plan.candidateOptions,
      usedLibraryFallback: plan.usedLibraryFallback,
      hasManualOverride: plan.hasManualOverride,
      seconds,
      warnings: rowWarnings,
      mcReady: !unresolvedStatus && hasBothTexts && plan.wrongAnswers.length === 3,
    };
  });
}

function assertValidMcSet(previewItems, targetName) {
  const incomplete = previewItems.filter((item) => !item.mcReady);
  if (incomplete.length) {
    const sample = incomplete.slice(0, 3).map((item) => `"${item.english || item.vietnamese || `#${item.questionNumber}`}"`).join(', ');
    throw new Error(
      `${targetName} (trắc nghiệm 4 lựa chọn) cần đủ 3 đáp án nhiễu không đồng nghĩa cho mọi câu. Còn ${incomplete.length} câu chưa đủ (${sample}); hãy bổ sung thêm từ khác nghĩa vào danh sách hoặc kho cục bộ.`,
    );
  }
}

export function readyRowsToWaygroundMultipleChoiceQuestions(rows, options = {}) {
  const direction = sanitizeDirection(options.direction);
  const seconds = sanitizeSeconds(options.seconds);
  const ready = assertAllRowsReadyForExport(rows);
  const preview = buildMultipleChoicePreview(ready, { ...options, direction, seconds });
  assertValidMcSet(preview, 'Wayground Trắc nghiệm');

  return preview.map((item) => ({
    type: 'mc',
    question: item.question,
    correctAnswer: item.correctAnswer,
    wrongAnswers: item.wrongAnswers,
    seconds,
    imageUrl: item.imageUrl,
    explanation: item.ipa ? `IPA: ${item.ipa}` : '',
  }));
}

export function readyRowsToBlooketQuestions(rows, options = {}) {
  const direction = sanitizeDirection(options.direction);
  const seconds = sanitizeSeconds(options.seconds);
  const validRows = assertAllRowsHaveMeaning(rows, 'Blooket');
  const preview = buildMultipleChoicePreview(validRows, { ...options, direction, seconds });
  assertValidMcSet(preview, 'Blooket');

  return preview.map((item) => ({
    type: 'mc',
    question: item.question,
    correctAnswer: item.correctAnswer,
    wrongAnswers: item.wrongAnswers,
    seconds,
  }));
}

export function buildBlooketImageHelperRows(rows, options = {}) {
  const direction = sanitizeDirection(options.direction);
  const list = Array.isArray(rows) ? rows : [];
  return list.map((row, index) => ({
    questionNumber: index + 1,
    rowKey: makeOutputRowKey(row, index),
    question: buildQuestionValue(row, direction),
    correctAnswer: buildAnswerValue(row, direction),
    english: String(row.english ?? '').trim(),
    vietnamese: String(row.vietnamese ?? '').trim(),
    imageUrl: String(row.imageUrl ?? '').trim(),
    hasValidImage: isValidImageUrl(row.imageUrl),
  }));
}

export function rowsToUrlTable(rows) {
  return ['English\tIPA\tVietnamese\tImage URL\tStatus', ...rows.map((row) => [
    row.english, row.ipa, row.vietnamese, row.imageUrl, row.status,
  ].join('\t'))].join('\n');
}
