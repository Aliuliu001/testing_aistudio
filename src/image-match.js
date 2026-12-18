export function imageIdFromFilename(filename) {
  const name = String(filename ?? '').split('/').pop() ?? '';
  const match = name.match(/^(\d+)\.(jpe?g|png|webp|gif)$/i);
  return match && Number(match[1]) > 0 ? String(Number(match[1])) : '';
}

export function matchZipImages(rows, filenames) {
  const byImageId = new Map(); const invalid = []; const duplicateIds = [];
  for (const filename of filenames ?? []) {
    const imageId = imageIdFromFilename(filename);
    if (!imageId) { invalid.push(filename); continue; }
    if (byImageId.has(imageId)) duplicateIds.push(imageId); else byImageId.set(imageId, filename);
  }
  const requested = [...new Set((rows ?? []).map((row) => String(row.imageId ?? '').trim()).filter(Boolean))];
  const mapped = (rows ?? []).filter((row) => requested.includes(String(row.imageId ?? '').trim()) && byImageId.has(String(row.imageId).trim())).map((row) => ({ recordId: row.id ?? '', imageId: String(row.imageId).trim(), file: byImageId.get(String(row.imageId).trim()) }));
  const missing = requested.filter((imageId) => !byImageId.has(imageId));
  const unmatched = [...byImageId.keys()].filter((imageId) => !requested.includes(imageId));
  return { mapped, missing, unmatched, duplicateIds: [...new Set(duplicateIds)], invalid, decodable: byImageId.size - new Set(duplicateIds).size };
}

const SUPPORTED_IMAGE_EXT = /\.(jpe?g|png|webp|gif)$/i;
const NATURAL_COLLATOR = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function isIgnoredArchiveEntry(filename) {
  const normalized = String(filename ?? '').replaceAll('\\', '/');
  const base = normalized.split('/').pop() ?? '';
  return !base || normalized.startsWith('__MACOSX/') || normalized.includes('/__MACOSX/') || base === '.DS_Store' || base.startsWith('._');
}

export function isSupportedImageFilename(filename) {
  const base = String(filename ?? '').replaceAll('\\', '/').split('/').pop() ?? '';
  return SUPPORTED_IMAGE_EXT.test(base);
}

export function parseNumericImageKey(filename) {
  const base = String(filename ?? '').replaceAll('\\', '/').split('/').pop() ?? '';
  if (!SUPPORTED_IMAGE_EXT.test(base)) return '';
  const match = base.match(/(?:^|\D)(\d+)(?=\.(?:jpe?g|png|webp|gif)$)/i);
  return match && Number(match[1]) > 0 ? String(Number(match[1])) : '';
}

export function compareNumericFilenames(a, b) {
  const keyA = parseNumericImageKey(a);
  const keyB = parseNumericImageKey(b);
  if (keyA && keyB && keyA !== keyB) return Number(keyA) - Number(keyB);
  if (keyA && !keyB) return -1;
  if (!keyA && keyB) return 1;
  return NATURAL_COLLATOR.compare(String(a ?? ''), String(b ?? ''));
}

export function sortFilesNaturally(files, getName = (item) => (typeof item === 'string' ? item : item?.name ?? '')) {
  return [...(files ?? [])].sort((left, right) => compareNumericFilenames(getName(left), getName(right)));
}

export function isValidHttpUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function resolveScopedRows(scope, { library = [], latestImportIds = [], draft = [] } = {}) {
  const lib = Array.isArray(library) ? library : [];
  const latestRows = (Array.isArray(latestImportIds) ? latestImportIds : [])
    .map((idVal) => lib.find((r) => r.id === idVal))
    .filter(Boolean);
  const draftRows = (Array.isArray(draft) ? draft : []).filter((r) => String(r?.english ?? '').trim());

  if (scope === 'latest') return { scope: 'latest', label: 'Vừa nạp', rows: latestRows };
  if (scope === 'all') return { scope: 'all', label: 'Tất cả kho', rows: lib };
  if (scope === 'draft') return { scope: 'draft', label: 'Bảng nháp', rows: draftRows };

  if (latestRows.length) return { scope: 'latest', label: 'Vừa nạp', rows: latestRows };
  if (lib.length) return { scope: 'all', label: 'Tất cả kho', rows: lib };
  return { scope: 'draft', label: 'Bảng nháp', rows: draftRows };
}

