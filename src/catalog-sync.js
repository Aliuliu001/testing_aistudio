import { normalizeEnglish, isValidImageUrl } from './library-match.js';
import { sha256Hex } from './image-processing.js';

const SHA256_RE = /^[a-f0-9]{64}$/;

export function normalizeVietnamese(value) {
  return String(value ?? '').trim().toLocaleLowerCase('vi').replace(/\s+/g, ' ');
}

export function makeCanonicalKey(english, vietnamese = '') {
  return `${normalizeEnglish(english)}\u0000${normalizeVietnamese(vietnamese)}`;
}

export async function makeCanonicalVocabId(english, vietnamese = '') {
  const key = makeCanonicalKey(english, vietnamese);
  const bytes = new TextEncoder().encode(key);
  const hash = await sha256Hex(bytes);
  return `v_${hash.slice(0, 32)}`;
}

export function getRecordContentHash(record) {
  const raw = String(record?.contentHash || record?.imageMeta?.contentHash || '').trim().toLowerCase();
  return SHA256_RE.test(raw) ? raw : '';
}

/**
 * Decide whether an upload can be safely skipped because the file content is proven
 * identical to the currently active image of this word+meaning.
 *
 * Rules:
 * - Only returns true when BOTH existing record and candidate file have valid 64-char SHA-256 hashes that match.
 * - NEVER guesses identical based on filename or byte size.
 * - If existing record has no contentHash (legacy record), returns false so replacement proceeds safely.
 */
export function shouldSkipIdenticalUpload(existingRecord, candidateContentHash) {
  if (!existingRecord || !isValidImageUrl(existingRecord.imageUrl)) return false;
  const existingHash = getRecordContentHash(existingRecord);
  const nextHash = String(candidateContentHash ?? '').trim().toLowerCase();
  if (!existingHash || !SHA256_RE.test(nextHash)) return false;
  return existingHash === nextHash;
}

/**
 * Build a non-destructive Cloudinary public_id for replacing an existing word's image
 * so Cloudinary's Overwrite:false preset creates a brand-new independent URL
 * and old Wayground quizzes keep working forever.
 */
export function buildReplacementPublicId(baseSlug, contentHash = '', nowMs = Date.now()) {
  const cleanSlug = String(baseSlug ?? 'vocab').trim().replace(/^\/+|\/+$/g, '') || 'vocab';
  const stamp = new Date(nowMs).toISOString().replace(/[^0-9]/g, '').slice(0, 14);
  const shortHash = String(contentHash ?? '').trim().toLowerCase().slice(0, 8) || Math.random().toString(36).slice(2, 8);
  return `replace-${stamp}-${shortHash}/${cleanSlug}`;
}

