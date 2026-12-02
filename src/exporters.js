function escapeCsv(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

function assertMultipleChoice(rows, target) {
  const fitb = rows.find((row) => row.type !== 'mc');
  if (fitb) throw new Error(`${target} chưa hỗ trợ câu điền khuyết; không tự tạo đáp án sai.`);
  const invalid = rows.find((row) => row.wrongAnswers.length !== 3);
  if (invalid) throw new Error(`${target} cần đủ 3 đáp án sai cho mọi câu trắc nghiệm.`);
}

export function toBlooketCsv(rows) {
  assertMultipleChoice(rows, 'Blooket');
  const header = ['Question #', 'Question Text', 'Answer 1', 'Answer 2', 'Answer 3', 'Answer 4', 'Time Limit (sec)', 'Correct Answer(s)'];
  const lines = [header.map(escapeCsv).join(',')];
  rows.forEach((row, index) => lines.push([
    index + 1, row.question, row.correctAnswer, ...row.wrongAnswers,
    Math.min(300, Number(row.seconds) || 20), 1,
  ].map(escapeCsv).join(',')));
  return lines.join('\r\n');
}

export function toGimkitCsv(rows) {
  assertMultipleChoice(rows, 'Gimkit');
  const header = ['Question', 'Correct Answer', 'Incorrect Answer 1', 'Incorrect Answer 2', 'Incorrect Answer 3'];
  return [header, ...rows.map((row) => [row.question, row.correctAnswer, ...row.wrongAnswers])]
    .map((row) => row.map(escapeCsv).join(','))
    .join('\r\n');
}

export function toWordwallText(rows) {
  return rows.map((row, index) => {
    if (row.type === 'fitb') return `${index + 1}. ${row.question}\r\nAnswer: ${row.correctAnswer}`;
    if (row.wrongAnswers.length !== 3) throw new Error('Wordwall trắc nghiệm cần đủ 3 đáp án sai.');
    const [b, c, d] = row.wrongAnswers;
    return `${index + 1}. ${row.question}\r\nAA. ${row.correctAnswer}  B. ${b}  C. ${c}  D. ${d}`;
  }).join('\r\n\r\n');
}
