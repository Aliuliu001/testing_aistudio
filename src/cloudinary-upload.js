import { IMAGE_LIMITS, validateImageBytes, sha256Hex, formatBytes } from './image-processing.js';

export const CLOUDINARY_DEFAULTS = Object.freeze({
  cloudName: 'bipmcpxx',
  uploadPreset: 'waywall_unsigned',
  maxFileBytes: IMAGE_LIMITS.MAX_IMAGE_BYTES, // 5 MiB conservative client cap
  timeoutMs: 30_000,
  concurrency: 2,
  maxConcurrency: 3,
});

// Valid 1x1 transparent PNG (70 bytes, spec-compliant IHDR + zlib IDAT + IEND with valid CRCs)
const TINY_TEST_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

export function makeTinyTestPngBytes() {
  const binary = atob(TINY_TEST_PNG_BASE64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function normalizeCloudinarySettings({ cloudName, uploadPreset } = {}) {
  const cleanCloud = String(cloudName ?? '').trim().toLowerCase();
  const cleanPreset = String(uploadPreset ?? '').trim();

  if (cleanCloud && !/^[a-z0-9_-]{2,64}$/.test(cleanCloud)) {
    throw new Error('Cloud Name chỉ gồm chữ thường, số, gạch ngang (-) hoặc gạch dưới (_).');
  }
  if (cleanPreset && !/^[a-zA-Z0-9._-]{1,100}$/.test(cleanPreset)) {
    throw new Error('Upload Preset chứa ký tự không hợp lệ.');
  }
  return {
    cloudName: cleanCloud,
    uploadPreset: cleanPreset,
  };
}

export function buildSafeUploadFilename(english, ext = 'png') {
  const cleanExt = String(ext ?? 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
  const normalizedExt = cleanExt === 'jpeg' ? 'jpg' : cleanExt;
  const slug = String(english ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `${slug || 'vocab-image'}.${normalizedExt}`;
}

export function sanitizePublicId(value) {
  const raw = String(value ?? '').trim().replaceAll('\\', '/');
  if (!raw) return '';
  const parts = raw
    .split('/')
    .map((seg) => seg
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64))
    .filter((seg) => seg && seg !== '.' && seg !== '..');
  return parts.join('/');
}

export function evaluateStoredPublicId(returnedPublicId, desiredPublicId) {
  const returned = String(returnedPublicId ?? '').trim();
  const desired = sanitizePublicId(desiredPublicId);
  if (!desired) {
    return { namingMatched: true, exactMatch: Boolean(returned), namingWarning: '' };
  }
  const expectedBase = desired.split('/').pop();
  const returnedBase = returned.split('/').pop() ?? '';
  const exactMatch = returned === desired || returned.endsWith(`/${desired}`);
  const prefixedMatch = returnedBase === expectedBase || returnedBase.startsWith(`${expectedBase}_`);
  const namingMatched = exactMatch || prefixedMatch;
  const namingWarning = namingMatched
    ? ''
    : `Cloudinary đã lưu public_id là "${returned || '(trống)'}" thay vì tên từ vựng "${desired}". Hãy kiểm tra Upload Preset trên Cloudinary (tắt "Disallow public ID" và bật "Use filename or externally defined Public ID").`;
  return { namingMatched, exactMatch, namingWarning };
}

export class CloudinaryUploadError extends Error {
  constructor(message, { code = 'server', status = 0, uncertain = false, stopQueue = false } = {}) {
    super(message);
    this.name = 'CloudinaryUploadError';
    this.code = code;
    this.status = status;
    this.uncertain = uncertain;
    this.stopQueue = stopQueue;
  }
}

function classifyCloudinaryFailure(status, rawMessage) {
  const msg = String(rawMessage ?? '').trim();
  const lower = msg.toLowerCase();

  if (status === 429 || lower.includes('rate limit') || lower.includes('too many requests')) {
    return new CloudinaryUploadError(
      `Cloudinary giới hạn tốc độ (HTTP ${status || 429}). Đã dừng các ảnh chờ để tránh gửi dồn.${msg ? ` Chi tiết: ${msg}` : ''}`,
      { code: 'rate-limit', status: status || 429, stopQueue: true },
    );
  }
  if (lower.includes('quota') || lower.includes('credit') || lower.includes('plan limit') || lower.includes('storage limit')) {
    return new CloudinaryUploadError(
      `Tài khoản Cloudinary đã chạm hạn mức hoặc credit. Đã dừng hàng đợi upload.${msg ? ` Chi tiết: ${msg}` : ''}`,
      { code: 'quota', status, stopQueue: true },
    );
  }
  if ((lower.includes('public_id') || lower.includes('public id')) && (lower.includes('not allowed') || lower.includes('disallow') || lower.includes('unsigned'))) {
    return new CloudinaryUploadError(
      `Upload Preset trên Cloudinary đang chặn đặt tên public_id theo từ vựng (${msg}). Hãy mở Cloudinary → Upload presets → tắt "Disallow public ID" và bật "Use filename or externally defined Public ID", rồi bấm Save.`,
      { code: 'preset-naming-blocked', status, stopQueue: true },
    );
  }
  if (lower.includes('whitelisted for unsigned') || lower.includes('unsigned')) {
    return new CloudinaryUploadError(
      `Upload Preset chưa bật chế độ Unsigned trên Cloudinary.${msg ? ` Chi tiết: ${msg}` : ''}`,
      { code: 'invalid-config', status, stopQueue: true },
    );
  }
  if (lower.includes('upload preset') && lower.includes('not found')) {
    return new CloudinaryUploadError(
      `Không tìm thấy Upload Preset trên Cloudinary. Hãy kiểm tra lại tên preset đã bấm Save chưa.${msg ? ` Chi tiết: ${msg}` : ''}`,
      { code: 'invalid-config', status, stopQueue: true },
    );
  }
  if (lower.includes('invalid cloud_name') || lower.includes('unknown api key') || (status === 401 && lower.includes('cloud')) || status === 401) {
    return new CloudinaryUploadError(
      `Cloud Name không đúng hoặc Upload Preset chưa được lưu ở chế độ Unsigned trên Cloudinary (HTTP ${status || 401}${msg ? `: ${msg}` : ''}). Hãy kiểm tra lại đúng từng ký tự Cloud Name trên Dashboard và bấm Save preset.`,
      { code: 'invalid-config', status: status || 401, stopQueue: true },
    );
  }
  if (status === 413 || lower.includes('file size too large') || lower.includes('too large')) {
    return new CloudinaryUploadError(
      `Ảnh vượt quá giới hạn dung lượng của Cloudinary.${msg ? ` Chi tiết: ${msg}` : ''}`,
      { code: 'validation', status: status || 413 },
    );
  }
  return new CloudinaryUploadError(
    msg ? `Cloudinary báo lỗi (HTTP ${status}): ${msg}` : `Upload lên Cloudinary thất bại (HTTP ${status}).`,
    { code: 'server', status },
  );
}

function assertHttpsUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value ?? '').trim());
  } catch {
    throw new CloudinaryUploadError('Cloudinary trả về secure_url không đúng định dạng URL.', { code: 'server' });
  }
  if (parsed.protocol !== 'https:') {
    throw new CloudinaryUploadError('URL ảnh trả về phải dùng HTTPS (không chấp nhận blob/data/http).', { code: 'server' });
  }
  return parsed.toString();
}