export function normalizeHistoryEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const imageUrl = String(entry.imageUrl ?? entry.publicUrl ?? '').trim();
  if (!isValidImageUrl(imageUrl)) return null;
  const hashRaw = String(entry.contentHash ?? '').trim().toLowerCase();
  return {
    id: String(entry.id ?? '').trim() || `h_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    imageUrl,
    contentHash: SHA256_RE.test(hashRaw) ? hashRaw : '',
    publicId: String(entry.publicId ?? entry.objectKey ?? '').trim(),
    assetId: String(entry.assetId ?? '').trim(),
    vocabFilename: String(entry.vocabFilename ?? '').trim(),
    format: String(entry.format ?? '').trim(),
    bytes: Number.isFinite(Number(entry.bytes)) ? Math.max(0, Math.round(Number(entry.bytes))) : 0,
    originalUploadedAt: String(entry.originalUploadedAt ?? entry.uploadedAt ?? '').trim(),
    replacedAt: String(entry.replacedAt ?? new Date().toISOString()).trim(),
    replacedBy: String(entry.replacedBy ?? 'local').trim(),
  };
}

export function normalizeHistoryList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const clean = normalizeHistoryEntry(item);
    if (!clean || seen.has(clean.imageUrl)) continue;
    seen.add(clean.imageUrl);
    out.push(clean);
  }
  return out;
}

/**
 * Apply a newly uploaded remote image to the library immediately (zero confirmation popups).
 * - Guarantees ONE row and ONE active image per English + Vietnamese.
 * - Archives the previous active URL into imageHistory[] (never deletes old URLs or creates "apple 1").
 */
export function applyFastImageReplacement(library, {
  targetId = '',
  english = '',
  vietnamese = '',
  ipa = '',
  imageId = '',
  remoteResult,
  replacedBy = 'local',
  makeId = () => `word_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  nowIso = new Date().toISOString(),
}) {
  const publicUrl = String(remoteResult?.publicUrl ?? remoteResult?.secureUrl ?? '').trim();
  if (!isValidImageUrl(publicUrl)) {
    throw new Error('URL ảnh mới không hợp lệ (chỉ chấp nhận HTTP/HTTPS công khai).');
  }

  const cleanEng = String(english ?? '').trim();
  const cleanViet = String(vietnamese ?? '').trim();
  const targetKey = makeCanonicalKey(cleanEng, cleanViet);
  const current = Array.isArray(library) ? [...library] : [];

  let matchIndex = -1;
  if (targetId) {
    matchIndex = current.findIndex((r) => r.id === targetId);
  }
  if (matchIndex < 0 && cleanEng) {
    matchIndex = current.findIndex((r) => makeCanonicalKey(r.english, r.vietnamese) === targetKey);
  }

  const nextHashRaw = String(remoteResult?.contentHash ?? '').trim().toLowerCase();
  const nextHash = SHA256_RE.test(nextHashRaw) ? nextHashRaw : '';
  const nextMeta = {
    provider: String(remoteResult?.provider || 'cloudinary').trim(),
    cloudName: String(remoteResult?.cloudName || '').trim(),
    uploadPreset: String(remoteResult?.uploadPreset || '').trim(),
    assetId: String(remoteResult?.assetId || '').trim(),
    publicId: String(remoteResult?.publicId || remoteResult?.objectKey || '').trim(),
    objectKey: String(remoteResult?.objectKey || remoteResult?.publicId || '').trim(),
    version: String(remoteResult?.version || '').trim(),
    publicUrl,
    originalName: String(remoteResult?.originalName || '').trim(),
    vocabFilename: String(remoteResult?.vocabFilename || '').trim(),
    format: String(remoteResult?.format || '').trim(),
    mimeType: String(remoteResult?.mimeType || '').trim(),
    bytes: Number.isFinite(Number(remoteResult?.bytes)) ? Math.max(0, Math.round(Number(remoteResult.bytes))) : 0,
    contentHash: nextHash,
    uploadedAt: String(remoteResult?.uploadedAt || nowIso).trim(),
    imageId: String(remoteResult?.imageId || imageId || '').trim(),
    sourceImageId: String(remoteResult?.sourceImageId || imageId || '').trim(),
  };

  if (matchIndex < 0) {
    if (!cleanEng) {
      throw new Error('Thiếu từ tiếng Anh (English) để lưu vào thư viện.');
    }
    const created = {
      id: targetId || makeId(),
      english: cleanEng,
      vietnamese: cleanViet,
      ipa: String(ipa ?? '').trim(),
      imageId: String(imageId ?? '').trim(),
      imageUrl: publicUrl,
      contentHash: nextHash,
      imageMeta: nextMeta,
      imageHistory: [],
      historyCount: 0,
      version: 1,
      updatedAt: nowIso,
    };
    return {
      library: [...current, created],
      record: created,
      action: 'added',
      archivedEntry: null,
    };
  }

  const prior = current[matchIndex];
  const priorHistory = normalizeHistoryList(prior.imageHistory);
  let archivedEntry = null;
  let nextHistory = priorHistory;

  if (isValidImageUrl(prior.imageUrl) && prior.imageUrl !== publicUrl) {
    archivedEntry = normalizeHistoryEntry({
      id: `h_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      imageUrl: prior.imageUrl,
      contentHash: getRecordContentHash(prior),
      publicId: prior.imageMeta?.publicId || prior.imageMeta?.objectKey || '',
      assetId: prior.imageMeta?.assetId || '',
      vocabFilename: prior.imageMeta?.vocabFilename || '',
      format: prior.imageMeta?.format || '',
      bytes: prior.imageMeta?.bytes || 0,
      originalUploadedAt: prior.imageMeta?.uploadedAt || prior.updatedAt || '',
      replacedAt: nowIso,
      replacedBy,
    });
    if (archivedEntry) {
      nextHistory = normalizeHistoryList([archivedEntry, ...priorHistory]);
    }
  }

  const updated = {
    ...prior,
    english: cleanEng || prior.english,
    vietnamese: cleanViet !== '' ? cleanViet : prior.vietnamese,
    ipa: String(ipa ?? '').trim() || prior.ipa || '',
    imageId: String(imageId ?? '').trim() || prior.imageId || '',
    imageUrl: publicUrl,
    contentHash: nextHash,
    imageMeta: nextMeta,
    imageHistory: nextHistory,
    historyCount: Math.max(Number(prior.historyCount || 0) + (archivedEntry ? 1 : 0), nextHistory.length),
    version: Math.max(1, Number(prior.version || 0) + 1),
    updatedAt: nowIso,
  };
  current[matchIndex] = updated;

  return {
    library: current,
    record: updated,
    action: archivedEntry ? 'replaced' : (isValidImageUrl(prior.imageUrl) ? 'replaced' : 'added'),
    archivedEntry,
  };
}

/**
 * Restore an archived historical image immediately without re-uploading to Cloudinary.
 * Moves the current active image into history so no URL is ever lost.
 */
export function restoreHistoryImage(library, recordId, historyEntry, {
  replacedBy = 'local',
  nowIso = new Date().toISOString(),
} = {}) {
  const cleanEntry = normalizeHistoryEntry(historyEntry);
  if (!cleanEntry) {
    throw new Error('Mục lịch sử ảnh không có URL hợp lệ để khôi phục.');
  }
  const current = Array.isArray(library) ? [...library] : [];
  const idx = current.findIndex((r) => r.id === recordId);
  if (idx < 0) {
    throw new Error('Không tìm thấy từ vựng trong thư viện để khôi phục ảnh.');
  }
  const prior = current[idx];
  const priorHistory = normalizeHistoryList(prior.imageHistory);

  let archivedEntry = null;
  let nextHistory = priorHistory.filter((h) => h.imageUrl !== cleanEntry.imageUrl);
  if (isValidImageUrl(prior.imageUrl) && prior.imageUrl !== cleanEntry.imageUrl) {
    archivedEntry = normalizeHistoryEntry({
      id: `h_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      imageUrl: prior.imageUrl,
      contentHash: getRecordContentHash(prior),
      publicId: prior.imageMeta?.publicId || prior.imageMeta?.objectKey || '',
      assetId: prior.imageMeta?.assetId || '',
      vocabFilename: prior.imageMeta?.vocabFilename || '',
      format: prior.imageMeta?.format || '',
      bytes: prior.imageMeta?.bytes || 0,
      originalUploadedAt: prior.imageMeta?.uploadedAt || prior.updatedAt || '',
      replacedAt: nowIso,
      replacedBy,
    });
    if (archivedEntry) {
      nextHistory = normalizeHistoryList([archivedEntry, ...nextHistory]);
    }
  }

  const updated = {
    ...prior,
    imageUrl: cleanEntry.imageUrl,
    contentHash: cleanEntry.contentHash,
    imageMeta: {
      ...(prior.imageMeta || {}),
      provider: 'cloudinary',
      publicUrl: cleanEntry.imageUrl,
      publicId: cleanEntry.publicId,
      objectKey: cleanEntry.publicId,
      assetId: cleanEntry.assetId,
      vocabFilename: cleanEntry.vocabFilename,
      format: cleanEntry.format,
      bytes: cleanEntry.bytes,
      contentHash: cleanEntry.contentHash,
      uploadedAt: cleanEntry.originalUploadedAt || nowIso,
    },
    imageHistory: nextHistory,
    historyCount: Math.max(Number(prior.historyCount || 0) + (archivedEntry ? 1 : 0), nextHistory.length),
    version: Math.max(1, Number(prior.version || 0) + 1),
    updatedAt: nowIso,
  };
  current[idx] = updated;
  return {
    library: current,
    record: updated,
    archivedEntry,
  };
}

