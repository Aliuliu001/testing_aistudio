import { normalizeEnglish, isValidImageUrl } from './library-match.js';
import { isIgnoredArchiveEntry, isSupportedImageFilename, parseNumericImageKey } from './image-match.js';
import { detectImageFormat, IMAGE_LIMITS } from './image-processing.js';

const SUPPORTED_EXT_RE = /\.(jpe?g|png|webp|gif)$/i;
const WINDOWS_RESERVED_BASENAMES = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
]);

/**
 * Normalize a source Canva ID_Anh reference.
 * Accepts "20", " 20 ", "20.png", "020.JPG", etc.
 * Returns canonical positive integer string ("20") or "" if invalid.
 * NEVER falls back to STT or row position.
 */
export function normalizeSourceImageId(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  // Reject path traversal or directory prefixes in ID_Anh
  if (raw.includes('/') || raw.includes('\\') || raw.includes('..')) return '';
  const stripped = raw.replace(SUPPORTED_EXT_RE, '').trim();
  if (!/^\d+$/.test(stripped)) return '';
  const num = Number(stripped);
  return Number.isSafeInteger(num) && num > 0 ? String(num) : '';
}

/**
 * Check whether a ZIP entry path is safe (no traversal, no absolute path, no control chars).
 */
export function isSafeZipEntryPath(entryPath) {
  const raw = String(entryPath ?? '');
  if (!raw || raw.includes('\0')) return false;
  const normalized = raw.replaceAll('\\', '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return false;
  const segments = normalized.split('/');
  if (segments.some((seg) => seg === '..')) return false;
  return true;
}

/**
 * Extract canonical extension from filename (preserving actual format: jpg, png, webp, gif).
 */
export function extensionFromFilename(filename) {
  const match = String(filename ?? '').trim().match(/\.([a-z0-9]+)$/i);
  if (!match) return '';
  const ext = match[1].toLowerCase();
  return ext === 'jpeg' ? 'jpg' : ext;
}

/**
 * Build a safe ASCII vocabulary slug without stemming, removing articles, or singularizing.
 * "apple" -> "apple", "an apple" -> "an-apple", "apples" -> "apples".
 */
export function slugifyVocabulary(value) {
  const raw = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!raw) return { slug: '', wasSanitized: false, reservedAdjusted: false };
  const ascii = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
  let slug = ascii
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);

  let reservedAdjusted = false;
  if (WINDOWS_RESERVED_BASENAMES.has(slug)) {
    slug = `word-${slug}`;
    reservedAdjusted = true;
  }
  const wasSanitized = slug !== raw.toLowerCase().replace(/\s+/g, '-') || reservedAdjusted;
  return { slug, wasSanitized, reservedAdjusted };
}

/**
 * Normalize Vietnamese meaning into a safe folder/namespace token for disambiguating
 * distinct entries that share the same English word or sanitized basename.
 */
export function slugifyMeaningNamespace(vietnamese, fallbackToken = 'alt') {
  const { slug } = slugifyVocabulary(vietnamese);
  return slug || fallbackToken;
}

/**
 * Inspect ZIP / dropped image file list safely.
 * Filters out system metadata, rejects unsafe paths & unsupported extensions,
 * and groups valid image files by numeric ID_Anh key (detecting duplicates across folders).
 */
