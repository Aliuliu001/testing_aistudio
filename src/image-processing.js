export const IMAGE_LIMITS = Object.freeze({
  MAX_IMAGE_BYTES: 5 * 1024 * 1024, // 5 MiB per image
  MAX_ZIP_COMPRESSED_BYTES: 100 * 1024 * 1024, // 100 MiB compressed ZIP
  MAX_ZIP_UNCOMPRESSED_BYTES: 200 * 1024 * 1024, // 200 MiB cumulative uncompressed ZIP
  MAX_FILES_PER_BATCH: 200,
  MAX_CONCURRENT_UPLOADS: 3,
  MAX_DIMENSION_PX: 8192,
});

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new TypeError('Dữ liệu ảnh phải là Uint8Array hoặc ArrayBuffer.');
}

function readUint16BE(bytes, offset) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint16LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint32BE(bytes, offset) {
  return ((bytes[offset] << 24) >>> 0) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
}

function looksLikeTextOrMarkup(bytes) {
  const sampleLen = Math.min(bytes.length, 256);
  let text = '';
  for (let i = 0; i < sampleLen; i += 1) {
    text += String.fromCharCode(bytes[i]);
  }
  const trimmed = text.trimStart().toLowerCase();
  return (
    trimmed.startsWith('<svg')
    || trimmed.startsWith('<?xml')
    || trimmed.startsWith('<!doctype')
    || trimmed.startsWith('<html')
    || trimmed.startsWith('<script')
  );
}

function parsePngDimensions(bytes) {
  if (bytes.length < 24) return null;
  if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null; // IHDR
  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);
  if (!width || !height) return null;
  return { width, height };
}

function parseGifDimensions(bytes) {
  if (bytes.length < 10) return null;
  const width = readUint16LE(bytes, 6);
  const height = readUint16LE(bytes, 8);
  if (!width || !height) return null;
  return { width, height };
}

function parseJpegDimensions(bytes) {
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) break;
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) break;
    const marker = bytes[offset];
    offset += 1;
    if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) break;
    const length = readUint16BE(bytes, offset);
    if (length < 2 || offset + length > bytes.length) break;
    const isSof = (marker >= 0xc0 && marker <= 0xc3)
      || (marker >= 0xc5 && marker <= 0xc7)
      || (marker >= 0xc9 && marker <= 0xcb)
      || (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 7 <= bytes.length) {
      const height = readUint16BE(bytes, offset + 3);
      const width = readUint16BE(bytes, offset + 5);
      if (width && height) return { width, height };
      return null;
    }
    offset += length;
  }
  return null;
}

function parseWebpDimensions(bytes) {
  if (bytes.length < 30) return null;
  const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (chunk === 'VP8X') {
    const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
    const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
    return width && height ? { width, height } : null;
  }
  if (chunk === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    const width = readUint16LE(bytes, 26) & 0x3fff;
    const height = readUint16LE(bytes, 28) & 0x3fff;
    return width && height ? { width, height } : null;
  }
  if (chunk === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
    const b0 = bytes[21];
    const b1 = bytes[22];
    const b2 = bytes[23];
    const b3 = bytes[24];
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    return width && height ? { width, height } : null;
  }
  return null;
}

export function detectImageFormat(input) {
  const bytes = toBytes(input);
  if (bytes.length < 10 || looksLikeTextOrMarkup(bytes)) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    const dims = parsePngDimensions(bytes);
    if (!dims) return null;
    return { mimeType: 'image/png', ext: 'png', ...dims };
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const dims = parseJpegDimensions(bytes);
    if (!dims) return null;
    return { mimeType: 'image/jpeg', ext: 'jpg', ...dims };
  }

  // GIF: GIF87a / GIF89a
  if (
    bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
    && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
  ) {
    const dims = parseGifDimensions(bytes);
    if (!dims) return null;
    return { mimeType: 'image/gif', ext: 'gif', ...dims, preserveAnimation: true };
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 16
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    const dims = parseWebpDimensions(bytes);
    if (!dims) return null;
    return { mimeType: 'image/webp', ext: 'webp', ...dims };
  }

  return null;
}

export function validateImageBytes(input, limits = IMAGE_LIMITS) {
  const bytes = toBytes(input);
  if (!bytes.length) {
    return { ok: false, error: 'Tệp ảnh trống (0 byte).' };
  }
  if (bytes.length > limits.MAX_IMAGE_BYTES) {
    return {
      ok: false,
      error: `Ảnh vượt quá giới hạn ${formatBytes(limits.MAX_IMAGE_BYTES)} (${formatBytes(bytes.length)}).`,
    };
  }
  const detected = detectImageFormat(bytes);
  if (!detected) {
    return {
      ok: false,
      error: 'Định dạng ảnh không hợp lệ hoặc bị chặn (chỉ nhận PNG, JPEG, WebP, GIF hợp lệ; không nhận SVG/HTML).',
    };
  }
  if (detected.width > limits.MAX_DIMENSION_PX || detected.height > limits.MAX_DIMENSION_PX) {
    return {
      ok: false,
      error: `Kích thước ảnh (${detected.width}×${detected.height}) vượt giới hạn ${limits.MAX_DIMENSION_PX}px.`,
    };
  }
  return {
    ok: true,
    ...detected,
    bytes: bytes.length,
    error: '',
  };
}

