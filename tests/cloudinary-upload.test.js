import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CLOUDINARY_DEFAULTS,
  makeTinyTestPngBytes,
  normalizeCloudinarySettings,
  buildSafeUploadFilename,
  sanitizePublicId,
  evaluateStoredPublicId,
  uploadImageToCloudinary,
  uploadConnectionTestImage,
} from '../src/cloudinary-upload.js';

function makeValidPngBytes(seed = 1) {
  const bytes = makeTinyTestPngBytes();
  // Keep valid PNG header & IHDR dimensions, append a harmless tEXt/padding byte variance after IEND for unique digest tests if seed > 1
  if (seed === 1) return bytes;
  const extended = new Uint8Array(bytes.length + 2);
  extended.set(bytes, 0);
  extended[bytes.length] = seed & 0xff;
  extended[bytes.length + 1] = (seed >> 8) & 0xff;
  return extended;
}

test('CLOUDINARY_DEFAULTS and normalizeCloudinarySettings validate editable cloudName and uploadPreset', () => {
  assert.equal(CLOUDINARY_DEFAULTS.cloudName, 'bipmcpxx');
  assert.equal(CLOUDINARY_DEFAULTS.uploadPreset, 'waywall_unsigned');
  assert.equal(CLOUDINARY_DEFAULTS.maxFileBytes, 5 * 1024 * 1024);
  assert.ok(CLOUDINARY_DEFAULTS.concurrency >= 1 && CLOUDINARY_DEFAULTS.concurrency <= 3);

  const normalized = normalizeCloudinarySettings({ cloudName: '  BipMcpXX ', uploadPreset: ' waywall_unsigned ' });
  assert.deepEqual(normalized, { cloudName: 'bipmcpxx', uploadPreset: 'waywall_unsigned' });

  assert.throws(() => normalizeCloudinarySettings({ cloudName: 'bad cloud!', uploadPreset: 'ok' }), /Cloud Name/);
  assert.throws(() => normalizeCloudinarySettings({ cloudName: 'bipmcpxx', uploadPreset: 'bad preset!' }), /Upload Preset/);
});

test('buildSafeUploadFilename derives safe ASCII filename from English word without leaking unsafe chars', () => {
  assert.equal(buildSafeUploadFilename('an apple', 'png'), 'an-apple.png');
  assert.equal(buildSafeUploadFilename('Cà phê / Coffee!', 'webp'), 'ca-phe-coffee.webp');
  assert.equal(buildSafeUploadFilename('', 'jpg'), 'vocab-image.jpg');
});

