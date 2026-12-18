import test from 'node:test';
import assert from 'node:assert/strict';

import { createWorkerHandler } from '../worker/src/index.js';

function makePngBytes(width = 8, height = 8, tag = 1) {
  const bytes = new Uint8Array(34);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes[24] = 8;
  bytes[25] = 6;
  bytes[33] = tag & 0xff;
  return bytes;
}

function createMockR2({ failPut = false, delayMs = 0 } = {}) {
  const store = new Map();
  let putCalls = 0;
  return {
    store,
    get putCalls() { return putCalls; },
    async put(key, value, opts) {
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      if (failPut && key.startsWith('images/')) throw new Error('R2 write error');
      putCalls += 1;
      store.set(key, { value, opts });
    },
    async get(key) {
      const item = store.get(key);
      if (!item) return null;
      return {
        async text() {
          return typeof item.value === 'string' ? item.value : new TextDecoder().decode(item.value);
        },
      };
    },
    async head(key) {
      return store.has(key) ? { key } : null;
    },
  };
}

function createEnv(overrides = {}) {
  return {
    IMAGES_BUCKET: createMockR2(),
    UPLOAD_PASSPHRASE: 'correct-horse-battery-staple-waywall',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    ALLOWED_ORIGINS: 'https://aliuliu001.github.io',
    PUBLIC_IMAGE_BASE_URL: 'https://pub-demo123.r2.dev',
    MAX_IMAGE_BYTES: '5242880',
    SESSION_TTL_SECONDS: '3600',
    LOGIN_MAX_ATTEMPTS: '4',
    UPLOAD_MAX_PER_MINUTE: '20',
    ...overrides,
  };
}

async function login(handler, env, origin = 'https://aliuliu001.github.io', passphrase = env.UPLOAD_PASSPHRASE) {
  const headers = { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' };
  if (origin) headers.Origin = origin;
  const req = new Request('https://worker.example/api/auth/login', {
    method: 'POST',
    headers,
    body: JSON.stringify({ passphrase }),
  });
  const res = await handler(req, env);
  return { status: res.status, body: await res.json(), headers: res.headers };
}

function makeUploadRequest({ token, origin = 'https://aliuliu001.github.io', bytes, mimeType = 'image/png', imageId = 'word_1', fileName = '1.png', ip = '1.2.3.4' }) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mimeType }), fileName);
  form.append('imageId', imageId);
  form.append('originalName', fileName);
  const headers = { 'CF-Connecting-IP': ip };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (origin) headers.Origin = origin;
  return new Request('https://worker.example/api/images', { method: 'POST', headers, body: form });
}