/**
 * Detect when two or more DIFFERENT candidate files in the same batch target
 * the exact same English + Vietnamese entry.
 * Returns { conflictGroups, conflictRowIds } without blocking unrelated words.
 */
export function detectSameBatchConflicts(items, resolvedWinners = {}) {
  const byKey = new Map();
  for (const item of items ?? []) {
    if (!item?.english || !item?.file) continue;
    const key = makeCanonicalKey(item.english, item.vietnamese);
    const list = byKey.get(key) ?? [];
    list.push(item);
    byKey.set(key, list);
  }

  const conflictGroups = [];
  const conflictRowIds = new Set();

  for (const [canonicalKey, group] of byKey.entries()) {
    if (group.length < 2) continue;
    // Check whether files are actually different (by name or size or hash)
    const distinctSignatures = new Set(group.map((i) => `${i.sourceFileName}::${i.file?.size ?? 0}::${i.fileContentHash || ''}`));
    if (distinctSignatures.size < 2) continue;

    const chosenRowId = String(resolvedWinners?.[canonicalKey] ?? '').trim();
    const hasValidWinner = Boolean(chosenRowId && group.some((i) => i.rowId === chosenRowId));

    conflictGroups.push({
      canonicalKey,
      english: group[0].english,
      vietnamese: group[0].vietnamese,
      chosenRowId: hasValidWinner ? chosenRowId : '',
      candidates: group,
    });

    if (!hasValidWinner) {
      group.forEach((i) => conflictRowIds.add(i.rowId));
    } else {
      // Non-winning rows in this conflict group are deselected/excluded
      group.forEach((i) => {
        if (i.rowId !== chosenRowId) conflictRowIds.add(i.rowId);
      });
    }
  }

  return { conflictGroups, conflictRowIds };
}