test('uploadImageToCloudinary sends ONLY file and upload_preset (no public_id, folder, api_key, or api_secret) and returns full metadata', async () => {
  let capturedUrl = '';
  let capturedKeys = [];
  let capturedFileName = '';
  let capturedPreset = '';

  const mockFetch = async (url, init) => {
    capturedUrl = url;
    assert.equal(init.method, 'POST');
    const form = init.body;
    capturedKeys = [...form.keys()];
    capturedPreset = form.get('upload_preset');
    capturedFileName = form.get('file').name;

    assert.equal(form.get('public_id'), null);
    assert.equal(form.get('folder'), null);
    assert.equal(form.get('asset_folder'), null);
    assert.equal(form.get('api_key'), null);
    assert.equal(form.get('api_secret'), null);

    return new Response(JSON.stringify({
      asset_id: 'asset_abc123',
      public_id: 'x9k2m8p4q1',
      version: 1733640000,
      bytes: 68,
      width: 1,
      height: 1,
      format: 'png',
      created_at: '2026-12-08T03:00:00Z',
      secure_url: 'https://res.cloudinary.com/bipmcpxx/image/upload/v1733640000/x9k2m8p4q1.png',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const result = await uploadImageToCloudinary({
    cloudName: 'bipmcpxx',
    uploadPreset: 'waywall_unsigned',
    bytes: makeValidPngBytes(1),
    english: 'an apple',
    originalName: 'Page 2.png',
    fetchImpl: mockFetch,
  });

  assert.equal(capturedUrl, 'https://api.cloudinary.com/v1_1/bipmcpxx/image/upload');
  assert.deepEqual(capturedKeys.sort(), ['file', 'upload_preset']);
  assert.equal(capturedPreset, 'waywall_unsigned');
  assert.equal(capturedFileName, 'an-apple.png');

  assert.equal(result.provider, 'cloudinary');
  assert.equal(result.secureUrl, 'https://res.cloudinary.com/bipmcpxx/image/upload/v1733640000/x9k2m8p4q1.png');
  assert.equal(result.publicUrl, result.secureUrl);
  assert.equal(result.assetId, 'asset_abc123');
  assert.equal(result.publicId, 'x9k2m8p4q1');
  assert.equal(result.version, '1733640000');
  assert.equal(result.bytes, 68);
  assert.equal(result.uploadedAt, '2026-12-08T03:00:00Z');
  assert.match(result.contentHash, /^[a-f0-9]{64}$/);
});

test('uploadImageToCloudinary validates magic bytes and conservative per-file byte cap before calling fetch', async () => {
  let called = false;
  const neverFetch = async () => {
    called = true;
    throw new Error('fetch should not be called');
  };

  // Fake SVG / HTML payload disguised as image
  const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  await assert.rejects(
    () => uploadImageToCloudinary({
      cloudName: 'bipmcpxx',
      uploadPreset: 'waywall_unsigned',
      bytes: svgBytes,
      english: 'evil',
      fetchImpl: neverFetch,
    }),
    (err) => err.code === 'validation' && !err.uncertain,
  );
  assert.equal(called, false);

  // Over custom per-file cap
  await assert.rejects(
    () => uploadImageToCloudinary({
      cloudName: 'bipmcpxx',
      uploadPreset: 'waywall_unsigned',
      bytes: makeValidPngBytes(1),
      maxFileBytes: 16,
      fetchImpl: neverFetch,
    }),
    (err) => err.code === 'validation' && /vượt quá giới hạn/i.test(err.message),
  );
  assert.equal(called, false);
});

test('uploadImageToCloudinary handles invalid preset/cloud, 429 rate limit, quota, network drop, timeout, and rejects non-HTTPS secure_url', async () => {
  const bytes = makeValidPngBytes(1);

  // Signed preset -> invalid-config + stopQueue
  await assert.rejects(
    () => uploadImageToCloudinary({
      cloudName: 'bipmcpxx',
      uploadPreset: 'signed_only',
      bytes,
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'Upload preset must be whitelisted for unsigned uploads' } }), { status: 400 }),
    }),
    (err) => err.code === 'invalid-config' && err.stopQueue === true && /Unsigned/.test(err.message),
  );

  // Missing preset -> invalid-config + stopQueue
  await assert.rejects(
    () => uploadImageToCloudinary({
      cloudName: 'bipmcpxx',
      uploadPreset: 'missing_preset',
      bytes,
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'Upload preset not found' } }), { status: 400 }),
    }),
    (err) => err.code === 'invalid-config' && err.stopQueue === true,
  );

  // Invalid cloud / Unknown API key -> invalid-config + stopQueue
  await assert.rejects(
    () => uploadImageToCloudinary({
      cloudName: 'wrongcloud',
      uploadPreset: 'waywall_unsigned',
      bytes,
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'Invalid cloud_name' } }), { status: 401 }),
    }),
    (err) => err.code === 'invalid-config' && err.stopQueue === true,
  );

  await assert.rejects(
    () => uploadImageToCloudinary({
      cloudName: 'bipmcpxx',
      uploadPreset: 'waywall_unsigned',
      bytes,
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'Unknown API key' } }), { status: 401 }),
    }),
    (err) => err.code === 'invalid-config' && err.stopQueue === true && /Cloud Name|Unsigned/i.test(err.message),
  );

  // 429 rate limit -> stopQueue
  await assert.rejects(
    () => uploadImageToCloudinary({
      cloudName: 'bipmcpxx',
      uploadPreset: 'waywall_unsigned',
      bytes,
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), { status: 429 }),
    }),
    (err) => err.code === 'rate-limit' && err.stopQueue === true,
  );

  // Quota error -> stopQueue
  await assert.rejects(
    () => uploadImageToCloudinary({
      cloudName: 'bipmcpxx',
      uploadPreset: 'waywall_unsigned',
      bytes,
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'Monthly credit quota exceeded' } }), { status: 403 }),
    }),
    (err) => err.code === 'quota' && err.stopQueue === true,
  );

  // Network drop -> uncertain: true
  await assert.rejects(
    () => uploadImageToCloudinary({
      cloudName: 'bipmcpxx',
      uploadPreset: 'waywall_unsigned',
      bytes,
      fetchImpl: async () => { throw new TypeError('Failed to fetch'); },
    }),
    (err) => err.code === 'network' && err.uncertain === true,
  );

  // Timeout -> uncertain: true
  await assert.rejects(
    () => uploadImageToCloudinary({
      cloudName: 'bipmcpxx',
      uploadPreset: 'waywall_unsigned',
      bytes,
      timeoutMs: 25,
      fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })));
      }),
    }),
    (err) => err.code === 'timeout' && err.uncertain === true,
  );

  // Non-HTTPS / blob URL returned by server must be rejected
  await assert.rejects(
    () => uploadImageToCloudinary({
      cloudName: 'bipmcpxx',
      uploadPreset: 'waywall_unsigned',
      bytes,
      fetchImpl: async () => new Response(JSON.stringify({ secure_url: 'blob:https://example.com/1' }), { status: 200 }),
    }),
    (err) => /HTTPS/i.test(err.message),
  );
});

