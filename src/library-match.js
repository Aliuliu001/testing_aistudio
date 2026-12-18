export function normalizeEnglish(value) { return String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en'); }
function normalizeVietnamese(value) { return String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi'); }
export function rowsFromEnglishPaste(text) {
  return String(text ?? '').split(/\r?\n/).map((line, index) => {
    const parts = line.split('\t');
    const english = String(parts[0] ?? '').trim();
    const vietnamese = String(parts[1] ?? '').trim();
    if (!english) return null;
    return vietnamese ? { sourceIndex: index + 1, english, vietnamese } : { sourceIndex: index + 1, english };
  }).filter(Boolean);
}
function recordFor(entry) { return { id: String(entry.id ?? '').trim(), english: String(entry.english ?? '').trim(), ipa: String(entry.ipa ?? '').trim(), vietnamese: String(entry.vietnamese ?? '').trim(), imageUrl: String(entry.imageUrl ?? '').trim() }; }
export function isValidImageUrl(value) { try { const url = new URL(String(value ?? '').trim()); return url.protocol === 'http:' || url.protocol === 'https:'; } catch { return false; } }
export function readinessStatus(entry) { if (!String(entry.vietnamese ?? '').trim()) return 'missing-meaning'; return isValidImageUrl(entry.imageUrl) ? 'ready' : 'missing-image'; }
export function matchWordList(sourceRows, library) {
  const normalizedLibrary = library.map(recordFor);
  return sourceRows.map((source) => {
    const matches = normalizedLibrary.filter((entry) => normalizeEnglish(entry.english) === normalizeEnglish(source.english));
    const base = { sourceIndex: source.sourceIndex, english: source.english, ipa: '', vietnamese: '', imageUrl: '', selectedId: '', choices: [] };
    if (!matches.length) return { ...base, status: 'missing-word' };
    if (matches.length > 1) {
      const wantedViet = normalizeVietnamese(source.vietnamese);
      if (wantedViet) {
        const narrowed = matches.filter((entry) => normalizeVietnamese(entry.vietnamese) === wantedViet);
        if (narrowed.length === 1) {
          const [exact] = narrowed;
          return { ...base, ...exact, selectedId: exact.id, status: readinessStatus(exact) };
        }
      }
      return { ...base, status: 'choose', choices: matches };
    }
    const [match] = matches;
    return { ...base, ...match, selectedId: match.id, status: readinessStatus(match) };
  });
}
export function chooseMatch(row, selectedId) { const selected = row.choices.find((choice) => choice.id === selectedId); if (!selected) return row; return { ...row, ...selected, selectedId: selected.id, status: readinessStatus(selected) }; }
export function unresolvedCount(rows) { return rows.filter((row) => row.status !== 'ready').length; }