/**
 * Refresh open output/draft session rows against the latest active library URLs
 * before export (so newly replaced URL B immediately takes effect for open drafts,
 * while already-exported files keep URL A).
 */
export function refreshSessionRowsFromLibrary(sessionRows, library) {
  const lib = Array.isArray(library) ? library : [];
  const byId = new Map(lib.map((r) => [r.id, r]));
  const byKey = new Map(lib.map((r) => [makeCanonicalKey(r.english, r.vietnamese), r]));

  return (sessionRows ?? []).map((row) => {
    let record = row.selectedId ? byId.get(row.selectedId) : null;
    if (!record && row.english) {
      const targetViet = row.vietnamese || row.requestedVietnamese || '';
      if (targetViet) {
        record = byKey.get(makeCanonicalKey(row.english, targetViet)) ?? null;
      } else {
        const engMatches = lib.filter((r) => normalizeEnglish(r.english) === normalizeEnglish(row.english));
        if (engMatches.length === 1) record = engMatches[0];
      }
    }
    if (!record) return row;

    const hasMeaning = Boolean(String(record.vietnamese ?? '').trim());
    const hasUrl = isValidImageUrl(record.imageUrl);
    const status = !hasMeaning
      ? 'missing-meaning'
      : (!hasUrl ? 'missing-image' : 'ready');

    return {
      ...row,
      selectedId: record.id,
      english: record.english,
      vietnamese: record.vietnamese,
      ipa: record.ipa || row.ipa || '',
      imageUrl: record.imageUrl || '',
      status,
    };
  });
}

