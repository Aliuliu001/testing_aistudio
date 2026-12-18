import { normalizeEnglish, isValidImageUrl } from './library-match.js';
import {
  normalizeVietnamese,
  makeCanonicalVocabId,
  getRecordContentHash,
  normalizeHistoryEntry,
} from './catalog-sync.js';

export const PINNED_OWNER_EMAIL = 'tuanngoctruong2710@gmail.com';
export const SHARED_WORKSPACE_ID = 'shared';
const FIREBASE_CDN_VERSION = '11.4.0';

export const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
});

let sdkPromise = null;
let runtime = null;

function randomInviteToken() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return `inv_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function makeHistoryId() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return `h_${Date.now()}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function formatTimestamp(ts) {
  if (!ts) return '';
  if (typeof ts === 'string') return ts;
  if (typeof ts?.toDate === 'function') return ts.toDate().toISOString();
  return '';
}

function sanitizeImageMetaForFirestore(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const out = {};
  const strFields = [
    'provider', 'cloudName', 'uploadPreset', 'assetId', 'publicId',
    'objectKey', 'version', 'publicUrl', 'originalName', 'vocabFilename',
    'format', 'mimeType', 'contentHash', 'uploadedAt', 'imageId', 'sourceImageId',
  ];
  for (const field of strFields) {
    if (meta[field] !== undefined && meta[field] !== null) {
      const val = String(meta[field]).trim();
      if (field === 'publicUrl' && val && !/^https:\/\//i.test(val)) continue;
      out[field] = val.slice(0, field === 'publicUrl' ? 1000 : 200);
    }
  }
  if (Number.isFinite(Number(meta.bytes))) {
    out.bytes = Math.max(0, Math.min(20_000_000, Math.round(Number(meta.bytes))));
  }
  return Object.keys(out).length ? out : null;
}

export function handleFirestoreError(error, operationType, path) {
  const user = runtime?.auth?.currentUser ?? null;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    code: error?.code || '',
    authInfo: {
      userId: user?.uid || null,
      email: user?.email || null,
      emailVerified: Boolean(user?.emailVerified),
      isAnonymous: Boolean(user?.isAnonymous),
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));

  const code = String(error?.code || '').toLowerCase();
  if (code.includes('permission-denied')) {
    throw new Error('Không đủ quyền truy cập thư viện dùng chung (Firestore từ chối theo quy tắc bảo mật).');
  }
  if (code.includes('unavailable') || errInfo.error.toLowerCase().includes('offline')) {
    throw new Error('Không kết nối được tới máy chủ Firestore (mất mạng hoặc tạm thời ngoại tuyến).');
  }
  if (code.includes('failed-precondition') || errInfo.error.includes('VERSION_CONFLICT')) {
    throw new Error('Mục từ này vừa được cập nhật từ máy khác. Hãy tải lại danh mục dùng chung rồi thử lại để không ghi đè mất dữ liệu.');
  }
  throw new Error(errInfo.error || 'Lỗi đọc/ghi thư viện dùng chung trên Firestore.');
}

