const DEFAULT_MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MiB
const DEFAULT_MAX_DIMENSION_PX = 8192;
const DEFAULT_SESSION_TTL_SECONDS = 2 * 60 * 60; // 2 hours
const DEFAULT_LOGIN_MAX_ATTEMPTS = 10;
const DEFAULT_LOGIN_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_UPLOAD_MAX_PER_MINUTE = 60;
const DEFAULT_MAX_ACTIVE_UPLOADS = 12;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function readUint16BE(bytes, offset) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint16LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint32BE(bytes, offset) {
  return ((bytes[offset] << 24) >>> 0) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
}

function looksLikeMarkup(bytes) {
  const len = Math.min(bytes.length, 256);
  let sample = '';
  for (let i = 0; i < len; i += 1) sample += String.fromCharCode(bytes[i]);
  const trimmed = sample.trimStart().toLowerCase();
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
  if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null;
  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);
  return width && height ? { width, height } : null;
}

function parseGifDimensions(bytes) {
  if (bytes.length < 10) return null;
  const width = readUint16LE(bytes, 6);
  const height = readUint16LE(bytes, 8);
  return width && height ? { width, height } : null;
}

function parseJpegDimensions(bytes) {
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) break;
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) break;
    const marker = bytes[offset];
    offset += 1;
    if (marker === 0xd9 || marker === 0xda) break;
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
      return width && height ? { width, height } : null;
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

export function detectImageMagic(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 10 || looksLikeMarkup(bytes)) return null;
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    const dims = parsePngDimensions(bytes);
    return dims ? { mimeType: 'image/png', ext: 'png', ...dims } : null;
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const dims = parseJpegDimensions(bytes);
    return dims ? { mimeType: 'image/jpeg', ext: 'jpg', ...dims } : null;
  }
  if (
    bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
    && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
  ) {
    const dims = parseGifDimensions(bytes);
    return dims ? { mimeType: 'image/gif', ext: 'gif', ...dims } : null;
  }
  if (
    bytes.length >= 16
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    const dims = parseWebpDimensions(bytes);
    return dims ? { mimeType: 'image/webp', ext: 'webp', ...dims } : null;
  }
  return null;
}

function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const padded = str.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function sha256Bytes(bytes) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

async function sha256Hex(bytes) {
  const digest = await sha256Bytes(bytes);
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function verifySecretEqual(provided, expected) {
  const [hashA, hashB] = await Promise.all([
    sha256Bytes(encoder.encode(String(provided ?? ''))),
    sha256Bytes(encoder.encode(String(expected ?? ''))),
  ]);
  return constantTimeEqual(hashA, hashB);
}

async function hmacSign(secret, data) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(data)));
}

async function createSessionToken(secret, ttlSeconds, nowMs) {
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + ttlSeconds;
  const randomBytes = new Uint8Array(16);
  crypto.getRandomValues(randomBytes);
  const jti = toBase64Url(randomBytes);
  const payload = toBase64Url(encoder.encode(JSON.stringify({ iat, exp, jti, scope: 'upload' })));
  const sig = toBase64Url(await hmacSign(secret, payload));
  return { token: `${payload}.${sig}`, expiresAt: exp * 1000, jti };
}

async function verifySessionToken(token, secret, revokedJtis, nowMs) {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;
  let providedSig;
  try {
    providedSig = fromBase64Url(sigB64);
  } catch {
    return null;
  }
  const expectedSig = await hmacSign(secret, payloadB64);
  if (!constantTimeEqual(providedSig, expectedSig)) return null;

  let payload;
  try {
    payload = JSON.parse(decoder.decode(fromBase64Url(payloadB64)));
  } catch {
    return null;
  }
  if (!payload || payload.scope !== 'upload' || typeof payload.exp !== 'number' || typeof payload.jti !== 'string') {
    return null;
  }
  if (Math.floor(nowMs / 1000) >= payload.exp) return null;
  if (revokedJtis.has(payload.jti)) return null;
  return payload;
}

function parseAllowedOrigins(raw) {
  return new Set(
    String(raw ?? '')
      .split(',')
      .map((item) => item.trim().replace(/\/+$/, ''))
      .filter((item) => item && item !== '*'),
  );
}