export function inspectSourceImageFiles(files) {
  const validFiles = [];
  const unsafePaths = [];
  const unsupportedFiles = [];
  const bySourceId = new Map();

  for (const entry of files ?? []) {
    const fileObj = typeof entry === 'string'
      ? { name: entry, size: 0 }
      : { ...entry, name: String(entry?.name ?? '') };

    if (!fileObj.name || isIgnoredArchiveEntry(fileObj.name)) continue;

    if (!isSafeZipEntryPath(fileObj.name)) {
      unsafePaths.push(fileObj.name);
      continue;
    }
    if (!isSupportedImageFilename(fileObj.name)) {
      unsupportedFiles.push(fileObj.name);
      continue;
    }

    const sourceId = parseNumericImageKey(fileObj.name);
    const ext = extensionFromFilename(fileObj.name);
    const enriched = {
      ...fileObj,
      baseName: fileObj.name.replaceAll('\\', '/').split('/').pop() ?? fileObj.name,
      sourceId,
      ext,
    };
    validFiles.push(enriched);

    if (sourceId) {
      const list = bySourceId.get(sourceId) ?? [];
      list.push(enriched);
      bySourceId.set(sourceId, list);
    }
  }

  const duplicateSourceIds = [...bySourceId.entries()]
    .filter(([, list]) => list.length > 1)
    .map(([id, list]) => ({ sourceId: id, files: list.map((f) => f.name) }))
    .sort((a, b) => Number(a.sourceId) - Number(b.sourceId));

  return {
    validFiles,
    unsafePaths,
    unsupportedFiles,
    bySourceId,
    duplicateSourceIds,
  };
}

/**
 * Normalize preparation rows while preserving stable rowId and recalculating display-only STT (1..N).
 * Reordering rows and recalculating STT NEVER alters associations.
 */
export function renumberPreparationRows(rows, makeRowId = (i) => `prep_${i + 1}`) {
  return (rows ?? []).map((row, index) => ({
    rowId: String(row?.rowId ?? '').trim() || makeRowId(index),
    stt: String(index + 1),
    english: String(row?.english ?? '').trim(),
    vietnamese: String(row?.vietnamese ?? '').trim(),
    ipa: String(row?.ipa ?? '').trim(),
    sourceImageId: normalizeSourceImageId(row?.sourceImageId ?? row?.imageId ?? ''),
    rawSourceImageId: String(row?.rawSourceImageId ?? row?.sourceImageId ?? row?.imageId ?? '').trim(),
    manualFileName: String(row?.manualFileName ?? '').trim(),
    existingAction: row?.existingAction === 'replace' || row?.existingAction === 'keep' || row?.existingAction === 'separate'
      ? row.existingAction
      : '',
    existingTargetId: String(row?.existingTargetId ?? '').trim(),
    selected: typeof row?.selected === 'boolean' ? row.selected : null,
    imageUrl: String(row?.imageUrl ?? '').trim(),
  }));
}

/**
 * Reorder preparation rows (e.g. sort by English, Vietnamese, or custom comparator)
 * and recalculate display-only STT without losing rowId or sourceImageId associations.
 */
export function reorderPreparationRows(rows, comparator) {
  const copy = [...(rows ?? [])];
  if (typeof comparator === 'function') copy.sort(comparator);
  return renumberPreparationRows(copy);
}

function normalizedMeaning(value) {
  return String(value ?? '').trim().toLocaleLowerCase('vi').replace(/\s+/g, ' ');
}

/**
 * Match preparation rows against extracted ZIP/image files strictly by ID_Anh
 * (NEVER by STT, ZIP order, alphabetical order, or row position).
 * Also computes vocabulary-based output filenames, detects collisions, and flags
 * existing library entries (exact same word+meaning vs same word with different meaning).
 */