function buildVersionedCollisionPublicId(basePublicId, contentHash = '') {
  const cleanBase = sanitizePublicId(basePublicId) || 'vocab-image';
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = [
    now.getUTCFullYear(),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
    pad(now.getUTCHours()),
    pad(now.getUTCMinutes()),
    pad(now.getUTCSeconds()),
  ].join('');
  const hashPart = String(contentHash ?? '').trim().toLowerCase().replace(/[^a-f0-9]/g, '').slice(0, 8)
    || Math.random().toString(36).slice(2, 10);
  return `v-${stamp}-${hashPart}/${cleanBase}`;
}

async function isExistingAssetByteIdentical(secureUrl, expectedBytes, expectedWidth, expectedHeight, expectedHash, returnedData, fetchImpl) {
  // Fast reject when Cloudinary metadata already proves bytes or dimensions differ
  if (Number.isFinite(Number(returnedData?.bytes)) && Number(returnedData.bytes) !== expectedBytes.length) {
    return false;
  }
  if (expectedWidth > 0 && Number.isFinite(Number(returnedData?.width)) && Number(returnedData.width) !== expectedWidth) {
    return false;
  }
  if (expectedHeight > 0 && Number.isFinite(Number(returnedData?.height)) && Number(returnedData.height) !== expectedHeight) {
    return false;
  }
  // Same byte size & dimensions can still be visually different images -> verify SHA-256 of remote asset
  try {
    const verifyRes = await fetchImpl(secureUrl, { method: 'GET' });
    if (!verifyRes.ok) return false;
    const remoteBuf = new Uint8Array(await verifyRes.arrayBuffer());
    if (remoteBuf.length !== expectedBytes.length) return false;
    const remoteHash = await sha256Hex(remoteBuf);
    return remoteHash === expectedHash;
  } catch {
    return false;
  }
}

