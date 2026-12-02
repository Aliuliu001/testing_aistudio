const HEADER = ['Question Text', 'Question Type', 'Option 1', 'Option 2', 'Option 3', 'Option 4', 'Option 5', 'Correct Answer', 'Time in seconds', 'Image Link', 'Answer explanation'];

function timeInSeconds(value) {
  return Math.max(1, Number(value) || 20);
}

export function toWaygroundRows(rows) {
  const output = [HEADER];

  for (const row of rows) {
    if (!row.question || !row.correctAnswer) {
      throw new Error('Wayground cần có câu hỏi và đáp án đúng.');
    }
    if (row.type === 'mc') {
      if (row.wrongAnswers.length !== 3) {
        throw new Error('Wayground trắc nghiệm cần đúng 3 đáp án sai.');
      }
      output.push([
        row.question, 'Multiple Choice', row.correctAnswer, ...row.wrongAnswers,
        '', 1, timeInSeconds(row.seconds), row.imageUrl, row.explanation,
      ]);
      continue;
    }
    if (row.type === 'fitb') {
      output.push([
        row.question, 'Fill-in-the-Blank', row.correctAnswer,
        ...row.acceptedAlternatives.slice(0, 3),
        ...Array(Math.max(0, 3 - row.acceptedAlternatives.length)).fill(''),
        '', '', timeInSeconds(row.seconds), row.imageUrl, row.explanation,
      ]);
      continue;
    }
    throw new Error('Wayground chưa hỗ trợ loại câu hỏi này.');
  }
  return output;
}