async function loadFirebaseSdk() {
  if (!sdkPromise) {
    sdkPromise = Promise.all([
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_CDN_VERSION}/firebase-app.js`),
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_CDN_VERSION}/firebase-auth.js`),
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_CDN_VERSION}/firebase-firestore.js`),
    ]).then(([appMod, authMod, fsMod]) => ({ appMod, authMod, fsMod }));
  }
  return sdkPromise;
}

export async function initFirebaseCatalog() {
  if (runtime) return runtime;
  // Relative path works both at AI Studio root (/) and GitHub Pages subpath (/Waywall-blucgim/)
  const cfgRes = await fetch('./firebase-applet-config.json', { cache: 'no-cache' });
  if (!cfgRes.ok) {
    throw new Error('Chưa tìm thấy tệp cấu hình firebase-applet-config.json.');
  }
  const config = await cfgRes.json();
  if (!config?.projectId || !config?.apiKey) {
    throw new Error('Cấu hình Firebase chưa đầy đủ.');
  }

  const { appMod, authMod, fsMod } = await loadFirebaseSdk();
  const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(config);
  const auth = authMod.getAuth(app);
  const db = config.firestoreDatabaseId
    ? fsMod.getFirestore(app, config.firestoreDatabaseId)
    : fsMod.getFirestore(app);

  runtime = { config, app, auth, db, authMod, fsMod };

  // Validate connectivity against Firestore without throwing on expected permission-denied
  try {
    await fsMod.getDocFromServer(fsMod.doc(db, 'test', 'connection'));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('the client is offline')) {
      console.error('Firebase connection test failed: client is offline.');
    }
  }

  return runtime;
}

export function isPinnedOwnerUser(user) {
  return Boolean(
    user
    && user.emailVerified === true
    && String(user.email || '').toLowerCase() === PINNED_OWNER_EMAIL.toLowerCase(),
  );
}

export async function signInWithGoogleAccount() {
  const rt = await initFirebaseCatalog();
  const provider = new rt.authMod.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await rt.authMod.signInWithPopup(rt.auth, provider);
  return cred.user;
}

export async function signOutGoogleAccount() {
  const rt = await initFirebaseCatalog();
  await rt.authMod.signOut(rt.auth);
}

export async function subscribeAuthState(callback) {
  const rt = await initFirebaseCatalog();
  return rt.authMod.onAuthStateChanged(rt.auth, callback);
}

export function getInviteTokenFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const tok = String(params.get('invite') || '').trim();
    return /^[a-zA-Z0-9_-]{16,128}$/.test(tok) ? tok : '';
  } catch {
    return '';
  }
}

export function buildInviteShareUrl(token) {
  if (!token) return '';
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('invite', token);
  return url.toString();
}

/**
 * Inspect the signed-in user's authorization status against /workspaces/shared.
 * - If pinned owner: ensures workspace, owner member doc, and active invite exist.
 * - If non-owner: checks members/{uid} (returns 'active', 'revoked', or 'not-member').
 */
export async function checkWorkspaceAccess() {
  const rt = await initFirebaseCatalog();
  const user = rt.auth.currentUser;
  if (!user) {
    return { status: 'signed-out', isOwner: false, workspace: null, member: null };
  }

  const { doc, getDoc, setDoc, serverTimestamp } = rt.fsMod;
  const wsPath = `workspaces/${SHARED_WORKSPACE_ID}`;
  const memberPath = `workspaces/${SHARED_WORKSPACE_ID}/members/${user.uid}`;

  if (isPinnedOwnerUser(user)) {
    try {
      const wsRef = doc(rt.db, 'workspaces', SHARED_WORKSPACE_ID);
      let wsSnap = await getDoc(wsRef);
      let activeToken = wsSnap.exists() ? String(wsSnap.data()?.activeInviteToken || '') : '';

      if (!wsSnap.exists()) {
        activeToken = randomInviteToken();
        await setDoc(wsRef, {
          name: 'Waywall · Thư viện dùng chung',
          ownerUid: user.uid,
          activeInviteToken: activeToken,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await setDoc(doc(rt.db, 'workspaces', SHARED_WORKSPACE_ID, 'invites', activeToken), {
          workspaceId: SHARED_WORKSPACE_ID,
          token: activeToken,
          active: true,
          label: 'Link mời giáo viên mặc định',
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        wsSnap = await getDoc(wsRef);
      }

      const memberRef = doc(rt.db, 'workspaces', SHARED_WORKSPACE_ID, 'members', user.uid);
      let memberSnap = await getDoc(memberRef);
      if (!memberSnap.exists()) {
        await setDoc(memberRef, {
          uid: user.uid,
          workspaceId: SHARED_WORKSPACE_ID,
          role: 'owner',
          status: 'active',
          displayName: String(user.displayName || 'Chủ thư viện').slice(0, 120),
          email: String(user.email || PINNED_OWNER_EMAIL),
          joinedViaInviteToken: '',
          joinedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        memberSnap = await getDoc(memberRef);
      }

      return {
        status: 'owner',
        isOwner: true,
        workspace: { id: SHARED_WORKSPACE_ID, ...(wsSnap.data() || {}), activeInviteToken: activeToken },
        member: memberSnap.exists() ? memberSnap.data() : null,
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, wsPath);
    }
  }

  // Regular Google user: check own membership doc
  try {
    const memberSnap = await getDoc(doc(rt.db, 'workspaces', SHARED_WORKSPACE_ID, 'members', user.uid));
    if (!memberSnap.exists()) {
      return { status: 'not-member', isOwner: false, workspace: null, member: null };
    }
    const member = memberSnap.data();
    if (member.status === 'revoked') {
      return { status: 'revoked', isOwner: false, workspace: null, member };
    }
    return { status: 'member', isOwner: false, workspace: { id: SHARED_WORKSPACE_ID }, member };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, memberPath);
  }
}

/**
 * Join workspace as 'member' using an active invite token.
 * Server-enforced by Firestore Rules:
 * - Revoked members already have a members/{uid} doc -> create is denied, update is owner-only.
 * - Disabled or fake invite tokens fail isValidActiveInvite() on the server.
 */
export async function joinWorkspaceWithInvite(inviteToken) {
  const rt = await initFirebaseCatalog();
  const user = rt.auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Vui lòng đăng nhập bằng tài khoản Google đã xác minh email trước khi tham gia.');
  }
  const cleanToken = String(inviteToken ?? '').trim();
  if (!/^[a-zA-Z0-9_-]{16,128}$/.test(cleanToken)) {
    throw new Error('Mã mời không hợp lệ.');
  }

  const { doc, getDoc, setDoc, serverTimestamp } = rt.fsMod;
  const memberPath = `workspaces/${SHARED_WORKSPACE_ID}/members/${user.uid}`;
  const memberRef = doc(rt.db, 'workspaces', SHARED_WORKSPACE_ID, 'members', user.uid);

  // Check if user already has a membership record (active or revoked)
  const existing = await getDoc(memberRef);
  if (existing.exists()) {
    const data = existing.data();
    if (data.status === 'revoked') {
      throw new Error('Tài khoản này đã bị chủ thư viện gỡ quyền và không thể tự tham gia lại bằng link mời. Chỉ chủ thư viện mới có thể bỏ chặn.');
    }
    return data;
  }

  try {
    await setDoc(memberRef, {
      uid: user.uid,
      workspaceId: SHARED_WORKSPACE_ID,
      role: 'member',
      status: 'active',
      displayName: String(user.displayName || user.email || 'Giáo viên').slice(0, 120),
      email: String(user.email || ''),
      joinedViaInviteToken: cleanToken,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const created = await getDoc(memberRef);
    return created.data();
  } catch (err) {
    if (String(err?.code || '').includes('permission-denied')) {
      throw new Error('Link mời đã bị tắt, không tồn tại hoặc tài khoản không đủ quyền tham gia.');
    }
    handleFirestoreError(err, OperationType.CREATE, memberPath);
  }
}

export async function rotateWorkspaceInvite(currentToken = '') {
  const rt = await initFirebaseCatalog();
  const user = rt.auth.currentUser;
  if (!isPinnedOwnerUser(user)) {
    throw new Error('Chỉ chủ thư viện mới được đổi link mời.');
  }
  const { doc, getDoc, setDoc, updateDoc, serverTimestamp } = rt.fsMod;
  const newToken = randomInviteToken();
  const wsRef = doc(rt.db, 'workspaces', SHARED_WORKSPACE_ID);

  try {
    if (currentToken) {
      const oldRef = doc(rt.db, 'workspaces', SHARED_WORKSPACE_ID, 'invites', currentToken);
      const oldSnap = await getDoc(oldRef);
      if (oldSnap.exists()) {
        await updateDoc(oldRef, { active: false, updatedAt: serverTimestamp() });
      }
    }
    await setDoc(doc(rt.db, 'workspaces', SHARED_WORKSPACE_ID, 'invites', newToken), {
      workspaceId: SHARED_WORKSPACE_ID,
      token: newToken,
      active: true,
      label: 'Link mời nhóm mới',
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await updateDoc(wsRef, {
      activeInviteToken: newToken,
      updatedAt: serverTimestamp(),
    });
    return newToken;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `workspaces/${SHARED_WORKSPACE_ID}/invites/${newToken}`);
  }
}

export async function disableWorkspaceInvite(currentToken = '') {
  const rt = await initFirebaseCatalog();
  const user = rt.auth.currentUser;
  if (!isPinnedOwnerUser(user)) {
    throw new Error('Chỉ chủ thư viện mới được tắt link mời.');
  }
  const { doc, getDoc, updateDoc, serverTimestamp } = rt.fsMod;
  const wsRef = doc(rt.db, 'workspaces', SHARED_WORKSPACE_ID);

  try {
    if (currentToken) {
      const oldRef = doc(rt.db, 'workspaces', SHARED_WORKSPACE_ID, 'invites', currentToken);
      const oldSnap = await getDoc(oldRef);
      if (oldSnap.exists()) {
        await updateDoc(oldRef, { active: false, updatedAt: serverTimestamp() });
      }
    }
    await updateDoc(wsRef, {
      activeInviteToken: '',
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${SHARED_WORKSPACE_ID}`);
  }
}