function sanitizeImageId(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw.length > 64) return null;
  if (raw.includes('..') || raw.includes('/') || raw.includes('\\') || raw.includes('\0')) return null;
  if (!/^[a-zA-Z0-9_-]+$/.test(raw)) return null;
  return raw;
}

function validatePublicBaseUrl(raw) {
  const value = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!value) return null;
  try {
    const parsed = new URL(value);
    const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) return null;
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

function clientIp(request) {
  return request.headers.get('CF-Connecting-IP')
    || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim()
    || 'unknown';
}

function buildCorsHeaders(origin, allowedOrigins) {
  const headers = {
    Vary: 'Origin',
    'X-Content-Type-Options': 'nosniff',
  };
  if (origin && allowedOrigins.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    headers['Access-Control-Max-Age'] = '600';
  }
  return headers;
}

function jsonResponse(body, status, corsHeaders, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders,
      ...extraHeaders,
    },
  });
}

function checkRateLimit(bucketMap, key, limit, windowMs, nowMs) {
  const list = (bucketMap.get(key) ?? []).filter((ts) => nowMs - ts < windowMs);
  if (list.length >= limit) {
    bucketMap.set(key, list);
    const oldest = list[0];
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (nowMs - oldest)) / 1000));
    return { allowed: false, retryAfterSec };
  }
  list.push(nowMs);
  bucketMap.set(key, list);
  return { allowed: true, retryAfterSec: 0 };
}

function createInMemoryQuotaStore(maxBytes) {
  let usedBytes = 0;
  const reservations = new Map();
  let seq = 0;

  return {
    async reserve(bytes) {
      if (!maxBytes || maxBytes <= 0) return { ok: true, reservationId: '' };
      if (usedBytes + bytes > maxBytes) {
        return { ok: false, remainingBytes: Math.max(0, maxBytes - usedBytes) };
      }
      const reservationId = `res_${++seq}`;
      usedBytes += bytes;
      reservations.set(reservationId, bytes);
      return { ok: true, reservationId, remainingBytes: Math.max(0, maxBytes - usedBytes) };
    },
    async commit(reservationId) {
      reservations.delete(reservationId);
    },
    async release(reservationId) {
      const held = reservations.get(reservationId);
      if (held) {
        usedBytes = Math.max(0, usedBytes - held);
        reservations.delete(reservationId);
      }
    },
  };
}

