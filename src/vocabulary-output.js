export function readyRowsToWaygroundQuestions(rows) {
  return rows
    .filter((row) => row.status === 'ready')
    .map((row) => ({
      type: 'fitb',
      question: `What is the Vietnamese meaning of “${row.english}”?`,
      correctAnswer: row.vietnamese,
      acceptedAlternatives: [],
      seconds: 20,
      imageUrl: row.imageUrl,
      explanation: row.ipa ? `IPA: ${row.ipa}` : '',
    }));
}

export function rowsToUrlTable(rows) {
  return ['English\tIPA\tVietnamese\tImage URL\tStatus', ...rows.map((row) => [
    row.english, row.ipa, row.vietnamese, row.imageUrl, row.status,
  ].join('\t'))].join('\n');
}