export async function uploadImageToCloudinary({
  cloudName,
  uploadPreset,
  bytes,
  english = '',
  desiredPublicId = '',
  originalName = '',
  sourceImageId = '',
  contentHash = '',
  allowExistingReuse = false,
  maxFileBytes = CLOUDINARY_DEFAULTS.maxFileBytes,
  timeoutMs = CLOUDINARY_DEFAULTS.timeoutMs,
  signal,
  fetchImpl = globalThis.fetch,
}) {
  const cfg = normalizeCloudinarySettings({ cloudName, uploadPreset });
  if (!cfg.cloudName) {
    throw new CloudinaryUploadError('Chưa nhập Cloud Name của Cloudinary.', { code: 'invalid-config', stopQueue: true });
  }
  if (!cfg.uploadPreset) {
    throw new CloudinaryUploadError('Chưa nhập Upload Preset của Cloudinary.', { code: 'invalid-config', stopQueue: true });
  }

  const limits = { ...IMAGE_LIMITS, MAX_IMAGE_BYTES: maxFileBytes };
  const checked = validateImageBytes(bytes, limits);
  if (!checked.ok) {
    throw new CloudinaryUploadError(checked.error, { code: 'validation' });
  }

  const digest = contentHash || await sha256Hex(bytes);
  // Vocabulary-based File name whose extension strictly matches the actual validated bytes
  const cleanDesiredPublicId = sanitizePublicId(desiredPublicId);
  const fileBase = cleanDesiredPublicId ? cleanDesiredPublicId.split('/').pop() : (english || originalName.replace(/\.[a-z0-9]+$/i, ''));
  const vocabFilename = buildSafeUploadFilename(fileBase, checked.ext);
  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/image/upload`;

  async function sendUploadRequest(targetPublicId) {
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: checked.mimeType }), vocabFilename);
    form.append('upload_preset', cfg.uploadPreset);
    if (targetPublicId) {
      form.append('public_id', targetPublicId);
    }

    const controller = new AbortController();
    let timedOut = false;
    let externallyAborted = false;

    const onExternalAbort = () => {
      externallyAborted = true;
      controller.abort();
    };
    if (signal) {
      if (signal.aborted) {
        throw new CloudinaryUploadError('Đã hủy lượt tải ảnh trước khi gửi.', { code: 'aborted' });
      }
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    const timer = timeoutMs > 0
      ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs)
      : null;

    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        body: form,
        signal: controller.signal,
      });
    } catch (err) {
      if (timedOut) {
        throw new CloudinaryUploadError(
          `Quá thời gian chờ phản hồi (${Math.round(timeoutMs / 1000)} giây). Ảnh có thể đã lên Cloudinary nhưng mất phản hồi.`,
          { code: 'timeout', uncertain: true },
        );
      }
      if (externallyAborted || err?.name === 'AbortError') {
        throw new CloudinaryUploadError(
          'Lượt tải ảnh đã bị dừng khi đang gửi; trạng thái trên Cloudinary chưa chắc chắn.',
          { code: 'aborted', uncertain: true },
        );
      }
      throw new CloudinaryUploadError(
        `Lỗi kết nối mạng khi gửi lên Cloudinary (${err?.message || 'mất mạng'}). Nếu mạng rớt sau khi gửi, ảnh có thể đã lên Cloudinary mà chưa nhận được phản hồi.`,
        { code: 'network', uncertain: true },
      );
    } finally {
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onExternalAbort);
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      const providerMessage = data?.error?.message ?? '';
      throw classifyCloudinaryFailure(response.status, providerMessage);
    }
    return data;
  }

  let effectivePublicId = cleanDesiredPublicId;
  let data = await sendUploadRequest(effectivePublicId);
  let secureUrl = assertHttpsUrl(data?.secure_url);
  let deduplicated = false;

  // Guard against Cloudinary Overwrite:false silently returning an OLD, DIFFERENT asset (existing: true)
  if (data?.existing === true && !allowExistingReuse) {
    const identical = await isExistingAssetByteIdentical(
      secureUrl,
      bytes,
      checked.width,
      checked.height,
      digest,
      data,
      fetchImpl,
    );
    if (identical) {
      deduplicated = true;
    } else {
      effectivePublicId = buildVersionedCollisionPublicId(cleanDesiredPublicId || fileBase, digest);
      data = await sendUploadRequest(effectivePublicId);
      if (data?.existing === true) {
        throw new CloudinaryUploadError(
          'Cloudinary trả về ảnh đã tồn tại (Overwrite:false) dù đã tách mã phiên bản mới; không âm thầm dùng lại ảnh cũ.',
          { code: 'existing-collision' },
        );
      }
      secureUrl = assertHttpsUrl(data?.secure_url);
    }
  }

  const uploadedAt = String(data?.created_at ?? new Date().toISOString());
  const publicId = String(data?.public_id ?? '');
  const naming = evaluateStoredPublicId(publicId, effectivePublicId);

  return {
    provider: 'cloudinary',
    cloudName: cfg.cloudName,
    uploadPreset: cfg.uploadPreset,
    publicUrl: secureUrl,
    secureUrl,
    assetId: String(data?.asset_id ?? ''),
    publicId,
    objectKey: publicId,
    desiredPublicId: effectivePublicId,
    namingMatched: naming.namingMatched,
    namingWarning: naming.namingWarning,
    vocabFilename,
    version: data?.version !== undefined && data?.version !== null ? String(data.version) : '',
    bytes: Number(data?.bytes ?? bytes.length),
    width: Number(data?.width ?? checked.width),
    height: Number(data?.height ?? checked.height),
    format: String(data?.format ?? checked.ext),
    mimeType: checked.mimeType,
    originalName: String(originalName || vocabFilename),
    sourceImageId: String(sourceImageId ?? '').trim(),
    contentHash: digest,
    uploadedAt,
    deduplicated,
  };
}

export async function uploadConnectionTestImage({
  cloudName,
  uploadPreset,
  desiredPublicId = 'waywall-connection-test',
  timeoutMs = CLOUDINARY_DEFAULTS.timeoutMs,
  signal,
  fetchImpl = globalThis.fetch,
}) {
  const bytes = makeTinyTestPngBytes();
  return uploadImageToCloudinary({
    cloudName,
    uploadPreset,
    bytes,
    english: 'waywall-connection-test',
    desiredPublicId,
    originalName: 'waywall-connection-test.png',
    allowExistingReuse: true,
    timeoutMs,
    signal,
    fetchImpl,
  });
}

export function describeFileSizeLimit(maxBytes = CLOUDINARY_DEFAULTS.maxFileBytes) {
  return formatBytes(maxBytes);
}