export function createWorkerHandler(options = {}) {
  const now = options.now ?? (() => Date.now());
  const loginAttempts = new Map();
  const uploadAttempts = new Map();
  const revokedJtis = new Map();
  let activeUploads = 0;
  let fallbackQuotaStore = null;
  let fallbackQuotaLimit = 0;

  function pruneRevoked(nowMs) {
    const nowSec = Math.floor(nowMs / 1000);
    for (const [jti, exp] of revokedJtis.entries()) {
      if (exp <= nowSec) revokedJtis.delete(jti);
    }
  }

  function getQuotaController(env) {
    if (env.QUOTA_RESERVATION) return env.QUOTA_RESERVATION;
    const configuredLimit = Number(env.MAX_QUOTA_BYTES || 0);
    if (env.QUOTA_DO && configuredLimit > 0) {
      const stub = env.QUOTA_DO.get(env.QUOTA_DO.idFromName('global-upload-quota'));
      return {
        async reserve(bytes) {
          const res = await stub.fetch('https://quota/reserve', {
            method: 'POST',
            body: JSON.stringify({ bytes, maxBytes: configuredLimit }),
          });
          return res.json();
        },
        async commit(reservationId) {
          await stub.fetch('https://quota/commit', {
            method: 'POST',
            body: JSON.stringify({ reservationId }),
          });
        },
        async release(reservationId) {
          await stub.fetch('https://quota/release', {
            method: 'POST',
            body: JSON.stringify({ reservationId }),
          });
        },
      };
    }
    if (!fallbackQuotaStore || fallbackQuotaLimit !== configuredLimit) {
      fallbackQuotaLimit = configuredLimit;
      fallbackQuotaStore = createInMemoryQuotaStore(configuredLimit);
    }
    return fallbackQuotaStore;
  }

  return async function handleRequest(request, env) {
    const nowMs = now();
    pruneRevoked(nowMs);

    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const allowedOrigins = parseAllowedOrigins(env?.ALLOWED_ORIGINS);
    const corsHeaders = buildCorsHeaders(origin, allowedOrigins);

    if (request.method === 'OPTIONS') {
      if (!origin || !allowedOrigins.has(origin)) {
        return jsonResponse({ error: 'Origin không được phép.' }, 403, corsHeaders);
      }
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    // Strict origin check for browser requests on all endpoints except /health
    if (url.pathname === '/health' && request.method === 'GET') {
      const maxImageBytes = Number(env?.MAX_IMAGE_BYTES) || DEFAULT_MAX_IMAGE_BYTES;
      return jsonResponse({
        ok: true,
        service: 'waywall-image-worker',
        maxImageBytes,
        allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
      }, 200, corsHeaders);
    }

    if (origin && !allowedOrigins.has(origin)) {
      return jsonResponse({ error: 'Nguồn truy cập (Origin) không nằm trong danh sách cho phép.' }, 403, corsHeaders);
    }

    if (!env?.UPLOAD_PASSPHRASE || !env?.SESSION_SECRET) {
      return jsonResponse({ error: 'Worker chưa được cấu hình đủ secret xác thực.' }, 503, corsHeaders);
    }

    if (url.pathname === '/api/auth/login' && request.method === 'POST') {
      const ip = clientIp(request);
      const limit = Number(env?.LOGIN_MAX_ATTEMPTS) || DEFAULT_LOGIN_MAX_ATTEMPTS;
      const windowMs = Number(env?.LOGIN_WINDOW_MS) || DEFAULT_LOGIN_WINDOW_MS;
      const rate = checkRateLimit(loginAttempts, ip, limit, windowMs, nowMs);
      if (!rate.allowed) {
        return jsonResponse(
          { error: 'Thử đăng nhập quá nhiều lần. Vui lòng thử lại sau.' },
          429,
          corsHeaders,
          { 'Retry-After': String(rate.retryAfterSec) },
        );
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Dữ liệu đăng nhập không hợp lệ.' }, 400, corsHeaders);
      }
      const passphrase = typeof body?.passphrase === 'string' ? body.passphrase : '';
      if (!passphrase) {
        return jsonResponse({ error: 'Thiếu mật khẩu upload.' }, 400, corsHeaders);
      }
      const valid = await verifySecretEqual(passphrase, env.UPLOAD_PASSPHRASE);
      if (!valid) {
        return jsonResponse({ error: 'Mật khẩu upload không đúng.' }, 401, corsHeaders);
      }
      const ttl = Math.max(60, Number(env?.SESSION_TTL_SECONDS) || DEFAULT_SESSION_TTL_SECONDS);
      const session = await createSessionToken(env.SESSION_SECRET, ttl, nowMs);
      return jsonResponse({ token: session.token, expiresAt: session.expiresAt }, 200, corsHeaders);
    }

    // All remaining /api/* routes require a valid server-verified Bearer token
    const authHeader = request.headers.get('Authorization') || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const session = await verifySessionToken(bearer, env.SESSION_SECRET, revokedJtis, nowMs);
    if (!session) {
      return jsonResponse({ error: 'Chưa đăng nhập hoặc phiên upload đã hết hạn.' }, 401, corsHeaders);
    }

    if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
      revokedJtis.set(session.jti, session.exp);
      return jsonResponse({ ok: true }, 200, corsHeaders);
    }

    if (url.pathname === '/api/images/lookup' && request.method === 'POST') {
      if (!env?.IMAGES_BUCKET) {
        return jsonResponse({ error: 'Worker chưa gắn R2 bucket IMAGES_BUCKET.' }, 503, corsHeaders);
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Yêu cầu tra cứu không hợp lệ.' }, 400, corsHeaders);
      }
      const hashes = Array.isArray(body?.hashes)
        ? [...new Set(body.hashes.map((h) => String(h ?? '').toLowerCase()).filter((h) => /^[a-f0-9]{64}$/.test(h)))].slice(0, 200)
        : [];

      const found = {};
      for (const hash of hashes) {
        try {
          const indexObj = await env.IMAGES_BUCKET.get(`index/sha256/${hash}.json`);
          if (!indexObj) continue;
          const meta = JSON.parse(await indexObj.text());
          if (meta?.objectKey && meta?.publicUrl) {
            const exists = await env.IMAGES_BUCKET.head(meta.objectKey);
            if (exists) found[hash] = meta;
          }
        } catch {
          // Skip unreadable index entry
        }
      }
      return jsonResponse({ found }, 200, corsHeaders);
    }

    if (url.pathname === '/api/images' && request.method === 'POST') {
      if (!env?.IMAGES_BUCKET) {
        return jsonResponse({ error: 'Worker chưa gắn R2 bucket IMAGES_BUCKET.' }, 503, corsHeaders);
      }
      const publicBaseUrl = validatePublicBaseUrl(env?.PUBLIC_IMAGE_BASE_URL);
      if (!publicBaseUrl) {
        return jsonResponse({ error: 'Worker chưa cấu hình PUBLIC_IMAGE_BASE_URL hợp lệ.' }, 503, corsHeaders);
      }

      const ip = clientIp(request);
      const maxPerMin = Number(env?.UPLOAD_MAX_PER_MINUTE) || DEFAULT_UPLOAD_MAX_PER_MINUTE;
      const rate = checkRateLimit(uploadAttempts, ip, maxPerMin, 60_000, nowMs);
      if (!rate.allowed) {
        return jsonResponse(
          { error: 'Tốc độ upload vượt giới hạn cho phép. Vui lòng chờ giây lát.' },
          429,
          corsHeaders,
          { 'Retry-After': String(rate.retryAfterSec) },
        );
      }

      const maxActive = Number(env?.MAX_ACTIVE_UPLOADS) || DEFAULT_MAX_ACTIVE_UPLOADS;
      if (activeUploads >= maxActive) {
        return jsonResponse({ error: 'Máy chủ đang xử lý quá nhiều lượt upload cùng lúc.' }, 429, corsHeaders);
      }

      activeUploads += 1;
      let reservationId = '';
      const quota = getQuotaController(env);

      try {
        let form;
        try {
          form = await request.formData();
        } catch {
          return jsonResponse({ error: 'Yêu cầu upload phải ở dạng multipart/form-data.' }, 400, corsHeaders);
        }

        const file = form.get('file');
        const rawImageId = form.get('imageId');
        const originalName = String(form.get('originalName') ?? '').slice(0, 200);

        if (!file || typeof file.arrayBuffer !== 'function') {
          return jsonResponse({ error: 'Thiếu tệp ảnh tải lên.' }, 400, corsHeaders);
        }
        const imageId = sanitizeImageId(rawImageId);
        if (!imageId) {
          return jsonResponse({ error: 'Mã ảnh (imageId) không hợp lệ.' }, 400, corsHeaders);
        }

        const maxImageBytes = Number(env?.MAX_IMAGE_BYTES) || DEFAULT_MAX_IMAGE_BYTES;
        if (typeof file.size === 'number' && file.size > maxImageBytes) {
          return jsonResponse({ error: `Ảnh vượt quá giới hạn ${maxImageBytes} byte.` }, 413, corsHeaders);
        }

        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!bytes.length) {
          return jsonResponse({ error: 'Tệp ảnh trống.' }, 400, corsHeaders);
        }
        if (bytes.length > maxImageBytes) {
          return jsonResponse({ error: `Ảnh vượt quá giới hạn ${maxImageBytes} byte.` }, 413, corsHeaders);
        }

        const detected = detectImageMagic(bytes);
        if (!detected) {
          return jsonResponse(
            { error: 'Nội dung tệp không phải ảnh hợp lệ (chỉ chấp nhận PNG, JPEG, WebP, GIF; chặn SVG/HTML).' },
            415,
            corsHeaders,
          );
        }

        const declaredType = String(file.type || '').toLowerCase().trim();
        if (declaredType && declaredType !== 'application/octet-stream' && declaredType !== detected.mimeType) {
          return jsonResponse(
            { error: `Kiểu MIME khai báo (${declaredType}) không khớp định dạng ảnh thực (${detected.mimeType}).` },
            415,
            corsHeaders,
          );
        }

        const maxDim = Number(env?.MAX_DIMENSION_PX) || DEFAULT_MAX_DIMENSION_PX;
        if (detected.width > maxDim || detected.height > maxDim) {
          return jsonResponse(
            { error: `Kích thước ảnh (${detected.width}×${detected.height}) vượt giới hạn ${maxDim}px.` },
            413,
            corsHeaders,
          );
        }

        const contentHash = await sha256Hex(bytes);
        const indexKey = `index/sha256/${contentHash}.json`;

        // Deduplicate by contentHash before consuming quota or storing duplicate bytes
        try {
          const existingIndex = await env.IMAGES_BUCKET.get(indexKey);
          if (existingIndex) {
            const existingMeta = JSON.parse(await existingIndex.text());
            if (existingMeta?.objectKey && existingMeta?.publicUrl) {
              const stillThere = await env.IMAGES_BUCKET.head(existingMeta.objectKey);
              if (stillThere) {
                return jsonResponse({ ...existingMeta, deduplicated: true }, 200, corsHeaders);
              }
            }
          }
        } catch {
          // Proceed with fresh upload if index lookup fails
        }

        const reservation = await quota.reserve(bytes.length);
        if (!reservation?.ok) {
          return jsonResponse(
            { error: 'Đã chạm hạn mức dung lượng upload bảo vệ trên Worker.' },
            429,
            corsHeaders,
          );
        }
        reservationId = reservation.reservationId || '';

        const objectKey = `images/${imageId}/${contentHash}.${detected.ext}`;
        const publicUrl = `${publicBaseUrl}/${objectKey}`;
        const uploadedAt = new Date(nowMs).toISOString();

        try {
          await env.IMAGES_BUCKET.put(objectKey, bytes, {
            httpMetadata: {
              contentType: detected.mimeType,
              cacheControl: 'public, max-age=31536000, immutable',
            },
            customMetadata: {
              imageId,
              contentHash,
              originalName,
              uploadedAt,
            },
          });
        } catch {
          if (reservationId) await quota.release(reservationId);
          return jsonResponse({ error: 'Lưu ảnh vào R2 thất bại; không tạo URL.' }, 502, corsHeaders);
        }

        if (reservationId) await quota.commit(reservationId);

        const record = {
          imageId,
          objectKey,
          publicUrl,
          bytes: bytes.length,
          mimeType: detected.mimeType,
          contentHash,
          width: detected.width,
          height: detected.height,
          uploadedAt,
          deduplicated: false,
        };

        // Best-effort index write for future deduplication
        try {
          await env.IMAGES_BUCKET.put(indexKey, JSON.stringify(record), {
            httpMetadata: { contentType: 'application/json' },
          });
        } catch {
          // Do not fail a confirmed image write if dedupe index write fails
        }

        return jsonResponse(record, 201, corsHeaders);
      } finally {
        activeUploads = Math.max(0, activeUploads - 1);
      }
    }

    return jsonResponse({ error: 'Không tìm thấy endpoint yêu cầu.' }, 404, corsHeaders);
  };
}

