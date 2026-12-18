import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');
const RULES_TEXT = fs.readFileSync(RULES_PATH, 'utf8');
const PINNED_OWNER_EMAIL = 'tuanngoctruong2710@gmail.com';
const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;
const HTTPS_RE = /^https:\/\/.+/;

// ============================================================================
// 1. Static Security Rules Structural Invariant Verification
// ============================================================================
test('firestore.rules enforces all mandatory structural security invariants', () => {
  // Global default-deny catch-all
  assert.match(RULES_TEXT, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);

  // Pinned owner email + email_verified == true (NEVER first-user-wins)
  assert.match(RULES_TEXT, /request\.auth\.token\.email_verified == true/);
  assert.match(RULES_TEXT, /request\.auth\.token\.email == 'tuanngoctruong2710@gmail\.com'/);

  // Invites strictly non-enumerable & owner-only
  assert.match(RULES_TEXT, /match \/invites\/\{inviteToken\}[\s\S]*?allow list: if false;/);
  assert.match(RULES_TEXT, /match \/invites\/\{inviteToken\}[\s\S]*?allow get:[\s\S]*?isPinnedOwner\(\);/);
  assert.match(RULES_TEXT, /match \/invites\/\{inviteToken\}[\s\S]*?allow delete: if false;/);

  // Members: delete ALWAYS forbidden (revoked member can NEVER self-delete and rejoin)
  assert.match(RULES_TEXT, /match \/members\/\{memberUid\}[\s\S]*?allow delete: if false;/);
  // Self-only create + email matches token + active invite required for role=='member'
  assert.match(RULES_TEXT, /match \/members\/\{memberUid\}[\s\S]*?memberUid == request\.auth\.uid/);
  assert.match(RULES_TEXT, /match \/members\/\{memberUid\}[\s\S]*?incoming\(\)\.email == request\.auth\.token\.email/);
  assert.match(RULES_TEXT, /match \/members\/\{memberUid\}[\s\S]*?incoming\(\)\.role == 'member'[\s\S]*?isValidActiveInvite\(workspaceId, incoming\(\)\.joinedViaInviteToken\)/);
  // Member update strictly owner-only
  assert.match(RULES_TEXT, /match \/members\/\{memberUid\}[\s\S]*?allow update:[\s\S]*?isPinnedOwner\(\)/);

  // Vocab optimistic concurrency version +1 and history immutable append-only
  assert.match(RULES_TEXT, /match \/vocab\/\{vocabId\}[\s\S]*?incoming\(\)\.version == existing\(\)\.version \+ 1/);
  assert.match(RULES_TEXT, /match \/history\/\{historyId\}[\s\S]*?allow update: if false;\s*allow delete: if false;/);
});

// ============================================================================
// 2. Deterministic Rules Policy Evaluator (mirrors deployed firestore.rules)
// ============================================================================
function hasKeysExact(obj, required, allowed = required) {
  const keys = Object.keys(obj ?? {});
  return required.every((k) => keys.includes(k)) && keys.every((k) => allowed.includes(k));
}

function diffAffectedKeys(incoming, existing) {
  const keys = new Set([...Object.keys(incoming ?? {}), ...Object.keys(existing ?? {})]);
  const changed = [];
  for (const k of keys) {
    if (JSON.stringify(incoming?.[k]) !== JSON.stringify(existing?.[k])) changed.push(k);
  }
  return changed;
}

function isValidId(id) {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && VALID_ID_RE.test(id);
}

function isValidHttpsOrEmpty(url) {
  return typeof url === 'string' && url.length <= 1000 && (url === '' || HTTPS_RE.test(url));
}

