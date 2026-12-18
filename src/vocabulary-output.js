import { isValidImageUrl } from './library-match.js';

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

export function readyRowsToWaygroundQuestions(rows) {
  return rows
    .filter((row) => row.status === 'ready')
    .map((row) => {
      if (!isValidImageUrl(row.imageUrl)) {
        throw new Error(`Từ "${row.english}" không có URL ảnh HTTP(S) công khai hợp lệ; không xuất URL cục bộ/blob.`);
      }
      return {
        type: 'fitb',
        question: `What is the Vietnamese meaning of “${row.english}”?`,
        correctAnswer: row.vietnamese,
        acceptedAlternatives: [],
        seconds: 20,
        imageUrl: row.imageUrl,
        explanation: row.ipa ? `IPA: ${row.ipa}` : '',
      };
    });
}

export function readyRowsToBlooketQuestions(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) {
    throw new Error('Chưa có danh sách từ để xuất Blooket.');
  }
  const unresolved = list.filter(
    (row) => row.status === 'choose' || row.status === 'missing-word' || row.status === 'missing-meaning'
      || !String(row.english ?? '').trim() || !String(row.vietnamese ?? '').trim(),
  );
  if (unresolved.length) {
    throw new Error(`Còn ${unresolved.length}/${list.length} dòng chưa có nghĩa tiếng Việt hoặc chưa chọn nghĩa; không tự bỏ dòng khi xuất Blooket.`);
  }
  const distinctMeanings = [...new Set(list.map((r) => String(r.vietnamese).trim()))];
  if (distinctMeanings.length < 4) {
    throw new Error('Blooket (trắc nghiệm 4 lựa chọn) cần ít nhất 4 từ có nghĩa tiếng Việt khác nhau trong danh sách; hệ thống không tự bịa đáp án sai.');
  }
  return list.map((row, index) => {
    const correct = String(row.vietnamese).trim();
    const pool = distinctMeanings.filter((m) => m !== correct);
    // Deterministic rotation across the user's own vocabulary list
    const wrongAnswers = [];
    for (let offset = 0; offset < pool.length && wrongAnswers.length < 3; offset += 1) {
      wrongAnswers.push(pool[(index + offset) % pool.length]);
    }
    return {
      type: 'mc',
      question: `What is the Vietnamese meaning of “${String(row.english).trim()}”?`,
      correctAnswer: correct,
      wrongAnswers,
      seconds: 20,
    };
  });
}

export function rowsToUrlTable(rows) {
  return ['English\tIPA\tVietnamese\tImage URL\tStatus', ...rows.map((row) => [
    row.english, row.ipa, row.vietnamese, row.imageUrl, row.status,
  ].join('\t'))].join('\n');
}

