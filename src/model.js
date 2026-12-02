const QUESTION_TYPES = new Set(['mc', 'fitb']);

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function createId() {
  return `q_${Math.random().toString(36).slice(2, 12)}`;
}

export function createQuestion(input = {}) {
  const type = cleanText(input.type).toLowerCase();
  if (!QUESTION_TYPES.has(type)) {
    throw new Error('Question type must be mc or fitb.');
  }

  const wrongAnswers = type === 'mc'
    ? (input.wrongAnswers ?? []).map(cleanText).filter(Boolean)
    : [];
  const acceptedAlternatives = type === 'fitb'
    ? (input.acceptedAlternatives ?? []).map(cleanText).filter(Boolean)
    : [];

  return {
    id: cleanText(input.id) || createId(),
    type,
    question: cleanText(input.question),
    correctAnswer: cleanText(input.correctAnswer),
    wrongAnswers,
    acceptedAlternatives,
    seconds: input.seconds ?? 20,
    imageId: cleanText(input.imageId),
    imageUrl: cleanText(input.imageUrl),
    explanation: cleanText(input.explanation),
    answersForMultipleChoice() {
      return [this.correctAnswer, ...this.wrongAnswers];
    },
  };
}