test('uploadConnectionTestImage uploads a valid 70-byte PNG with desiredPublicId and evaluates returned public_id', async () => {
  let sentSize = 0;
  let sentPublicId = '';
  const result = await uploadConnectionTestImage({
    cloudName: 'bipmcpxx',
    uploadPreset: 'waywall_unsigned',
    fetchImpl: async (_url, init) => {
      const f = init.body.get('file');
      sentSize = f.size;
      sentPublicId = init.body.get('public_id');
      assert.equal(init.body.get('upload_preset'), 'waywall_unsigned');
      return new Response(JSON.stringify({
        asset_id: 'test_asset_1',
        public_id: 'waywall-connection-test_abc1',
        version: 1,
        bytes: f.size,
        format: 'png',
        secure_url: 'https://res.cloudinary.com/bipmcpxx/image/upload/v1/waywall-connection-test_abc1.png',
      }), { status: 200 });
    },
  });
  assert.equal(sentSize, 70);
  assert.equal(sentPublicId, 'waywall-connection-test');
  assert.equal(result.secureUrl, 'https://res.cloudinary.com/bipmcpxx/image/upload/v1/waywall-connection-test_abc1.png');
  assert.equal(result.assetId, 'test_asset_1');
  assert.equal(result.namingMatched, true);
  assert.equal(result.namingWarning, '');
});

test('sanitizePublicId and evaluateStoredPublicId validate vocabulary-based Cloudinary naming', () => {
  assert.equal(sanitizePublicId('con-doi/bat'), 'con-doi/bat');
  assert.equal(sanitizePublicId('../evil/apple'), 'evil/apple');
  assert.equal(sanitizePublicId('Quả Táo / an apple'), 'qua-tao/an-apple');

  assert.equal(evaluateStoredPublicId('apple', 'apple').namingMatched, true);
  assert.equal(evaluateStoredPublicId('waywall/apple', 'apple').namingMatched, true);
  assert.equal(evaluateStoredPublicId('apple_xyz123', 'apple').namingMatched, true);

  const mismatched = evaluateStoredPublicId('x9k2m8p4q1', 'apple');
  assert.equal(mismatched.namingMatched, false);
  assert.match(mismatched.namingWarning, /Disallow public ID/i);
});