/**
 * Optional Durable Object for strictly durable cross-isolate upload byte reservations.
 * Only enable in wrangler.jsonc after reviewing Cloudflare Durable Objects pricing/limits.
 */
export class UploadQuotaDO {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const body = await request.json().catch(() => ({}));

    if (url.pathname === '/reserve') {
      const bytes = Math.max(0, Number(body.bytes) || 0);
      const maxBytes = Math.max(0, Number(body.maxBytes) || 0);
      let used = (await this.state.storage.get('usedBytes')) || 0;
      if (maxBytes > 0 && used + bytes > maxBytes) {
        return new Response(JSON.stringify({ ok: false, remainingBytes: Math.max(0, maxBytes - used) }));
      }
      const reservationId = crypto.randomUUID();
      used += bytes;
      await this.state.storage.put('usedBytes', used);
      await this.state.storage.put(`res:${reservationId}`, bytes);
      return new Response(JSON.stringify({ ok: true, reservationId, remainingBytes: Math.max(0, maxBytes - used) }));
    }

    if (url.pathname === '/commit') {
      if (body.reservationId) await this.state.storage.delete(`res:${body.reservationId}`);
      return new Response(JSON.stringify({ ok: true }));
    }

    if (url.pathname === '/release') {
      if (body.reservationId) {
        const held = (await this.state.storage.get(`res:${body.reservationId}`)) || 0;
        const used = (await this.state.storage.get('usedBytes')) || 0;
        await this.state.storage.put('usedBytes', Math.max(0, used - held));
        await this.state.storage.delete(`res:${body.reservationId}`);
      }
      return new Response(JSON.stringify({ ok: true }));
    }

    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  }
}

const defaultHandler = createWorkerHandler();

export default {
  fetch(request, env, ctx) {
    return defaultHandler(request, env, ctx);
  },
};