export function buildPreparationMatchPlan(prepRows, files, library = [], options = {}) {
  const fastReplace = Boolean(options?.fastReplace);
  const fileHashes = options?.fileHashes instanceof Map
    ? options.fileHashes
    : new Map(Object.entries(options?.fileHashes ?? {}));
  const resolvedConflictWinners = options?.resolvedConflictWinners ?? {};

  const rows = renumberPreparationRows(prepRows);
  const inspected = inspectSourceImageFiles(files);
  const duplicateIdSet = new Set(inspected.duplicateSourceIds.map((d) => d.sourceId));
  const filesByName = new Map(inspected.validFiles.map((f) => [f.name, f]));

  const usedFileNames = new Set();
  const warnings = [];

  if (inspected.unsafePaths.length) {
    warnings.push(`Đã chặn ${inspected.unsafePaths.length} đường dẫn ZIP không an toàn: ${inspected.unsafePaths.slice(0, 5).join(', ')}`);
  }
  if (inspected.unsupportedFiles.length) {
    warnings.push(`Bỏ qua ${inspected.unsupportedFiles.length} tệp không phải ảnh hợp lệ (chỉ nhận PNG, JPG, WebP, GIF): ${inspected.unsupportedFiles.slice(0, 5).join(', ')}`);
  }
  if (inspected.duplicateSourceIds.length) {
    warnings.push(
      `Trùng ID_Anh trong ZIP (không tự chọn): ${inspected.duplicateSourceIds.map((d) => `${d.sourceId} (${d.files.join(' & ')})`).join('; ')}`,
    );
  }

  // Pass 1: match each row strictly by manualFileName (if chosen inline) or sourceImageId (ID_Anh)
  const items = rows.map((row) => {
    const normEng = normalizeEnglish(row.english);
    const normViet = normalizedMeaning(row.vietnamese);

    // Inspect existing library records matching exact normalized English
    const sameWordEntries = normEng
      ? (library ?? []).filter((rec) => normalizeEnglish(rec.english) === normEng)
      : [];
    const exactMatchEntry = sameWordEntries.find((rec) => normalizedMeaning(rec.vietnamese) === normViet) || null;
    const otherMeaningEntries = sameWordEntries.filter((rec) => rec !== exactMatchEntry);

    const existingHasValidUrl = Boolean(exactMatchEntry && isValidImageUrl(exactMatchEntry.imageUrl));
    const hasOtherMeaningConflict = !exactMatchEntry && otherMeaningEntries.length > 0;
    const isAmbiguousMissingMeaning = hasOtherMeaningConflict && !normViet;

    let matchedFile = null;
    let status = 'ready';
    let error = '';
    let duplicateChoices = [];

    if (!row.english) {
      status = 'invalid-row';
      error = 'Thiếu từ tiếng Anh (English).';
    } else if (row.manualFileName && filesByName.has(row.manualFileName)) {
      matchedFile = filesByName.get(row.manualFileName);
    } else if (!row.sourceImageId) {
      status = 'missing-id';
      error = row.rawSourceImageId
        ? `ID_Anh "${row.rawSourceImageId}" không hợp lệ (nhập số như 20 hoặc 20.png; không dùng STT).`
        : 'Thiếu ID_Anh (không tự ghép theo STT).';
    } else if (duplicateIdSet.has(row.sourceImageId)) {
      status = 'duplicate-id';
      duplicateChoices = inspected.bySourceId.get(row.sourceImageId) ?? [];
      error = `Có ${duplicateChoices.length} tệp trong ZIP cùng mang ID_Anh = ${row.sourceImageId}; hãy chọn đúng tệp thủ công.`;
    } else {
      const candidates = inspected.bySourceId.get(row.sourceImageId) ?? [];
      if (!candidates.length) {
        status = 'missing-image';
        error = files?.length
          ? `Không tìm thấy ảnh mang ID_Anh = ${row.sourceImageId} trong tệp đã thả.`
          : 'Chưa thả ZIP/ảnh để ghép.';
      } else {
        matchedFile = candidates[0];
      }
    }

    if (matchedFile) {
      usedFileNames.add(matchedFile.name);
    }

    const { slug: baseSlug, wasSanitized, reservedAdjusted } = slugifyVocabulary(row.english);
    const ext = matchedFile?.ext || 'png';
    const baseFilename = baseSlug ? `${baseSlug}.${ext}` : '';
    const fileContentHash = matchedFile
      ? String(matchedFile.contentHash || fileHashes.get(matchedFile.name) || '').trim().toLowerCase()
      : '';
    const existingHash = String(exactMatchEntry?.contentHash || exactMatchEntry?.imageMeta?.contentHash || '').trim().toLowerCase();
    const isIdenticalContent = Boolean(
      fastReplace
      && existingHasValidUrl
      && /^[a-f0-9]{64}$/.test(existingHash)
      && /^[a-f0-9]{64}$/.test(fileContentHash)
      && existingHash === fileContentHash,
    );

    // Determine existing library conflict handling
    let effectiveAction = row.existingAction;
    if (fastReplace) {
      if (existingHasValidUrl && !effectiveAction) {
        effectiveAction = isIdenticalContent ? 'keep' : 'replace';
      }
      if (hasOtherMeaningConflict && !effectiveAction) {
        // Distinct non-empty Vietnamese meaning -> valid separate word entry! Only empty meaning is ambiguous.
        effectiveAction = isAmbiguousMissingMeaning ? '' : 'separate';
      }
    } else {
      if (existingHasValidUrl && !effectiveAction) {
        effectiveAction = 'keep'; // Legacy default for backward-compatible unit tests
      }
      if (hasOtherMeaningConflict && !effectiveAction) {
        effectiveAction = '';
      }
    }

    if (matchedFile && status === 'ready') {
      if (!baseSlug) {
        status = 'invalid-name';
        error = 'Không thể tạo tên tệp an toàn từ từ tiếng Anh này.';
      } else if (isIdenticalContent) {
        status = 'identical-skip';
        error = '';
      } else if (existingHasValidUrl && effectiveAction === 'keep') {
        status = 'existing-keep';
        error = '';
      } else if (existingHasValidUrl && effectiveAction === 'replace' && fastReplace) {
        status = 'ready-replace';
        error = '';
      } else if (hasOtherMeaningConflict && !effectiveAction) {
        status = 'choose-meaning';
        error = isAmbiguousMissingMeaning
          ? `Từ "${row.english}" thiếu nghĩa tiếng Việt trong khi kho đã có: ${otherMeaningEntries.map((e) => e.vietnamese || '(trống)').join(', ')}. Hãy nhập nghĩa hoặc chọn mục tương ứng.`
          : `Từ "${row.english}" đã có trong kho với nghĩa khác (${otherMeaningEntries.map((e) => e.vietnamese || '(trống)').join(', ')}); hãy chọn "Tạo mục riêng" hoặc chọn mục sẵn có.`;
      }
    }

    const canApprove = Boolean(
      matchedFile
      && baseSlug
      && status !== 'invalid-row'
      && status !== 'missing-id'
      && status !== 'missing-image'
      && status !== 'duplicate-id'
      && status !== 'invalid-name'
      && status !== 'choose-meaning'
      && status !== 'identical-skip',
    );

    const defaultSelected = canApprove && (status === 'ready' || status === 'ready-replace');
    const selected = row.selected !== null
      ? (canApprove && status !== 'existing-keep' ? row.selected : (status === 'existing-keep' ? false : row.selected && canApprove))
      : defaultSelected;

    return {
      rowId: row.rowId,
      stt: row.stt,
      english: row.english,
      vietnamese: row.vietnamese,
      ipa: row.ipa,
      sourceImageId: row.sourceImageId,
      rawSourceImageId: row.rawSourceImageId,
      file: matchedFile,
      fileContentHash,
      sourceFileName: matchedFile?.name || '',
      ext,
      baseSlug,
      baseFilename,
      outputPath: baseFilename,
      desiredPublicId: baseSlug,
      wasSanitized,
      reservedAdjusted,
      hasCollision: false,
      collisionReason: '',
      duplicateChoices,
      existingMatch: exactMatchEntry,
      otherMeaningEntries,
      existingHasValidUrl,
      hasOtherMeaningConflict,
      isAmbiguousMissingMeaning,
      existingAction: effectiveAction,
      existingTargetId: row.existingTargetId || (exactMatchEntry?.id ?? ''),
      currentUrl: exactMatchEntry?.imageUrl || row.imageUrl || '',
      status,
      error,
      canApprove,
      selected,
    };
  });

  // Pass 1.5 (fastReplace): Detect two or more DIFFERENT files targeting the same English + Vietnamese in the same batch.
  // Never silently choose by file order; group ONLY conflicting rows into conflictGroups without blocking other words.
  const conflictGroups = [];
  if (fastReplace) {
    const byCanonical = new Map();
    for (const item of items) {
      if (!item.english || !item.file) continue;
      const key = `${normalizeEnglish(item.english)}\u0000${normalizedMeaning(item.vietnamese)}`;
      const list = byCanonical.get(key) ?? [];
      list.push(item);
      byCanonical.set(key, list);
    }
    for (const [canonicalKey, group] of byCanonical.entries()) {
      if (group.length < 2) continue;
      const distinctFiles = new Set(group.map((i) => `${i.sourceFileName}::${i.file?.size ?? 0}::${i.fileContentHash || ''}`));
      if (distinctFiles.size < 2) continue;

      const chosenRowId = String(resolvedConflictWinners[canonicalKey] ?? '').trim();
      const hasWinner = Boolean(chosenRowId && group.some((i) => i.rowId === chosenRowId));

      conflictGroups.push({
        canonicalKey,
        english: group[0].english,
        vietnamese: group[0].vietnamese,
        chosenRowId: hasWinner ? chosenRowId : '',
        candidates: group,
      });

      if (!hasWinner) {
        group.forEach((item) => {
          item.status = 'batch-conflict';
          item.canApprove = false;
          item.selected = false;
          item.error = `Có ${group.length} ảnh khác nhau cùng nhắm "${item.english}${item.vietnamese ? ` (${item.vietnamese})` : ''}" trong cùng lượt — chọn 1 ảnh ở bảng "Cần chọn ảnh".`;
        });
      } else {
        group.forEach((item) => {
          if (item.rowId !== chosenRowId) {
            item.status = 'batch-conflict-skipped';
            item.canApprove = false;
            item.selected = false;
            item.error = 'Đã bỏ qua vì chọn ảnh khác cho mục từ này trong bảng "Cần chọn ảnh".';
          }
        });
      }
    }
    const unresolvedCount = conflictGroups.filter((g) => !g.chosenRowId).length;
    if (unresolvedCount) {
      warnings.push(`Có ${unresolvedCount} mục từ bị trùng nhiều ảnh khác nhau trong cùng lượt — hãy chọn nhanh ở bảng "Cần chọn ảnh" bên dưới (các từ khác vẫn tải bình thường).`);
    }
  }

  // Pass 2: detect output filename / public_id collisions across rows (case, sanitization, same-word different meanings)
  const slugGroups = new Map();
  for (const item of items) {
    if (!item.baseSlug) continue;
    const list = slugGroups.get(item.baseSlug) ?? [];
    list.push(item);
    slugGroups.set(item.baseSlug, list);
  }

  // Also check if an entry is creating a separate record for an English word that ALREADY exists in library with another meaning
  const librarySlugs = new Map();
  for (const rec of library ?? []) {
    const { slug } = slugifyVocabulary(rec.english);
    if (!slug) continue;
    const list = librarySlugs.get(slug) ?? [];
    list.push(rec);
    librarySlugs.set(slug, list);
  }

  for (const [slug, group] of slugGroups.entries()) {
    const existingLibRecords = librarySlugs.get(slug) ?? [];
    // Only count distinct canonical meanings in batch as filename collision (same-batch conflict on identical word+meaning is handled above)
    const distinctCanonicalInGroup = new Set(group.map((g) => `${normalizeEnglish(g.english)}\u0000${normalizedMeaning(g.vietnamese)}`));
    const needsNamespaceForBatchCollision = distinctCanonicalInGroup.size > 1;
    const usedPaths = new Set();

    group.forEach((item, idx) => {
      const collidesWithOtherMeaningInLib = existingLibRecords.some(
        (rec) => rec.id !== item.existingTargetId && (
          normalizeEnglish(rec.english) !== normalizeEnglish(item.english)
          || normalizedMeaning(rec.vietnamese) !== normalizedMeaning(item.vietnamese)
        ),
      );

      if (!needsNamespaceForBatchCollision && !collidesWithOtherMeaningInLib) {
        return;
      }

      item.hasCollision = true;
      const reasonParts = [];
      if (needsNamespaceForBatchCollision) {
        const distinctDisplayWords = new Set(group.map((g) => g.english));
        if (distinctDisplayWords.size > 1) {
          reasonParts.push(`Trùng tên tệp sau chuẩn hóa (${slug})`);
        } else {
          reasonParts.push(`Cùng từ "${item.english}" khác nghĩa`);
        }
      }
      if (collidesWithOtherMeaningInLib) {
        reasonParts.push('Trùng tên gốc với mục nghĩa khác đã có trong kho');
      }
      item.collisionReason = `${reasonParts.join(' · ')} → tách thư mục theo nghĩa để không ghi đè (giữ tên gốc ${item.baseFilename}).`;

      let ns = slugifyMeaningNamespace(item.vietnamese, `meaning-${idx + 1}`);
      let candidatePath = `${ns}/${item.baseFilename}`;
      let candidatePublicId = `${ns}/${item.baseSlug}`;
      let suffix = 2;
      while (usedPaths.has(candidatePath)) {
        ns = `${slugifyMeaningNamespace(item.vietnamese, 'meaning')}-${suffix}`;
        candidatePath = `${ns}/${item.baseFilename}`;
        candidatePublicId = `${ns}/${item.baseSlug}`;
        suffix += 1;
      }
      usedPaths.add(candidatePath);
      item.outputPath = candidatePath;
      item.desiredPublicId = candidatePublicId;
    });

    if (needsNamespaceForBatchCollision) {
      warnings.push(
        `Phát hiện ${group.length} dòng có cùng tên tệp chuẩn hóa "${slug}" → đã tách theo thư mục nghĩa (${group.map((g) => g.outputPath).join(', ')}) để không ghi đè nhau.`,
      );
    }
  }

  // Extra unmatched files in ZIP
  const extraFiles = inspected.validFiles.filter((f) => !usedFileNames.has(f.name));
  if (extraFiles.length) {
    warnings.push(
      `Có ${extraFiles.length} ảnh thừa trong ZIP không khớp ID_Anh nào: ${extraFiles.slice(0, 8).map((f) => f.name).join(', ')}${extraFiles.length > 8 ? '…' : ''}`,
    );
  }

  const missingImages = items.filter((i) => i.status === 'missing-image');
  if (missingImages.length) {
    warnings.push(
      `Thiếu ${missingImages.length} ảnh trong ZIP cho ID_Anh: ${missingImages.slice(0, 8).map((i) => `${i.sourceImageId} (${i.english})`).join(', ')}${missingImages.length > 8 ? '…' : ''}`,
    );
  }

  const missingIds = items.filter((i) => i.status === 'missing-id');
  if (missingIds.length) {
    warnings.push(`Có ${missingIds.length} dòng thiếu/sai ID_Anh (hệ thống không tự ghép theo STT).`);
  }

  return {
    items,
    conflictGroups,
    extraFiles,
    unsafePaths: inspected.unsafePaths,
    unsupportedFiles: inspected.unsupportedFiles,
    duplicateSourceIds: inspected.duplicateSourceIds,
    warnings,
    summary: {
      totalRows: items.length,
      readyToUpload: items.filter((i) => i.status === 'ready' || i.status === 'ready-replace').length,
      readyNew: items.filter((i) => i.status === 'ready').length,
      readyReplace: items.filter((i) => i.status === 'ready-replace').length,
      identicalSkipped: items.filter((i) => i.status === 'identical-skip').length,
      batchConflicts: conflictGroups.filter((g) => !g.chosenRowId).length,
      existingKept: items.filter((i) => i.status === 'existing-keep').length,
      needsChoice: items.filter((i) => i.status === 'choose-meaning').length,
      missingImages: missingImages.length,
      missingIds: missingIds.length,
      duplicateIds: items.filter((i) => i.status === 'duplicate-id').length,
      extraFiles: extraFiles.length,
      collisions: items.filter((i) => i.hasCollision).length,
    },
  };
}