export async function listWorkspaceMembers() {
  const rt = await initFirebaseCatalog();
  const user = rt.auth.currentUser;
  if (!isPinnedOwnerUser(user)) return [];
  const { collection, query, where, limit, getDocs } = rt.fsMod;
  const path = `workspaces/${SHARED_WORKSPACE_ID}/members`;
  try {
    const q = query(
      collection(rt.db, 'workspaces', SHARED_WORKSPACE_ID, 'members'),
      where('workspaceId', '==', SHARED_WORKSPACE_ID),
      limit(200),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        uid: data.uid || d.id,
        role: data.role || 'member',
        status: data.status || 'active',
        displayName: data.displayName || '',
        email: data.email || '',
        joinedAt: formatTimestamp(data.joinedAt),
        updatedAt: formatTimestamp(data.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function setWorkspaceMemberStatus(memberUid, nextStatus) {
  const rt = await initFirebaseCatalog();
  const user = rt.auth.currentUser;
  if (!isPinnedOwnerUser(user)) {
    throw new Error('Chỉ chủ thư viện mới được thay đổi quyền thành viên.');
  }
  if (nextStatus !== 'active' && nextStatus !== 'revoked') {
    throw new Error('Trạng thái thành viên không hợp lệ.');
  }
  const { doc, updateDoc, serverTimestamp } = rt.fsMod;
  const path = `workspaces/${SHARED_WORKSPACE_ID}/members/${memberUid}`;
  try {
    await updateDoc(doc(rt.db, 'workspaces', SHARED_WORKSPACE_ID, 'members', memberUid), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function fetchSharedVocabCatalog() {
  const rt = await initFirebaseCatalog();
  const { collection, query, where, limit, getDocs } = rt.fsMod;
  const path = `workspaces/${SHARED_WORKSPACE_ID}/vocab`;
  try {
    const q = query(
      collection(rt.db, 'workspaces', SHARED_WORKSPACE_ID, 'vocab'),
      where('workspaceId', '==', SHARED_WORKSPACE_ID),
      limit(500),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: data.id || d.id,
        english: String(data.english || ''),
        vietnamese: String(data.vietnamese || ''),
        ipa: String(data.ipa || ''),
        imageId: String(data.imageId || ''),
        imageUrl: String(data.imageUrl || ''),
        contentHash: String(data.contentHash || ''),
        imageMeta: data.imageMeta || null,
        historyCount: Number(data.historyCount || 0),
        version: Number(data.version || 1),
        updatedAt: formatTimestamp(data.updatedAt),
        source: 'shared',
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

/**
 * Save a single vocabulary entry + optional archived history entry into the shared catalog.
 * Uses deterministic canonical ID per English + Vietnamese and optimistic version check
 * so concurrent edits from two devices never silently lose data.
 */
export async function saveSharedVocabRecord(record, archivedEntry = null, { expectedVersion = null } = {}) {
  const rt = await initFirebaseCatalog();
  const user = rt.auth.currentUser;
  if (!user) {
    throw new Error('Cần đăng nhập Google trước khi lưu vào thư viện dùng chung.');
  }

  const english = String(record?.english || '').trim();
  const vietnamese = String(record?.vietnamese || '').trim();
  if (!english) throw new Error('Thiếu từ tiếng Anh để lưu vào thư viện dùng chung.');

  const vocabId = await makeCanonicalVocabId(english, vietnamese);
  const { doc, getDoc, setDoc, updateDoc, serverTimestamp } = rt.fsMod;
  const vocabPath = `workspaces/${SHARED_WORKSPACE_ID}/vocab/${vocabId}`;
  const vocabRef = doc(rt.db, 'workspaces', SHARED_WORKSPACE_ID, 'vocab', vocabId);

  const imageUrl = isValidImageUrl(record?.imageUrl) ? String(record.imageUrl).trim() : '';
  if (imageUrl && !/^https:\/\//i.test(imageUrl)) {
    throw new Error('Thư viện dùng chung chỉ lưu URL ảnh HTTPS công khai.');
  }
  const contentHash = getRecordContentHash(record);
  const imageMeta = sanitizeImageMetaForFirestore(record?.imageMeta);

  try {
    const snap = await getDoc(vocabRef);
    let nextVersion = 1;
    let nextHistoryCount = Math.max(0, Number(record?.historyCount || 0));

    if (!snap.exists()) {
      const payload = {
        id: vocabId,
        workspaceId: SHARED_WORKSPACE_ID,
        english: english.slice(0, 200),
        englishNorm: normalizeEnglish(english).slice(0, 200),
        vietnamese: vietnamese.slice(0, 300),
        vietnameseNorm: normalizeVietnamese(vietnamese).slice(0, 300),
        ipa: String(record?.ipa || '').trim().slice(0, 120),
        imageId: String(record?.imageId || '').trim().slice(0, 32),
        imageUrl,
        contentHash,
        historyCount: 0,
        version: 1,
        createdBy: user.uid,
        updatedBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (imageMeta) payload.imageMeta = imageMeta;
      await setDoc(vocabRef, payload);
      return { vocabId, version: 1, historyCount: 0 };
    }

    const existing = snap.data();
    if (expectedVersion !== null && Number(existing.version) !== Number(expectedVersion)) {
      throw new Error('VERSION_CONFLICT');
    }

    // If cloud already had a different active URL, archive cloud's prior URL into immutable history too!
    const priorCloudUrl = isValidImageUrl(existing.imageUrl) ? existing.imageUrl : '';
    const historyToArchive = (priorCloudUrl && priorCloudUrl !== imageUrl)
      ? normalizeHistoryEntry({
        id: makeHistoryId(),
        imageUrl: priorCloudUrl,
        contentHash: existing.contentHash || existing.imageMeta?.contentHash || '',
        publicId: existing.imageMeta?.publicId || existing.imageMeta?.objectKey || '',
        assetId: existing.imageMeta?.assetId || '',
        vocabFilename: existing.imageMeta?.vocabFilename || '',
        format: existing.imageMeta?.format || '',
        bytes: existing.imageMeta?.bytes || 0,
        originalUploadedAt: existing.imageMeta?.uploadedAt || formatTimestamp(existing.updatedAt),
        replacedBy: user.uid,
      })
      : (archivedEntry && isValidImageUrl(archivedEntry.imageUrl) && archivedEntry.imageUrl !== imageUrl
        ? normalizeHistoryEntry({ ...archivedEntry, id: makeHistoryId(), replacedBy: user.uid })
        : null);

    nextVersion = Number(existing.version || 1) + 1;
    nextHistoryCount = Number(existing.historyCount || 0) + (historyToArchive ? 1 : 0);

    if (historyToArchive) {
      const histRef = doc(rt.db, 'workspaces', SHARED_WORKSPACE_ID, 'vocab', vocabId, 'history', historyToArchive.id);
      await setDoc(histRef, {
        id: historyToArchive.id,
        workspaceId: SHARED_WORKSPACE_ID,
        vocabId,
        imageUrl: historyToArchive.imageUrl,
        contentHash: historyToArchive.contentHash,
        publicId: historyToArchive.publicId.slice(0, 256),
        assetId: historyToArchive.assetId.slice(0, 128),
        vocabFilename: historyToArchive.vocabFilename.slice(0, 200),
        format: historyToArchive.format.slice(0, 20),
        bytes: historyToArchive.bytes,
        originalUploadedAt: historyToArchive.originalUploadedAt.slice(0, 64),
        replacedBy: user.uid,
        replacedAt: serverTimestamp(),
      });
    }

    const updatePayload = {
      english: english.slice(0, 200),
      englishNorm: normalizeEnglish(english).slice(0, 200),
      vietnamese: vietnamese.slice(0, 300),
      vietnameseNorm: normalizeVietnamese(vietnamese).slice(0, 300),
      ipa: String(record?.ipa || existing.ipa || '').trim().slice(0, 120),
      imageId: String(record?.imageId || existing.imageId || '').trim().slice(0, 32),
      imageUrl,
      contentHash,
      historyCount: nextHistoryCount,
      version: nextVersion,
      updatedBy: user.uid,
      updatedAt: serverTimestamp(),
    };
    if (imageMeta) updatePayload.imageMeta = imageMeta;
    await updateDoc(vocabRef, updatePayload);

    return { vocabId, version: nextVersion, historyCount: nextHistoryCount };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, vocabPath);
  }
}

export async function fetchSharedVocabHistory(vocabId) {
  const rt = await initFirebaseCatalog();
  const { collection, query, where, limit, getDocs } = rt.fsMod;
  const path = `workspaces/${SHARED_WORKSPACE_ID}/vocab/${vocabId}/history`;
  try {
    const q = query(
      collection(rt.db, 'workspaces', SHARED_WORKSPACE_ID, 'vocab', vocabId, 'history'),
      where('workspaceId', '==', SHARED_WORKSPACE_ID),
      where('vocabId', '==', vocabId),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return normalizeHistoryEntry({
          id: data.id || d.id,
          imageUrl: data.imageUrl,
          contentHash: data.contentHash,
          publicId: data.publicId,
          assetId: data.assetId,
          vocabFilename: data.vocabFilename,
          format: data.format,
          bytes: data.bytes,
          originalUploadedAt: data.originalUploadedAt,
          replacedAt: formatTimestamp(data.replacedAt),
          replacedBy: data.replacedBy,
        });
      })
      .filter(Boolean)
      .sort((a, b) => String(b.replacedAt).localeCompare(String(a.replacedAt)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}