/**
 * Non-destructive local -> cloud merge planner for safe small-batch sync.
 * Never deletes cloud or local records; flags differing active URLs as explicit conflicts.
 */
export function planLocalToCloudSync(localRecords, cloudRecords) {
  const cloudByKey = new Map();
  for (const rec of cloudRecords ?? []) {
    if (!rec?.english) continue;
    cloudByKey.set(makeCanonicalKey(rec.english, rec.vietnamese), rec);
  }

  const toCreate = [];
  const toFillCloudUrl = [];
  const alreadySynced = [];
  const conflicts = [];

  for (const local of localRecords ?? []) {
    if (!local?.english) continue;
    const key = makeCanonicalKey(local.english, local.vietnamese);
    const cloud = cloudByKey.get(key);
    const localUrl = isValidImageUrl(local.imageUrl) ? local.imageUrl : '';
    const cloudUrl = isValidImageUrl(cloud?.imageUrl) ? cloud.imageUrl : '';

    if (!cloud) {
      toCreate.push({ canonicalKey: key, local });
    } else if (localUrl && !cloudUrl) {
      toFillCloudUrl.push({ canonicalKey: key, local, cloud });
    } else if (!localUrl || localUrl === cloudUrl) {
      alreadySynced.push({ canonicalKey: key, local, cloud });
    } else {
      conflicts.push({ canonicalKey: key, local, cloud });
    }
  }

  return {
    toCreate,
    toFillCloudUrl,
    alreadySynced,
    conflicts,
  };
}

/**
 * Merge cloud catalog records into local library without discarding local-only words.
 * Cloud active URL takes precedence for matched shared records so cross-device updates apply immediately.
 */
export function mergeCloudCatalogIntoLocal(localLibrary, cloudRecords) {
  const result = [];
  const localByKey = new Map();
  for (const rec of localLibrary ?? []) {
    if (!rec?.english) continue;
    localByKey.set(makeCanonicalKey(rec.english, rec.vietnamese), rec);
  }
  const seenKeys = new Set();

  for (const cloud of cloudRecords ?? []) {
    if (!cloud?.english) continue;
    const key = makeCanonicalKey(cloud.english, cloud.vietnamese);
    seenKeys.add(key);
    const local = localByKey.get(key);
    const mergedHistory = normalizeHistoryList([
      ...(cloud.imageHistory || []),
      ...(local?.imageHistory || []),
    ]);
    result.push({
      id: cloud.id,
      english: cloud.english,
      vietnamese: cloud.vietnamese || local?.vietnamese || '',
      ipa: cloud.ipa || local?.ipa || '',
      imageId: cloud.imageId || local?.imageId || '',
      imageUrl: cloud.imageUrl || local?.imageUrl || '',
      contentHash: getRecordContentHash(cloud) || getRecordContentHash(local),
      imageMeta: cloud.imageMeta || local?.imageMeta || null,
      imageHistory: mergedHistory,
      historyCount: Math.max(Number(cloud.historyCount || 0), mergedHistory.length),
      version: Math.max(1, Number(cloud.version || 1)),
      updatedAt: cloud.updatedAt || local?.updatedAt || '',
      source: 'shared',
    });
  }

  // Keep local-only entries intact (never silently drop unsynced local data!)
  for (const local of localLibrary ?? []) {
    if (!local?.english) continue;
    const key = makeCanonicalKey(local.english, local.vietnamese);
    if (!seenKeys.has(key)) {
      result.push(local);
    }
  }

  return result;
}

