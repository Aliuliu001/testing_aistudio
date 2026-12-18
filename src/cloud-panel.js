import { isValidImageUrl } from './library-match.js';
import { prepareImageForUpload, IMAGE_LIMITS, formatBytes } from './image-processing.js';
import { CLOUDINARY_DEFAULTS, uploadImageToCloudinary } from './cloudinary-upload.js';
import { slugifyVocabulary, slugifyMeaningNamespace } from './vocab-rename.js';
import {
  makeCanonicalKey,
  makeCanonicalVocabId,
  shouldSkipIdenticalUpload,
  buildReplacementPublicId,
  applyFastImageReplacement,
  restoreHistoryImage,
  planLocalToCloudSync,
  mergeCloudCatalogIntoLocal,
  checkImageUrlHealth,
  normalizeHistoryList,
} from './catalog-sync.js';
import {
  initFirebaseCatalog,
  signInWithGoogleAccount,
  signOutGoogleAccount,
  subscribeAuthState,
  getInviteTokenFromUrl,
  buildInviteShareUrl,
  checkWorkspaceAccess,
  joinWorkspaceWithInvite,
  rotateWorkspaceInvite,
  disableWorkspaceInvite,
  listWorkspaceMembers,
  setWorkspaceMemberStatus,
  fetchSharedVocabCatalog,
  saveSharedVocabRecord,
  fetchSharedVocabHistory,
} from './firebase-catalog.js';

const $ = (selector) => document.querySelector(selector);
const text = (value) => String(value ?? '').trim();

/**
 * Decode image bytes in browser via Image() to catch corrupt/unrenderable files BEFORE uploading.
 */
async function verifyDecodableImageBytes(bytes, mimeType) {
  if (typeof Image === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return { ok: true };
  }
  const blobUrl = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  return new Promise((resolve) => {
    const img = new Image();
    const cleanup = () => {
      img.onload = null;
      img.onerror = null;
      URL.revokeObjectURL(blobUrl);
    };
    img.onload = () => {
      const ok = img.naturalWidth > 0 && img.naturalHeight > 0;
      const dims = { width: img.naturalWidth, height: img.naturalHeight };
      cleanup();
      resolve(ok ? { ok: true, ...dims } : { ok: false, error: 'Tệp ảnh hỏng hoặc có kích thước 0x0.' });
    };
    img.onerror = () => {
      cleanup();
      resolve({ ok: false, error: 'Trình duyệt không giải mã được tệp ảnh này (ảnh hỏng hoặc sai định dạng).' });
    };
    img.src = blobUrl;
  });
}