function createRulesHarness(initialDocs = {}) {
  const db = new Map(Object.entries(initialDocs));
  const SERVER_TIME = '2026-12-16T12:00:00Z';

  function isSignedIn(auth) {
    return auth != null;
  }
  function isVerifiedUser(auth) {
    return isSignedIn(auth) && typeof auth.email === 'string' && auth.email_verified === true;
  }
  function isPinnedOwner(auth) {
    return isVerifiedUser(auth) && auth.email === PINNED_OWNER_EMAIL;
  }
  function isActiveMember(auth, workspaceId) {
    if (!isVerifiedUser(auth)) return false;
    const doc = db.get(`workspaces/${workspaceId}/members/${auth.uid}`);
    return Boolean(doc && doc.status === 'active');
  }
  function isWorkspaceAuthorized(auth, workspaceId) {
    return isPinnedOwner(auth) || isActiveMember(auth, workspaceId);
  }
  function isValidActiveInvite(workspaceId, token) {
    if (!isValidId(token) || token.length < 16) return false;
    const inv = db.get(`workspaces/${workspaceId}/invites/${token}`);
    return Boolean(inv && inv.active === true);
  }

  function evaluate({ auth, method, path: docPath, data = null, queryFilter = {} }) {
    const parts = docPath.split('/').filter(Boolean);
    const existing = db.get(docPath) ?? null;

    // Collection: /workspaces/{workspaceId}
    if (parts[0] === 'workspaces' && parts.length === 1 && method === 'list') {
      return false; // allow list: if false
    }
    if (parts[0] === 'workspaces' && parts.length === 2) {
      const workspaceId = parts[1];
      if (!isVerifiedUser(auth) || !isValidId(workspaceId)) return false;
      if (method === 'get') return isWorkspaceAuthorized(auth, workspaceId);
      if (method === 'create') {
        if (existing) return false;
        const ok = hasKeysExact(data, ['name', 'ownerUid', 'activeInviteToken', 'createdAt', 'updatedAt'])
          && typeof data.name === 'string' && data.name.length >= 1 && data.name.length <= 120
          && isValidId(data.ownerUid)
          && typeof data.activeInviteToken === 'string' && data.activeInviteToken.length <= 128
          && isPinnedOwner(auth)
          && data.ownerUid === auth.uid
          && data.createdAt === SERVER_TIME
          && data.updatedAt === SERVER_TIME;
        if (ok) db.set(docPath, { ...data });
        return ok;
      }
      if (method === 'update') {
        if (!existing) return false;
        const changed = diffAffectedKeys(data, existing);
        const ok = hasKeysExact(data, ['name', 'ownerUid', 'activeInviteToken', 'createdAt', 'updatedAt'])
          && isPinnedOwner(auth)
          && existing.ownerUid === auth.uid
          && data.ownerUid === existing.ownerUid
          && data.createdAt === existing.createdAt
          && data.updatedAt === SERVER_TIME
          && changed.every((k) => ['name', 'activeInviteToken', 'updatedAt'].includes(k));
        if (ok) db.set(docPath, { ...data });
        return ok;
      }
      return false; // delete forbidden
    }

    // Subcollection: /workspaces/{workspaceId}/invites
    if (parts[0] === 'workspaces' && parts[2] === 'invites') {
      const workspaceId = parts[1];
      if (parts.length === 3 && method === 'list') return false; // allow list: if false
      if (parts.length === 4) {
        const inviteToken = parts[3];
        if (!isVerifiedUser(auth) || !isValidId(workspaceId) || !isValidId(inviteToken)) return false;
        if (method === 'get') return isPinnedOwner(auth);
        if (method === 'create') {
          if (existing) return false;
          const ok = hasKeysExact(data, ['workspaceId', 'token', 'active', 'label', 'createdBy', 'createdAt', 'updatedAt'])
            && data.workspaceId === workspaceId
            && data.token === inviteToken
            && inviteToken.length >= 16
            && typeof data.active === 'boolean'
            && typeof data.label === 'string' && data.label.length <= 120
            && isPinnedOwner(auth)
            && data.createdBy === auth.uid
            && data.createdAt === SERVER_TIME
            && data.updatedAt === SERVER_TIME
            && db.has(`workspaces/${workspaceId}`);
          if (ok) db.set(docPath, { ...data });
          return ok;
        }
        if (method === 'update') {
          if (!existing) return false;
          const changed = diffAffectedKeys(data, existing);
          const ok = hasKeysExact(data, ['workspaceId', 'token', 'active', 'label', 'createdBy', 'createdAt', 'updatedAt'])
            && isPinnedOwner(auth)
            && data.workspaceId === existing.workspaceId
            && data.token === existing.token
            && data.createdBy === existing.createdBy
            && data.createdAt === existing.createdAt
            && data.updatedAt === SERVER_TIME
            && changed.every((k) => ['active', 'label', 'updatedAt'].includes(k));
          if (ok) db.set(docPath, { ...data });
          return ok;
        }
        return false; // delete forbidden
      }
    }

    // Subcollection: /workspaces/{workspaceId}/members
    if (parts[0] === 'workspaces' && parts[2] === 'members') {
      const workspaceId = parts[1];
      if (parts.length === 3 && method === 'list') {
        return isVerifiedUser(auth) && isValidId(workspaceId) && isPinnedOwner(auth) && queryFilter.workspaceId === workspaceId;
      }
      if (parts.length === 4) {
        const memberUid = parts[3];
        if (!isVerifiedUser(auth) || !isValidId(workspaceId) || !isValidId(memberUid)) return false;
        if (method === 'get') return isPinnedOwner(auth) || auth.uid === memberUid;
        if (method === 'create') {
          // Firestore `create` fails automatically if doc already exists (e.g. revoked member!)
          if (existing) return false;
          const ok = hasKeysExact(data, ['uid', 'workspaceId', 'role', 'status', 'displayName', 'email', 'joinedViaInviteToken', 'joinedAt', 'updatedAt'])
            && data.uid === memberUid
            && data.workspaceId === workspaceId
            && (data.role === 'owner' || data.role === 'member')
            && (data.status === 'active' || data.status === 'revoked')
            && memberUid === auth.uid
            && data.email === auth.email
            && data.status === 'active'
            && data.joinedAt === SERVER_TIME
            && data.updatedAt === SERVER_TIME
            && db.has(`workspaces/${workspaceId}`)
            && (
              (isPinnedOwner(auth) && data.role === 'owner')
              || (data.role === 'member' && isValidActiveInvite(workspaceId, data.joinedViaInviteToken))
            );
          if (ok) db.set(docPath, { ...data });
          return ok;
        }
        if (method === 'update') {
          if (!existing) return false;
          const changed = diffAffectedKeys(data, existing);
          const ok = hasKeysExact(data, ['uid', 'workspaceId', 'role', 'status', 'displayName', 'email', 'joinedViaInviteToken', 'joinedAt', 'updatedAt'])
            && isPinnedOwner(auth)
            && data.uid === existing.uid
            && data.workspaceId === existing.workspaceId
            && data.role === existing.role
            && data.email === existing.email
            && data.joinedViaInviteToken === existing.joinedViaInviteToken
            && data.joinedAt === existing.joinedAt
            && data.updatedAt === SERVER_TIME
            && (existing.role !== 'owner' || data.status === 'active')
            && changed.every((k) => ['status', 'displayName', 'updatedAt'].includes(k));
          if (ok) db.set(docPath, { ...data });
          return ok;
        }
        return false; // allow delete: if false
      }
    }

    // Subcollection: /workspaces/{workspaceId}/vocab/{vocabId}
    if (parts[0] === 'workspaces' && parts[2] === 'vocab') {
      const workspaceId = parts[1];
      if (parts.length === 3 && method === 'list') {
        return isVerifiedUser(auth) && isValidId(workspaceId) && isWorkspaceAuthorized(auth, workspaceId) && queryFilter.workspaceId === workspaceId;
      }
      if (parts.length === 4) {
        const vocabId = parts[3];
        if (!isVerifiedUser(auth) || !isValidId(workspaceId) || !isValidId(vocabId)) return false;
        if (method === 'get') return isWorkspaceAuthorized(auth, workspaceId);
        const reqKeys = ['id', 'workspaceId', 'english', 'englishNorm', 'vietnamese', 'vietnameseNorm', 'ipa', 'imageId', 'imageUrl', 'contentHash', 'historyCount', 'version', 'createdBy', 'updatedBy', 'createdAt', 'updatedAt'];
        const allowedKeys = [...reqKeys, 'imageMeta'];
        const validVocab = Boolean(data)
          && hasKeysExact(data, reqKeys, allowedKeys)
          && data.id === vocabId
          && data.workspaceId === workspaceId
          && typeof data.english === 'string' && data.english.length >= 1 && data.english.length <= 200
          && isValidHttpsOrEmpty(data.imageUrl)
          && Number.isInteger(data.version) && data.version >= 1;
        if (method === 'create') {
          if (existing) return false;
          const ok = validVocab
            && data.version === 1
            && data.createdBy === auth.uid
            && data.updatedBy === auth.uid
            && data.createdAt === SERVER_TIME
            && data.updatedAt === SERVER_TIME
            && db.has(`workspaces/${workspaceId}`)
            && isWorkspaceAuthorized(auth, workspaceId);
          if (ok) db.set(docPath, { ...data });
          return ok;
        }
        if (method === 'update') {
          if (!existing) return false;
          const changed = diffAffectedKeys(data, existing);
          const ok = validVocab
            && data.id === existing.id
            && data.workspaceId === existing.workspaceId
            && data.createdBy === existing.createdBy
            && data.createdAt === existing.createdAt
            && data.updatedBy === auth.uid
            && data.updatedAt === SERVER_TIME
            && data.version === existing.version + 1
            && changed.every((k) => ['english', 'englishNorm', 'vietnamese', 'vietnameseNorm', 'ipa', 'imageId', 'imageUrl', 'contentHash', 'imageMeta', 'historyCount', 'version', 'updatedBy', 'updatedAt'].includes(k))
            && isWorkspaceAuthorized(auth, workspaceId);
          if (ok) db.set(docPath, { ...data });
          return ok;
        }
        if (method === 'delete') return isPinnedOwner(auth);
      }

      // Subcollection: /workspaces/{workspaceId}/vocab/{vocabId}/history/{historyId}
      if (parts.length === 6 && parts[4] === 'history') {
        const vocabId = parts[3];
        const historyId = parts[5];
        if (!isVerifiedUser(auth) || !isValidId(workspaceId) || !isValidId(vocabId) || !isValidId(historyId)) return false;
        if (method === 'get') return isWorkspaceAuthorized(auth, workspaceId);
        if (method === 'create') {
          if (existing) return false;
          const reqHist = ['id', 'workspaceId', 'vocabId', 'imageUrl', 'contentHash', 'publicId', 'assetId', 'vocabFilename', 'format', 'bytes', 'originalUploadedAt', 'replacedBy', 'replacedAt'];
          const ok = hasKeysExact(data, reqHist)
            && data.id === historyId
            && data.workspaceId === workspaceId
            && data.vocabId === vocabId
            && HTTPS_RE.test(data.imageUrl)
            && data.replacedBy === auth.uid
            && data.replacedAt === SERVER_TIME
            && isWorkspaceAuthorized(auth, workspaceId)
            && db.has(`workspaces/${workspaceId}/vocab/${vocabId}`);
          if (ok) db.set(docPath, { ...data });
          return ok;
        }
        return false; // update & delete strictly forbidden
      }
    }

    return false; // default-deny catch-all
  }

  return { db, evaluate, SERVER_TIME };
}