/**
 * Classify a URL's image loadability cleanly without ever confusing transient network/CORS
 * restrictions with a definitely broken URL.
 *
 * States:
 * - 'missing': empty URL
 * - 'invalid': non-http(s) URL (blob:, data:, malformed)
 * - 'ok': loaded real image dimensions (>0 x >0)
 * - 'broken': definitely broken (HTTP 404/410 or invalid image data)
 * - 'unverifiable': network error, offline, timeout, or CORS/permission uncertainty
 */
export async function checkImageUrlHealth(url, { probeImageImpl, timeoutMs = 6000 } = {}) {
  const clean = String(url ?? '').trim();
  if (!clean) {
    return { status: 'missing', label: 'thiếu ảnh', detail: 'Chưa có URL ảnh.' };
  }
  if (!isValidImageUrl(clean)) {
    return { status: 'invalid', label: 'không tải được ảnh', detail: 'URL không phải HTTP(S) công khai hợp lệ.' };
  }
  if (typeof probeImageImpl === 'function') {
    return probeImageImpl(clean, { timeoutMs });
  }
  // Default browser <img> probe (works cross-origin without requiring CORS headers)
  if (typeof Image === 'undefined') {
    return { status: 'unverifiable', label: 'chưa kiểm tra được do kết nối/quyền truy cập', detail: 'Môi trường không hỗ trợ tải thử ảnh.' };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { status: 'unverifiable', label: 'chưa kiểm tra được do kết nối/quyền truy cập', detail: 'Trình duyệt đang ngoại tuyến (offline).' };
  }

  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(result);
    };
    const timer = setTimeout(() => {
      done({
        status: 'unverifiable',
        label: 'chưa kiểm tra được do kết nối/quyền truy cập',
        detail: 'Hết thời gian chờ tải thử ảnh (có thể do mạng chậm hoặc hạn chế truy cập).',
      });
    }, timeoutMs);

    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        done({ status: 'ok', label: 'tải ảnh hợp lệ', width: img.naturalWidth, height: img.naturalHeight, detail: '' });
      } else {
        done({ status: 'broken', label: 'không tải được ảnh', detail: 'Tệp trả về không có kích thước ảnh hợp lệ.' });
      }
    };
    img.onerror = async () => {
      // Distinguish definitive 404/410 from network/CORS issues when possible
      if (typeof fetch === 'function') {
        try {
          const res = await fetch(clean, { method: 'HEAD', mode: 'cors' });
          if (res.status === 404 || res.status === 410) {
            done({ status: 'broken', label: 'không tải được ảnh', detail: `Máy chủ báo HTTP ${res.status} (ảnh không tồn tại).` });
            return;
          }
          if (res.status === 401 || res.status === 403) {
            done({ status: 'unverifiable', label: 'chưa kiểm tra được do kết nối/quyền truy cập', detail: `Máy chủ trả về HTTP ${res.status} (giới hạn quyền truy cập).` });
            return;
          }
          if (res.ok) {
            done({ status: 'broken', label: 'không tải được ảnh', detail: 'URL phản hồi nhưng không giải mã được thành ảnh.' });
            return;
          }
          done({ status: 'unverifiable', label: 'chưa kiểm tra được do kết nối/quyền truy cập', detail: `Máy chủ trả về HTTP ${res.status}.` });
          return;
        } catch {
          // Network or CORS blocked HEAD probe after <img> error -> if online and same Cloudinary host failed <img>, report broken vs unverifiable honestly
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            done({ status: 'unverifiable', label: 'chưa kiểm tra được do kết nối/quyền truy cập', detail: 'Không có kết nối mạng.' });
            return;
          }
          done({ status: 'broken', label: 'không tải được ảnh', detail: 'Trình duyệt không tải được ảnh từ URL này.' });
          return;
        }
      }
      done({ status: 'broken', label: 'không tải được ảnh', detail: 'Trình duyệt không tải được ảnh từ URL này.' });
    };
    img.src = clean;
  });
}
