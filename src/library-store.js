import { normalizeEnglish } from './library-match.js';

const aliases = {
  stt: ['stt', 'số thứ tự', 'so thu tu', 'no', 'number', '#'],
  english: ['english', 'english word', 'word', 'từ tiếng anh', 'tu tieng anh', 'từ', 'tu'],
  ipa: ['ipa', 'phiên âm', 'phien am', 'pronunciation'],
  vietnamese: ['vietnamese', 'vietnamese meaning', 'meaning', 'nghĩa', 'nghĩa tiếng việt', 'nghia', 'nghia tieng viet', 'viet'],
  imageId: ['id ảnh', 'id anh', 'id_ảnh', 'id_anh', 'image id', 'image_id', 'imageid'],
  imageUrl: ['image url', 'url', 'image', 'link ảnh', 'link anh', 'url ảnh', 'url anh', 'ảnh', 'anh'],
};

export function normalizeHeader(value) {
  const header = String(value ?? '').trim().toLocaleLowerCase('vi').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  return Object.entries(aliases).find(([, values]) => values.includes(header))?.[0] ?? '';
}

export function blankDraftRow() { return { stt: '', english: '', vietnamese: '', imageId: '', ipa: '', imageUrl: '' }; }
function cleanImageId(value) { const id = String(value ?? '').trim(); return /^\d+$/.test(id) && Number(id) > 0 ? String(Number(id)) : ''; }
function cleanDraft(row) { return { stt: String(row.stt ?? '').trim(), english: String(row.english ?? '').trim(), vietnamese: String(row.vietnamese ?? '').trim(), imageId: cleanImageId(row.imageId), ipa: String(row.ipa ?? '').trim(), imageUrl: String(row.imageUrl ?? '').trim() }; }
export function normalizeDraftRows(rows) { return (rows ?? []).map(cleanDraft).filter((row) => row.english); }
export function rowsFromImportedObjects(rows) {
  return (rows ?? []).map((row) => {
    const record = { id: '', ...blankDraftRow() };
    Object.entries(row ?? {}).forEach(([header, value]) => { const field = normalizeHeader(header); if (field) record[field] = String(value ?? '').trim(); });
    return cleanDraft(record);
  }).filter((row) => row.english);
}
export function parseDraftPaste(value) {
  const lines = String(value ?? '').split(/\r?\n/).map((line) => line.split('\t')).filter((cells) => cells.some((cell) => String(cell ?? '').trim()));
  if (!lines.length) return [];
  const hasHeader = lines[0].some((cell) => Boolean(normalizeHeader(cell)));
  if (hasHeader) { const headers = lines.shift(); return rowsFromImportedObjects(lines.map((cells) => Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? ''])))); }
  return lines.map((cells, index) => cleanDraft({ stt: index + 1, english: cells[0] ?? '', vietnamese: cells[1] ?? '', imageId: cells[2] ?? '', ipa: cells[3] ?? '', imageUrl: cells[4] ?? '' })).filter((row) => row.english);
}
function keyFor(row) { return `${normalizeEnglish(row.english)}\u0000${String(row.vietnamese ?? '').trim().toLocaleLowerCase('vi')}`; }
function cleanRecord(record) { return { id: String(record.id ?? '').trim(), english: String(record.english ?? '').trim(), vietnamese: String(record.vietnamese ?? '').trim(), imageId: cleanImageId(record.imageId), ipa: String(record.ipa ?? '').trim(), imageUrl: String(record.imageUrl ?? '').trim() }; }
export function mergeLibraryRecords(current, incoming, makeId = () => `word_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`) {
  const library = current.map(cleanRecord); const latestImportIds = []; let added = 0; let updated = 0;
  incoming.map(cleanRecord).filter((row) => row.english).forEach((candidate) => {
    const index = library.findIndex((row) => (candidate.id && row.id === candidate.id) || keyFor(row) === keyFor(candidate));
    if (index < 0) { const record = { ...candidate, id: candidate.id || makeId() }; library.push(record); latestImportIds.push(record.id); added += 1; return; }
    const prior = library[index];
    library[index] = { ...prior, ...Object.fromEntries(Object.entries(candidate).filter(([field, value]) => field === 'id' || value !== '')), id: prior.id };
    if (!latestImportIds.includes(prior.id)) latestImportIds.push(prior.id); updated += 1;
  });
  return { library, added, updated, latestImportIds };
}
export function createBackup(library, session, extra = {}) { return { format: 'waywall-library-backup-v4', createdAt: new Date().toISOString(), library: library.map(cleanRecord), session: Array.isArray(session) ? session : [], latestImportIds: Array.isArray(extra.latestImportIds) ? extra.latestImportIds : [], draft: Array.isArray(extra.draft) ? extra.draft.map(cleanDraft) : [], manifest: extra.manifest ?? null, imageAssets: extra.imageAssets ?? [] }; }
export function parseBackup(value) { const backup = typeof value === 'string' ? JSON.parse(value) : value; if (Array.isArray(backup)) return { format: 'legacy-array', library: backup, session: [], latestImportIds: [], draft: [], manifest: null, imageAssets: [] }; if (!backup || !Array.isArray(backup.library)) throw new Error('Tệp sao lưu không có thư viện hợp lệ.'); return { ...backup, session: Array.isArray(backup.session) ? backup.session : [], latestImportIds: Array.isArray(backup.latestImportIds) ? backup.latestImportIds : [], draft: Array.isArray(backup.draft) ? backup.draft : [], manifest: backup.manifest ?? null, imageAssets: Array.isArray(backup.imageAssets) ? backup.imageAssets : [] }; }
export function previewBackupMerge(current, backup) { const parsed = parseBackup(backup); const result = mergeLibraryRecords(current, parsed.library, () => 'preview'); return { added: result.added, updated: result.updated, total: result.library.length, backup: parsed }; }
export function restoreBackupMerge(current, backup, makeId) { const parsed = parseBackup(backup); const result = mergeLibraryRecords(current, parsed.library, makeId); return { ...result, session: parsed.session, draft: parsed.draft, manifest: parsed.manifest, imageAssets: parsed.imageAssets }; }
export function deleteLibraryRecords(library, ids) { const wanted = new Set(ids ?? []); const records = library.map((record, index) => wanted.has(record.id) ? { record, index } : null).filter(Boolean); return { library: library.filter((row) => !wanted.has(row.id)), undo: records.length ? { records } : null }; }
export function deleteLibraryRecord(library, recordId) { const result = deleteLibraryRecords(library, [recordId]); return { library: result.library, undo: result.undo?.records[0] ? { record: result.undo.records[0].record, index: result.undo.records[0].index, records: result.undo.records } : null }; }
export function undoDelete(library, undo) { const records = undo?.records ?? (undo?.record ? [{ record: undo.record, index: undo.index }] : []); const next = [...library]; [...records].sort((a, b) => a.index - b.index).forEach(({ record, index }) => { if (!record || next.some((row) => row.id === record.id)) return; next.splice(Math.max(0, Math.min(index, next.length)), 0, record); }); return next; }
export function selectionState(selected, scopeIds) { const ids = [...new Set(scopeIds ?? [])]; if (!ids.length || !ids.some((id) => selected?.has(id))) return 'none'; return ids.every((id) => selected.has(id)) ? 'all' : 'partial'; }
export function toggleScopeSelection(selected, scopeIds) { const next = new Set(selected ?? []); const ids = [...new Set(scopeIds ?? [])]; const shouldSelect = selectionState(next, ids) !== 'all'; ids.forEach((id) => shouldSelect ? next.add(id) : next.delete(id)); return next; }
