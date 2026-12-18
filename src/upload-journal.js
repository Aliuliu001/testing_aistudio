export function makeJournalKey({ recordId, contentHash, cloudName, uploadPreset }) {
  const rec = String(recordId ?? '').trim();
  const hash = String(contentHash ?? '').trim().toLowerCase();
  const cloud = String(cloudName ?? '').trim().toLowerCase();
  const preset = String(uploadPreset ?? '').trim();
  if (!rec || !/^[a-f0-9]{64}$/.test(hash) || !cloud || !preset) return '';
  return `${rec}::${hash}::${cloud}::${preset}`;
}

export function normalizeJournal(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const next = {};
  for (const [key, entry] of Object.entries(raw)) {
    if (!entry || typeof entry !== 'object') continue;
    const status = entry.status === 'completed' || entry.status === 'uncertain' || entry.status === 'failed'
      ? entry.status
      : '';
    if (!status) continue;
    next[key] = {
      key,
      status,
      recordId: String(entry.recordId ?? '').trim(),
      contentHash: String(entry.contentHash ?? '').trim().toLowerCase(),
      cloudName: String(entry.cloudName ?? '').trim().toLowerCase(),
      uploadPreset: String(entry.uploadPreset ?? '').trim(),
      publicUrl: String(entry.publicUrl ?? '').trim(),
      assetId: String(entry.assetId ?? '').trim(),
      publicId: String(entry.publicId ?? '').trim(),
      version: String(entry.version ?? '').trim(),
      bytes: Number.isFinite(Number(entry.bytes)) ? Number(entry.bytes) : 0,
      originalName: String(entry.originalName ?? '').trim(),
      error: String(entry.error ?? '').trim(),
      updatedAt: String(entry.updatedAt ?? '').trim(),
    };
  }
  return next;
}

