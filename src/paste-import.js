import { createQuestion } from './model.js';

function isHeader(fields) {
  return fields[0]?.trim().toLowerCase() === 'type'
    && fields[1]?.trim().toLowerCase() === 'question';
}

export function parseQuestionPaste(text) {
  return String(text)
    .split(/\r?\n/)
    .map((line) => line.split('\t').map((field) => field.trim()))
    .filter((fields) => fields.some(Boolean))
    .filter((fields) => !isHeader(fields))
    .map(([type, question, correctAnswer, ...extra]) => createQuestion({
      type,
      question,
      correctAnswer,
      wrongAnswers: type?.toLowerCase() === 'mc' ? extra.slice(0, 3) : [],
      acceptedAlternatives: type?.toLowerCase() === 'fitb' ? extra.filter(Boolean) : [],
    }));
}
