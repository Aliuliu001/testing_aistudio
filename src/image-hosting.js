import { IMAGE_LIMITS } from './image-processing.js';

export function normalizeWorkerUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Địa chỉ Worker không đúng định dạng URL.');
  }
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw new Error('Địa chỉ Worker phải dùng HTTPS (chỉ cho phép HTTP với localhost khi thử nghiệm).');
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

export function normalizePublicImageBaseUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Địa chỉ ảnh công khai không đúng định dạng URL.');
  }
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw new Error('Địa chỉ ảnh công khai phải dùng HTTPS.');
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

async function parseErrorMessage(response, fallback) {
  try {
    const data = await response.json();
    if (data?.error) return String(data.error);
  } catch {
    // ignore non-json error body
  }
  return `${fallback} (HTTP ${response.status})`;
}

export async function checkWorkerHealth(workerUrl, fetchImpl = globalThis.fetch) {
  const base = normalizeWorkerUrl(workerUrl);
  if (!base) throw new Error('Chưa nhập địa chỉ Worker.');
  const response = await fetchImpl(`${base}/health`, { method: 'GET' });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response, 'Không kết nối được tới Worker'));
  }
  const data = await response.json();
  if (!data?.ok) {
    throw new Error('Worker phản hồi chưa sẵn sàng.');
  }
  return data;
}

export async function loginWorker(workerUrl, passphrase, fetchImpl = globalThis.fetch) {
  const base = normalizeWorkerUrl(workerUrl);
  const secret = String(passphrase ?? '');
  if (!base) throw new Error('Chưa nhập địa chỉ Worker.');
  if (!secret) throw new Error('Vui lòng nhập mật khẩu upload.');

  const response = await fetchImpl(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passphrase: secret }),
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response, 'Đăng nhập upload thất bại'));
  }
  const data = await response.json();
  if (!data?.token || !data?.expiresAt) {
    throw new Error('Phản hồi đăng nhập từ Worker không hợp lệ.');
  }
  return {
    token: String(data.token),
    expiresAt: Number(data.expiresAt),
  };
}

