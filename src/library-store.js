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
function cleanImageId(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw.includes('/') || raw.includes('\\') || raw.includes('..')) return '';
  const id = raw.replace(/\.(jpe?g|png|webp|gif)$/i, '').trim();
  return /^\d+$/.test(id) && Number(id) > 0 ? String(Number(id)) : '';
}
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
function cleanImageMeta(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const publicUrl = String(meta.publicUrl ?? '').trim();
  const objectKey = String(meta.objectKey ?? meta.publicId ?? '').trim();
  const contentHash = String(meta.contentHash ?? '').trim();
  if (!publicUrl && !objectKey && !contentHash) return null;
  const cleaned = {
    imageId: String(meta.imageId ?? '').trim(),
    objectKey,
    publicUrl,
    originalName: String(meta.originalName ?? '').trim(),
    mimeType: String(meta.mimeType ?? '').trim(),
    bytes: Number.isFinite(Number(meta.bytes)) ? Number(meta.bytes) : 0,
    contentHash,
    uploadedAt: String(meta.uploadedAt ?? '').trim(),
  };
  const provider = String(meta.provider ?? '').trim();
  if (provider) cleaned.provider = provider;
  const assetId = String(meta.assetId ?? '').trim();
  if (assetId) cleaned.assetId = assetId;
  const publicId = String(meta.publicId ?? '').trim();
  if (publicId) cleaned.publicId = publicId;
  const version = String(meta.version ?? '').trim();
  if (version) cleaned.version = version;
  const cloudName = String(meta.cloudName ?? '').trim();
  if (cloudName) cleaned.cloudName = cloudName;
  const uploadPreset = String(meta.uploadPreset ?? '').trim();
  if (uploadPreset) cleaned.uploadPreset = uploadPreset;
  const vocabFilename = String(meta.vocabFilename ?? '').trim();
  if (vocabFilename) cleaned.vocabFilename = vocabFilename;
  const format = String(meta.format ?? '').trim();
  if (format) cleaned.format = format;
  const sourceImageId = String(meta.sourceImageId ?? '').trim();
  if (sourceImageId) cleaned.sourceImageId = sourceImageId;
  return cleaned;
}
function isSafePublicHttpUrl(value) {
  try {
    const parsed = new URL(String(value ?? '').trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
function keyFor(row) { return `${normalizeEnglish(row.english)}\u0000${String(row.vietnamese ?? '').trim().toLocaleLowerCase('vi')}`; }
function cleanHistoryItem(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const imageUrl = String(entry.imageUrl ?? entry.publicUrl ?? '').trim();
  if (!isSafePublicHttpUrl(imageUrl)) return null;
  return {
    id: String(entry.id ?? '').trim() || `h_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    imageUrl,
    contentHash: String(entry.contentHash ?? '').trim().toLowerCase(),
    publicId: String(entry.publicId ?? entry.objectKey ?? '').trim(),
    assetId: String(entry.assetId ?? '').trim(),
    vocabFilename: String(entry.vocabFilename ?? '').trim(),
    format: String(entry.format ?? '').trim(),
    bytes: Number.isFinite(Number(entry.bytes)) ? Math.max(0, Math.round(Number(entry.bytes))) : 0,
    originalUploadedAt: String(entry.originalUploadedAt ?? entry.uploadedAt ?? '').trim(),
    replacedAt: String(entry.replacedAt ?? '').trim(),
    replacedBy: String(entry.replacedBy ?? 'local').trim(),
  };
}
function cleanHistoryArray(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const clean = cleanHistoryItem(item);
    if (!clean || seen.has(clean.imageUrl)) continue;
    seen.add(clean.imageUrl);
    out.push(clean);
  }
  return out;
}
function cleanRecord(record) {
  const base = {
    id: String(record.id ?? '').trim(),
    english: String(record.english ?? '').trim(),
    vietnamese: String(record.vietnamese ?? '').trim(),
    imageId: cleanImageId(record.imageId),
    ipa: String(record.ipa ?? '').trim(),
    imageUrl: String(record.imageUrl ?? '').trim(),
  };
  const meta = cleanImageMeta(record.imageMeta);
  if (meta) base.imageMeta = meta;
  const hash = String(record.contentHash ?? meta?.contentHash ?? '').trim().toLowerCase();
  if (hash) base.contentHash = hash;
  const history = cleanHistoryArray(record.imageHistory);
  if (history.length) base.imageHistory = history;
  if (Number.isFinite(Number(record.historyCount)) && Number(record.historyCount) > 0) {
    base.historyCount = Math.max(Math.round(Number(record.historyCount)), history.length);
  } else if (history.length) {
    base.historyCount = history.length;
  }
  if (Number.isFinite(Number(record.version)) && Number(record.version) >= 1) {
    base.version = Math.round(Number(record.version));
  }
  if (record.updatedAt) base.updatedAt = String(record.updatedAt).trim();
  if (record.source) base.source = String(record.source).trim();
  return base;
}
export function mergeLibraryRecords(current, incoming, makeId = () => `word_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`) {
  const library = current.map(cleanRecord); const latestImportIds = []; let added = 0; let updated = 0;
  incoming.map(cleanRecord).filter((row) => row.english).forEach((candidate) => {
    const index = library.findIndex((row) => (candidate.id && row.id === candidate.id) || keyFor(row) === keyFor(candidate));
    if (index < 0) { const record = { ...candidate, id: candidate.id || makeId() }; library.push(record); latestImportIds.push(record.id); added += 1; return; }
    const prior = library[index];
    const updates = Object.fromEntries(Object.entries(candidate).filter(([field, value]) => field === 'id' || (field === 'imageMeta' || field === 'imageHistory' ? Boolean(value) : value !== '')));
    const mergedHistory = cleanHistoryArray([...(candidate.imageHistory ?? []), ...(prior.imageHistory ?? [])]);
    library[index] = {
      ...prior,
      ...updates,
      id: prior.id,
      ...(mergedHistory.length ? { imageHistory: mergedHistory, historyCount: Math.max(Number(prior.historyCount || 0), Number(candidate.historyCount || 0), mergedHistory.length) } : {}),
    };
    if (!latestImportIds.includes(prior.id)) latestImportIds.push(prior.id); updated += 1;
  });
  return { library, added, updated, latestImportIds };
}
export function attachRemoteImage(library, recordId, imageRecord) {
  const targetId = String(recordId ?? '').trim();
  const publicUrl = String(imageRecord?.publicUrl ?? imageRecord?.secureUrl ?? '').trim();
  if (!targetId) throw new Error('Thiếu mã từ vựng ổn định để gắn URL ảnh.');
  if (!isSafePublicHttpUrl(publicUrl)) {
    throw new Error('URL ảnh từ máy chủ không hợp lệ; không lưu URL cục bộ hoặc blob.');
  }
  const uploadedAt = imageRecord?.uploadedAt || new Date().toISOString();
  const meta = cleanImageMeta({
    ...imageRecord,
    publicUrl,
    uploadedAt,
  });
  let matched = false;
  const next = (library ?? []).map((row) => {
    const cleaned = cleanRecord(row);
    if (cleaned.id !== targetId) return cleaned;
    matched = true;
    const priorHistory = cleanHistoryArray(cleaned.imageHistory);
    let nextHistory = priorHistory;
    if (isSafePublicHttpUrl(cleaned.imageUrl) && cleaned.imageUrl !== publicUrl) {
      const archived = cleanHistoryItem({
        imageUrl: cleaned.imageUrl,
        contentHash: cleaned.contentHash || cleaned.imageMeta?.contentHash || '',
        publicId: cleaned.imageMeta?.publicId || cleaned.imageMeta?.objectKey || '',
        assetId: cleaned.imageMeta?.assetId || '',
        vocabFilename: cleaned.imageMeta?.vocabFilename || '',
        format: cleaned.imageMeta?.format || '',
        bytes: cleaned.imageMeta?.bytes || 0,
        originalUploadedAt: cleaned.imageMeta?.uploadedAt || cleaned.updatedAt || '',
        replacedAt: uploadedAt,
      });
      if (archived) nextHistory = cleanHistoryArray([archived, ...priorHistory]);
    }
    return {
      ...cleaned,
      imageUrl: publicUrl,
      ...(meta?.contentHash ? { contentHash: meta.contentHash } : {}),
      imageMeta: meta,
      ...(nextHistory.length ? { imageHistory: nextHistory, historyCount: Math.max(Number(cleaned.historyCount || 0), nextHistory.length) } : {}),
      version: Math.max(1, Number(cleaned.version || 0) + 1),
      updatedAt: uploadedAt,
    };
  });
  if (!matched) throw new Error(`Không tìm thấy từ vựng có mã ${targetId} trong thư viện.`);
  return next;
}
export function findTrackedUrlUses(record, sessionRows) {
  const priorUrl = String(record?.imageUrl ?? '').trim();
  if (!priorUrl) return [];
  return (sessionRows ?? [])
    .filter((row) => String(row?.imageUrl ?? '').trim() === priorUrl || (record?.id && row?.selectedId === record.id))
    .map((row) => ({
      sourceIndex: row.sourceIndex ?? '',
      english: row.english ?? '',
      vietnamese: row.vietnamese ?? '',
      imageUrl: row.imageUrl ?? '',
    }));
}
function cleanHostingSettings(settings) {
  if (!settings || typeof settings !== 'object') return null;
  const provider = settings.provider === 'worker' ? 'worker' : 'cloudinary';
  const cloudName = String(settings.cloudName ?? '').trim();
  const uploadPreset = String(settings.uploadPreset ?? '').trim();
  const folder = String(settings.folder ?? '').trim();
  const workerUrl = String(settings.workerUrl ?? '').trim();
  const publicImageBaseUrl = String(settings.publicImageBaseUrl ?? '').trim();
  if (!cloudName && !uploadPreset && !folder && !workerUrl && !publicImageBaseUrl) return null;
  return { provider, cloudName, uploadPreset, folder, workerUrl, publicImageBaseUrl };
}
function cleanJournalObject(journal) {
  if (!journal || typeof journal !== 'object' || Array.isArray(journal)) return {};
  return { ...journal };
}
export function createBackup(library, session, extra = {}) {
  const backup = {
    format: 'waywall-library-backup-v4',
    backupScope: 'metadata-and-urls-only',
    createdAt: new Date().toISOString(),
    library: library.map(cleanRecord),
    session: Array.isArray(session) ? session : [],
    latestImportIds: Array.isArray(extra.latestImportIds) ? extra.latestImportIds : [],
    draft: Array.isArray(extra.draft) ? extra.draft.map(cleanDraft) : [],
    manifest: extra.manifest ?? null,
    imageAssets: extra.imageAssets ?? [],
  };
  const hostingSettings = cleanHostingSettings(extra.hostingSettings);
  if (hostingSettings) backup.hostingSettings = hostingSettings;
  const uploadJournal = cleanJournalObject(extra.uploadJournal);
  if (Object.keys(uploadJournal).length) backup.uploadJournal = uploadJournal;
  if (extra.lastTestUpload && typeof extra.lastTestUpload === 'object') {
    backup.lastTestUpload = extra.lastTestUpload;
  }
  if (Array.isArray(extra.preparationRows) && extra.preparationRows.length) {
    backup.preparationRows = extra.preparationRows;
  }
  return backup;
}
export function parseBackup(value) {
  const backup = typeof value === 'string' ? JSON.parse(value) : value;
  if (Array.isArray(backup)) return { format: 'legacy-array', library: backup, session: [], latestImportIds: [], draft: [], manifest: null, imageAssets: [], hostingSettings: null, uploadJournal: {}, lastTestUpload: null, preparationRows: [] };
  if (!backup || !Array.isArray(backup.library)) throw new Error('Tệp sao lưu không có thư viện hợp lệ.');
  return {
    ...backup,
    session: Array.isArray(backup.session) ? backup.session : [],
    latestImportIds: Array.isArray(backup.latestImportIds) ? backup.latestImportIds : [],
    draft: Array.isArray(backup.draft) ? backup.draft : [],
    manifest: backup.manifest ?? null,
    imageAssets: Array.isArray(backup.imageAssets) ? backup.imageAssets : [],
    hostingSettings: cleanHostingSettings(backup.hostingSettings),
    uploadJournal: cleanJournalObject(backup.uploadJournal),
    lastTestUpload: backup.lastTestUpload && typeof backup.lastTestUpload === 'object' ? backup.lastTestUpload : null,
    preparationRows: Array.isArray(backup.preparationRows) ? backup.preparationRows : [],
  };
}
export function previewBackupMerge(current, backup) { const parsed = parseBackup(backup); const result = mergeLibraryRecords(current, parsed.library, () => 'preview'); return { added: result.added, updated: result.updated, total: result.library.length, backup: parsed }; }
export function restoreBackupMerge(current, backup, makeId) {
  const parsed = parseBackup(backup);
  const result = mergeLibraryRecords(current, parsed.library, makeId);
  return {
    ...result,
    session: parsed.session,
    draft: parsed.draft,
    manifest: parsed.manifest,
    imageAssets: parsed.imageAssets,
    hostingSettings: parsed.hostingSettings,
    uploadJournal: parsed.uploadJournal,
    lastTestUpload: parsed.lastTestUpload,
    preparationRows: parsed.preparationRows,
  };
}
export function deleteLibraryRecords(library, ids) { const wanted = new Set(ids ?? []); const records = library.map((record, index) => wanted.has(record.id) ? { record, index } : null).filter(Boolean); return { library: library.filter((row) => !wanted.has(row.id)), undo: records.length ? { records } : null }; }
export function deleteLibraryRecord(library, recordId) { const result = deleteLibraryRecords(library, [recordId]); return { library: result.library, undo: result.undo?.records[0] ? { record: result.undo.records[0].record, index: result.undo.records[0].index, records: result.undo.records } : null }; }
export function undoDelete(library, undo) { const records = undo?.records ?? (undo?.record ? [{ record: undo.record, index: undo.index }] : []); const next = [...library]; [...records].sort((a, b) => a.index - b.index).forEach(({ record, index }) => { if (!record || next.some((row) => row.id === record.id)) return; next.splice(Math.max(0, Math.min(index, next.length)), 0, record); }); return next; }
export function selectionState(selected, scopeIds) { const ids = [...new Set(scopeIds ?? [])]; if (!ids.length || !ids.some((id) => selected?.has(id))) return 'none'; return ids.every((id) => selected.has(id)) ? 'all' : 'partial'; }
export function toggleScopeSelection(selected, scopeIds) { const next = new Set(selected ?? []); const ids = [...new Set(scopeIds ?? [])]; const shouldSelect = selectionState(next, ids) !== 'all'; ids.forEach((id) => shouldSelect ? next.add(id) : next.delete(id)); return next; }