test('uploadImageToCloudinary sends desiredPublicId and classifies preset public_id restriction cleanly', async () => {
  const bytes = makeValidPngBytes(1);
  let capturedKeys = [];
  let capturedPublicId = '';

  const res = await uploadImageToCloudinary({
    cloudName: 'bipmcpxx',
    uploadPreset: 'waywall_unsigned',
    bytes,
    english: 'apple',
    desiredPublicId: 'con-doi/bat',
    originalName: '20.png',
    sourceImageId: '20',
    fetchImpl: async (_url, init) => {
      capturedKeys = [...init.body.keys()];
      capturedPublicId = init.body.get('public_id');
      assert.equal(init.body.get('file').name, 'bat.png');
      return new Response(JSON.stringify({
        asset_id: 'a2',
        public_id: 'con-doi/bat',
        version: 2,
        bytes: bytes.length,
        format: 'png',
        secure_url: 'https://res.cloudinary.com/bipmcpxx/image/upload/v2/con-doi/bat.png',
      }), { status: 200 });
    },
  });

  assert.deepEqual(capturedKeys.sort(), ['file', 'public_id', 'upload_preset']);
  assert.equal(capturedPublicId, 'con-doi/bat');
  assert.equal(res.namingMatched, true);
  assert.equal(res.vocabFilename, 'bat.png');
  assert.equal(res.sourceImageId, '20');

  await assert.rejects(
    () => uploadImageToCloudinary({
      cloudName: 'bipmcpxx',
      uploadPreset: 'waywall_unsigned',
      bytes,
      desiredPublicId: 'apple',
      fetchImpl: async () => new Response(JSON.stringify({
        error: { message: 'Disallow public ID is enabled for this unsigned preset' },
      }), { status: 400 }),
    }),
    (err) => err.code === 'preset-naming-blocked' && err.stopQueue === true,
  );
});

test('uploadImageToCloudinary detects Overwrite:false existing:true collision with different image and retries under non-destructive versioned public_id', async () => {
  const newBytes = makeValidPngBytes(2);
  const requestedPublicIds = [];

  const res = await uploadImageToCloudinary({
    cloudName: 'bipmcpxx',
    uploadPreset: 'waywall_unsigned',
    bytes: newBytes,
    english: 'apple',
    desiredPublicId: 'apple',
    originalName: 'apple.png',
    fetchImpl: async (_url, init) => {
      const pid = init.body.get('public_id');
      requestedPublicIds.push(pid);
      if (requestedPublicIds.length === 1) {
        // Simulate Cloudinary Overwrite:false returning an OLD asset with different size
        return new Response(JSON.stringify({
          existing: true,
          asset_id: 'old_asset',
          public_id: 'apple',
          version: 100,
          bytes: 70,
          width: 1,
          height: 1,
          format: 'png',
          secure_url: 'https://res.cloudinary.com/bipmcpxx/image/upload/v100/apple.png',
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        existing: false,
        asset_id: 'new_asset',
        public_id: pid,
        version: 200,
        bytes: newBytes.length,
        width: 1,
        height: 1,
        format: 'png',
        secure_url: `https://res.cloudinary.com/bipmcpxx/image/upload/v200/${pid}.png`,
      }), { status: 200 });
    },
  });

  assert.equal(requestedPublicIds.length, 2);
  assert.equal(requestedPublicIds[0], 'apple');
  assert.match(requestedPublicIds[1], /^v-\d{14}-[a-f0-9]{8}\/apple$/);
  assert.notEqual(res.secureUrl, 'https://res.cloudinary.com/bipmcpxx/image/upload/v100/apple.png');
  assert.equal(res.publicId, requestedPublicIds[1]);
  assert.equal(res.namingMatched, true);
  assert.equal(res.deduplicated, false);
});