export function findCompletedJournalEntry(journal, { recordId, contentHash, cloudName, uploadPreset }) {
  const key = makeJournalKey({ recordId, contentHash, cloudName, uploadPreset });
  if (!key) return null;
  const entry = journal?.[key];
  if (!entry || entry.status !== 'completed') return null;
  if (!/^https:\/\//i.test(entry.publicUrl)) return null;
  return entry;
}

export function findJournalEntry(journal, { recordId, contentHash, cloudName, uploadPreset }) {
  const key = makeJournalKey({ recordId, contentHash, cloudName, uploadPreset });
  if (!key) return null;
  return journal?.[key] ?? null;
}

export function recordJournalSuccess(journal, { recordId, contentHash, cloudName, uploadPreset, result }) {
  const key = makeJournalKey({ recordId, contentHash, cloudName, uploadPreset });
  if (!key) return normalizeJournal(journal);
  const next = { ...normalizeJournal(journal) };
  next[key] = {
    key,
    status: 'completed',
    recordId: String(recordId).trim(),
    contentHash: String(contentHash).trim().toLowerCase(),
    cloudName: String(cloudName).trim().toLowerCase(),
    uploadPreset: String(uploadPreset).trim(),
    publicUrl: String(result?.publicUrl ?? result?.secureUrl ?? '').trim(),
    assetId: String(result?.assetId ?? '').trim(),
    publicId: String(result?.publicId ?? result?.objectKey ?? '').trim(),
    version: String(result?.version ?? '').trim(),
    bytes: Number.isFinite(Number(result?.bytes)) ? Number(result.bytes) : 0,
    originalName: String(result?.originalName ?? '').trim(),
    error: '',
    updatedAt: String(result?.uploadedAt ?? new Date().toISOString()),
  };
  return next;
}

export function recordJournalUncertain(journal, { recordId, contentHash, cloudName, uploadPreset, originalName = '', error = '' }) {
  const key = makeJournalKey({ recordId, contentHash, cloudName, uploadPreset });
  if (!key) return normalizeJournal(journal);
  const next = { ...normalizeJournal(journal) };
  next[key] = {
    key,
    status: 'uncertain',
    recordId: String(recordId).trim(),
    contentHash: String(contentHash).trim().toLowerCase(),
    cloudName: String(cloudName).trim().toLowerCase(),
    uploadPreset: String(uploadPreset).trim(),
    publicUrl: '',
    assetId: '',
    publicId: '',
    version: '',
    bytes: 0,
    originalName: String(originalName ?? '').trim(),
    error: String(error || 'Mất phản hồi sau khi gửi; ảnh có thể đã lên Cloudinary.'),
    updatedAt: new Date().toISOString(),
  };
  return next;
}

export function recordJournalFailure(journal, { recordId, contentHash, cloudName, uploadPreset, originalName = '', error = '' }) {
  const key = makeJournalKey({ recordId, contentHash, cloudName, uploadPreset });
  if (!key) return normalizeJournal(journal);
  const next = { ...normalizeJournal(journal) };
  next[key] = {
    key,
    status: 'failed',
    recordId: String(recordId).trim(),
    contentHash: String(contentHash).trim().toLowerCase(),
    cloudName: String(cloudName).trim().toLowerCase(),
    uploadPreset: String(uploadPreset).trim(),
    publicUrl: '',
    assetId: '',
    publicId: '',
    version: '',
    bytes: 0,
    originalName: String(originalName ?? '').trim(),
    error: String(error || 'Upload thất bại.'),
    updatedAt: new Date().toISOString(),
  };
  return next;
}

export function mergeJournals(current, incoming) {
  const left = normalizeJournal(current);
  const right = normalizeJournal(incoming);
  const merged = { ...left };
  for (const [key, entry] of Object.entries(right)) {
    const existing = merged[key];
    if (!existing) {
      merged[key] = entry;
      continue;
    }
    if (existing.status === 'completed' && entry.status !== 'completed') continue;
    if (entry.status === 'completed' || (entry.updatedAt && entry.updatedAt > existing.updatedAt)) {
      merged[key] = entry;
    }
  }
  return merged;
}

export async function runSafeUploadBatch({
  items,
  cloudName,
  uploadPreset,
  concurrency = 2,
  maxConcurrency = 3,
  shouldStop = () => false,
  prepareItem,
  uploadItem,
  hasRecord,
  getJournal,
  setJournal,
  onRecordSuccess,
  onMetadataSaveError,
  onRecordDeletedMidUpload,
  onItemState,
  onProgress,
}) {
  const list = [...(items ?? [])];
  const limit = Math.max(1, Math.min(maxConcurrency, Number(concurrency) || 2));
  let cursor = 0;
  let completed = 0;
  let succeeded = 0;
  let failed = 0;
  let uncertain = 0;
  let metaSaveFailed = 0;
  let skipped = 0;
  let stopQueueTriggered = false;
  let stopReason = '';
  const results = new Array(list.length);

  async function processOne(item, index) {
    await onItemState?.(item, { state: 'uploading', error: '' });
    let prepared = null;
    try {
      prepared = await prepareItem(item);
      const contentHash = String(prepared?.contentHash ?? '').trim().toLowerCase();

      // Check local journal keyed by recordId + contentHash + cloudName + uploadPreset
      const journalNow = getJournal?.() ?? {};
      const completedEntry = findCompletedJournalEntry(journalNow, {
        recordId: item.recordId,
        contentHash,
        cloudName,
        uploadPreset,
      });

      let remoteResult;
      let reusedFromJournal = false;
      if (completedEntry) {
        reusedFromJournal = true;
        remoteResult = {
          provider: 'cloudinary',
          cloudName: completedEntry.cloudName,
          uploadPreset: completedEntry.uploadPreset,
          publicUrl: completedEntry.publicUrl,
          secureUrl: completedEntry.publicUrl,
          assetId: completedEntry.assetId,
          publicId: completedEntry.publicId,
          objectKey: completedEntry.publicId,
          version: completedEntry.version,
          bytes: completedEntry.bytes || prepared.bytes?.length || 0,
          mimeType: prepared.mimeType,
          originalName: item.fileName || completedEntry.originalName,
          contentHash,
          uploadedAt: completedEntry.updatedAt,
          deduplicated: true,
        };
      } else {
        remoteResult = await uploadItem(item, prepared);
      }

      // Guard against record deletion during an in-flight upload: NEVER assign URL to another record
      const recordStillExists = hasRecord ? hasRecord(item.recordId) : true;
      if (!recordStillExists) {
        try {
          const nextJournal = recordJournalSuccess(getJournal?.() ?? {}, {
            recordId: item.recordId,
            contentHash,
            cloudName,
            uploadPreset,
            result: remoteResult,
          });
          setJournal?.(nextJournal);
        } catch {
          // ignore storage failure while reporting deleted record
        }
        completed += 1;
        failed += 1;
        const deletedMsg = 'Từ đích đã bị xóa khỏi thư viện trong lúc đang tải ảnh; URL mới không được gắn sang từ khác.';
        await onRecordDeletedMidUpload?.(item, remoteResult, deletedMsg);
        await onItemState?.(item, { state: 'error', error: deletedMsg });
        results[index] = { ok: false, deletedMidUpload: true, item, value: remoteResult, error: deletedMsg };
        await onProgress?.({ completed, total: list.length, succeeded, failed, uncertain, metaSaveFailed, skipped, stopReason });
        return;
      }

      // Mark saved ONLY after BOTH upload response AND local library metadata save succeed!
      // If local save throws, retain remoteResult for recovery WITHOUT re-uploading another copy.
      try {
        await onRecordSuccess?.(item, remoteResult, prepared, { reusedFromJournal });
        const nextJournal = recordJournalSuccess(getJournal?.() ?? {}, {
          recordId: item.recordId,
          contentHash,
          cloudName,
          uploadPreset,
          result: remoteResult,
        });
        setJournal?.(nextJournal);
      } catch (saveErr) {
        const saveMsg = `Ảnh đã tải lên Cloudinary (${remoteResult.publicUrl}) nhưng lưu metadata cục bộ thất bại: ${saveErr?.message || 'lỗi lưu trình duyệt'}. Dùng nút "💾 Lưu lại metadata" để khôi phục mà không tải lại ảnh.`;
        completed += 1;
        metaSaveFailed += 1;
        await onMetadataSaveError?.(item, remoteResult, prepared, saveErr);
        await onItemState?.(item, {
          state: 'meta-save-error',
          error: saveMsg,
          pendingResult: remoteResult,
        });
        results[index] = {
          ok: false,
          metaSaveFailed: true,
          item,
          value: remoteResult,
          pendingResult: remoteResult,
          error: saveMsg,
        };
        await onProgress?.({ completed, total: list.length, succeeded, failed, uncertain, metaSaveFailed, skipped, stopReason });
        return;
      }

      completed += 1;
      succeeded += 1;
      await onItemState?.(item, {
        state: 'uploaded',
        error: remoteResult.namingWarning || '',
        result: remoteResult,
        deduplicated: reusedFromJournal || Boolean(remoteResult.deduplicated),
      });
      results[index] = {
        ok: true,
        reusedFromJournal,
        item,
        value: remoteResult,
        error: '',
      };
      await onProgress?.({ completed, total: list.length, succeeded, failed, uncertain, metaSaveFailed, skipped, stopReason });
    } catch (err) {
      const msg = String(err?.message || 'Upload thất bại.');
      const isUncertain = Boolean(err?.uncertain);
      const shouldHaltQueue = Boolean(err?.stopQueue);
      const contentHash = String(prepared?.contentHash ?? '').trim().toLowerCase();

      if (contentHash) {
        try {
          const curJournal = getJournal?.() ?? {};
          const nextJournal = isUncertain
            ? recordJournalUncertain(curJournal, {
              recordId: item.recordId,
              contentHash,
              cloudName,
              uploadPreset,
              originalName: item.fileName,
              error: msg,
            })
            : recordJournalFailure(curJournal, {
              recordId: item.recordId,
              contentHash,
              cloudName,
              uploadPreset,
              originalName: item.fileName,
              error: msg,
            });
          setJournal?.(nextJournal);
        } catch {
          // ignore localStorage errors when recording journal failure
        }
      }

      completed += 1;
      if (isUncertain) uncertain += 1;
      else failed += 1;

      if (shouldHaltQueue) {
        stopQueueTriggered = true;
        stopReason = msg;
      }

      await onItemState?.(item, {
        state: isUncertain ? 'uncertain' : 'error',
        error: msg,
      });
      results[index] = {
        ok: false,
        uncertain: isUncertain,
        stopQueue: shouldHaltQueue,
        item,
        value: null,
        error: msg,
      };
      await onProgress?.({ completed, total: list.length, succeeded, failed, uncertain, metaSaveFailed, skipped, stopReason });
    }
  }

  async function worker() {
    while (true) {
      if (stopQueueTriggered || shouldStop()) return;
      const idx = cursor;
      cursor += 1;
      if (idx >= list.length) return;
      await processOne(list[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(limit, list.length) }, () => worker());
  await Promise.all(workers);

  for (let i = 0; i < list.length; i += 1) {
    if (!results[i]) {
      skipped += 1;
      results[i] = {
        ok: false,
        skipped: true,
        item: list[i],
        value: null,
        error: stopReason ? 'Đã dừng hàng đợi do lỗi giới hạn/cấu hình.' : 'Đã tạm dừng trước khi gửi.',
      };
    }
  }

  return {
    total: list.length,
    completed,
    succeeded,
    failed,
    uncertain,
    metaSaveFailed,
    skipped,
    stopped: stopQueueTriggered || Boolean(shouldStop()),
    stopReason,
    results,
  };
}