export function bindPreviewItemToRecord(item, record) {
  if (!record || !String(record.id ?? '').trim()) {
    return {
      ...item,
      recordId: '',
      english: '',
      vietnamese: '',
      currentUrl: '',
      hasExistingUrl: false,
      canUpload: false,
      selected: false,
      status: 'unmatched',
      uploadState: 'unmatched',
      error: 'Chưa chọn từ trong kho để ghép.',
    };
  }
  const existingUrl = String(record.imageUrl ?? '').trim();
  const hasExisting = isValidHttpUrl(existingUrl);
  return {
    ...item,
    recordId: String(record.id).trim(),
    english: String(record.english ?? '').trim(),
    vietnamese: String(record.vietnamese ?? '').trim(),
    imageId: String(record.imageId ?? '').trim() || item.numericKey || '',
    currentUrl: existingUrl,
    hasExistingUrl: hasExisting,
    canUpload: true,
    // When user manually binds a file to a record that already has a valid URL, keep unchecked by default so replacement stays explicit
    selected: !hasExisting,
    status: hasExisting ? 'has-url' : 'ready',
    uploadState: hasExisting ? 'has-url' : 'ready',
    error: '',
  };
}

export function buildImageMatchPreview(rows, files) {
  const targetRows = (rows ?? []).map((row, index) => ({
    index,
    id: String(row.id ?? '').trim(),
    stt: String(row.stt ?? index + 1).trim(),
    english: String(row.english ?? '').trim(),
    vietnamese: String(row.vietnamese ?? '').trim(),
    imageId: String(row.imageId ?? '').trim(),
    imageUrl: String(row.imageUrl ?? '').trim(),
  }));

  const normalizedFiles = sortFilesNaturally(
    (files ?? [])
      .map((entry, idx) => (typeof entry === 'string' ? { name: entry, size: 0, sourceIndex: idx } : { ...entry, name: String(entry?.name ?? ''), sourceIndex: idx }))
      .filter((entry) => !isIgnoredArchiveEntry(entry.name)),
    (entry) => entry.name,
  );

  const validImageFiles = [];
  const invalidFiles = [];
  for (const file of normalizedFiles) {
    if (!isSupportedImageFilename(file.name)) {
      invalidFiles.push(file);
    } else {
      validImageFiles.push(file);
    }
  }

  const keyCounts = new Map();
  for (const file of validImageFiles) {
    const key = parseNumericImageKey(file.name);
    if (key) keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
  }
  const duplicateNumbers = [...keyCounts.entries()]
    .filter(([, count]) => count > 1)
    .map(([key]) => key)
    .sort((a, b) => Number(a) - Number(b));
  const duplicateSet = new Set(duplicateNumbers);

  const hasExplicitImageIds = targetRows.some((row) => Boolean(row.imageId));
  const warnings = [];
  const items = [];

  if (invalidFiles.length) {
    warnings.push(`Bỏ qua ${invalidFiles.length} tệp không hỗ trợ (chỉ nhận JPG, PNG, WebP, GIF): ${invalidFiles.slice(0, 5).map((f) => f.name).join(', ')}`);
  }
  if (duplicateNumbers.length) {
    warnings.push(`Trùng số ảnh trong tệp tải lên: ${duplicateNumbers.join(', ')} (không tự chọn).`);
  }

  if (!targetRows.length) {
    warnings.push('Chưa có danh sách từ trong kho hoặc bảng nháp để ghép ảnh.');
    validImageFiles.forEach((file, idx) => {
      items.push({
        itemId: `img_${idx + 1}_${file.name}`,
        selected: false,
        file,
        fileName: file.name,
        numericKey: parseNumericImageKey(file.name),
        recordId: '',
        english: '',
        vietnamese: '',
        imageId: '',
        currentUrl: '',
        hasExistingUrl: false,
        status: 'unmatched',
        error: 'Chưa có từ đích để ghép ảnh.',
        canUpload: false,
      });
    });
    return {
      mode: 'none',
      items,
      missingRows: [],
      duplicateNumbers,
      invalidFiles,
      warnings,
      hasMismatch: true,
      summary: {
        totalFiles: validImageFiles.length,
        matched: 0,
        hasExistingUrl: 0,
        missing: 0,
        unmatched: validImageFiles.length,
        duplicates: duplicateNumbers.length,
        invalid: invalidFiles.length,
      },
    };
  }

  const makeMatchedItem = (file, idx, numericKey, row) => {
    const hasStableId = Boolean(row.id);
    const hasExistingUrl = isValidHttpUrl(row.imageUrl);
    let status = 'ready';
    let selected = true;
    let error = '';
    if (!hasStableId) {
      status = 'needs-save';
      selected = false;
      error = 'Từ đang ở bảng nháp; bấm "💾 Nạp vào kho" trước khi tải ảnh lên.';
    } else if (hasExistingUrl) {
      status = 'has-url';
      selected = false; // Default skip existing valid URLs unless explicitly checked
      error = '';
    }
    return {
      itemId: `img_${idx + 1}_${file.name}`,
      selected,
      file,
      fileName: file.name,
      numericKey,
      recordId: row.id,
      english: row.english,
      vietnamese: row.vietnamese,
      imageId: row.imageId || numericKey,
      currentUrl: row.imageUrl,
      hasExistingUrl,
      status,
      error,
      canUpload: hasStableId,
    };
  };

  if (hasExplicitImageIds) {
    const rowsByImageId = new Map();
    for (const row of targetRows) {
      if (!row.imageId) continue;
      const list = rowsByImageId.get(row.imageId) ?? [];
      list.push(row);
      rowsByImageId.set(row.imageId, list);
    }

    const matchedKeys = new Set();
    validImageFiles.forEach((file, idx) => {
      const numericKey = parseNumericImageKey(file.name);
      if (!numericKey) {
        items.push({
          itemId: `img_${idx + 1}_${file.name}`,
          selected: false,
          file,
          fileName: file.name,
          numericKey: '',
          recordId: '',
          english: '',
          vietnamese: '',
          imageId: '',
          currentUrl: '',
          hasExistingUrl: false,
          status: 'unmatched',
          error: 'Tên ảnh không có số thứ tự để ghép ID_Anh.',
          canUpload: false,
        });
        return;
      }
      if (duplicateSet.has(numericKey)) {
        items.push({
          itemId: `img_${idx + 1}_${file.name}`,
          selected: false,
          file,
          fileName: file.name,
          numericKey,
          recordId: '',
          english: '',
          vietnamese: '',
          imageId: numericKey,
          currentUrl: '',
          hasExistingUrl: false,
          status: 'duplicate',
          error: `Trùng số ảnh ${numericKey}; cần xử lý trùng trước khi tải lên.`,
          canUpload: false,
        });
        return;
      }
      const candidates = rowsByImageId.get(numericKey) ?? [];
      if (!candidates.length) {
        items.push({
          itemId: `img_${idx + 1}_${file.name}`,
          selected: false,
          file,
          fileName: file.name,
          numericKey,
          recordId: '',
          english: '',
          vietnamese: '',
          imageId: numericKey,
          currentUrl: '',
          hasExistingUrl: false,
          status: 'unmatched',
          error: `Không có từ nào mang ID_Anh = ${numericKey} trong phạm vi đang chọn.`,
          canUpload: false,
        });
        return;
      }
      if (candidates.length > 1) {
        warnings.push(`Có ${candidates.length} từ cùng dùng ID_Anh = ${numericKey} (${candidates.map((c) => c.english).join(', ')}); không tự đoán.`);
        items.push({
          itemId: `img_${idx + 1}_${file.name}`,
          selected: false,
          file,
          fileName: file.name,
          numericKey,
          recordId: '',
          english: candidates.map((c) => c.english).join(' / '),
          vietnamese: candidates.map((c) => c.vietnamese).filter(Boolean).join(' / '),
          imageId: numericKey,
          currentUrl: '',
          hasExistingUrl: false,
          status: 'ambiguous',
          error: `Nhiều từ trùng ID_Anh = ${numericKey}; cần chọn đúng từ thủ công.`,
          canUpload: false,
          choices: candidates,
        });
        return;
      }

      const row = candidates[0];
      matchedKeys.add(numericKey);
      items.push(makeMatchedItem(file, idx, numericKey, row));
    });

    const missingRows = targetRows.filter((row) => row.imageId && !matchedKeys.has(row.imageId));
    if (missingRows.length) {
      warnings.push(`Thiếu ${missingRows.length} ảnh cho các ID_Anh: ${missingRows.slice(0, 8).map((r) => `${r.imageId} (${r.english})`).join(', ')}${missingRows.length > 8 ? '…' : ''}`);
    }
    const unmatchedCount = items.filter((item) => item.status === 'unmatched' || item.status === 'ambiguous').length;
    const matchedCount = items.filter((item) => item.status === 'ready' || item.status === 'has-url' || item.status === 'needs-save').length;
    const existingUrlCount = items.filter((item) => item.status === 'has-url').length;
    return {
      mode: 'image-id',
      items,
      missingRows,
      duplicateNumbers,
      invalidFiles,
      warnings,
      hasMismatch: missingRows.length > 0 || unmatchedCount > 0 || duplicateNumbers.length > 0,
      summary: {
        totalFiles: validImageFiles.length,
        matched: matchedCount,
        hasExistingUrl: existingUrlCount,
        missing: missingRows.length,
        unmatched: unmatchedCount,
        duplicates: duplicateNumbers.length,
        invalid: invalidFiles.length,
      },
    };
  }

  // Fallback mode: rows have no ID_Anh. Only allow exact 1..N numeric alignment with identical counts.
  const allHaveUniqueNumber = validImageFiles.length > 0 && validImageFiles.every((file) => {
    const key = parseNumericImageKey(file.name);
    return key && !duplicateSet.has(key);
  });
  const expectedKeys = new Set(targetRows.map((_, i) => String(i + 1)));
  const fileKeys = new Set(validImageFiles.map((file) => parseNumericImageKey(file.name)).filter(Boolean));
  const countsMatch = validImageFiles.length === targetRows.length;
  const exactSequence = countsMatch && allHaveUniqueNumber && [...expectedKeys].every((key) => fileKeys.has(key));

  if (!exactSequence) {
    if (!countsMatch) {
      warnings.push(`Số ảnh hợp lệ (${validImageFiles.length}) không khớp số từ (${targetRows.length}) và danh sách chưa có cột ID_Anh — không tự đoán.`);
    } else {
      warnings.push('Tên ảnh không khớp đúng thứ tự số liên tiếp 1..' + targetRows.length + ' — không tự đoán.');
    }
    validImageFiles.forEach((file, idx) => {
      const numericKey = parseNumericImageKey(file.name);
      items.push({
        itemId: `img_${idx + 1}_${file.name}`,
        selected: false,
        file,
        fileName: file.name,
        numericKey,
        recordId: '',
        english: '',
        vietnamese: '',
        imageId: numericKey,
        currentUrl: '',
        hasExistingUrl: false,
        status: duplicateSet.has(numericKey) ? 'duplicate' : 'mismatch',
        error: duplicateSet.has(numericKey)
          ? `Trùng số ảnh ${numericKey}.`
          : 'Không tự đoán khi số ảnh và số từ không khớp; hãy chọn từ thủ công hoặc dùng cột ID_Anh.',
        canUpload: false,
      });
    });
    return {
      mode: 'sequence-blocked',
      items,
      missingRows: targetRows,
      duplicateNumbers,
      invalidFiles,
      warnings,
      hasMismatch: true,
      summary: {
        totalFiles: validImageFiles.length,
        matched: 0,
        hasExistingUrl: 0,
        missing: targetRows.length,
        unmatched: validImageFiles.length,
        duplicates: duplicateNumbers.length,
        invalid: invalidFiles.length,
      },
    };
  }

  validImageFiles.forEach((file, idx) => {
    const numericKey = parseNumericImageKey(file.name);
    const row = targetRows[Number(numericKey) - 1];
    items.push(makeMatchedItem(file, idx, numericKey, row));
  });

  const existingUrlCount = items.filter((item) => item.status === 'has-url').length;
  return {
    mode: 'sequence-exact',
    items,
    missingRows: [],
    duplicateNumbers,
    invalidFiles,
    warnings,
    hasMismatch: false,
    summary: {
      totalFiles: validImageFiles.length,
      matched: items.length,
      hasExistingUrl: existingUrlCount,
      missing: 0,
      unmatched: 0,
      duplicates: 0,
      invalid: invalidFiles.length,
    },
  };
}