export async function sha256Hex(input) {
  const bytes = toBytes(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function inspectZipBudget(compressedSize, entries, limits = IMAGE_LIMITS) {
  const size = Number(compressedSize) || 0;
  if (size > limits.MAX_ZIP_COMPRESSED_BYTES) {
    return {
      ok: false,
      error: `Tệp ZIP nén (${formatBytes(size)}) vượt giới hạn ${formatBytes(limits.MAX_ZIP_COMPRESSED_BYTES)}.`,
      fileCount: 0,
      uncompressedBytes: 0,
    };
  }
  const list = entries ?? [];
  if (list.length > limits.MAX_FILES_PER_BATCH) {
    return {
      ok: false,
      error: `Số tệp trong lô (${list.length}) vượt giới hạn tối đa ${limits.MAX_FILES_PER_BATCH} tệp.`,
      fileCount: list.length,
      uncompressedBytes: 0,
    };
  }
  let uncompressedBytes = 0;
  for (const entry of list) {
    const entrySize = Number(entry?.uncompressedSize ?? entry?._data?.uncompressedSize ?? entry?.size ?? 0);
    if (entrySize > limits.MAX_IMAGE_BYTES * 2) {
      return {
        ok: false,
        error: `Tệp ${entry?.name ?? ''} có dung lượng giải nén quá lớn (${formatBytes(entrySize)}).`,
        fileCount: list.length,
        uncompressedBytes,
      };
    }
    uncompressedBytes += Math.max(0, entrySize);
    if (uncompressedBytes > limits.MAX_ZIP_UNCOMPRESSED_BYTES) {
      return {
        ok: false,
        error: `Tổng dung lượng giải nén ZIP vượt giới hạn ${formatBytes(limits.MAX_ZIP_UNCOMPRESSED_BYTES)}.`,
        fileCount: list.length,
        uncompressedBytes,
      };
    }
  }
  return { ok: true, error: '', fileCount: list.length, uncompressedBytes };
}

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
}

async function tryCompressToWebpInBrowser(bytes, mimeType, { quality = 0.85, maxEdge = 2048 } = {}) {
  if (typeof globalThis.createImageBitmap !== 'function' || typeof document === 'undefined') {
    return null;
  }
  const blob = new Blob([bytes], { type: mimeType });
  const bitmap = await globalThis.createImageBitmap(blob);
  try {
    let targetWidth = bitmap.width;
    let targetHeight = bitmap.height;
    if (maxEdge > 0 && Math.max(targetWidth, targetHeight) > maxEdge) {
      const scale = maxEdge / Math.max(targetWidth, targetHeight);
      targetWidth = Math.max(1, Math.round(targetWidth * scale));
      targetHeight = Math.max(1, Math.round(targetHeight * scale));
    }
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
    const outBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
    if (!outBlob || outBlob.type !== 'image/webp') return null;
    const outBytes = new Uint8Array(await outBlob.arrayBuffer());
    const validated = validateImageBytes(outBytes);
    if (!validated.ok || validated.mimeType !== 'image/webp') return null;
    return { bytes: outBytes, width: validated.width, height: validated.height };
  } finally {
    bitmap.close?.();
  }
}

export async function prepareImageForUpload(input, originalName = '', options = {}) {
  const limits = options.limits ?? IMAGE_LIMITS;
  const rawBytes = toBytes(input);
  const initial = validateImageBytes(rawBytes, limits);
  if (!initial.ok) {
    throw new Error(initial.error);
  }

  let finalBytes = rawBytes;
  let mimeType = initial.mimeType;
  let ext = initial.ext;
  let width = initial.width;
  let height = initial.height;
  let compressed = false;

  // Never discard GIF animation silently; keep validated GIF intact.
  const shouldAttemptWebp = options.compressWebp !== false && initial.mimeType !== 'image/gif';
  if (shouldAttemptWebp) {
    try {
      const converted = await tryCompressToWebpInBrowser(rawBytes, initial.mimeType, {
        quality: options.webpQuality ?? 0.85,
        maxEdge: options.maxEdge ?? 2048,
      });
      if (converted && converted.bytes.length < rawBytes.length) {
        finalBytes = converted.bytes;
        mimeType = 'image/webp';
        ext = 'webp';
        width = converted.width;
        height = converted.height;
        compressed = true;
      }
    } catch {
      // Keep original validated bytes if browser WebP encoding is unavailable
    }
  }

  const finalCheck = validateImageBytes(finalBytes, limits);
  if (!finalCheck.ok) {
    throw new Error(finalCheck.error);
  }

  const contentHash = await sha256Hex(finalBytes);
  return {
    bytes: finalBytes,
    size: finalBytes.length,
    originalBytes: rawBytes.length,
    mimeType,
    ext,
    width,
    height,
    compressed,
    contentHash,
    originalName: String(originalName ?? ''),
  };
}