test('Dirty Dozen + Owner-Required RBAC matrix: enforces invite join, revoke lockout, anti-escalation, and immutable history', () => {
  const harness = createRulesHarness();
  const T = harness.SERVER_TIME;

  const owner = { uid: 'uid_owner', email: PINNED_OWNER_EMAIL, email_verified: true };
  const unverifiedOwner = { uid: 'uid_spoof', email: PINNED_OWNER_EMAIL, email_verified: false };
  const stranger = { uid: 'uid_stranger', email: 'stranger@example.com', email_verified: true };
  const teacher1 = { uid: 'uid_teacher1', email: 'teacher1@example.com', email_verified: true };
  const teacher2 = { uid: 'uid_teacher2', email: 'teacher2@example.com', email_verified: true };

  // 0. Unverified owner spoof CANNOT bootstrap workspace
  assert.equal(harness.evaluate({
    auth: unverifiedOwner,
    method: 'create',
    path: 'workspaces/shared',
    data: { name: 'Waywall', ownerUid: unverifiedOwner.uid, activeInviteToken: '', createdAt: T, updatedAt: T },
  }), false);

  // Stranger CANNOT bootstrap workspace (no first-user-wins!)
  assert.equal(harness.evaluate({
    auth: stranger,
    method: 'create',
    path: 'workspaces/shared',
    data: { name: 'Waywall', ownerUid: stranger.uid, activeInviteToken: '', createdAt: T, updatedAt: T },
  }), false);

  // Pinned owner CAN bootstrap workspace & create active + disabled invites
  assert.equal(harness.evaluate({
    auth: owner,
    method: 'create',
    path: 'workspaces/shared',
    data: { name: 'Waywall', ownerUid: owner.uid, activeInviteToken: 'invite_active_123456', createdAt: T, updatedAt: T },
  }), true);
  assert.equal(harness.evaluate({
    auth: owner,
    method: 'create',
    path: 'workspaces/shared/invites/invite_active_123456',
    data: { workspaceId: 'shared', token: 'invite_active_123456', active: true, label: 'Link nhóm GV', createdBy: owner.uid, createdAt: T, updatedAt: T },
  }), true);
  assert.equal(harness.evaluate({
    auth: owner,
    method: 'create',
    path: 'workspaces/shared/invites/invite_disabled_9999',
    data: { workspaceId: 'shared', token: 'invite_disabled_9999', active: false, label: 'Link cũ đã tắt', createdBy: owner.uid, createdAt: T, updatedAt: T },
  }), true);

  // Owner seeds one vocab entry
  const appleV1 = {
    id: 'v_apple', workspaceId: 'shared', english: 'apple', englishNorm: 'apple',
    vietnamese: 'quả táo', vietnameseNorm: 'quả táo', ipa: '', imageId: '',
    imageUrl: 'https://res.cloudinary.com/bipmcpxx/image/upload/v1/apple.png',
    contentHash: 'a'.repeat(64), historyCount: 0, version: 1,
    createdBy: owner.uid, updatedBy: owner.uid, createdAt: T, updatedAt: T,
  };
  assert.equal(harness.evaluate({ auth: owner, method: 'create', path: 'workspaces/shared/vocab/v_apple', data: appleV1 }), true);

  // 1. Unauthenticated read & write -> DENIED
  assert.equal(harness.evaluate({ auth: null, method: 'get', path: 'workspaces/shared/vocab/v_apple' }), false);
  assert.equal(harness.evaluate({ auth: null, method: 'list', path: 'workspaces/shared/vocab', queryFilter: { workspaceId: 'shared' } }), false);
  assert.equal(harness.evaluate({ auth: null, method: 'create', path: 'workspaces/shared/vocab/v_x', data: appleV1 }), false);

  // 2. Signed-in non-member read & write -> DENIED
  assert.equal(harness.evaluate({ auth: stranger, method: 'get', path: 'workspaces/shared/vocab/v_apple' }), false);
  assert.equal(harness.evaluate({ auth: stranger, method: 'list', path: 'workspaces/shared/vocab', queryFilter: { workspaceId: 'shared' } }), false);
  assert.equal(harness.evaluate({ auth: stranger, method: 'update', path: 'workspaces/shared/vocab/v_apple', data: { ...appleV1, version: 2, updatedBy: stranger.uid } }), false);

  // 3. Outsider & teacher CANNOT list or inspect invites
  assert.equal(harness.evaluate({ auth: null, method: 'list', path: 'workspaces/shared/invites' }), false);
  assert.equal(harness.evaluate({ auth: stranger, method: 'list', path: 'workspaces/shared/invites' }), false);
  assert.equal(harness.evaluate({ auth: stranger, method: 'get', path: 'workspaces/shared/invites/invite_active_123456' }), false);

  // 4. Disabled invite CANNOT join
  assert.equal(harness.evaluate({
    auth: teacher2,
    method: 'create',
    path: 'workspaces/shared/members/uid_teacher2',
    data: { uid: 'uid_teacher2', workspaceId: 'shared', role: 'member', status: 'active', displayName: 'T2', email: teacher2.email, joinedViaInviteToken: 'invite_disabled_9999', joinedAt: T, updatedAt: T },
  }), false);

  // 5. New user CANNOT self-assign role='owner' even with valid active invite
  assert.equal(harness.evaluate({
    auth: teacher1,
    method: 'create',
    path: 'workspaces/shared/members/uid_teacher1',
    data: { uid: 'uid_teacher1', workspaceId: 'shared', role: 'owner', status: 'active', displayName: 'T1', email: teacher1.email, joinedViaInviteToken: 'invite_active_123456', joinedAt: T, updatedAt: T },
  }), false);

  // 6. New user CANNOT create member doc for another UID
  assert.equal(harness.evaluate({
    auth: teacher1,
    method: 'create',
    path: 'workspaces/shared/members/uid_victim',
    data: { uid: 'uid_victim', workspaceId: 'shared', role: 'member', status: 'active', displayName: 'V', email: teacher1.email, joinedViaInviteToken: 'invite_active_123456', joinedAt: T, updatedAt: T },
  }), false);

  // 7. New user CANNOT spoof someone else's email on create
  assert.equal(harness.evaluate({
    auth: teacher1,
    method: 'create',
    path: 'workspaces/shared/members/uid_teacher1',
    data: { uid: 'uid_teacher1', workspaceId: 'shared', role: 'member', status: 'active', displayName: 'T1', email: PINNED_OWNER_EMAIL, joinedViaInviteToken: 'invite_active_123456', joinedAt: T, updatedAt: T },
  }), false);

  // 8. Valid active invite joins teacher1 as role='member'
  assert.equal(harness.evaluate({
    auth: teacher1,
    method: 'create',
    path: 'workspaces/shared/members/uid_teacher1',
    data: { uid: 'uid_teacher1', workspaceId: 'shared', role: 'member', status: 'active', displayName: 'Cô Lan', email: teacher1.email, joinedViaInviteToken: 'invite_active_123456', joinedAt: T, updatedAt: T },
  }), true);

  // Active teacher1 CAN read vocab, update vocab (version +1), and append history
  assert.equal(harness.evaluate({ auth: teacher1, method: 'get', path: 'workspaces/shared/vocab/v_apple' }), true);
  assert.equal(harness.evaluate({
    auth: teacher1,
    method: 'update',
    path: 'workspaces/shared/vocab/v_apple',
    data: { ...appleV1, imageUrl: 'https://res.cloudinary.com/bipmcpxx/image/upload/v2/apple-b.png', contentHash: 'b'.repeat(64), historyCount: 1, version: 2, updatedBy: teacher1.uid, updatedAt: T },
  }), true);
  const hist1 = {
    id: 'h_1', workspaceId: 'shared', vocabId: 'v_apple',
    imageUrl: appleV1.imageUrl, contentHash: appleV1.contentHash, publicId: 'apple',
    assetId: 'a1', vocabFilename: 'apple.png', format: 'png', bytes: 1200,
    originalUploadedAt: T, replacedBy: teacher1.uid, replacedAt: T,
  };
  assert.equal(harness.evaluate({ auth: teacher1, method: 'create', path: 'workspaces/shared/vocab/v_apple/history/h_1', data: hist1 }), true);

  // 9. Active teacher CANNOT self-elevate, list/create invites, or update members
  assert.equal(harness.evaluate({ auth: teacher1, method: 'list', path: 'workspaces/shared/invites' }), false);
  assert.equal(harness.evaluate({
    auth: teacher1,
    method: 'create',
    path: 'workspaces/shared/invites/teacher_fake_123456',
    data: { workspaceId: 'shared', token: 'teacher_fake_123456', active: true, label: 'Fake', createdBy: teacher1.uid, createdAt: T, updatedAt: T },
  }), false);
  assert.equal(harness.evaluate({
    auth: teacher1,
    method: 'update',
    path: 'workspaces/shared/members/uid_teacher1',
    data: { ...harness.db.get('workspaces/shared/members/uid_teacher1'), role: 'owner', updatedAt: T },
  }), false);

  // 10. Shadow field, version skip, and history delete/update -> DENIED
  assert.equal(harness.evaluate({
    auth: teacher1,
    method: 'update',
    path: 'workspaces/shared/vocab/v_apple',
    data: { ...harness.db.get('workspaces/shared/vocab/v_apple'), version: 3, updatedBy: teacher1.uid, isAdmin: true },
  }), false);
  assert.equal(harness.evaluate({
    auth: teacher1,
    method: 'update',
    path: 'workspaces/shared/vocab/v_apple',
    data: { ...harness.db.get('workspaces/shared/vocab/v_apple'), version: 99, updatedBy: teacher1.uid },
  }), false);
  assert.equal(harness.evaluate({ auth: teacher1, method: 'delete', path: 'workspaces/shared/vocab/v_apple/history/h_1' }), false);
  assert.equal(harness.evaluate({ auth: owner, method: 'delete', path: 'workspaces/shared/vocab/v_apple/history/h_1' }), false);

  // 11. Owner revokes teacher1 -> teacher1 loses read/write immediately, CANNOT self-delete, CANNOT self-unban, CANNOT rejoin via active invite!
  assert.equal(harness.evaluate({
    auth: owner,
    method: 'update',
    path: 'workspaces/shared/members/uid_teacher1',
    data: { ...harness.db.get('workspaces/shared/members/uid_teacher1'), status: 'revoked', updatedAt: T },
  }), true);

  assert.equal(harness.evaluate({ auth: teacher1, method: 'get', path: 'workspaces/shared/vocab/v_apple' }), false);
  assert.equal(harness.evaluate({
    auth: teacher1,
    method: 'update',
    path: 'workspaces/shared/vocab/v_apple',
    data: { ...harness.db.get('workspaces/shared/vocab/v_apple'), version: 3, updatedBy: teacher1.uid },
  }), false);
  // Cannot delete own member doc to reset & rejoin
  assert.equal(harness.evaluate({ auth: teacher1, method: 'delete', path: 'workspaces/shared/members/uid_teacher1' }), false);
  // Cannot self-unban via update
  assert.equal(harness.evaluate({
    auth: teacher1,
    method: 'update',
    path: 'workspaces/shared/members/uid_teacher1',
    data: { ...harness.db.get('workspaces/shared/members/uid_teacher1'), status: 'active', updatedAt: T },
  }), false);
  // Cannot create over existing revoked member doc using active invite
  assert.equal(harness.evaluate({
    auth: teacher1,
    method: 'create',
    path: 'workspaces/shared/members/uid_teacher1',
    data: { uid: 'uid_teacher1', workspaceId: 'shared', role: 'member', status: 'active', displayName: 'Cô Lan', email: teacher1.email, joinedViaInviteToken: 'invite_active_123456', joinedAt: T, updatedAt: T },
  }), false);

  // 12. Only owner can unban teacher1 -> access restored
  assert.equal(harness.evaluate({
    auth: owner,
    method: 'update',
    path: 'workspaces/shared/members/uid_teacher1',
    data: { ...harness.db.get('workspaces/shared/members/uid_teacher1'), status: 'active', updatedAt: T },
  }), true);
  assert.equal(harness.evaluate({ auth: teacher1, method: 'get', path: 'workspaces/shared/vocab/v_apple' }), true);
});