export function createCloudAndModalController({
  state,
  save,
  rematch,
  renderLibrary,
  rebuildPreparationPlan,
  saveCloudinarySettingsFromInputs,
  triggerJsonBackupDownload,
  makeWordId,
}) {
  const cloudState = {
    initialized: false,
    user: null,
    accessStatus: 'signed-out', // 'signed-out' | 'owner' | 'member' | 'not-member' | 'revoked'
    authorized: false,
    isOwner: false,
    workspace: null,
    inviteTokenFromUrl: getInviteTokenFromUrl(),
    members: [],
    lastCloudRecords: [],
    syncPlan: null,
    backupDownloadedBeforeSync: false,
    busy: false,
  };

  // Expose live authorization flag on shared app state
  state.cloud = cloudState;

  const singleModal = {
    open: false,
    target: null, // { recordId, english, vietnamese, ipa, existingRecord }
    file: null,
    prepared: null,
    previewUrl: '',
    uploading: false,
    pendingRemoteResult: null,
  };

  const historyModal = {
    open: false,
    recordId: '',
  };

  function setCloudStatus(msg) {
    const el = $('#cloud-status');
    if (el) el.textContent = msg;
  }

  function renderCloudBar() {
    const summary = $('#cloud-auth-summary');
    const badge = $('#cloud-role-badge');
    const signInBtn = $('#cloud-signin-btn');
    const refreshBtn = $('#cloud-refresh-btn');
    const signOutBtn = $('#cloud-signout-btn');
    const inviteBanner = $('#cloud-invite-banner');
    const inviteText = $('#cloud-invite-text');
    const joinBtn = $('#cloud-join-invite-btn');
    const adminPanel = $('#owner-admin-panel');
    const inviteInput = $('#owner-invite-url');

    if (!summary || !badge) return;

    const user = cloudState.user;
    signInBtn.hidden = Boolean(user);
    signOutBtn.hidden = !user;
    refreshBtn.hidden = !cloudState.authorized;
    adminPanel.hidden = !cloudState.isOwner;

    if (!user) {
      badge.textContent = '💻 Cục bộ · Chưa đồng bộ';
      summary.textContent = cloudState.inviteTokenFromUrl
        ? 'Bạn đang mở link mời tham gia nhóm. Hiện ứng dụng đang dùng kho cục bộ trên trình duyệt này; bấm "🔐 Đăng nhập Google" nếu muốn tham gia thư viện chung.'
        : 'Đang dùng thư viện cục bộ trên trình duyệt này (chưa đồng bộ giữa các máy). Bạn có thể nhập từ, ghép ảnh, tải Cloudinary và xuất bài ngay mà không cần đăng nhập Google.';
      inviteBanner.hidden = true;
    } else if (cloudState.accessStatus === 'owner') {
      badge.textContent = '👑 Chủ thư viện';
      summary.textContent = `Đã kết nối thư viện dùng chung (${user.email}). Dữ liệu tải ảnh/sửa từ mới sẽ tự đồng bộ cho cả nhóm.`;
      inviteBanner.hidden = true;
      const activeTok = cloudState.workspace?.activeInviteToken || '';
      inviteInput.value = activeTok ? buildInviteShareUrl(activeTok) : '';
      $('#copy-invite-link').disabled = !activeTok;
      $('#disable-invite-link').disabled = !activeTok;
    } else if (cloudState.accessStatus === 'member') {
      badge.textContent = '👩‍🏫 Thành viên nhóm';
      summary.textContent = `Đã kết nối thư viện dùng chung (${user.email}). Bạn có thể tra cứu, thêm từ, tải/thay ảnh và xuất bài ngay.`;
      inviteBanner.hidden = true;
    } else if (cloudState.accessStatus === 'revoked') {
      badge.textContent = '🚫 Đã gỡ quyền';
      summary.textContent = `Tài khoản ${user.email} đã bị chủ thư viện gỡ quyền truy cập thư viện dùng chung và không thể tự tham gia lại bằng link mời. Chỉ chủ thư viện có thể bỏ chặn.`;
      inviteBanner.hidden = true;
    } else {
      badge.textContent = 'Chưa vào nhóm';
      summary.textContent = `Đã đăng nhập ${user.email} nhưng chưa thuộc nhóm chia sẻ (Firestore chặn đọc/ghi dữ liệu chung).`;
      if (cloudState.inviteTokenFromUrl) {
        inviteBanner.hidden = false;
        inviteText.textContent = 'Bạn đang có link mời hợp lệ. Bấm nút bên dưới để tham gia nhóm giáo viên một lần và mở quyền dùng chung thư viện:';
        joinBtn.disabled = cloudState.busy;
      } else {
        inviteBanner.hidden = true;
      }
    }
  }

  function renderMembersTable() {
    const tbody = $('#members-table');
    if (!tbody) return;
    tbody.replaceChildren();
    if (!cloudState.members.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.textContent = 'Chưa tải hoặc chưa có thành viên nào khác.';
      tr.append(td);
      tbody.append(tr);
      return;
    }
    cloudState.members.forEach((m) => {
      const tr = document.createElement('tr');
      const cells = [
        m.displayName || '—',
        m.email || m.uid,
        m.role === 'owner' ? '👑 Chủ thư viện' : '👩‍🏫 Thành viên',
        m.status === 'revoked' ? '🚫 Đã gỡ quyền (bị chặn)' : '✅ Hoạt động',
      ];
      cells.forEach((val) => {
        const td = document.createElement('td');
        td.textContent = val;
        tr.append(td);
      });
      const actionTd = document.createElement('td');
      if (m.role !== 'owner') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = m.status === 'revoked' ? 'secondary' : 'danger';
        btn.textContent = m.status === 'revoked' ? '✅ Bỏ chặn' : '🚫 Gỡ quyền';
        btn.onclick = async () => {
          const nextStatus = m.status === 'revoked' ? 'active' : 'revoked';
          try {
            setCloudStatus(nextStatus === 'revoked' ? `⏳ Đang gỡ quyền ${m.email}…` : `⏳ Đang bỏ chặn ${m.email}…`);
            await setWorkspaceMemberStatus(m.uid, nextStatus);
            await refreshMembers();
            setCloudStatus(
              nextStatus === 'revoked'
                ? `✅ Đã gỡ quyền ${m.email}. Tài khoản này bị chặn đọc/ghi ngay lập tức và không thể tự tham gia lại bằng link mời.`
                : `✅ Đã bỏ chặn ${m.email}.`,
            );
          } catch (err) {
            setCloudStatus(`❌ ${err.message}`);
          }
        };
        actionTd.append(btn);
      } else {
        actionTd.textContent = 'Cố định';
      }
      tr.append(actionTd);
      tbody.append(tr);
    });
  }

  async function refreshMembers() {
    if (!cloudState.isOwner) return;
    try {
      cloudState.members = await listWorkspaceMembers();
      renderMembersTable();
    } catch (err) {
      setCloudStatus(`❌ Không tải được danh sách thành viên: ${err.message}`);
    }
  }

  async function loadSharedCatalogIntoLocal({ silent = false } = {}) {
    if (!cloudState.authorized) return [];
    try {
      if (!silent) setCloudStatus('⏳ Đang tải danh mục từ → URL dùng chung từ Firestore…');
      const cloudRecords = await fetchSharedVocabCatalog();
      cloudState.lastCloudRecords = cloudRecords;
      // Non-destructive merge: keeps local-only unsynced entries intact, updates matched shared entries!
      state.library = mergeCloudCatalogIntoLocal(state.library, cloudRecords);
      save();
      rematch();
      await renderLibrary();
      rebuildPreparationPlan();
      if (!silent) {
        setCloudStatus(`✅ Đã tải ${cloudRecords.length} mục từ thư viện dùng chung (giữ nguyên dữ liệu cục bộ chưa đồng bộ).`);
      }
      return cloudRecords;
    } catch (err) {
      setCloudStatus(`❌ Không tải được danh mục dùng chung: ${err.message}`);
      return [];
    }
  }

  async function syncRecordToSharedCatalog(record, archivedEntry = null) {
    if (!cloudState.authorized) return { synced: false, skippedOffline: true };
    const saved = await saveSharedVocabRecord(record, archivedEntry);
    // Align local record's canonical id/version/historyCount with cloud
    const key = makeCanonicalKey(record.english, record.vietnamese);
    state.library = state.library.map((r) => {
      if (r.id === record.id || makeCanonicalKey(r.english, r.vietnamese) === key) {
        return {
          ...r,
          id: saved.vocabId,
          version: saved.version,
          historyCount: Math.max(Number(r.historyCount || 0), Number(saved.historyCount || 0)),
          source: 'shared',
        };
      }
      return r;
    });
    save();
    return { synced: true, ...saved };
  }

  function renderSyncPanel() {
    const panel = $('#cloud-sync-panel');
    const syncBtn = $('#sync-selected-btn');
    if (!panel) return;
    panel.replaceChildren();
    const plan = cloudState.syncPlan;
    if (!plan) {
      panel.hidden = true;
      syncBtn.disabled = true;
      return;
    }
    panel.hidden = false;

    const summary = document.createElement('p');
    summary.textContent = `Kết quả so sánh: ${plan.toCreate.length} từ mới chưa có trên đám mây · ${plan.toFillCloudUrl.length} từ bổ sung URL ảnh · ${plan.conflicts.length} xung đột URL khác nhau · ${plan.alreadySynced.length} từ đã khớp.`;
    panel.append(summary);

    if (!cloudState.backupDownloadedBeforeSync) {
      const warn = document.createElement('p');
      warn.className = 'row-error';
      warn.textContent = '⚠️ Khuyến nghị bấm "💾 Tải sao lưu JSON trước khi đồng bộ" trước khi đẩy dữ liệu lên đám mây.';
      panel.append(warn);
    }

    const candidates = [
      ...plan.toCreate.map((x) => ({ kind: 'create', ...x })),
      ...plan.toFillCloudUrl.map((x) => ({ kind: 'fill', ...x })),
      ...plan.conflicts.map((x) => ({ kind: 'conflict', ...x })),
    ];

    if (!candidates.length) {
      const ok = document.createElement('p');
      ok.textContent = '✅ Toàn bộ kho cục bộ đã khớp với thư viện dùng chung.';
      panel.append(ok);
      syncBtn.disabled = true;
      return;
    }

    const quickRow = document.createElement('div');
    quickRow.className = 'actions';
    const pick5 = document.createElement('button');
    pick5.type = 'button';
    pick5.className = 'secondary';
    pick5.textContent = 'Chọn thử 5 mục đầu tiên';
    pick5.onclick = () => {
      const boxes = [...panel.querySelectorAll('input[data-sync-key]')];
      boxes.forEach((b, idx) => { b.checked = idx < 5; });
      updateSyncCount();
    };
    const clearAll = document.createElement('button');
    clearAll.type = 'button';
    clearAll.className = 'secondary';
    clearAll.textContent = 'Bỏ chọn tất cả';
    clearAll.onclick = () => {
      panel.querySelectorAll('input[data-sync-key]').forEach((b) => { b.checked = false; });
      updateSyncCount();
    };
    quickRow.append(pick5, clearAll);
    panel.append(quickRow);

    const updateSyncCount = () => {
      const n = panel.querySelectorAll('input[data-sync-key]:checked').length;
      syncBtn.disabled = !n || cloudState.busy;
      syncBtn.textContent = n ? `☁️ Đồng bộ ${n} mục đã chọn` : '☁️ Đồng bộ các mục đã chọn';
    };

    candidates.forEach((entry, idx) => {
      const row = document.createElement('div');
      row.className = 'sync-item-row';

      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.dataset.syncKey = entry.canonicalKey;
      chk.dataset.syncKind = entry.kind;
      chk.checked = idx < 3 && entry.kind !== 'conflict'; // Default small 3-word batch, never auto-pick conflicts!
      chk.onchange = updateSyncCount;

      const label = document.createElement('span');
      if (entry.kind === 'create') {
        label.textContent = `🆕 ${entry.local.english} (${entry.local.vietnamese || '—'}) — thêm mới lên đám mây`;
      } else if (entry.kind === 'fill') {
        label.textContent = `🖼️ ${entry.local.english} (${entry.local.vietnamese || '—'}) — bổ sung URL ảnh cục bộ lên đám mây`;
      } else {
        label.textContent = `⚠️ XUNG ĐỘT URL: ${entry.local.english} (${entry.local.vietnamese || '—'}) — Cục bộ khác đám mây (chọn để dùng ảnh cục bộ; ảnh đám mây cũ sẽ vào lịch sử)`;
      }
      row.append(chk, label);
      panel.append(row);
    });

    updateSyncCount();
  }

  async function handleAuthChange(user) {
    cloudState.user = user || null;
    cloudState.authorized = false;
    cloudState.isOwner = false;
    cloudState.workspace = null;
    cloudState.syncPlan = null;

    if (!user) {
      cloudState.accessStatus = 'signed-out';
      renderCloudBar();
      renderSyncPanel();
      return;
    }

    try {
      setCloudStatus('⏳ Đang kiểm tra quyền truy cập thư viện dùng chung…');
      const access = await checkWorkspaceAccess();
      cloudState.accessStatus = access.status;
      cloudState.isOwner = access.isOwner;
      cloudState.workspace = access.workspace;
      cloudState.authorized = access.status === 'owner' || access.status === 'member';
      renderCloudBar();

      if (cloudState.authorized) {
        // Read shared catalog non-destructively (NEVER auto-pushes local library on startup!)
        await loadSharedCatalogIntoLocal();
        if (cloudState.isOwner) {
          await refreshMembers();
        }
      } else if (access.status === 'revoked') {
        setCloudStatus('🚫 Tài khoản này đã bị gỡ quyền và không thể đọc/ghi thư viện dùng chung.');
      } else {
        setCloudStatus(
          cloudState.inviteTokenFromUrl
            ? 'ℹ️ Bạn đã đăng nhập Google. Bấm "✅ Tham gia thư viện nhóm" để kích hoạt quyền dùng chung.'
            : 'ℹ️ Tài khoản chưa thuộc nhóm chia sẻ nên chưa có quyền đọc/ghi dữ liệu dùng chung.',
        );
      }
    } catch (err) {
      setCloudStatus(`❌ ${err.message}`);
      renderCloudBar();
    }
  }

  // --- Single-Row Add / Replace Image Modal (reuses exact same pipeline as batch upload!) ---
  function clearSingleModalPreview() {
    if (singleModal.previewUrl) {
      URL.revokeObjectURL(singleModal.previewUrl);
      singleModal.previewUrl = '';
    }
    singleModal.file = null;
    singleModal.prepared = null;
    singleModal.pendingRemoteResult = null;
    const previewBox = $('#single-image-preview');
    if (previewBox) {
      previewBox.hidden = true;
      previewBox.replaceChildren();
    }
    const uploadBtn = $('#single-image-upload-btn');
    if (uploadBtn) uploadBtn.disabled = true;
    const recoverBtn = $('#single-image-recover-btn');
    if (recoverBtn) recoverBtn.hidden = true;
  }

  function closeSingleImageModal() {
    if (singleModal.uploading) return;
    clearSingleModalPreview();
    singleModal.open = false;
    singleModal.target = null;
    const backdrop = $('#single-image-modal');
    if (backdrop) backdrop.hidden = true;
  }

  function openSingleImageModal({ recordId = '', english = '', vietnamese = '', ipa = '' }) {
    clearSingleModalPreview();
    const key = makeCanonicalKey(english, vietnamese);
    const existingRecord = (recordId && state.library.find((r) => r.id === recordId))
      || (english ? state.library.find((r) => makeCanonicalKey(r.english, r.vietnamese) === key) : null);

    singleModal.open = true;
    singleModal.target = {
      recordId: existingRecord?.id || recordId || '',
      english: existingRecord?.english || english,
      vietnamese: existingRecord?.vietnamese || vietnamese,
      ipa: existingRecord?.ipa || ipa,
      existingRecord,
    };

    const isReplace = Boolean(existingRecord && isValidImageUrl(existingRecord.imageUrl));
    $('#single-modal-title').textContent = isReplace ? '🔄 Thay ảnh lẻ ngay tại dòng' : '📷 Thêm ảnh lẻ ngay tại dòng';
    $('#single-modal-target').textContent = `Mục từ: ${singleModal.target.english}${singleModal.target.vietnamese ? ` — ${singleModal.target.vietnamese}` : ''}${isReplace ? ' (ảnh cũ sẽ tự lưu vào Lịch sử, không làm hỏng bài Wayground đã xuất)' : ''}.`;
    $('#single-modal-status').textContent = '';
    $('#single-image-modal').hidden = false;
  }

  async function receiveSingleModalFile(file) {
    if (!file || singleModal.uploading) return;
    clearSingleModalPreview();
    const statusEl = $('#single-modal-status');
    statusEl.textContent = '⏳ Đang kiểm tra tệp ảnh (định dạng, dung lượng, khả năng giải mã)…';

    try {
      const rawBytes = new Uint8Array(await file.arrayBuffer());
      const prepared = await prepareImageForUpload(rawBytes, file.name, {
        limits: IMAGE_LIMITS,
        compressWebp: false,
      });
      const decoded = await verifyDecodableImageBytes(prepared.bytes, prepared.mimeType);
      if (!decoded.ok) {
        statusEl.textContent = `❌ ${decoded.error} (Đã chặn trước khi tải lên Cloudinary.)`;
        return;
      }

      const previewUrl = URL.createObjectURL(new Blob([prepared.bytes], { type: prepared.mimeType }));
      singleModal.file = file;
      singleModal.prepared = prepared;
      singleModal.previewUrl = previewUrl;

      const previewBox = $('#single-image-preview');
      previewBox.hidden = false;
      previewBox.replaceChildren();
      const img = document.createElement('img');
      img.src = previewUrl;
      img.alt = singleModal.target?.english || file.name;
      const info = document.createElement('div');
      info.className = 'history-meta';
      const title = document.createElement('strong');
      title.textContent = file.name;
      const meta = document.createElement('span');
      meta.className = 'file-meta';
      meta.textContent = `${prepared.ext.toUpperCase()} · ${formatBytes(prepared.bytes)}${decoded.width ? ` · ${decoded.width}×${decoded.height}px` : ''}`;
      info.append(title, meta);
      previewBox.append(img, info);

      if (shouldSkipIdenticalUpload(singleModal.target?.existingRecord, prepared.contentHash)) {
        statusEl.textContent = '⏭ Nội dung ảnh này giống hệt ảnh hiện hành (trùng mã SHA-256) — bỏ qua, không cần tải thêm bản trùng.';
        $('#single-image-upload-btn').disabled = true;
        return;
      }

      statusEl.textContent = '✅ Ảnh hợp lệ (chỉ xem trước tại máy). Bấm "☁️ Tải ảnh lên" để tải và áp dụng ngay.';
      $('#single-image-upload-btn').disabled = false;
    } catch (err) {
      statusEl.textContent = `❌ ${err.message} (Đã chặn trước khi tải lên Cloudinary.)`;
    }
  }

  async function saveSingleUploadResult(remoteResult) {
    const t = singleModal.target;
    const statusEl = $('#single-modal-status');
    const replacedBy = cloudState.user?.uid || 'local';
    const applied = applyFastImageReplacement(state.library, {
      targetId: t.recordId,
      english: t.english,
      vietnamese: t.vietnamese,
      ipa: t.ipa,
      remoteResult,
      replacedBy,
      makeId: makeWordId,
    });

    const prevLibrary = state.library;
    try {
      state.library = applied.library;
      if (!state.latestImportIds.includes(applied.record.id)) {
        state.latestImportIds = [...state.latestImportIds, applied.record.id];
      }
      save();
      if (cloudState.authorized) {
        await syncRecordToSharedCatalog(applied.record, applied.archivedEntry);
      }
    } catch (err) {
      state.library = prevLibrary;
      singleModal.pendingRemoteResult = remoteResult;
      $('#single-image-recover-btn').hidden = false;
      statusEl.textContent = `⚠️ Ảnh đã lên Cloudinary (${remoteResult.publicUrl}) nhưng lưu danh mục thất bại: ${err.message}. Bấm "💾 Lưu lại danh mục (không tải lại ảnh)" để thử lại mà không tạo bản trùng.`;
      return false;
    }

    singleModal.pendingRemoteResult = null;
    $('#single-image-recover-btn').hidden = true;
    rematch();
    await renderLibrary();
    rebuildPreparationPlan();
    statusEl.textContent = applied.action === 'replaced'
      ? `✅ Đã thay ảnh mới ngay (${remoteResult.publicUrl}) và đưa ảnh cũ vào lịch sử!`
      : `✅ Đã tải và lưu ảnh mới ngay (${remoteResult.publicUrl})!`;
    setTimeout(() => {
      if (!singleModal.uploading && singleModal.open) closeSingleImageModal();
    }, 650);
    return true;
  }

  async function executeSingleImageUpload() {
    if (singleModal.uploading || !singleModal.prepared || !singleModal.target) return;
    if (!saveCloudinarySettingsFromInputs()) {
      $('#single-modal-status').textContent = '❌ Vui lòng kiểm tra Cloud Name và Upload Preset trong tab "📥 Nhập từ & ảnh".';
      return;
    }
    if (!state.hosting.cloudName || !state.hosting.uploadPreset) {
      $('#single-modal-status').textContent = '❌ Chưa cấu hình Cloud Name và Upload Preset Cloudinary.';
      return;
    }

    const t = singleModal.target;
    const prepared = singleModal.prepared;
    if (shouldSkipIdenticalUpload(t.existingRecord, prepared.contentHash)) {
      $('#single-modal-status').textContent = '⏭ Ảnh giống hệt ảnh hiện hành (trùng SHA-256) — đã bỏ qua.';
      return;
    }

    singleModal.uploading = true;
    $('#single-image-upload-btn').disabled = true;
    $('#single-modal-status').textContent = '⏳ Đang tải ảnh lên Cloudinary…';

    try {
      const { slug } = slugifyVocabulary(t.english);
      const baseSlug = slug || 'vocab';
      const isReplace = Boolean(t.existingRecord && isValidImageUrl(t.existingRecord.imageUrl));
      const hasOtherMeaningWithSameSlug = state.library.some((rec) => (
        rec.id !== t.existingRecord?.id
        && slugifyVocabulary(rec.english).slug === baseSlug
      ));
      const baseId = hasOtherMeaningWithSameSlug && t.vietnamese
        ? `${slugifyMeaningNamespace(t.vietnamese, 'alt')}/${baseSlug}`
        : baseSlug;
      const desiredPublicId = isReplace
        ? buildReplacementPublicId(baseId, prepared.contentHash)
        : baseId;

      const remoteResult = await uploadImageToCloudinary({
        cloudName: state.hosting.cloudName,
        uploadPreset: state.hosting.uploadPreset,
        bytes: prepared.bytes,
        english: t.english,
        desiredPublicId,
        originalName: singleModal.file?.name || `${slug || 'vocab'}.${prepared.ext}`,
        contentHash: prepared.contentHash,
        maxFileBytes: CLOUDINARY_DEFAULTS.maxFileBytes,
        timeoutMs: CLOUDINARY_DEFAULTS.timeoutMs,
      });

      // Verify returned URL actually loads as a real image (not just string syntax)
      const health = await checkImageUrlHealth(remoteResult.publicUrl);
      if (health.status === 'broken') {
        $('#single-modal-status').textContent = `⚠️ Cloudinary trả về URL nhưng trình duyệt không tải được ảnh (${health.detail}). Không áp dụng đè ảnh cũ.`;
        return;
      }

      await saveSingleUploadResult(remoteResult);
    } catch (err) {
      $('#single-modal-status').textContent = `❌ ${err.message} (Ảnh hiện hành cũ vẫn được giữ nguyên.)`;
      $('#single-image-upload-btn').disabled = false;
    } finally {
      singleModal.uploading = false;
    }
  }

  // --- Image History Modal (View archived URLs & "Dùng ảnh này" without re-uploading) ---
  function closeHistoryModal() {
    historyModal.open = false;
    historyModal.recordId = '';
    const backdrop = $('#history-modal');
    if (backdrop) backdrop.hidden = true;
  }

  async function openHistoryModal(recordId) {
    const record = state.library.find((r) => r.id === recordId);
    if (!record) return;
    historyModal.open = true;
    historyModal.recordId = record.id;

    $('#history-modal-title').textContent = `📜 Lịch sử ảnh · ${record.english}`;
    $('#history-modal-target').textContent = `${record.english}${record.vietnamese ? ` — ${record.vietnamese}` : ''} · Ảnh cũ không tự xóa để không làm hỏng các bài Wayground đã xuất.`;
    $('#history-modal-status').textContent = '';
    const listBox = $('#history-modal-list');
    listBox.replaceChildren();
    $('#history-modal').hidden = false;

    let historyItems = normalizeHistoryList(record.imageHistory);
    if (cloudState.authorized) {
      try {
        $('#history-modal-status').textContent = '⏳ Đang tải lịch sử ảnh dùng chung…';
        const vocabId = await makeCanonicalVocabId(record.english, record.vietnamese);
        const cloudHist = await fetchSharedVocabHistory(vocabId);
        historyItems = normalizeHistoryList([...cloudHist, ...historyItems]);
        $('#history-modal-status').textContent = '';
      } catch (err) {
        $('#history-modal-status').textContent = `ℹ️ Đang hiển thị lịch sử cục bộ (${err.message}).`;
      }
    }

    renderHistoryList(record, historyItems);
  }

  function renderHistoryList(record, historyItems) {
    const listBox = $('#history-modal-list');
    listBox.replaceChildren();

    // Active current image card
    if (isValidImageUrl(record.imageUrl)) {
      const activeCard = document.createElement('div');
      activeCard.className = 'history-item active-item';
      const left = document.createElement('div');
      left.className = 'history-item-left';
      const img = document.createElement('img');
      img.src = record.imageUrl;
      img.alt = record.english;
      const meta = document.createElement('div');
      meta.className = 'history-meta';
      const badge = document.createElement('strong');
      badge.textContent = '✅ Ảnh hiện hành';
      const link = document.createElement('a');
      link.href = record.imageUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'url-link';
      link.textContent = record.imageUrl;
      meta.append(badge, document.createElement('br'), link);
      left.append(img, meta);
      activeCard.append(left);
      listBox.append(activeCard);
    }

    const oldOnly = historyItems.filter((h) => h.imageUrl !== record.imageUrl);
    if (!oldOnly.length) {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = 'Chưa có phiên bản ảnh cũ nào trong lịch sử của từ này.';
      listBox.append(empty);
      return;
    }

    oldOnly.forEach((entry) => {
      const card = document.createElement('div');
      card.className = 'history-item';
      const left = document.createElement('div');
      left.className = 'history-item-left';
      const img = document.createElement('img');
      img.src = entry.imageUrl;
      img.alt = record.english;
      img.loading = 'lazy';
      const meta = document.createElement('div');
      meta.className = 'history-meta';
      const link = document.createElement('a');
      link.href = entry.imageUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'url-link';
      link.textContent = entry.imageUrl;
      const sub = document.createElement('span');
      sub.className = 'file-meta';
      sub.textContent = [
        entry.publicId ? `public_id: ${entry.publicId}` : '',
        entry.replacedAt ? `Đưa vào lịch sử: ${entry.replacedAt}` : '',
      ].filter(Boolean).join(' · ');
      meta.append(link, sub);
      left.append(img, meta);

      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.textContent = 'Dùng ảnh này';
      useBtn.onclick = async () => {
        useBtn.disabled = true;
        $('#history-modal-status').textContent = '⏳ Đang khôi phục ảnh cũ làm ảnh hiện hành (không tải lại lên Cloudinary)…';
        try {
          const restored = restoreHistoryImage(state.library, record.id, entry, {
            replacedBy: cloudState.user?.uid || 'local',
          });
          state.library = restored.library;
          save();
          if (cloudState.authorized) {
            await syncRecordToSharedCatalog(restored.record, restored.archivedEntry);
          }
          rematch();
          await renderLibrary();
          rebuildPreparationPlan();
          $('#history-modal-status').textContent = '✅ Đã đặt ảnh này làm ảnh hiện hành (không cần tải lại lên Cloudinary).';
          const updatedRec = state.library.find((r) => makeCanonicalKey(r.english, r.vietnamese) === makeCanonicalKey(record.english, record.vietnamese)) || restored.record;
          renderHistoryList(updatedRec, normalizeHistoryList(updatedRec.imageHistory));
        } catch (err) {
          $('#history-modal-status').textContent = `❌ ${err.message}`;
          useBtn.disabled = false;
        }
      };

      card.append(left, useBtn);
      listBox.append(card);
    });
  }

  // --- Wire Cloud Bar & Modal DOM Listeners ---
  function bindEvents() {
    $('#cloud-signin-btn')?.addEventListener('click', async () => {
      try {
        setCloudStatus('⏳ Đang mở cửa sổ đăng nhập Google…');
        await signInWithGoogleAccount();
      } catch (err) {
        setCloudStatus(`❌ Đăng nhập Google thất bại: ${err.message}`);
      }
    });

    $('#cloud-signout-btn')?.addEventListener('click', async () => {
      try {
        await signOutGoogleAccount();
        setCloudStatus('Đã đăng xuất Google. Ứng dụng đang dùng dữ liệu cục bộ.');
      } catch (err) {
        setCloudStatus(`❌ ${err.message}`);
      }
    });

    $('#cloud-refresh-btn')?.addEventListener('click', async () => {
      await loadSharedCatalogIntoLocal();
    });

    $('#cloud-join-invite-btn')?.addEventListener('click', async () => {
      if (!cloudState.inviteTokenFromUrl) return;
      cloudState.busy = true;
      renderCloudBar();
      try {
        setCloudStatus('⏳ Đang xác thực mã mời trên máy chủ Firestore…');
        await joinWorkspaceWithInvite(cloudState.inviteTokenFromUrl);
        // Remove ?invite=... from address bar cleanly after successful join
        try {
          const cleanUrl = new URL(window.location.href);
          cleanUrl.searchParams.delete('invite');
          window.history.replaceState({}, '', cleanUrl.toString());
        } catch {
          // ignore history errors
        }
        cloudState.inviteTokenFromUrl = '';
        await handleAuthChange(cloudState.user);
        setCloudStatus('✅ Tham gia thư viện dùng chung thành công!');
      } catch (err) {
        setCloudStatus(`❌ ${err.message}`);
      } finally {
        cloudState.busy = false;
        renderCloudBar();
      }
    });

    $('#copy-invite-link')?.addEventListener('click', async () => {
      const val = text($('#owner-invite-url')?.value);
      if (!val) return;
      await navigator.clipboard.writeText(val);
      setCloudStatus('✅ Đã sao chép link mời nhóm vào bộ nhớ tạm.');
    });

    $('#rotate-invite-link')?.addEventListener('click', async () => {
      try {
        setCloudStatus('⏳ Đang tạo link mời mới và vô hiệu hóa link cũ…');
        const nextTok = await rotateWorkspaceInvite(cloudState.workspace?.activeInviteToken || '');
        if (cloudState.workspace) cloudState.workspace.activeInviteToken = nextTok;
        renderCloudBar();
        setCloudStatus('✅ Đã đổi link mời mới. Link mời cũ đã bị tắt ngay lập tức.');
      } catch (err) {
        setCloudStatus(`❌ ${err.message}`);
      }
    });

    $('#disable-invite-link')?.addEventListener('click', async () => {
      try {
        setCloudStatus('⏳ Đang tắt link mời hiện tại…');
        await disableWorkspaceInvite(cloudState.workspace?.activeInviteToken || '');
        if (cloudState.workspace) cloudState.workspace.activeInviteToken = '';
        renderCloudBar();
        setCloudStatus('✅ Đã tắt link mời. Không ai có thể tham gia thêm bằng link cũ.');
      } catch (err) {
        setCloudStatus(`❌ ${err.message}`);
      }
    });

    $('#refresh-members-btn')?.addEventListener('click', refreshMembers);

    $('#sync-backup-first-btn')?.addEventListener('click', () => {
      triggerJsonBackupDownload();
      cloudState.backupDownloadedBeforeSync = true;
      setCloudStatus('✅ Đã tải bản sao lưu JSON cục bộ. Bạn có thể bấm "🔍 So sánh kho cục bộ & đám mây" để chọn nhóm nhỏ đồng bộ thử.');
      renderSyncPanel();
    });

    $('#sync-compare-btn')?.addEventListener('click', async () => {
      if (!cloudState.authorized) return;
      try {
        setCloudStatus('⏳ Đang so sánh kho cục bộ với thư viện dùng chung…');
        const cloudRecords = await fetchSharedVocabCatalog();
        cloudState.lastCloudRecords = cloudRecords;
        cloudState.syncPlan = planLocalToCloudSync(state.library, cloudRecords);
        renderSyncPanel();
        setCloudStatus('✅ Đã so sánh xong. Chọn một nhóm nhỏ rồi bấm "☁️ Đồng bộ các mục đã chọn".');
      } catch (err) {
        setCloudStatus(`❌ ${err.message}`);
      }
    });

    $('#sync-selected-btn')?.addEventListener('click', async () => {
      const panel = $('#cloud-sync-panel');
      if (!panel || !cloudState.syncPlan || cloudState.busy) return;
      const checkedKeys = [...panel.querySelectorAll('input[data-sync-key]:checked')].map((el) => el.dataset.syncKey);
      if (!checkedKeys.length) return;

      cloudState.busy = true;
      $('#sync-selected-btn').disabled = true;
      let ok = 0;
      let fail = 0;

      const byKey = new Map(state.library.map((r) => [makeCanonicalKey(r.english, r.vietnamese), r]));
      for (const key of checkedKeys) {
        const rec = byKey.get(key);
        if (!rec) continue;
        try {
          await syncRecordToSharedCatalog(rec);
          ok += 1;
        } catch {
          fail += 1;
        }
      }

      cloudState.busy = false;
      const refreshedCloud = await loadSharedCatalogIntoLocal({ silent: true });
      cloudState.syncPlan = planLocalToCloudSync(state.library, refreshedCloud);
      renderSyncPanel();
      setCloudStatus(
        fail
          ? `⚠️ Đã đồng bộ ${ok} mục; ${fail} mục lỗi (dữ liệu cũ không bị xóa).`
          : `✅ Đã đồng bộ an toàn ${ok} mục lên thư viện dùng chung!`,
      );
    });

    // Single-Image Modal events
    $('#single-modal-close')?.addEventListener('click', closeSingleImageModal);
    $('#single-image-modal')?.addEventListener('click', (e) => {
      if (e.target === $('#single-image-modal')) closeSingleImageModal();
    });
    const singleDrop = $('#single-image-drop-zone');
    const singleInput = $('#single-image-file-input');
    if (singleDrop && singleInput) {
      ['dragenter', 'dragover'].forEach((t) => singleDrop.addEventListener(t, (e) => {
        e.preventDefault();
        singleDrop.classList.add('dragover');
      }));
      ['dragleave', 'drop'].forEach((t) => singleDrop.addEventListener(t, (e) => {
        e.preventDefault();
        singleDrop.classList.remove('dragover');
      }));
      singleDrop.addEventListener('drop', (e) => {
        const f = e.dataTransfer?.files?.[0];
        if (f) receiveSingleModalFile(f);
      });
      singleInput.addEventListener('change', (e) => {
        const f = e.target.files?.[0];
        if (f) receiveSingleModalFile(f);
        e.target.value = '';
      });
    }
    $('#single-image-upload-btn')?.addEventListener('click', executeSingleImageUpload);
    $('#single-image-recover-btn')?.addEventListener('click', async () => {
      if (!singleModal.pendingRemoteResult) return;
      await saveSingleUploadResult(singleModal.pendingRemoteResult);
    });

    // History Modal events
    $('#history-modal-close')?.addEventListener('click', closeHistoryModal);
    $('#history-modal')?.addEventListener('click', (e) => {
      if (e.target === $('#history-modal')) closeHistoryModal();
    });
  }

  async function init() {
    bindEvents();
    renderCloudBar();
    try {
      await initFirebaseCatalog();
      cloudState.initialized = true;
      await subscribeAuthState(handleAuthChange);
    } catch {
      // App remains 100% functional in local browser mode if Firebase is offline or unavailable
      setCloudStatus('ℹ️ Đang chạy hoàn toàn ở chế độ cục bộ trên trình duyệt này (chưa kết nối Firebase; nhập từ, tải ảnh Cloudinary và xuất bài vẫn hoạt động bình thường).');
    }
  }

  return {
    init,
    openSingleImageModal,
    openHistoryModal,
    syncRecordToSharedCatalog,
    loadSharedCatalogIntoLocal,
    verifyDecodableImageBytes,
  };
}