test('Worker health returns non-sensitive readiness and rejects unauthorized/disallowed requests', async () => {
  const handler = createWorkerHandler();
  const env = createEnv();

  const healthRes = await handler(new Request('https://worker.example/health', { headers: { Origin: 'https://aliuliu001.github.io' } }), env);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.UPLOAD_PASSPHRASE, undefined);
  assert.equal(healthRes.headers.get('Access-Control-Allow-Origin'), 'https://aliuliu001.github.io');

  // Direct HTTP call without token (no Origin) must still be rejected with 401
  const noAuth = await handler(makeUploadRequest({ token: '', origin: '', bytes: makePngBytes() }), env);
  assert.equal(noAuth.status, 401);

  // Disallowed Origin rejected with 403 and no wildcard CORS
  const badOrigin = await handler(makeUploadRequest({ token: '', origin: 'https://evil.example', bytes: makePngBytes() }), env);
  assert.equal(badOrigin.status, 403);
  assert.equal(badOrigin.headers.get('Access-Control-Allow-Origin'), null);

  // DELETE endpoint does not exist
  const { body: auth } = await login(handler, env);
  const delRes = await handler(new Request('https://worker.example/api/images', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${auth.token}`, Origin: 'https://aliuliu001.github.io' },
  }), env);
  assert.equal(delRes.status, 404);
});

test('Worker enforces session expiry, logout revocation, and login brute-force rate limit', async () => {
  let clock = 1_700_000_000_000;
  const handler = createWorkerHandler({ now: () => clock });
  const env = createEnv({ SESSION_TTL_SECONDS: '120', LOGIN_MAX_ATTEMPTS: '3' });

  // Valid login -> works
  const okLogin = await login(handler, env);
  assert.equal(okLogin.status, 200);
  assert.ok(okLogin.body.token);

  // Advance past expiry -> rejected with 401
  clock += 121_000;
  const expiredRes = await handler(makeUploadRequest({ token: okLogin.body.token, bytes: makePngBytes() }), env);
  assert.equal(expiredRes.status, 401);

  // Fresh login then logout -> revoked token rejected with 401
  const second = await login(handler, env);
  assert.equal(second.status, 200);
  const logoutRes = await handler(new Request('https://worker.example/api/auth/logout', {
    method: 'POST',
    headers: { Authorization: `Bearer ${second.body.token}`, Origin: 'https://aliuliu001.github.io' },
  }), env);
  assert.equal(logoutRes.status, 200);
  const afterLogout = await handler(makeUploadRequest({ token: second.body.token, bytes: makePngBytes() }), env);
  assert.equal(afterLogout.status, 401);

  // Brute force exceeds LOGIN_MAX_ATTEMPTS -> 429
  const bad1 = await login(handler, env, 'https://aliuliu001.github.io', 'wrong-pass-1');
  assert.equal(bad1.status, 401);
  const rateLimited = await login(handler, env, 'https://aliuliu001.github.io', 'wrong-pass-2');
  assert.equal(rateLimited.status, 429);
  assert.ok(Number(rateLimited.headers.get('Retry-After')) >= 1);
});

test('Worker rejects spoofed MIME, SVG/HTML, oversize files, malformed files, and path injection', async () => {
  const handler = createWorkerHandler();
  const env = createEnv({ MAX_IMAGE_BYTES: '1024' });
  const { body: auth } = await login(handler, env);

  // SVG pretending to be PNG
  const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  const svgRes = await handler(makeUploadRequest({ token: auth.token, bytes: svgBytes, mimeType: 'image/png' }), env);
  assert.equal(svgRes.status, 415);

  // Valid PNG bytes claiming image/jpeg (spoofed Content-Type)
  const spoofRes = await handler(makeUploadRequest({ token: auth.token, bytes: makePngBytes(), mimeType: 'image/jpeg' }), env);
  assert.equal(spoofRes.status, 415);

  // Malformed truncated bytes
  const corruptRes = await handler(makeUploadRequest({ token: auth.token, bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00]), mimeType: 'image/png' }), env);
  assert.equal(corruptRes.status, 415);

  // Oversize file
  const oversize = new Uint8Array(2048);
  oversize.set(makePngBytes(), 0);
  const oversizeRes = await handler(makeUploadRequest({ token: auth.token, bytes: oversize, mimeType: 'image/png' }), env);
  assert.equal(oversizeRes.status, 413);

  // Path traversal in imageId
  for (const badId of ['../secret', 'a/b', 'foo\\bar', 'id with spaces']) {
    const res = await handler(makeUploadRequest({ token: auth.token, bytes: makePngBytes(), imageId: badId }), env);
    assert.equal(res.status, 400);
  }
});

test('Worker uploads to R2, deduplicates identical bytes, supports lookup, and handles R2 failures safely', async () => {
  const handler = createWorkerHandler();
  const env = createEnv();
  const { body: auth } = await login(handler, env);
  const png = makePngBytes(16, 16, 7);

  // First upload -> 201 and stored in R2
  const res1 = await handler(makeUploadRequest({ token: auth.token, bytes: png, imageId: 'word_apple' }), env);
  assert.equal(res1.status, 201);
  const data1 = await res1.json();
  assert.equal(data1.deduplicated, false);
  assert.equal(data1.mimeType, 'image/png');
  assert.ok(data1.objectKey.startsWith('images/word_apple/'));
  assert.ok(data1.objectKey.endsWith('.png'));
  assert.equal(data1.publicUrl, `https://pub-demo123.r2.dev/${data1.objectKey}`);
  assert.ok(env.IMAGES_BUCKET.store.has(data1.objectKey));

  // Duplicate upload of identical bytes -> 200 reused without writing new image object
  const priorPuts = env.IMAGES_BUCKET.putCalls;
  const res2 = await handler(makeUploadRequest({ token: auth.token, bytes: png, imageId: 'word_an_apple' }), env);
  assert.equal(res2.status, 200);
  const data2 = await res2.json();
  assert.equal(data2.deduplicated, true);
  assert.equal(data2.publicUrl, data1.publicUrl);
  assert.equal(env.IMAGES_BUCKET.putCalls, priorPuts);

  // Authenticated batch lookup returns matching hash without enumerating bucket
  const lookupRes = await handler(new Request('https://worker.example/api/images/lookup', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${auth.token}`,
      Origin: 'https://aliuliu001.github.io',
    },
    body: JSON.stringify({ hashes: [data1.contentHash, '0'.repeat(64)] }),
  }), env);
  assert.equal(lookupRes.status, 200);
  const lookupData = await lookupRes.json();
  assert.equal(lookupData.found[data1.contentHash].publicUrl, data1.publicUrl);
  assert.equal(lookupData.found['0'.repeat(64)], undefined);

  // R2 failure returns 502 and does not return a publicUrl
  const failingEnv = createEnv({ IMAGES_BUCKET: createMockR2({ failPut: true }) });
  const failRes = await handler(makeUploadRequest({ token: auth.token, bytes: makePngBytes(12, 12, 99), imageId: 'word_fail' }), failingEnv);
  assert.equal(failRes.status, 502);
  const failBody = await failRes.json();
  assert.equal(failBody.publicUrl, undefined);
});

test('Worker enforces concurrent quota reservations and per-minute upload rate limit', async () => {
  const handler = createWorkerHandler();
  // Quota allows only ONE 34-byte PNG (limit = 50 bytes)
  const env = createEnv({
    IMAGES_BUCKET: createMockR2({ delayMs: 15 }),
    MAX_QUOTA_BYTES: '50',
    UPLOAD_MAX_PER_MINUTE: '2',
  });
  const { body: auth } = await login(handler, env);

  // Race two distinct 34-byte images concurrently
  const [r1, r2] = await Promise.all([
    handler(makeUploadRequest({ token: auth.token, bytes: makePngBytes(8, 8, 1), imageId: 'w1' }), env),
    handler(makeUploadRequest({ token: auth.token, bytes: makePngBytes(8, 8, 2), imageId: 'w2' }), env),
  ]);
  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [201, 429]);

  // Third upload in the same minute hits UPLOAD_MAX_PER_MINUTE = 2 -> 429
  const r3 = await handler(makeUploadRequest({ token: auth.token, bytes: makePngBytes(8, 8, 3), imageId: 'w3' }), env);
  assert.equal(r3.status, 429);
});