export async function logoutWorker(workerUrl, token, fetchImpl = globalThis.fetch) {
  const base = normalizeWorkerUrl(workerUrl);
  if (!base || !token) return;
  try {
    await fetchImpl(`${base}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    // Best effort server logout; client token is always cleared from RAM
  }
}

export async function lookupRemoteImages(workerUrl, token, hashes, fetchImpl = globalThis.fetch) {
  const base = normalizeWorkerUrl(workerUrl);
  const unique = [...new Set((hashes ?? []).filter((h) => /^[a-f0-9]{64}$/i.test(String(h))))];
  if (!base || !token || !unique.length) return {};

  const response = await fetchImpl(`${base}/api/images/lookup`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ hashes: unique }),
  });
  if (response.status === 404) return {};
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response, 'Không tra cứu được ảnh trùng trên máy chủ'));
  }
  const data = await response.json();
  return data?.found && typeof data.found === 'object' ? data.found : {};
}

export async function uploadSingleImage({
  workerUrl,
  token,
  bytes,
  mimeType,
  ext,
  imageId,
  originalName,
  signal,
  fetchImpl = globalThis.fetch,
}) {
  const base = normalizeWorkerUrl(workerUrl);
  if (!base) throw new Error('Chưa nhập địa chỉ Worker.');
  if (!token) throw new Error('Bạn chưa đăng nhập phiên upload.');

  const safeImageId = String(imageId ?? '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'img';
  const fileName = `${safeImageId}.${ext || 'png'}`;
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mimeType }), fileName);
  form.append('imageId', safeImageId);
  form.append('originalName', String(originalName ?? fileName));

  const response = await fetchImpl(`${base}/api/images`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: form,
    signal,
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response, 'Upload ảnh thất bại'));
  }
  const data = await response.json();
  let parsedUrl;
  try {
    parsedUrl = new URL(String(data?.publicUrl ?? ''));
  } catch {
    throw new Error('Máy chủ trả về URL ảnh không hợp lệ.');
  }
  const isLocal = parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '127.0.0.1';
  if (parsedUrl.protocol !== 'https:' && !(parsedUrl.protocol === 'http:' && isLocal)) {
    throw new Error('Máy chủ phải trả về URL công khai HTTPS.');
  }
  return {
    imageId: String(data.imageId ?? safeImageId),
    objectKey: String(data.objectKey ?? ''),
    publicUrl: parsedUrl.toString(),
    bytes: Number(data.bytes ?? bytes.length),
    mimeType: String(data.mimeType ?? mimeType),
    contentHash: String(data.contentHash ?? ''),
    originalName: String(originalName ?? ''),
    uploadedAt: String(data.uploadedAt ?? new Date().toISOString()),
    deduplicated: Boolean(data.deduplicated),
  };
}

export async function runUploadQueue({
  items,
  concurrency = IMAGE_LIMITS.MAX_CONCURRENT_UPLOADS,
  shouldStop = () => false,
  processItem,
  onSettled,
}) {
  const list = [...(items ?? [])];
  const limit = Math.max(1, Math.min(IMAGE_LIMITS.MAX_CONCURRENT_UPLOADS, Number(concurrency) || 3));
  let cursor = 0;
  let completed = 0;
  let succeeded = 0;
  let failed = 0;
  let skipped = 0;
  const results = [];

  async function workerLoop() {
    while (true) {
      if (shouldStop()) return;
      const index = cursor;
      cursor += 1;
      if (index >= list.length) return;
      const item = list[index];
      try {
        const value = await processItem(item, index);
        completed += 1;
        succeeded += 1;
        const entry = { ok: true, item, value, error: '' };
        results[index] = entry;
        await onSettled?.(entry, { completed, total: list.length, succeeded, failed, skipped });
      } catch (err) {
        completed += 1;
        failed += 1;
        const entry = { ok: false, item, value: null, error: err?.message || 'Upload thất bại.' };
        results[index] = entry;
        await onSettled?.(entry, { completed, total: list.length, succeeded, failed, skipped });
      }
    }
  }

  const workers = Array.from({ length: Math.min(limit, list.length) }, () => workerLoop());
  await Promise.all(workers);

  for (let i = 0; i < list.length; i += 1) {
    if (!results[i]) {
      skipped += 1;
      results[i] = { ok: false, skipped: true, item: list[i], value: null, error: 'Đã tạm dừng trước khi gửi.' };
    }
  }

  return { completed, total: list.length, succeeded, failed, skipped, results };
}

export function normalizeCloudinaryConfig({ cloudName, uploadPreset, folder = '' } = {}) {
  const cleanCloud = String(cloudName ?? '').trim().toLowerCase();
  const cleanPreset = String(uploadPreset ?? '').trim();
  const cleanFolder = String(folder ?? '').trim().replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/');

  if (cleanCloud && !/^[a-z0-9_-]{2,64}$/.test(cleanCloud)) {
    throw new Error('Cloud Name chỉ gồm chữ thường, số, gạch ngang (-) hoặc gạch dưới (_).');
  }
  if (cleanPreset && !/^[a-zA-Z0-9._-]{1,100}$/.test(cleanPreset)) {
    throw new Error('Upload Preset chứa ký tự không hợp lệ.');
  }
  if (cleanFolder && (cleanFolder.includes('..') || !/^[a-zA-Z0-9/_-]{1,100}$/.test(cleanFolder))) {
    throw new Error('Tên thư mục Cloudinary chỉ gồm chữ, số, dấu /, gạch ngang (-) hoặc gạch dưới (_).');
  }
  return {
    cloudName: cleanCloud,
    uploadPreset: cleanPreset,
    folder: cleanFolder,
  };
}

export async function checkCloudinaryPreset({ cloudName, uploadPreset }, fetchImpl = globalThis.fetch) {
  const cfg = normalizeCloudinaryConfig({ cloudName, uploadPreset });
  if (!cfg.cloudName) throw new Error('Chưa nhập Cloud Name.');
  if (!cfg.uploadPreset) throw new Error('Chưa nhập Upload Preset.');

  const form = new FormData();
  form.append('upload_preset', cfg.uploadPreset);
  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/image/upload`;
  const response = await fetchImpl(endpoint, { method: 'POST', body: form });
  let message = '';
  try {
    const data = await response.json();
    message = String(data?.error?.message ?? '');
  } catch {
    message = '';
  }

  // Without a file, Cloudinary validates cloud_name & unsigned preset first, then reports "Missing required parameter - file"
  if (/missing required parameter.*file/i.test(message)) {
    return { ok: true, cloudName: cfg.cloudName, uploadPreset: cfg.uploadPreset };
  }
  if (/invalid cloud_name|unknown api|not found/i.test(message) && /cloud/i.test(message)) {
    throw new Error(`Không tìm thấy Cloud Name "${cfg.cloudName}" trên Cloudinary.`);
  }
  if (/upload preset.*not found/i.test(message)) {
    throw new Error(`Không tìm thấy Upload Preset "${cfg.uploadPreset}". Hãy kiểm tra lại tên preset trên Cloudinary.`);
  }
  if (/whitelisted for unsigned|unsigned/i.test(message)) {
    throw new Error(`Upload Preset "${cfg.uploadPreset}" đang ở chế độ Signed. Hãy đổi sang Unsigned trong Cloudinary Settings.`);
  }
  if (response.ok) {
    return { ok: true, cloudName: cfg.cloudName, uploadPreset: cfg.uploadPreset };
  }
  throw new Error(message || `Kiểm tra Cloudinary thất bại (HTTP ${response.status}).`);
}

export async function uploadToCloudinary({
  cloudName,
  uploadPreset,
  folder = '',
  bytes,
  mimeType,
  ext,
  imageId,
  originalName,
  contentHash = '',
  signal,
  fetchImpl = globalThis.fetch,
}) {
  const cfg = normalizeCloudinaryConfig({ cloudName, uploadPreset, folder });
  if (!cfg.cloudName) throw new Error('Chưa nhập Cloud Name của Cloudinary.');
  if (!cfg.uploadPreset) throw new Error('Chưa nhập Upload Preset (Unsigned) của Cloudinary.');

  const safePrefix = String(imageId ?? '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'img';
  const hashPart = String(contentHash ?? '').slice(0, 10);
  const uploadFileName = `${safePrefix}${hashPart ? `-${hashPart}` : ''}.${ext || 'webp'}`;

  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mimeType }), uploadFileName);
  form.append('upload_preset', cfg.uploadPreset);
  if (cfg.folder) form.append('folder', cfg.folder);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/image/upload`;
  const response = await fetchImpl(endpoint, { method: 'POST', body: form, signal });
  if (!response.ok) {
    let message = '';
    try {
      const errData = await response.json();
      message = String(errData?.error?.message ?? '');
    } catch {
      message = '';
    }
    if (/whitelisted for unsigned|unsigned/i.test(message)) {
      throw new Error('Upload Preset phải bật chế độ Unsigned trong Cloudinary.');
    }
    if (/upload preset.*not found/i.test(message)) {
      throw new Error('Không tìm thấy Upload Preset trên Cloudinary.');
    }
    throw new Error(message || `Upload lên Cloudinary thất bại (HTTP ${response.status}).`);
  }

  const data = await response.json();
  let parsedUrl;
  try {
    parsedUrl = new URL(String(data?.secure_url ?? ''));
  } catch {
    throw new Error('Cloudinary trả về URL ảnh không hợp lệ.');
  }
  if (parsedUrl.protocol !== 'https:') {
    throw new Error('URL ảnh từ Cloudinary phải dùng HTTPS.');
  }

  return {
    provider: 'cloudinary',
    imageId: safePrefix,
    objectKey: String(data.public_id ?? ''),
    publicUrl: parsedUrl.toString(),
    bytes: Number(data.bytes ?? bytes.length),
    mimeType: String(mimeType || (data.format ? `image/${data.format}` : 'image/webp')),
    contentHash: String(contentHash || ''),
    originalName: String(originalName ?? uploadFileName),
    uploadedAt: String(data.created_at ?? new Date().toISOString()),
    deduplicated: false,
  };
}

export function findLibraryImageByHash(library, contentHash) {
  const target = String(contentHash ?? '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(target)) return null;
  for (const row of library ?? []) {
    const hash = String(row?.imageMeta?.contentHash ?? '').trim().toLowerCase();
    const url = String(row?.imageUrl ?? '').trim();
    if (hash === target && /^https:\/\//i.test(url)) {
      return {
        ...row.imageMeta,
        publicUrl: url,
        deduplicated: true,
      };
    }
  }
  return null;
}