/**
 * Package approved renamed images into a ZIP archive with manifest.json and manifest.csv.
 * Validates real image bytes so extension ALWAYS matches actual image bytes (never renames JPG bytes to .png!).
 * Never silently overwrites colliding ZIP entries.
 */
export async function buildApprovedRenamedZip(items, JSZipCtor, options = {}) {
  if (typeof JSZipCtor !== 'function') {
    throw new Error('Thư viện JSZip chưa sẵn sàng.');
  }
  const zip = new JSZipCtor();
  const usedPaths = new Set();
  const included = [];
  const excluded = [];
  const manifestRows = [];

  for (const item of items ?? []) {
    if (!item.selected || !item.canApprove || !item.file || typeof item.file.getBytes !== 'function') {
      excluded.push({
        stt: item.stt,
        english: item.english,
        vietnamese: item.vietnamese,
        originalId: item.sourceImageId,
        reason: item.error || (item.selected ? 'Chưa đủ điều kiện duyệt' : 'Không được chọn'),
      });
      continue;
    }

    const bytes = await item.file.getBytes();
    if (bytes.length > IMAGE_LIMITS.MAX_IMAGE_BYTES) {
      excluded.push({
        stt: item.stt,
        english: item.english,
        vietnamese: item.vietnamese,
        originalId: item.sourceImageId,
        reason: `Vượt quá giới hạn dung lượng ${IMAGE_LIMITS.MAX_IMAGE_BYTES} byte`,
      });
      continue;
    }
    const detected = detectImageFormat(bytes);
    if (!detected) {
      excluded.push({
        stt: item.stt,
        english: item.english,
        vietnamese: item.vietnamese,
        originalId: item.sourceImageId,
        reason: 'Nội dung byte không phải ảnh PNG/JPG/WebP/GIF hợp lệ',
      });
      continue;
    }

    // Ensure the output filename extension strictly matches the actual image bytes!
    const actualExt = detected.ext; // 'png' | 'jpg' | 'webp' | 'gif'
    const dirPart = item.outputPath.includes('/') ? item.outputPath.slice(0, item.outputPath.lastIndexOf('/') + 1) : '';
    let finalPath = `${dirPart}${item.baseSlug}.${actualExt}`;

    // Never silently overwrite an existing ZIP entry
    if (usedPaths.has(finalPath)) {
      const ns = slugifyMeaningNamespace(item.vietnamese, `row-${item.stt}`);
      let candidate = `${ns}/${item.baseSlug}.${actualExt}`;
      let n = 2;
      while (usedPaths.has(candidate)) {
        candidate = `${ns}-${n}/${item.baseSlug}.${actualExt}`;
        n += 1;
      }
      finalPath = candidate;
    }
    usedPaths.add(finalPath);

    zip.file(finalPath, bytes);
    const entryMeta = {
      stt: item.stt,
      english: item.english,
      vietnamese: item.vietnamese,
      ipa: item.ipa || '',
      outputFilename: finalPath,
      originalIdAnh: item.sourceImageId,
      originalFileName: item.sourceFileName,
      format: actualExt,
      bytes: bytes.length,
      cloudinaryUrl: isValidImageUrl(item.uploadedUrl || item.currentUrl) ? (item.uploadedUrl || item.currentUrl) : '',
      cloudinaryPublicId: item.uploadedPublicId || item.existingMatch?.imageMeta?.publicId || '',
    };
    included.push(entryMeta);
    manifestRows.push(entryMeta);
  }

  if (!included.length) {
    throw new Error('Không có ảnh đã duyệt hợp lệ để đóng gói ZIP.');
  }

  const manifestJson = {
    format: 'waywall-renamed-images-manifest-v1',
    createdAt: new Date().toISOString(),
    includedCount: included.length,
    excludedCount: excluded.length,
    included: manifestRows,
    excluded,
    warnings: Array.isArray(options.warnings) ? options.warnings : [],
  };
  zip.file('manifest.json', JSON.stringify(manifestJson, null, 2));

  const csvEscape = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const csvLines = [
    ['STT', 'English', 'Vietnamese', 'IPA', 'OutputFilename', 'OriginalID_Anh', 'OriginalFileName', 'Format', 'CloudinaryURL'].join(','),
    ...manifestRows.map((r) => [
      r.stt, r.english, r.vietnamese, r.ipa, r.outputFilename, r.originalIdAnh, r.originalFileName, r.format, r.cloudinaryUrl,
    ].map(csvEscape).join(',')),
  ];
  zip.file('manifest.csv', `\uFEFF${csvLines.join('\n')}`);

  const zipBytes = await zip.generateAsync({ type: 'uint8array' });
  return {
    zipBytes,
    included,
    excluded,
    manifest: manifestJson,
  };
}
