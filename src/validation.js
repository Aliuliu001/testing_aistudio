export function validateQuestion(row) {
  const errors = [];

  if (!row.question) errors.push('Cần nhập câu hỏi.');
  if (!row.correctAnswer) errors.push('Cần nhập đáp án đúng.');

  if (row.type === 'mc' && row.wrongAnswers.length !== 3) {
    errors.push('Trắc nghiệm cần đúng 3 đáp án sai (tổng 4 đáp án).');
  }

  return errors;
}
