import { matchWordList, chooseMatch, rowsFromEnglishPaste, isValidImageUrl } from './library-match.js';
import {
  assertAllRowsReadyForExport,
  readyRowsToWaygroundQuestions,
  readyRowsToWaygroundMultipleChoiceQuestions,
  readyRowsToBlooketQuestions,
  buildMultipleChoicePreview,
  buildBlooketImageHelperRows,
  rowsToUrlTable,
} from './vocabulary-output.js';
import { toBlooketCsv } from './exporters.js';
import { makeWaygroundWorkbook } from './wayground-xlsx.js';
import {
  blankDraftRow,
  normalizeDraftRows,
  rowsFromImportedObjects,
  parseDraftPaste,
  mergeLibraryRecords,
  attachRemoteImage,
  findTrackedUrlUses,
  createBackup,
  previewBackupMerge,
  restoreBackupMerge,
  deleteLibraryRecords,
  undoDelete,
  selectionState,
  toggleScopeSelection,
} from './library-store.js';
import { isIgnoredArchiveEntry } from './image-match.js';
import {
  IMAGE_LIMITS,
  inspectZipBudget,
  prepareImageForUpload,
  formatBytes,
} from './image-processing.js';
import {
  CLOUDINARY_DEFAULTS,
  normalizeCloudinarySettings,
  uploadImageToCloudinary,
  uploadConnectionTestImage,
} from './cloudinary-upload.js';
import {
  normalizeJournal,
  mergeJournals,
  recordJournalSuccess,
  runSafeUploadBatch,
} from './upload-journal.js';
import {
  renumberPreparationRows,
  reorderPreparationRows,
  buildPreparationMatchPlan,
  buildApprovedRenamedZip,
  normalizeSourceImageId,
} from './vocab-rename.js';
import { saveImages, getImage, removeImages } from './image-store.js';
import { makeInputTemplate } from './input-template.js';
import {
  shouldSkipIdenticalUpload,
  buildReplacementPublicId,
  applyFastImageReplacement,
  refreshSessionRowsFromLibrary,
  checkImageUrlHealth,
} from './catalog-sync.js';
import { createCloudAndModalController } from './cloud-panel.js';

const STORAGE = {
  library: 'waywall-library-v1',
  session: 'waywall-output-session-v1',
  undo: 'waywall-library-undo-v1',
  manifest: 'waywall-canva-manifest-v1',
  latest: 'waywall-library-latest-v1',
  draft: 'waywall-library-draft-v1',
  hosting: 'waywall-hosting-settings-v1',
  journal: 'waywall-upload-journal-v1',
  testUpload: 'waywall-cloudinary-test-v1',
  outputConfig: 'waywall-output-config-v1',
};

const $ = (selector) => document.querySelector(selector);
const text = (value) => String(value ?? '').trim();
const makeWordId = () => `word_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const makePrepRowId = () => `prep_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function loadInitialHosting() {
  const saved = load(STORAGE.hosting, null);
  const rawCloud = text(saved?.cloudName);
  const cloudName = (!rawCloud || rawCloud.toLowerCase() === 'bipmcppx')
    ? CLOUDINARY_DEFAULTS.cloudName
    : rawCloud;
  const uploadPreset = text(saved?.uploadPreset) || CLOUDINARY_DEFAULTS.uploadPreset;
  return {
    provider: 'cloudinary',
    cloudName,
    uploadPreset,
  };
}

function loadInitialPrepRows() {
  const saved = load(STORAGE.draft, []);
  if (!Array.isArray(saved) || !saved.length) return [];
  return renumberPreparationRows(saved, makePrepRowId);
}

function loadInitialOutputConfig() {
  const saved = load(STORAGE.outputConfig, null);
  const direction = saved?.direction === 'en-to-vi' ? 'en-to-vi' : 'vi-to-en';
  const sec = Number(saved?.seconds);
  const seconds = Number.isFinite(sec) && sec >= 5 && sec <= 300 ? Math.round(sec) : 20;
  const previewMode = saved?.previewMode === 'fitb' ? 'fitb' : 'mc';
  return { direction, seconds, previewMode };
}

const state = {
  library: load(STORAGE.library, []),
  rows: load(STORAGE.session, []),
  undo: load(STORAGE.undo, null),
  manifest: load(STORAGE.manifest, null),
  latestImportIds: load(STORAGE.latest, []),
  prepRows: loadInitialPrepRows(),
  hosting: loadInitialHosting(),
  uploadJournal: normalizeJournal(load(STORAGE.journal, {})),
  lastTestUpload: load(STORAGE.testUpload, null),
  outputConfig: loadInitialOutputConfig(),
  distractorSeed: 0,
  distractorOverrides: {},
  editingDistractorSlot: null,
  blooketHelperOpen: false,
  blooketCopiedRows: new Set(),
  blooketJustCopiedKey: '',
  selected: new Set(),
  excelInfo: null,
  activeTab: 'output',
  libraryView: 'latest',
  deletePreview: null,
  imageUrls: new Map(),
  // Local ZIP / dropped image files (RAM-only — browser never persists raw ZIP files across reload)
  uploadSource: null, // { kind: 'zip'|'files', name, files: [{ name, size, getBytes }] }
  fileHashes: new Map(), // sourceFileName -> sha256 hex
  resolvedConflictWinners: {}, // canonicalKey -> winning rowId
  urlHealth: new Map(), // imageUrl -> { status, label, detail }
  prepPlan: null,
  rowUploadRuntime: new Map(), // rowId -> { state, error, uploadedUrl, uploadedPublicId, namingWarning, deduplicated, pendingResult }
  pendingMetadataSaves: new Map(), // rowId -> { item, remoteResult, prepared }
  uploadThumbUrls: new Map(),
  uploading: false,
  testingConnection: false,
  pauseRequested: false,
  uploadAbortController: null,
  sortAscending: true,
  cloud: null,
};

function save() {
  const payload = {
    [STORAGE.library]: state.library,
    [STORAGE.session]: state.rows,
    [STORAGE.undo]: state.undo,
    [STORAGE.manifest]: state.manifest,
    [STORAGE.latest]: state.latestImportIds,
    [STORAGE.draft]: state.prepRows,
    [STORAGE.hosting]: {
      provider: 'cloudinary',
      cloudName: state.hosting.cloudName,
      uploadPreset: state.hosting.uploadPreset,
    },
    [STORAGE.journal]: state.uploadJournal,
    [STORAGE.testUpload]: state.lastTestUpload,
    [STORAGE.outputConfig]: state.outputConfig,
  };
  for (const [k, v] of Object.entries(payload)) {
    localStorage.setItem(k, JSON.stringify(v));
  }
}

async function copyTextToClipboard(value) {
  const str = String(value ?? '');
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(str);
      return true;
    }
  } catch {
    // Fallback below when Clipboard API is restricted in iframe/non-secure context
  }
  const ta = document.createElement('textarea');
  ta.value = str;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-9999px';
  document.body.append(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  return ok;
}

function download(filename, content, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function cell(value) {
  const td = document.createElement('td');
  if (value instanceof Node) td.append(value);
  else td.textContent = value;
  return td;
}

function setTab(name) {
  state.activeTab = name;
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${name}`));
}

function statusLabel(status) {
  return ({
    ready: '✅ Đủ dữ liệu',
    choose: '🟡 Chọn nghĩa',
    'missing-word': '🔴 Chưa có trong kho',
    'missing-image': '🟠 Thiếu URL ảnh',
    'missing-meaning': '🟠 Chưa có nghĩa',
  })[status] ?? status;
}

function rematch() {
  const old = state.rows;
  const matched = matchWordList(
    old.map((r, i) => ({
      sourceIndex: r.sourceIndex ?? i + 1,
      english: r.english,
      ...(r.requestedVietnamese ? { vietnamese: r.requestedVietnamese } : {}),
    })),
    state.library,
  ).map((r, i) => {
    const next = old[i]?.requestedVietnamese ? { ...r, requestedVietnamese: old[i].requestedVietnamese } : r;
    return next.status === 'choose' && old[i]?.selectedId ? chooseMatch(next, old[i].selectedId) : next;
  });
  state.rows = refreshSessionRowsFromLibrary(matched, state.library);
  save();
  renderResults();
  renderMissing();
}

async function imageNode(record) {
  const wrap = document.createElement('div');
  const box = document.createElement('span');
  box.className = 'local-image';
  const prior = state.imageUrls.get(record.id);
  if (prior) {
    const img = document.createElement('img');
    img.src = prior;
    img.alt = record.english;
    box.append(img);
  } else {
    try {
      const asset = await getImage(record.id);
      if (asset?.blob) {
        const src = URL.createObjectURL(asset.blob);
        state.imageUrls.set(record.id, src);
        const img = document.createElement('img');
        img.src = src;
        img.alt = record.english;
        box.append(img);
      } else if (isValidImageUrl(record.imageUrl)) {
        const img = document.createElement('img');
        img.src = record.imageUrl;
        img.alt = record.english;
        img.loading = 'lazy';
        box.append(img);
      }
    } catch {
      // ignore IndexedDB errors
    }
  }
  wrap.append(box);
  const note = document.createElement('span');
  note.className = 'image-source-note';
  if (isValidImageUrl(record.imageUrl)) {
    if (record.imageMeta?.vocabFilename) {
      note.textContent = `☁️ ${record.imageMeta.vocabFilename}`;
    } else if (record.imageMeta?.provider === 'cloudinary' || record.imageUrl.includes('res.cloudinary.com')) {
      note.textContent = '☁️ Cloudinary';
    } else {
      note.textContent = '🌐 Có URL';
    }
  } else if (state.imageUrls.has(record.id)) {
    note.textContent = '💻 Chỉ tại máy';
  } else {
    note.textContent = '—';
  }
  wrap.append(note);
  return wrap;
}

function healthBadgeNode(url) {
  if (!isValidImageUrl(url)) return null;
  const health = state.urlHealth.get(url);
  if (!health) return null;
  const span = document.createElement('span');
  if (health.status === 'ok') {
    span.className = 'status-pill ok';
    span.textContent = `✅ Tải ảnh hợp lệ${health.width ? ` (${health.width}×${health.height})` : ''}`;
  } else if (health.status === 'broken' || health.status === 'invalid') {
    span.className = 'status-pill err';
    span.textContent = `❌ ${health.label}`;
  } else if (health.status === 'unverifiable') {
    span.className = 'status-pill warn';
    span.textContent = `⚠️ ${health.label}`;
  } else {
    span.className = 'status-pill warn';
    span.textContent = `🔴 ${health.label}`;
  }
  if (health.detail) span.title = health.detail;
  return span;
}

function renderResults() {
  const body = $('#result-table');
  body.replaceChildren();
  state.rows.forEach((r, i) => {
    const tr = document.createElement('tr');
    const meaning = document.createElement('td');
    if (r.status === 'choose') {
      const select = document.createElement('select');
      select.append(new Option('— Chọn nghĩa/ảnh —', ''));
      r.choices.forEach((c) => {
        select.append(new Option(`${c.vietnamese || '(chưa có nghĩa)'}${c.ipa ? ` · ${c.ipa}` : ''}`, c.id));
      });
      select.value = r.selectedId || '';
      select.onchange = () => {
        state.rows[i] = chooseMatch(r, select.value);
        save();
        renderResults();
        renderMissing();
      };
      meaning.append(select);
    } else {
      meaning.textContent = r.vietnamese || '—';
    }

    const statusTd = document.createElement('td');
    const stLine = document.createElement('div');
    stLine.textContent = statusLabel(r.status);
    statusTd.append(stLine);
    const hBadge = healthBadgeNode(r.imageUrl);
    if (hBadge) {
      const wrap = document.createElement('div');
      wrap.style.marginTop = '4px';
      wrap.append(hBadge);
      statusTd.append(wrap);
    }

    const actionsTd = document.createElement('td');
    const actWrap = document.createElement('div');
    actWrap.className = 'row-actions-col';
    const matchedRec = r.selectedId ? state.library.find((x) => x.id === r.selectedId) : null;
    const hasUrl = isValidImageUrl(r.imageUrl);
    const imgBtn = document.createElement('button');
    imgBtn.type = 'button';
    imgBtn.className = 'secondary';
    imgBtn.textContent = hasUrl ? '🔄 Thay ảnh' : '📷 Thêm ảnh';
    imgBtn.onclick = () => cloudCtrl.openSingleImageModal({
      recordId: matchedRec?.id || '',
      english: r.english,
      vietnamese: r.vietnamese || r.requestedVietnamese || '',
      ipa: r.ipa || '',
    });
    actWrap.append(imgBtn);
    if (matchedRec && ((matchedRec.historyCount || 0) > 0 || (matchedRec.imageHistory?.length || 0) > 0)) {
      const histBtn = document.createElement('button');
      histBtn.type = 'button';
      histBtn.className = 'secondary';
      histBtn.textContent = `📜 Lịch sử (${Math.max(matchedRec.historyCount || 0, matchedRec.imageHistory?.length || 0)})`;
      histBtn.onclick = () => cloudCtrl.openHistoryModal(matchedRec.id);
      actWrap.append(histBtn);
    }
    actionsTd.append(actWrap);

    tr.append(
      cell(r.sourceIndex),
      cell(r.english),
      cell(r.ipa || '—'),
      meaning,
      cell(r.imageUrl || '—'),
      statusTd,
      actionsTd,
    );
    body.append(tr);
  });
  $('#result-count').textContent = `${state.rows.length} dòng`;
  $('#result-summary').textContent = state.rows.length
    ? `Đủ: ${state.rows.filter((r) => r.status === 'ready').length}; chưa đủ: ${state.rows.filter((r) => r.status !== 'ready').length}.`
    : 'Chưa có danh sách cần tra. Dán hoặc chọn Excel chỉ cần cột English (không cần ID_Anh hay ZIP cũ).';
  renderQuestionPreview();
  renderBlooketImageHelper();
}

function getOutputBuildOptions() {
  return {
    library: state.library,
    direction: state.outputConfig.direction,
    seconds: state.outputConfig.seconds,
    seed: state.distractorSeed,
    overrides: state.distractorOverrides,
  };
}

function setDistractorSlotOverride(item, slotIndex, newValue) {
  const trimmed = text(newValue);
  if (!trimmed) return false;
  const current = [0, 1, 2].map((idx) => (item.wrongAnswers[idx] || ''));
  const normalizedTarget = trimmed.toLowerCase();
  if (normalizedTarget === String(item.correctAnswer || '').trim().toLowerCase()) {
    $('#export-status').textContent = '⚠️ Phương án nhiễu không được trùng với đáp án đúng ở Option 1.';
    return false;
  }
  const duplicateSibling = current.some((val, idx) => idx !== slotIndex && val.trim().toLowerCase() === normalizedTarget);
  if (duplicateSibling) {
    $('#export-status').textContent = '⚠️ Phương án nhiễu này đã có ở một ô khác trong cùng câu hỏi.';
    return false;
  }
  current[slotIndex] = trimmed;
  state.distractorOverrides = {
    ...state.distractorOverrides,
    [item.rowKey]: current,
  };
  state.editingDistractorSlot = null;
  $('#export-status').textContent = `Đã cập nhật phương án nhiễu cho câu #${item.questionNumber} (áp dụng chung cho Wayground Trắc nghiệm và Blooket CSV).`;
  renderQuestionPreview();
  return true;
}

function renderQuestionPreview() {
  const dirSelect = $('#output-direction');
  const secInput = $('#output-seconds');
  const meta = $('#question-preview-meta');
  const warnBox = $('#question-preview-warnings');
  const head = $('#question-preview-head');
  const body = $('#question-preview-body');
  const regenBtn = $('#regenerate-distractors');
  const resetBtn = $('#reset-distractor-overrides');
  if (!head || !body) return;

  if (dirSelect) dirSelect.value = state.outputConfig.direction;
  if (secInput) secInput.value = String(state.outputConfig.seconds);
  document.querySelectorAll('.segmented-btn[data-preview-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.previewMode === state.outputConfig.previewMode);
  });

  const isMc = state.outputConfig.previewMode === 'mc';
  const dirLabel = state.outputConfig.direction === 'vi-to-en'
    ? 'Việt → Anh (Question Text = cột Viet nguyên văn)'
    : 'Anh → Việt (Question Text = cột English nguyên văn)';

  head.replaceChildren();
  body.replaceChildren();
  warnBox.replaceChildren();
  warnBox.hidden = true;

  const previewItems = buildMultipleChoicePreview(state.rows, getOutputBuildOptions());
  const validKeySet = new Set(previewItems.map((it) => it.rowKey));
  const activeOverrides = Object.keys(state.distractorOverrides).filter((k) => validKeySet.has(k));

  if (regenBtn) regenBtn.disabled = !previewItems.length || !isMc;
  if (resetBtn) resetBtn.disabled = !activeOverrides.length || !isMc;

  if (!previewItems.length) {
    meta.textContent = `Chưa có danh sách từ · Chiều mặc định: ${dirLabel} · ${state.outputConfig.seconds} giây.`;
    const emptyTr = document.createElement('tr');
    const emptyTd = document.createElement('td');
    emptyTd.colSpan = isMc ? 7 : 5;
    emptyTd.className = 'preview-note-text';
    emptyTd.textContent = 'Nhập danh sách từ ở ô trên hoặc chọn từ trong kho để xem trước câu hỏi Wayground & Blooket tại đây.';
    emptyTr.append(emptyTd);
    body.append(emptyTr);
    return;
  }

  if (isMc) {
    const readyMc = previewItems.filter((it) => it.mcReady).length;
    const fallbackCount = previewItems.filter((it) => it.usedLibraryFallback).length;
    const metaParts = [
      `${previewItems.length} câu (${readyMc} đủ 4 phương án)`,
      dirLabel,
      `${state.outputConfig.seconds} giây`,
      'Option 1 = đáp án đúng · Correct Answer = 1',
    ];
    if (fallbackCount) metaParts.push(`${fallbackCount} câu lấy bổ sung nhiễu từ kho cục bộ`);
    meta.textContent = metaParts.join(' · ');

    const htr = document.createElement('tr');
    ['Câu #', 'Question Text', 'Option 1 (Đúng)', 'Option 2 (Nhiễu)', 'Option 3 (Nhiễu)', 'Option 4 (Nhiễu)', 'Ghi chú'].forEach((label) => {
      const th = document.createElement('th');
      th.textContent = label;
      htr.append(th);
    });
    head.append(htr);

    const problemItems = previewItems.filter((it) => it.warnings.length);
    if (problemItems.length) {
      warnBox.hidden = false;
      const title = document.createElement('strong');
      title.textContent = `⚠️ Có ${problemItems.length} câu chưa đủ 3 phương án nhiễu không đồng nghĩa (hệ thống không tự ghép từ đồng nghĩa):`;
      const ul = document.createElement('ul');
      problemItems.slice(0, 8).forEach((it) => {
        const li = document.createElement('li');
        li.textContent = `Câu #${it.questionNumber} (${it.english || it.vietnamese}): ${it.warnings.join(' ')}`;
        ul.append(li);
      });
      warnBox.append(title, ul);
    }

    previewItems.forEach((item) => {
      const tr = document.createElement('tr');
      const numTd = cell(`#${item.questionNumber}`);
      numTd.className = 'tabular-num';
      const qTd = cell(item.question || '—');

      const correctTd = document.createElement('td');
      correctTd.className = 'mc-correct-cell';
      const ansText = document.createElement('div');
      ansText.textContent = item.correctAnswer || '—';
      const ansNote = document.createElement('span');
      ansNote.className = 'mc-correct-note';
      ansNote.textContent = 'Đúng · Cột 1';
      correctTd.append(ansText, ansNote);

      tr.append(numTd, qTd, correctTd);

      for (let slot = 0; slot < 3; slot += 1) {
        const td = document.createElement('td');
        const currentVal = item.wrongAnswers[slot] || '';
        const isEditingThis = state.editingDistractorSlot
          && state.editingDistractorSlot.rowKey === item.rowKey
          && state.editingDistractorSlot.slotIndex === slot;

        if (isEditingThis) {
          const wrap = document.createElement('div');
          wrap.className = 'distractor-custom-wrap';
          const inp = document.createElement('input');
          inp.type = 'text';
          inp.value = currentVal;
          inp.placeholder = 'Nhập đáp án nhiễu…';
          const saveBtn = document.createElement('button');
          saveBtn.type = 'button';
          saveBtn.textContent = 'Lưu';
          saveBtn.onclick = () => setDistractorSlotOverride(item, slot, inp.value);
          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'secondary';
          cancelBtn.textContent = 'Hủy';
          cancelBtn.onclick = () => {
            state.editingDistractorSlot = null;
            renderQuestionPreview();
          };
          inp.onkeydown = (ev) => {
            if (ev.key === 'Enter') setDistractorSlotOverride(item, slot, inp.value);
            if (ev.key === 'Escape') {
              state.editingDistractorSlot = null;
              renderQuestionPreview();
            }
          };
          wrap.append(inp, saveBtn, cancelBtn);
          td.append(wrap);
          setTimeout(() => inp.focus(), 0);
        } else {
          const sel = document.createElement('select');
          sel.className = 'distractor-select';
          sel.setAttribute('aria-label', `Câu ${item.questionNumber} - Option ${slot + 2}`);

          const otherUsed = new Set(
            item.wrongAnswers
              .filter((_, idx) => idx !== slot)
              .map((v) => String(v || '').trim().toLowerCase()),
          );

          if (!currentVal) {
            sel.append(new Option('— Thiếu phương án nhiễu —', ''));
          }

          const listedValues = new Set();
          if (currentVal) {
            const matchedCand = item.candidateOptions.find((c) => c.answer.toLowerCase() === currentVal.toLowerCase());
            const label = matchedCand && !matchedCand.inBatch ? `${currentVal} [Từ kho]` : currentVal;
            sel.append(new Option(label, currentVal));
            listedValues.add(currentVal.toLowerCase());
          }

          item.candidateOptions.forEach((cand) => {
            const key = cand.answer.toLowerCase();
            if (listedValues.has(key) || otherUsed.has(key)) return;
            const label = cand.inBatch ? cand.answer : `${cand.answer} [Từ kho]`;
            sel.append(new Option(label, cand.answer));
            listedValues.add(key);
          });

          sel.append(new Option('✎ Nhập tay…', '__custom__'));
          sel.value = currentVal;
          sel.onchange = () => {
            if (sel.value === '__custom__') {
              state.editingDistractorSlot = { rowKey: item.rowKey, slotIndex: slot };
              renderQuestionPreview();
              return;
            }
            if (sel.value) {
              setDistractorSlotOverride(item, slot, sel.value);
            }
          };
          td.append(sel);
        }
        tr.append(td);
      }

      const noteTd = document.createElement('td');
      const noteSpan = document.createElement('span');
      if (item.warnings.length) {
        noteSpan.className = 'preview-note-text preview-note-warn';
        noteSpan.textContent = `⚠️ ${item.warnings[0]}`;
      } else {
        const notes = [];
        if (item.hasManualOverride) notes.push('Đã chỉnh tay');
        else if (item.usedLibraryFallback) notes.push('Có từ bổ sung từ kho');
        else notes.push('Cùng bài · không đồng nghĩa');
        if (!item.hasValidImage) notes.push('Thiếu ảnh (Wayground cần ảnh)');
        noteSpan.className = 'preview-note-text';
        noteSpan.textContent = notes.join(' · ');
      }
      noteTd.append(noteSpan);
      tr.append(noteTd);
      body.append(tr);
    });
  } else {
    meta.textContent = `${previewItems.length} câu · Điền khuyết (Fill-in-the-Blank) · ${dirLabel} · ${state.outputConfig.seconds} giây · Option 1 = đáp án đúng.`;

    const htr = document.createElement('tr');
    ['Câu #', 'Question Text', 'Option 1 (Đáp án đúng)', 'Thời gian', 'Image Link (Cloudinary)'].forEach((label) => {
      const th = document.createElement('th');
      th.textContent = label;
      htr.append(th);
    });
    head.append(htr);

    previewItems.forEach((item) => {
      const tr = document.createElement('tr');
      const numTd = cell(`#${item.questionNumber}`);
      numTd.className = 'tabular-num';
      const qTd = cell(item.question || '—');
      const ansTd = document.createElement('td');
      ansTd.className = 'mc-correct-cell';
      ansTd.textContent = item.correctAnswer || '—';
      const secTd = cell(`${item.seconds}s`);
      secTd.className = 'tabular-num';
      const imgTd = document.createElement('td');
      if (item.hasValidImage) {
        const span = document.createElement('span');
        span.className = 'url-code-truncate';
        span.title = item.imageUrl;
        span.textContent = item.imageUrl;
        imgTd.append(span);
      } else {
        const warn = document.createElement('span');
        warn.className = 'helper-state-text warn';
        warn.textContent = '⚠️ Thiếu URL ảnh';
        imgTd.append(warn);
      }
      tr.append(numTd, qTd, ansTd, secTd, imgTd);
      body.append(tr);
    });
  }
}

function renderBlooketImageHelper() {
  const card = $('#blooket-image-helper-card');
  const toggleBtn = $('#toggle-blooket-image-helper');
  const progressText = $('#blooket-helper-progress');
  const barLabel = $('#blooket-helper-bar-label');
  const nextLabel = $('#blooket-helper-next-label');
  const bar = $('#blooket-helper-bar');
  const body = $('#blooket-helper-body');
  if (!card || !body) return;

  const helperRows = buildBlooketImageHelperRows(state.rows, {
    direction: state.outputConfig.direction,
  });
  const withImage = helperRows.filter((r) => r.hasValidImage);
  const doneCount = withImage.filter((r) => state.blooketCopiedRows.has(r.rowKey)).length;

  if (toggleBtn) {
    toggleBtn.textContent = withImage.length
      ? `🖼️ Bảng dán ảnh Blooket (${doneCount}/${withImage.length})`
      : '🖼️ Bảng dán ảnh Blooket';
  }

  card.hidden = !state.blooketHelperOpen;
  if (!state.blooketHelperOpen) return;

  const pct = withImage.length ? Math.round((doneCount / withImage.length) * 100) : 0;
  const nextPending = withImage.find((r) => !state.blooketCopiedRows.has(r.rowKey));

  progressText.textContent = `${doneCount}/${withImage.length} câu có ảnh đã dán · Tổng ${helperRows.length} câu khớp thứ tự CSV`;
  barLabel.textContent = `Tiến độ dán ảnh: ${doneCount}/${withImage.length} (${pct}%)`;
  nextLabel.textContent = !withImage.length
    ? 'Chưa có câu nào có URL ảnh Cloudinary'
    : (nextPending ? `Câu tiếp theo: #${nextPending.questionNumber} (${nextPending.question})` : '✅ Đã dán xong toàn bộ ảnh!');
  bar.style.width = `${pct}%`;

  body.replaceChildren();
  if (!helperRows.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'preview-note-text';
    td.textContent = 'Chưa có danh sách câu hỏi. Hãy tra từ hoặc đưa danh sách từ sang Tạo bài trước.';
    tr.append(td);
    body.append(tr);
    return;
  }

  helperRows.forEach((row) => {
    const isDone = row.hasValidImage && state.blooketCopiedRows.has(row.rowKey);
    const isNext = nextPending && nextPending.rowKey === row.rowKey;
    const tr = document.createElement('tr');
    tr.className = `blooket-helper-row${isDone ? ' done' : ''}${isNext ? ' active-next' : ''}`;

    const numTd = cell(`#${row.questionNumber}`);
    numTd.className = 'tabular-num';

    const thumbTd = document.createElement('td');
    const thumbBox = document.createElement('span');
    thumbBox.className = 'local-image';
    if (row.hasValidImage) {
      const img = document.createElement('img');
      img.src = row.imageUrl;
      img.alt = `${row.english || row.vietnamese}`;
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.onerror = () => { thumbBox.textContent = '⚠️'; };
      thumbBox.append(img);
    } else {
      thumbBox.textContent = '—';
    }
    thumbTd.append(thumbBox);

    const textTd = document.createElement('td');
    const qStrong = document.createElement('strong');
    qStrong.textContent = row.question || '—';
    const ansMeta = document.createElement('span');
    ansMeta.className = 'file-meta';
    ansMeta.textContent = `→ ${row.correctAnswer || '—'}`;
    textTd.append(qStrong, ansMeta);

    const urlTd = document.createElement('td');
    if (row.hasValidImage) {
      const urlSpan = document.createElement('span');
      urlSpan.className = 'url-code-truncate';
      urlSpan.title = row.imageUrl;
      urlSpan.textContent = row.imageUrl;
      urlTd.append(urlSpan);
    } else {
      const warn = document.createElement('span');
      warn.className = 'helper-state-text warn';
      warn.textContent = 'Thiếu URL ảnh';
      urlTd.append(warn);
    }

    const stTd = document.createElement('td');
    const stSpan = document.createElement('span');
    if (!row.hasValidImage) {
      stSpan.className = 'helper-state-text warn';
      stSpan.textContent = '⚠️ Thiếu ảnh';
    } else if (isDone) {
      stSpan.className = 'helper-state-text ok';
      stSpan.textContent = '✅ Đã dán';
    } else if (isNext) {
      stSpan.className = 'helper-state-text pending';
      stSpan.textContent = '👉 Kế tiếp';
    } else {
      stSpan.className = 'helper-state-text pending';
      stSpan.textContent = 'Chưa dán';
    }
    stTd.append(stSpan);

    const actTd = document.createElement('td');
    const actWrap = document.createElement('div');
    actWrap.className = 'helper-actions-cell';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.dataset.helperCopyKey = row.rowKey;
    copyBtn.disabled = !row.hasValidImage;
    copyBtn.className = isDone ? 'secondary' : '';
    copyBtn.textContent = state.blooketJustCopiedKey === row.rowKey
      ? '✅ Đã chép!'
      : (isDone ? '📋 Copy lại' : '📋 Copy URL');
    copyBtn.onclick = async () => {
      await copyTextToClipboard(row.imageUrl);
      state.blooketCopiedRows.add(row.rowKey);
      state.blooketJustCopiedKey = row.rowKey;
      renderBlooketImageHelper();
      $('#export-status').textContent = `Đã chép URL ảnh câu #${row.questionNumber} (${row.question}). Dán vào Blooket (Image → Upload by URL → Ctrl+V).`;

      // Automatically move focus to the next undone row's Copy button
      const updatedRows = buildBlooketImageHelperRows(state.rows, { direction: state.outputConfig.direction });
      const nextRow = updatedRows.find((r) => r.hasValidImage && !state.blooketCopiedRows.has(r.rowKey));
      if (nextRow) {
        const nextBtn = document.querySelector(`[data-helper-copy-key="${CSS.escape(nextRow.rowKey)}"]`);
        if (nextBtn) {
          nextBtn.focus({ preventScroll: false });
        }
      }
      setTimeout(() => {
        if (state.blooketJustCopiedKey === row.rowKey) {
          state.blooketJustCopiedKey = '';
          renderBlooketImageHelper();
        }
      }, 1200);
    };
    actWrap.append(copyBtn);

    if (isDone) {
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'secondary';
      undoBtn.title = 'Đánh dấu lại là chưa dán';
      undoBtn.textContent = '↺';
      undoBtn.onclick = () => {
        state.blooketCopiedRows.delete(row.rowKey);
        if (state.blooketJustCopiedKey === row.rowKey) state.blooketJustCopiedKey = '';
        renderBlooketImageHelper();
      };
      actWrap.append(undoBtn);
    }

    actTd.append(actWrap);
    tr.append(numTd, thumbTd, textTd, urlTd, stTd, actTd);
    body.append(tr);
  });
}

function renderMissing() {
  const box = $('#missing-list');
  box.replaceChildren();
  const missing = state.rows.filter((r) => {
    if (r.status !== 'ready' && r.status !== 'choose') return true;
    const health = isValidImageUrl(r.imageUrl) ? state.urlHealth.get(r.imageUrl) : null;
    return Boolean(health && (health.status === 'broken' || health.status === 'invalid'));
  });
  if (!missing.length) {
    box.textContent = '✅ Bản nháp đang làm đã đủ nghĩa và URL ảnh.';
    return;
  }
  missing.forEach((r) => {
    const card = document.createElement('div');
    card.className = 'missing-card';
    const health = isValidImageUrl(r.imageUrl) ? state.urlHealth.get(r.imageUrl) : null;
    const headerText = health?.status === 'broken'
      ? `${r.english} — ❌ không tải được ảnh`
      : `${r.english} — ${statusLabel(r.status)}`;
    card.append(cell(headerText));
    const inp = {};
    [['IPA (không bắt buộc)', 'ipa'], ['Nghĩa tiếng Việt', 'vietnamese'], ['URL ảnh http(s)', 'imageUrl']].forEach(([placeholder, key]) => {
      const x = document.createElement('input');
      x.placeholder = placeholder;
      x.value = r[key] || '';
      inp[key] = x;
      card.append(x);
    });
    const btnGroup = document.createElement('div');
    btnGroup.className = 'actions';
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = '💾 Lưu';
    b.onclick = async () => {
      const merged = mergeLibraryRecords(
        state.library,
        [{ english: r.english, ipa: text(inp.ipa.value), vietnamese: text(inp.vietnamese.value), imageUrl: text(inp.imageUrl.value) }],
        makeWordId,
      );
      state.library = merged.library;
      save();
      if (state.cloud?.authorized) {
        const savedRec = state.library.find((x) => merged.latestImportIds.includes(x.id));
        if (savedRec) {
          try { await cloudCtrl.syncRecordToSharedCatalog(savedRec); } catch { /* surface via cloud bar */ }
        }
      }
      rematch();
      renderLibrary();
      rebuildPreparationPlan();
    };
    const quickImgBtn = document.createElement('button');
    quickImgBtn.type = 'button';
    quickImgBtn.className = 'secondary';
    quickImgBtn.textContent = isValidImageUrl(r.imageUrl) ? '🔄 Thay ảnh' : '📷 Thêm ảnh';
    quickImgBtn.onclick = () => cloudCtrl.openSingleImageModal({
      recordId: r.selectedId || '',
      english: r.english,
      vietnamese: text(inp.vietnamese.value) || r.vietnamese || r.requestedVietnamese || '',
      ipa: text(inp.ipa.value) || r.ipa || '',
    });
    btnGroup.append(b, quickImgBtn);
    card.append(btnGroup);
    box.append(card);
  });
}

function libraryScope() {
  const ids = state.libraryView === 'latest' ? state.latestImportIds : state.library.map((r) => r.id);
  const needle = text($('#library-search').value).toLowerCase();
  return ids
    .map((idVal) => state.library.find((r) => r.id === idVal))
    .filter(Boolean)
    .filter((r) => !needle || `${r.english} ${r.vietnamese}`.toLowerCase().includes(needle));
}

let libraryRenderSeq = 0;

async function renderLibrary() {
  const seq = ++libraryRenderSeq;
  state.latestImportIds = state.latestImportIds.filter((idVal) => state.library.some((r) => r.id === idVal));
  const rows = libraryScope();
  const renderedRows = [];
  for (const entry of rows) {
    const tr = document.createElement('tr');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = state.selected.has(entry.id);
    check.onchange = () => {
      if (check.checked) state.selected.add(entry.id);
      else state.selected.delete(entry.id);
      renderLibrary();
    };
    tr.append(cell(check), cell(state.library.indexOf(entry) + 1));
    for (const k of ['english', 'vietnamese', 'imageId', 'ipa', 'imageUrl']) {
      const x = document.createElement('input');
      x.value = entry[k] || '';
      x.onchange = async () => {
        entry[k] = text(x.value);
        save();
        if (state.cloud?.authorized) {
          try { await cloudCtrl.syncRecordToSharedCatalog(entry); } catch { /* ignore inline */ }
        }
        rematch();
        renderLibrary();
        rebuildPreparationPlan();
      };
      tr.append(cell(x));
    }
    const mediaWrap = await imageNode(entry);
    if (seq !== libraryRenderSeq) return;

    const quickRow = document.createElement('div');
    quickRow.className = 'row-actions-col';
    const quickImgBtn = document.createElement('button');
    quickImgBtn.type = 'button';
    quickImgBtn.className = 'secondary';
    quickImgBtn.textContent = isValidImageUrl(entry.imageUrl) ? '🔄 Thay ảnh' : '📷 Thêm ảnh';
    quickImgBtn.onclick = () => cloudCtrl.openSingleImageModal({
      recordId: entry.id,
      english: entry.english,
      vietnamese: entry.vietnamese,
      ipa: entry.ipa,
    });
    quickRow.append(quickImgBtn);

    const histCount = Math.max(Number(entry.historyCount || 0), Array.isArray(entry.imageHistory) ? entry.imageHistory.length : 0);
    if (histCount > 0) {
      const histBtn = document.createElement('button');
      histBtn.type = 'button';
      histBtn.className = 'secondary';
      histBtn.textContent = `📜 Lịch sử (${histCount})`;
      histBtn.onclick = () => cloudCtrl.openHistoryModal(entry.id);
      quickRow.append(histBtn);
    }
    mediaWrap.append(quickRow);
    tr.append(cell(mediaWrap));

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'danger';
    del.textContent = '🗑️';
    del.onclick = () => openDeletePreview([entry.id]);
    tr.append(cell(del));
    renderedRows.push(tr);
  }
  if (seq !== libraryRenderSeq) return;
  const body = $('#library-table');
  body.replaceChildren(...renderedRows);

  const scopeIds = rows.map((r) => r.id);
  const stateName = selectionState(state.selected, scopeIds);
  const all = $('#select-all');
  all.checked = stateName === 'all';
  all.indeterminate = stateName === 'partial';
  all.disabled = !scopeIds.length;

  const total = state.selected.size;
  $('#selected-count').textContent = `Đã chọn ${total} từ`;
  $('#use-selected').textContent = `📤 Tạo bài từ ${total} từ đã chọn`;
  $('#use-selected').disabled = !total;
  document.querySelectorAll('.subtab').forEach((b) => b.classList.toggle('active', b.dataset.libraryView === state.libraryView));
  $('#library-count').textContent = `${rows.length}/${state.libraryView === 'latest' ? state.latestImportIds.length : state.library.length} từ`;
  save();
}

function openDeletePreview(ids) {
  state.deletePreview = [...new Set(ids)].map((idVal) => state.library.find((r) => r.id === idVal)).filter(Boolean);
  renderDeletePreview();
}

function renderDeletePreview() {
  const box = $('#delete-preview');
  box.replaceChildren();
  box.hidden = !state.deletePreview?.length;
  if (!state.deletePreview?.length) return;

  const label = document.createElement('p');
  label.textContent = `Đã chọn ${state.deletePreview.length} mục để xóa khỏi thư viện trên trình duyệt (ảnh đã lưu trên Cloudinary KHÔNG bị xóa để không hỏng bài quiz cũ; muốn xóa trên Cloudinary phải xóa thủ công). Bỏ chọn mục muốn giữ:`;
  box.append(label);

  state.deletePreview.forEach((row) => {
    const itemLabel = document.createElement('label');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = true;
    check.dataset.id = row.id;
    itemLabel.append(check, ` ${state.library.indexOf(row) + 1}. ${row.english} — ${row.vietnamese}`);
    box.append(itemLabel, document.createElement('br'));
  });

  const confirmDelete = document.createElement('button');
  confirmDelete.type = 'button';
  confirmDelete.className = 'danger';
  const update = () => {
    const n = box.querySelectorAll('input:checked').length;
    confirmDelete.textContent = `Xác nhận xóa ${n} mục`;
    confirmDelete.disabled = !n;
  };
  box.onchange = update;
  update();

  confirmDelete.onclick = async () => {
    const ids = [...box.querySelectorAll('input:checked')].map((x) => x.dataset.id);
    const deleted = deleteLibraryRecords(state.library, ids);
    if (!ids.length) return;
    await removeImages(ids);
    ids.forEach((key) => {
      const url = state.imageUrls.get(key);
      if (url) URL.revokeObjectURL(url);
      state.imageUrls.delete(key);
    });
    state.library = deleted.library;
    state.undo = deleted.undo;
    state.latestImportIds = state.latestImportIds.filter((x) => !ids.includes(x));
    ids.forEach((x) => state.selected.delete(x));
    state.deletePreview = null;
    save();
    rematch();
    renderLibrary();
    renderDeletePreview();
    rebuildPreparationPlan();
    $('#library-status').textContent = `Đã xóa ${ids.length} mục khỏi trình duyệt (ảnh trên Cloudinary không bị xóa). Có thể hoàn tác.`;
  };
  box.append(confirmDelete);
}

function readExcel(file, done) {
  if (!window.XLSX) throw Error('Thư viện Excel chưa tải xong.');
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const wb = window.XLSX.read(reader.result, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      done(window.XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false }), wb.SheetNames[0]);
    } catch (err) {
      $('#library-status').textContent = `Không đọc được Excel: ${err.message}`;
    }
  };
  reader.onerror = () => {
    $('#library-status').textContent = 'Không đọc được tệp Excel.';
  };
  reader.readAsArrayBuffer(file);
}

function receiveLibraryExcel(file) {
  if (!file) return;
  if (!/\.(xlsx|xls|csv)$/i.test(file.name)) {
    $('#library-file-status').textContent = 'Chỉ nhận Excel/CSV.';
    return;
  }
  readExcel(file, (data, sheet) => {
    const imported = rowsFromImportedObjects(data);
    if (!imported.length) {
      $('#library-file-status').textContent = `${file.name}: không tìm thấy cột English hợp lệ; bảng chuẩn bị giữ nguyên.`;
      return;
    }
    state.prepRows = renumberPreparationRows(
      imported.map((r) => ({
        rowId: makePrepRowId(),
        english: r.english,
        vietnamese: r.vietnamese,
        ipa: r.ipa,
        sourceImageId: r.imageId,
        rawSourceImageId: r.imageId,
        imageUrl: r.imageUrl,
      })),
      makePrepRowId,
    );
    state.rowUploadRuntime.clear();
    state.excelInfo = { name: file.name, read: data.length, valid: imported.length, rejected: Math.max(0, data.length - imported.length), sheet };
    save();
    rebuildPreparationPlan();
    $('#library-file-status').textContent = `📄 ${file.name}: đọc ${data.length} dòng · hợp lệ ${imported.length} · bỏ ${state.excelInfo.rejected}`;
    $('#library-status').textContent = `Đã đưa ${imported.length} dòng vào bảng chuẩn bị (chưa tự tải ảnh). Thả ZIP Canva vào Bước B để ghép theo ID_Anh.`;
  });
}

// --- Cloudinary configuration & honest 1-image connection test ---
function renderCloudinaryState() {
  const ready = Boolean(state.hosting.cloudName && state.hosting.uploadPreset);
  $('#cloudinary-ready-badge').textContent = ready
    ? `✅ ${state.hosting.cloudName} / ${state.hosting.uploadPreset}`
    : 'Chưa cấu hình';
  const testBtn = $('#test-cloudinary-upload');
  if (testBtn) {
    testBtn.disabled = state.testingConnection || state.uploading;
    testBtn.textContent = state.testingConnection
      ? '⏳ Đang tải thử 1 ảnh nhỏ thật…'
      : '🧪 Tải thử 1 ảnh nhỏ thật lên Cloudinary';
  }
  renderLastTestUpload();
  renderUploadControls();
}

function renderLastTestUpload() {
  const box = $('#cloudinary-test-result');
  if (!box) return;
  box.replaceChildren();
  const info = state.lastTestUpload;
  if (!info || !isValidImageUrl(info.secureUrl)) {
    box.hidden = true;
    return;
  }
  box.hidden = false;

  const title = document.createElement('strong');
  title.textContent = '✅ Kết quả ảnh thử gần nhất (mở bằng cửa sổ ẩn danh để kiểm tra hiển thị công khai): ';
  const link = document.createElement('a');
  link.href = info.secureUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.className = 'url-link';
  link.textContent = info.secureUrl;

  const meta = document.createElement('span');
  meta.className = 'test-result-meta';
  const bits = [
    info.cloudName ? `Cloud: ${info.cloudName}` : '',
    info.uploadPreset ? `Preset: ${info.uploadPreset}` : '',
    info.publicId ? `public_id: ${info.publicId}` : '',
    info.assetId ? `asset_id: ${info.assetId}` : '',
    info.bytes ? `${info.bytes} B` : '',
    info.uploadedAt ? `Lúc: ${info.uploadedAt}` : '',
  ].filter(Boolean);
  meta.textContent = `${bits.join(' · ')} — Ảnh thử lưu trên Cloudinary; xóa thủ công trong Media Library khi không cần.`;

  box.append(title, link, meta);
  if (info.namingWarning) {
    const warn = document.createElement('span');
    warn.className = 'row-error';
    warn.textContent = `⚠️ ${info.namingWarning}`;
    box.append(warn);
  }
}

function syncCloudinaryInputs() {
  $('#cloudinary-cloud-name').value = state.hosting.cloudName || '';
  $('#cloudinary-upload-preset').value = state.hosting.uploadPreset || '';
  renderCloudinaryState();
}

function saveCloudinarySettingsFromInputs() {
  try {
    const cfg = normalizeCloudinarySettings({
      cloudName: $('#cloudinary-cloud-name').value,
      uploadPreset: $('#cloudinary-upload-preset').value,
    });
    state.hosting.provider = 'cloudinary';
    state.hosting.cloudName = cfg.cloudName;
    state.hosting.uploadPreset = cfg.uploadPreset;
    save();
    renderCloudinaryState();
    $('#cloudinary-status').textContent = cfg.cloudName && cfg.uploadPreset
      ? `Đã lưu cấu hình Cloudinary cục bộ (${cfg.cloudName} / ${cfg.uploadPreset}). Không lưu API Secret.`
      : 'Đã lưu trạng thái cấu hình (cần điền đủ Cloud Name và Upload Preset trước khi tải ảnh).';
    return true;
  } catch (err) {
    $('#cloudinary-status').textContent = `❌ ${err.message}`;
    return false;
  }
}

// --- Unified preparation / ZIP matching / renamed ZIP / Cloudinary upload ---
function clearUploadThumbs() {
  for (const url of state.uploadThumbUrls.values()) {
    URL.revokeObjectURL(url);
  }
  state.uploadThumbUrls.clear();
}

function getDisplayPrepRows() {
  if (state.prepRows.length) return state.prepRows;
  return renumberPreparationRows([{ rowId: 'prep_empty_1', english: '', vietnamese: '', sourceImageId: '', rawSourceImageId: '' }]);
}

function rebuildPreparationPlan() {
  const files = state.uploadSource?.files ?? [];
  const plan = buildPreparationMatchPlan(state.prepRows, files, state.library, {
    fastReplace: true,
    fileHashes: state.fileHashes,
    resolvedConflictWinners: state.resolvedConflictWinners,
  });
  // Hydrate per-row runtime upload states (uploadedUrl, error, meta-save-error, uncertain, skipped-identical)
  plan.items.forEach((item) => {
    const rt = state.rowUploadRuntime.get(item.rowId);
    if (rt) {
      item.uploadState = rt.state;
      item.uploadedUrl = rt.uploadedUrl || '';
      item.uploadedPublicId = rt.uploadedPublicId || '';
      item.deduplicated = Boolean(rt.deduplicated);
      item.namingWarning = rt.namingWarning || '';
      if (rt.error) item.error = rt.error;
      if (rt.state === 'uploaded' || rt.state === 'identical-skip') item.selected = false;
    } else {
      item.uploadState = item.status;
      item.uploadedUrl = '';
      item.uploadedPublicId = '';
      item.deduplicated = false;
      item.namingWarning = '';
    }
  });
  state.prepPlan = plan;
  renderPreparationTable();
}

async function receiveImageZip(file) {
  if (!file) return;
  if (!/\.zip$/i.test(file.name)) {
    $('#canva-file-status').textContent = 'Chỉ nhận tệp .zip ở nút Chọn ZIP Canva.';
    return;
  }
  if (file.size > IMAGE_LIMITS.MAX_ZIP_COMPRESSED_BYTES) {
    $('#canva-file-status').textContent = `Tệp ZIP quá lớn (${formatBytes(file.size)} > ${formatBytes(IMAGE_LIMITS.MAX_ZIP_COMPRESSED_BYTES)}).`;
    return;
  }
  try {
    const archive = await window.JSZip.loadAsync(file);
    const rawEntries = Object.values(archive.files).filter((x) => !x.dir && !isIgnoredArchiveEntry(x.name));
    const budget = inspectZipBudget(file.size, rawEntries, IMAGE_LIMITS);
    if (!budget.ok) {
      $('#canva-file-status').textContent = budget.error;
      return;
    }

    let cumulativeUncompressed = 0;
    const files = rawEntries.map((entry) => ({
      name: entry.name,
      size: Number(entry?._data?.uncompressedSize ?? 0),
      getBytes: async () => {
        const bytes = await entry.async('uint8array');
        cumulativeUncompressed += bytes.length;
        if (cumulativeUncompressed > IMAGE_LIMITS.MAX_ZIP_UNCOMPRESSED_BYTES) {
          throw new Error(`Tổng dung lượng giải nén vượt quá giới hạn ${formatBytes(IMAGE_LIMITS.MAX_ZIP_UNCOMPRESSED_BYTES)}.`);
        }
        return bytes;
      },
    }));

    clearUploadThumbs();
    state.fileHashes.clear();
    state.resolvedConflictWinners = {};
    state.rowUploadRuntime.clear();
    state.uploadSource = { kind: 'zip', name: file.name, files };
    $('#canva-file-status').textContent = `📦 Đã đọc ZIP ${file.name} (${files.length} tệp — chỉ xem trước tại máy, chưa tự tải lên Cloudinary).`;
    rebuildPreparationPlan();
  } catch (err) {
    $('#canva-file-status').textContent = `Không đọc được ZIP (${err?.message || 'tệp hỏng'}); dữ liệu kho không thay đổi.`;
  }
}

function receiveMultipleImages(fileList) {
  const picked = [...(fileList ?? [])].filter(Boolean);
  if (!picked.length) return;
  if (picked.length === 1 && /\.zip$/i.test(picked[0].name)) {
    receiveImageZip(picked[0]);
    return;
  }
  if (picked.length > IMAGE_LIMITS.MAX_FILES_PER_BATCH) {
    $('#canva-file-status').textContent = `Đã chọn ${picked.length} ảnh — vượt giới hạn tối đa ${IMAGE_LIMITS.MAX_FILES_PER_BATCH} ảnh/lô.`;
    return;
  }
  clearUploadThumbs();
  state.fileHashes.clear();
  state.resolvedConflictWinners = {};
  state.rowUploadRuntime.clear();
  const files = picked.map((f) => ({
    name: f.name,
    size: f.size,
    getBytes: async () => new Uint8Array(await f.arrayBuffer()),
  }));
  state.uploadSource = { kind: 'files', name: `${picked.length} tệp ảnh`, files };
  $('#canva-file-status').textContent = `🖼 Đã chọn ${picked.length} tệp ảnh (chỉ xem trước tại máy, chưa tự tải lên Cloudinary).`;
  rebuildPreparationPlan();
}

function loadThumbnailInto(item, box) {
  if (!item.file) {
    const remoteUrl = item.uploadedUrl || item.currentUrl;
    if (isValidImageUrl(remoteUrl)) {
      const img = document.createElement('img');
      img.src = remoteUrl;
      img.alt = item.english || 'ảnh Cloudinary';
      img.loading = 'lazy';
      box.append(img);
    } else {
      box.textContent = '—';
    }
    return;
  }
  const cacheKey = `${item.sourceFileName}::${item.file.size}`;
  const cached = state.uploadThumbUrls.get(cacheKey);
  if (cached) {
    const img = document.createElement('img');
    img.src = cached;
    img.alt = item.english || item.sourceFileName;
    box.append(img);
    return;
  }
  item.file.getBytes().then((bytes) => {
    if (!state.uploadSource) return;
    const ext = (item.ext || 'png').toLowerCase();
    const mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' }[ext] || 'image/png';
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    state.uploadThumbUrls.set(cacheKey, url);
    const img = document.createElement('img');
    img.src = url;
    img.alt = item.english || item.sourceFileName;
    box.replaceChildren(img);
  }).catch(() => {
    box.textContent = '⚠️';
  });
}

function prepStatusBadge(item) {
  const span = document.createElement('span');
  const map = {
    ready: ['👁 Xem trước · Sẵn sàng tải Cloudinary', 'status-pill ok'],
    'ready-replace': ['👁 Xem trước · Sẵn sàng thay ảnh (áp dụng ngay)', 'status-pill ok'],
    'identical-skip': ['☁️ Ảnh giống hệt trên Cloudinary (bỏ qua tải lại)', 'status-pill'],
    'batch-conflict': ['⚠️ Cần chọn ảnh (trùng trong lượt)', 'status-pill warn'],
    'batch-conflict-skipped': ['⏭ Bỏ qua (đã chọn ảnh khác)', 'status-pill'],
    'existing-keep': ['🔒 Giữ ảnh cũ trên Cloudinary', 'status-pill'],
    'choose-meaning': ['🟡 Mơ hồ (thiếu nghĩa)', 'status-pill warn'],
    'missing-id': ['⚠️ Thiếu ID_Anh (chưa ghép ảnh)', 'status-pill warn'],
    'missing-image': ['⚠️ Thiếu ảnh ZIP', 'status-pill warn'],
    'duplicate-id': ['❌ Trùng ID_Anh', 'status-pill err'],
    'invalid-row': ['❌ Thiếu English', 'status-pill err'],
    'invalid-name': ['❌ Tên ảnh không hợp lệ', 'status-pill err'],
    uploading: ['⏳ Đang tải lên Cloudinary…', 'status-pill warn'],
    uploaded: [item.deduplicated ? '☁️ Đã tải Cloudinary (khớp nhật ký)' : '☁️ Đã tải Cloudinary & áp dụng ngay', 'status-pill ok'],
    'meta-save-error': ['⚠️ Đã tải, lỗi lưu danh mục', 'status-pill err'],
    uncertain: ['⚠️ Chưa chắc chắn (mất phản hồi)', 'status-pill warn'],
    error: ['❌ Lỗi tải lên', 'status-pill err'],
  };
  const [label, cls] = map[item.uploadState] ?? [item.uploadState || item.status, 'status-pill'];
  span.className = cls;
  span.textContent = label;
  return span;
}

function updatePrepRow(rowId, patch) {
  const idx = state.prepRows.findIndex((r) => r.rowId === rowId);
  if (idx < 0) {
    state.prepRows.push({
      rowId: makePrepRowId(),
      stt: String(state.prepRows.length + 1),
      english: '',
      vietnamese: '',
      ipa: '',
      sourceImageId: '',
      rawSourceImageId: '',
      manualFileName: '',
      existingAction: '',
      existingTargetId: '',
      selected: null,
      imageUrl: '',
      ...patch,
    });
  } else {
    state.prepRows[idx] = { ...state.prepRows[idx], ...patch };
  }
  state.prepRows = renumberPreparationRows(state.prepRows, makePrepRowId);
  save();
}

function renderUploadControls() {
  const items = state.prepPlan?.items ?? [];
  const selectedApproved = items.filter((i) => i.selected && i.canApprove && i.uploadState !== 'uploaded' && i.status !== 'existing-keep');
  const failedItems = items.filter((i) => i.uploadState === 'error' && i.canApprove);
  const withUrl = items.filter((i) => isValidImageUrl(i.uploadedUrl || i.currentUrl));
  const pendingMetaCount = state.pendingMetadataSaves.size;

  const uploadBtn = $('#upload-selected-images');
  const sendOutputBtn = $('#send-prep-to-output');
  const zipBtn = $('#download-renamed-zip');
  const pauseBtn = $('#pause-upload');
  const retryBtn = $('#retry-failed-uploads');
  const recoverBtn = $('#recover-metadata-save');
  const copyBtn = $('#copy-preview-urls');

  uploadBtn.disabled = state.uploading || state.testingConnection || !selectedApproved.length;
  uploadBtn.textContent = selectedApproved.length
    ? `☁️ Tải ${selectedApproved.length} ảnh đã duyệt`
    : '☁️ Tải các ảnh đã duyệt';

  if (sendOutputBtn) {
    const validWordCount = state.prepRows.filter((r) => text(r.english)).length;
    sendOutputBtn.disabled = state.uploading || !validWordCount;
  }

  zipBtn.disabled = state.uploading || !selectedApproved.length;
  zipBtn.textContent = selectedApproved.length
    ? `📦 Tải ZIP ảnh đã đổi tên (${selectedApproved.length})`
    : '📦 Tải ZIP ảnh đã đổi tên';

  pauseBtn.hidden = !state.uploading;
  pauseBtn.disabled = state.pauseRequested;
  pauseBtn.textContent = state.pauseRequested ? '⏳ Đang dừng an toàn…' : '⏹ Dừng hàng đợi';

  retryBtn.disabled = state.uploading || state.testingConnection || !failedItems.length;
  retryBtn.textContent = failedItems.length ? `🔁 Thử lại ${failedItems.length} ảnh lỗi` : '🔁 Thử lại ảnh lỗi';

  recoverBtn.hidden = !pendingMetaCount;
  recoverBtn.disabled = state.uploading;
  recoverBtn.textContent = `💾 Lưu lại ${pendingMetaCount} metadata chưa lưu`;

  copyBtn.disabled = !withUrl.length;
}

function renderBatchConflictBox(conflictGroups) {
  const box = $('#batch-conflict-box');
  if (!box) return;
  box.replaceChildren();
  if (!conflictGroups?.length) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const title = document.createElement('strong');
  title.textContent = `⚠️ Cần chọn ảnh (${conflictGroups.length} mục từ có nhiều file khác nhau trong cùng lượt — các từ rõ ràng khác vẫn tải bình thường):`;
  box.append(title);

  const table = document.createElement('table');
  table.className = 'conflict-table';
  const thead = document.createElement('thead');
  const htr = document.createElement('tr');
  ['Mục từ (English · Vietnamese)', 'Chọn 1 ảnh để tải lên'].forEach((label) => {
    const th = document.createElement('th');
    th.textContent = label;
    htr.append(th);
  });
  thead.append(htr);
  table.append(thead);

  const tbody = document.createElement('tbody');
  conflictGroups.forEach((group) => {
    const tr = document.createElement('tr');
    const wordTd = document.createElement('td');
    wordTd.textContent = `${group.english}${group.vietnamese ? ` — ${group.vietnamese}` : ''}`;

    const optTd = document.createElement('td');
    const optRow = document.createElement('div');
    optRow.className = 'conflict-option-row';

    group.candidates.forEach((cand) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `conflict-option-btn${group.chosenRowId === cand.rowId ? ' selected' : ''}`;
      const thumb = document.createElement('span');
      loadThumbnailInto(cand, thumb);
      const txt = document.createElement('span');
      txt.textContent = `${cand.sourceFileName} (STT ${cand.stt}${cand.file?.size ? ` · ${formatBytes(cand.file.size)}` : ''})`;
      btn.append(thumb, txt);
      btn.onclick = () => {
        state.resolvedConflictWinners = {
          ...state.resolvedConflictWinners,
          [group.canonicalKey]: cand.rowId,
        };
        rebuildPreparationPlan();
      };
      optRow.append(btn);
    });
    optTd.append(optRow);
    tr.append(wordTd, optTd);
    tbody.append(tr);
  });
  table.append(tbody);
  box.append(table);
}

function renderPreparationTable() {
  const summaryBox = $('#zip-summary');
  const warningBox = $('#upload-warnings');
  const body = $('#upload-preview-table');
  const badge = $('#upload-source-badge');
  const selectAll = $('#upload-select-all');
  const draftCount = $('#draft-count');

  body.replaceChildren();
  warningBox.replaceChildren();
  warningBox.hidden = true;

  const validPrepCount = state.prepRows.filter((r) => text(r.english)).length;
  draftCount.textContent = `${validPrepCount} dòng hợp lệ`;

  const plan = state.prepPlan;
  const items = plan?.items ?? [];
  const s = plan?.summary ?? { totalRows: 0, readyToUpload: 0, readyNew: 0, readyReplace: 0, identicalSkipped: 0, batchConflicts: 0, existingKept: 0, needsChoice: 0, missingImages: 0, missingIds: 0, duplicateIds: 0, extraFiles: 0, collisions: 0 };

  renderBatchConflictBox(plan?.conflictGroups ?? []);

  badge.textContent = state.uploadSource
    ? `${state.prepRows.length} từ · ${state.uploadSource.name}`
    : `${state.prepRows.length} dòng chuẩn bị (chưa thả ZIP)`;

  if (!state.prepRows.length) {
    summaryBox.textContent = 'Bước A: Chọn Excel hoặc dán bảng từ (STT · English · Vietnamese · ID_Anh). Bước B: Thả ZIP Canva để ghép và xem trước tên ảnh mới (ví dụ 20.png → apple.png).';
  } else if (!state.uploadSource) {
    summaryBox.textContent = `Đã giữ ${state.prepRows.length} dòng chuẩn bị trong trình duyệt. Do trình duyệt không giữ tệp ZIP trong bộ nhớ sau khi tải lại trang, hãy thả ZIP Canva ở Bước B để xem trước ảnh, tải ZIP đã đổi tên hoặc tải lên Cloudinary.`;
  } else {
    summaryBox.textContent = `Tổng ${s.totalRows} dòng · Mới: ${s.readyNew} · Thay ảnh ngay: ${s.readyReplace} · Bỏ qua trùng nội dung: ${s.identicalSkipped} · Cần chọn ảnh: ${s.batchConflicts} · Mơ hồ nghĩa: ${s.needsChoice} · Thiếu ảnh: ${s.missingImages} · Thiếu ID_Anh: ${s.missingIds} · Trùng ID_Anh: ${s.duplicateIds} · Ảnh thừa trong ZIP: ${s.extraFiles}.`;
  }

  if (plan?.warnings?.length) {
    warningBox.hidden = false;
    const title = document.createElement('strong');
    title.textContent = '⚠️ Cần kiểm tra (hệ thống không tự đoán khi thiếu/trùng):';
    const ul = document.createElement('ul');
    plan.warnings.forEach((msg) => {
      const li = document.createElement('li');
      li.textContent = msg;
      ul.append(li);
    });
    warningBox.append(title, ul);
  }

  const eligibleForSelectAll = items.filter((i) => i.canApprove && i.status !== 'existing-keep' && i.uploadState !== 'uploaded' && i.uploadState !== 'identical-skip');
  const selectedCount = eligibleForSelectAll.filter((i) => i.selected).length;
  selectAll.disabled = !eligibleForSelectAll.length || state.uploading;
  selectAll.checked = eligibleForSelectAll.length > 0 && selectedCount === eligibleForSelectAll.length;
  selectAll.indeterminate = selectedCount > 0 && selectedCount < eligibleForSelectAll.length;

  const displayItems = items.length ? items : getDisplayPrepRows().map((r) => ({
    rowId: r.rowId,
    stt: r.stt,
    english: r.english,
    vietnamese: r.vietnamese,
    ipa: r.ipa,
    sourceImageId: r.sourceImageId,
    rawSourceImageId: r.rawSourceImageId,
    file: null,
    sourceFileName: '',
    outputPath: '',
    status: 'invalid-row',
    uploadState: 'invalid-row',
    error: 'Nhập English, Vietnamese và ID_Anh.',
    canApprove: false,
    selected: false,
    isPlaceholder: true,
  }));

  displayItems.forEach((item) => {
    const tr = document.createElement('tr');

    // 1. Checkbox
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = Boolean(item.selected && item.canApprove && item.status !== 'existing-keep');
    chk.disabled = !item.canApprove || item.status === 'existing-keep' || item.uploadState === 'uploaded' || state.uploading;
    chk.onchange = () => {
      updatePrepRow(item.rowId, { selected: chk.checked });
      rebuildPreparationPlan();
    };
    tr.append(cell(chk));

    // 2. Display-only STT (never a matching key)
    tr.append(cell(item.stt));

    // 3. Thumbnail preview + unmistakable source label (preview vs uploaded Cloudinary)
    const thumbWrap = document.createElement('div');
    const thumb = document.createElement('span');
    thumb.className = 'local-image';
    loadThumbnailInto(item, thumb);
    thumbWrap.append(thumb);
    const srcTag = document.createElement('span');
    srcTag.className = 'image-source-note';
    if (item.uploadState === 'uploaded' || item.uploadState === 'identical-skip') {
      srcTag.textContent = '☁️ Đã tải Cloudinary';
    } else if (item.file) {
      srcTag.textContent = '👁 Xem trước tại máy';
    } else if (isValidImageUrl(item.currentUrl)) {
      srcTag.textContent = '☁️ Ảnh hiện hành';
    } else {
      srcTag.textContent = '— Chưa có ảnh';
    }
    thumbWrap.append(srcTag);
    tr.append(cell(thumbWrap));

    // 4. Editable English
    const engInput = document.createElement('input');
    engInput.value = item.english || '';
    engInput.placeholder = 'apple';
    engInput.disabled = state.uploading;
    engInput.onchange = () => {
      updatePrepRow(item.rowId, { english: text(engInput.value) });
      rebuildPreparationPlan();
    };
    tr.append(cell(engInput));

    // 5. Editable Vietnamese
    const vietInput = document.createElement('input');
    vietInput.value = item.vietnamese || '';
    vietInput.placeholder = 'quả táo';
    vietInput.disabled = state.uploading;
    vietInput.onchange = () => {
      updatePrepRow(item.rowId, { vietnamese: text(vietInput.value) });
      rebuildPreparationPlan();
    };
    tr.append(cell(vietInput));

    // 6. Editable ID_Anh (temporary source reference: accepts 20 or 20.png)
    const idInput = document.createElement('input');
    idInput.value = item.rawSourceImageId || item.sourceImageId || '';
    idInput.placeholder = '20';
    idInput.disabled = state.uploading;
    idInput.onchange = () => {
      const raw = text(idInput.value);
      updatePrepRow(item.rowId, {
        rawSourceImageId: raw,
        sourceImageId: normalizeSourceImageId(raw),
        manualFileName: '',
      });
      rebuildPreparationPlan();
    };
    tr.append(cell(idInput));

    // 7. Output filename + source filename + inline file-pairing selector (editable for ANY row!)
    const outCell = document.createElement('div');
    if (item.outputPath) {
      const code = document.createElement('span');
      code.className = 'output-name-code';
      code.textContent = item.outputPath;
      outCell.append(code);
    } else {
      outCell.textContent = '—';
    }
    if (item.sourceFileName) {
      const meta = document.createElement('span');
      meta.className = 'file-meta';
      meta.textContent = `← ${item.sourceFileName}${item.file?.size ? ` (${formatBytes(item.file.size)})` : ''}`;
      outCell.append(meta);
    }
    if (item.hasCollision && item.collisionReason) {
      const colNote = document.createElement('span');
      colNote.className = 'file-meta';
      colNote.textContent = item.collisionReason;
      outCell.append(colNote);
    }
    if (item.reservedAdjusted) {
      const resNote = document.createElement('span');
      resNote.className = 'file-meta';
      resNote.textContent = '(Đã thêm tiền tố word- để tránh tên tệp hệ thống bị chặn)';
      outCell.append(resNote);
    }
    if (!item.isPlaceholder && state.uploadSource?.files?.length && !state.uploading && item.uploadState !== 'uploaded') {
      const extraFileNames = new Set((plan?.extraFiles ?? []).map((f) => f.name));
      const picker = document.createElement('select');
      picker.className = 'manual-word-select';
      picker.ariaLabel = `Chọn hoặc sửa ảnh ghép cho ${item.english || 'dòng'}`;
      picker.append(new Option(item.sourceFileName ? '— Bỏ ghép ảnh —' : '— Chọn ảnh ghép thủ công —', '__CLEAR__'));
      const sourceChoices = (item.status === 'duplicate-id' && item.duplicateChoices?.length)
        ? item.duplicateChoices
        : state.uploadSource.files;
      sourceChoices.forEach((f) => {
        const suffix = extraFileNames.has(f.name) ? ' (chưa ghép)' : '';
        picker.append(new Option(`${f.name}${suffix}`, f.name));
      });
      picker.value = item.sourceFileName || '__CLEAR__';
      picker.onchange = () => {
        if (picker.value === '__CLEAR__') {
          updatePrepRow(item.rowId, { manualFileName: '', sourceImageId: '', rawSourceImageId: '', selected: false });
        } else {
          updatePrepRow(item.rowId, { manualFileName: picker.value, selected: true });
        }
        state.rowUploadRuntime.delete(item.rowId);
        rebuildPreparationPlan();
      };
      outCell.append(picker);
    }
    tr.append(cell(outCell));

    // 8. Status, inline keep/replace or different-meaning choice, URL & errors (plain text only)
    const statusCell = document.createElement('div');
    statusCell.append(prepStatusBadge(item));

    // Existing same word + meaning with valid URL: fast replacement is default (no popup),
    // optional quick toggle to keep old image if user wants to skip this specific row
    if (item.existingHasValidUrl && !state.uploading && item.uploadState !== 'uploaded' && item.uploadState !== 'identical-skip' && item.status !== 'batch-conflict') {
      const note = document.createElement('span');
      note.className = 'file-meta';
      note.textContent = item.existingAction === 'keep'
        ? 'Đang bỏ qua (giữ ảnh hiện hành).'
        : 'Sẽ áp dụng ảnh mới ngay khi tải; ảnh cũ tự vào lịch sử.';
      statusCell.append(note);
    }

    // Same English with different Vietnamese meaning(s): explicit choice (never invent "bat 1")
    if (item.hasOtherMeaningConflict && !state.uploading && item.uploadState !== 'uploaded') {
      const select = document.createElement('select');
      select.className = 'manual-word-select';
      select.append(new Option('— Chọn cách xử lý nghĩa trùng —', ''));
      select.append(new Option(`➕ Tạo mục riêng (${item.vietnamese || 'nghĩa mới'})`, 'separate'));
      item.otherMeaningEntries.forEach((entry) => {
        select.append(new Option(`🔄 Thay ảnh mục cũ: "${entry.english} — ${entry.vietnamese || '(trống)'}"`, `replace:${entry.id}`));
      });
      select.value = item.existingAction === 'separate'
        ? 'separate'
        : (item.existingAction === 'replace' && item.existingTargetId ? `replace:${item.existingTargetId}` : '');
      select.onchange = () => {
        const val = select.value;
        if (val === 'separate') {
          updatePrepRow(item.rowId, { existingAction: 'separate', existingTargetId: '', selected: true });
        } else if (val.startsWith('replace:')) {
          updatePrepRow(item.rowId, { existingAction: 'replace', existingTargetId: val.slice('replace:'.length), selected: true });
        } else {
          updatePrepRow(item.rowId, { existingAction: '', existingTargetId: '', selected: false });
        }
        rebuildPreparationPlan();
      };
      statusCell.append(select);
    }

    const displayUrl = item.uploadedUrl || item.currentUrl;
    if (isValidImageUrl(displayUrl)) {
      const linkWrap = document.createElement('div');
      const link = document.createElement('a');
      link.href = displayUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'url-link';
      link.textContent = displayUrl;
      linkWrap.append(link);
      if (item.uploadedPublicId) {
        const pub = document.createElement('span');
        pub.className = 'file-meta';
        pub.textContent = `public_id: ${item.uploadedPublicId}`;
        linkWrap.append(pub);
      }
      statusCell.append(linkWrap);
    }

    if (item.namingWarning) {
      const nw = document.createElement('span');
      nw.className = 'row-error';
      nw.textContent = `⚠️ ${item.namingWarning}`;
      statusCell.append(nw);
    }
    if (item.error) {
      const errSpan = document.createElement('span');
      errSpan.className = 'row-error';
      errSpan.textContent = item.error;
      statusCell.append(errSpan);
    }
    tr.append(cell(statusCell));

    // 9. Delete row button
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'danger';
    rm.textContent = '🗑️';
    rm.disabled = state.uploading || Boolean(item.isPlaceholder);
    rm.onclick = () => {
      state.prepRows = renumberPreparationRows(state.prepRows.filter((r) => r.rowId !== item.rowId), makePrepRowId);
      state.rowUploadRuntime.delete(item.rowId);
      state.pendingMetadataSaves.delete(item.rowId);
      save();
      rebuildPreparationPlan();
    };
    tr.append(cell(rm));

    body.append(tr);
  });

  renderUploadControls();
}

function upsertLibraryRecordForUpload(item, remoteRecord) {
  const targetId = item.existingAction === 'replace' && item.existingTargetId
    ? item.existingTargetId
    : (item.existingMatch && item.existingAction !== 'separate' ? item.existingMatch.id : '');

  const applied = applyFastImageReplacement(state.library, {
    targetId,
    english: item.english,
    vietnamese: item.vietnamese,
    ipa: item.ipa || '',
    imageId: item.sourceImageId || '',
    remoteResult: remoteRecord,
    replacedBy: state.cloud?.user?.uid || 'local',
    makeId: () => item.targetRecordId || makeWordId(),
  });
  return {
    nextLibrary: applied.library,
    finalRecordId: applied.record.id,
    record: applied.record,
    action: applied.action,
    archivedEntry: applied.archivedEntry,
  };
}

async function executeUploadBatch(itemsToUpload, { isRetry = false } = {}) {
  if (state.uploading || state.testingConnection || !itemsToUpload.length) return;
  if (!saveCloudinarySettingsFromInputs()) return;
  if (!state.hosting.cloudName || !state.hosting.uploadPreset) {
    $('#upload-action-status').textContent = 'Vui lòng nhập đầy đủ Cloud Name và Upload Preset (Unsigned) ở khung Cấu hình Cloudinary bên dưới.';
    return;
  }

  state.uploading = true;
  state.pauseRequested = false;
  state.uploadAbortController = new AbortController();

  const queueItems = itemsToUpload.map((item) => {
    const isReplace = item.existingAction === 'replace' && Boolean(item.existingTargetId || item.existingMatch?.id);
    const stableId = isReplace
      ? (item.existingTargetId || item.existingMatch.id)
      : (item.existingMatch && item.existingAction !== 'separate' ? item.existingMatch.id : (item.targetRecordId || makeWordId()));
    return {
      ...item,
      isReplace,
      recordId: stableId,
      targetRecordId: stableId,
      fileName: item.sourceFileName,
    };
  });

  const progressWrap = $('#upload-progress-wrap');
  const progressText = $('#upload-progress-text');
  const progressBytes = $('#upload-progress-bytes');
  const progressBar = $('#upload-progress-bar');
  progressWrap.hidden = false;
  progressBar.style.width = '0%';
  progressText.textContent = `0/${queueItems.length} · Mới: 0 · Thay: 0 · Bỏ qua: 0 · Lỗi: 0`;
  progressBytes.textContent = '0 B';
  $('#upload-action-status').textContent = `Đang tải ${queueItems.length} ảnh đã duyệt lên Cloudinary (${state.hosting.cloudName})…`;
  renderCloudinaryState();
  renderPreparationTable();

  let uploadedTotalBytes = 0;
  let addedCount = 0;
  let replacedCount = 0;
  let skippedIdenticalCount = 0;
  const batchRecordIds = [];

  const summary = await runSafeUploadBatch({
    items: queueItems,
    cloudName: state.hosting.cloudName,
    uploadPreset: state.hosting.uploadPreset,
    concurrency: CLOUDINARY_DEFAULTS.concurrency,
    maxConcurrency: CLOUDINARY_DEFAULTS.maxConcurrency,
    shouldStop: () => state.pauseRequested,
    prepareItem: async (item) => {
      const rawBytes = await item.file.getBytes();
      const prepared = await prepareImageForUpload(rawBytes, item.sourceFileName, {
        limits: IMAGE_LIMITS,
        compressWebp: false,
      });
      // Cache computed SHA-256 hash per filename for fast identical-skip UI visibility
      state.fileHashes.set(item.sourceFileName, prepared.contentHash);
      const decoded = await cloudCtrl.verifyDecodableImageBytes(prepared.bytes, prepared.mimeType);
      if (!decoded.ok) {
        throw new Error(decoded.error);
      }
      return prepared;
    },
    uploadItem: async (item, prepared) => {
      // Exact SHA-256 identical-content skip against current active record (NEVER guesses by filename/size)
      const currentRec = state.library.find((r) => r.id === item.recordId) || item.existingMatch || null;
      if (shouldSkipIdenticalUpload(currentRec, prepared.contentHash)) {
        return {
          provider: currentRec.imageMeta?.provider || 'cloudinary',
          cloudName: state.hosting.cloudName,
          uploadPreset: state.hosting.uploadPreset,
          publicUrl: currentRec.imageUrl,
          secureUrl: currentRec.imageUrl,
          assetId: currentRec.imageMeta?.assetId || '',
          publicId: currentRec.imageMeta?.publicId || currentRec.imageMeta?.objectKey || '',
          objectKey: currentRec.imageMeta?.objectKey || currentRec.imageMeta?.publicId || '',
          vocabFilename: currentRec.imageMeta?.vocabFilename || item.outputPath,
          bytes: currentRec.imageMeta?.bytes || prepared.bytes.length,
          format: currentRec.imageMeta?.format || prepared.ext,
          mimeType: prepared.mimeType,
          originalName: item.sourceFileName,
          sourceImageId: item.sourceImageId,
          contentHash: prepared.contentHash,
          uploadedAt: currentRec.imageMeta?.uploadedAt || currentRec.updatedAt || new Date().toISOString(),
          deduplicated: true,
          skippedIdentical: true,
        };
      }

      // Non-destructive Cloudinary public_id when replacing so old asset & old Wayground quiz URL stay alive
      const uploadPublicId = item.isReplace
        ? buildReplacementPublicId(item.baseSlug, prepared.contentHash)
        : item.desiredPublicId;

      const uploaded = await uploadImageToCloudinary({
        cloudName: state.hosting.cloudName,
        uploadPreset: state.hosting.uploadPreset,
        bytes: prepared.bytes,
        english: item.english,
        desiredPublicId: uploadPublicId,
        originalName: item.sourceFileName,
        sourceImageId: item.sourceImageId,
        contentHash: prepared.contentHash,
        maxFileBytes: CLOUDINARY_DEFAULTS.maxFileBytes,
        timeoutMs: CLOUDINARY_DEFAULTS.timeoutMs,
        signal: state.uploadAbortController.signal,
      });

      // Verify returned URL actually loads as an image (not just string syntax)
      const health = await checkImageUrlHealth(uploaded.publicUrl);
      if (health.status === 'broken') {
        throw new Error(`Cloudinary trả về URL nhưng trình duyệt không tải được ảnh (${health.detail}). Giữ ảnh hiện hành cũ.`);
      }
      state.urlHealth.set(uploaded.publicUrl, health);
      return uploaded;
    },
    hasRecord: () => true,
    getJournal: () => state.uploadJournal,
    setJournal: (nextJournal) => {
      state.uploadJournal = nextJournal;
      save();
    },
    onRecordSuccess: async (item, remoteRecord, prepared) => {
      if (remoteRecord.skippedIdentical) {
        skippedIdenticalCount += 1;
        state.rowUploadRuntime.set(item.rowId, {
          state: 'identical-skip',
          error: '',
          uploadedUrl: remoteRecord.publicUrl,
          uploadedPublicId: remoteRecord.publicId,
          deduplicated: true,
        });
        return;
      }

      const { nextLibrary, finalRecordId, record, action, archivedEntry } = upsertLibraryRecordForUpload(item, remoteRecord);
      const prevLibrary = state.library;
      const prevLatest = state.latestImportIds;
      try {
        state.library = nextLibrary;
        if (!batchRecordIds.includes(finalRecordId)) {
          batchRecordIds.push(finalRecordId);
        }
        state.latestImportIds = isRetry
          ? [...new Set([...state.latestImportIds, ...batchRecordIds])]
          : [...batchRecordIds];
        save();
        if (state.cloud?.authorized) {
          await cloudCtrl.syncRecordToSharedCatalog(record, archivedEntry);
        }
      } catch (storageErr) {
        state.library = prevLibrary;
        state.latestImportIds = prevLatest;
        throw storageErr;
      }

      if (action === 'replaced') replacedCount += 1;
      else addedCount += 1;

      uploadedTotalBytes += Number(remoteRecord.bytes || 0);
      state.pendingMetadataSaves.delete(item.rowId);
      rematch();

      try {
        const localBlob = new Blob([prepared.bytes], { type: prepared.mimeType });
        await saveImages([{
          recordId: finalRecordId,
          imageId: item.sourceImageId || '',
          name: remoteRecord.vocabFilename || item.outputPath,
          blob: localBlob,
          updatedAt: new Date().toISOString(),
        }]);
        const oldLocal = state.imageUrls.get(finalRecordId);
        if (oldLocal) URL.revokeObjectURL(oldLocal);
        state.imageUrls.delete(finalRecordId);
      } catch {
        // Non-fatal if IndexedDB is unavailable
      }
    },
    onMetadataSaveError: (item, remoteResult, prepared) => {
      state.pendingMetadataSaves.set(item.rowId, {
        item,
        remoteResult,
        prepared,
      });
    },
    onItemState: (item, update) => {
      const prev = state.rowUploadRuntime.get(item.rowId) ?? {};
      const nextState = update.result?.skippedIdentical ? 'identical-skip' : update.state;
      state.rowUploadRuntime.set(item.rowId, {
        ...prev,
        state: nextState,
        error: nextState === 'uploaded' || nextState === 'identical-skip' ? '' : (update.error || ''),
        namingWarning: nextState === 'uploaded' ? (update.result?.namingWarning || '') : (prev.namingWarning || ''),
        uploadedUrl: update.result?.publicUrl || update.pendingResult?.publicUrl || prev.uploadedUrl || '',
        uploadedPublicId: update.result?.publicId || update.pendingResult?.publicId || prev.uploadedPublicId || '',
        deduplicated: Boolean(update.deduplicated),
        pendingResult: update.pendingResult || null,
      });
      rebuildPreparationPlan();
    },
    onProgress: (stats) => {
      const pct = stats.total ? Math.round((stats.completed / stats.total) * 100) : 0;
      progressBar.style.width = `${pct}%`;
      const parts = [
        `${stats.completed}/${stats.total}`,
        `Mới: ${addedCount}`,
        `Thay: ${replacedCount}`,
        `Bỏ qua: ${skippedIdenticalCount}`,
        `Lỗi: ${stats.failed}`,
      ];
      if (stats.metaSaveFailed) parts.push(`Lỗi lưu danh mục: ${stats.metaSaveFailed}`);
      if (stats.uncertain) parts.push(`Chưa chắc chắn: ${stats.uncertain}`);
      progressText.textContent = parts.join(' · ');
      progressBytes.textContent = formatBytes(uploadedTotalBytes);
    },
  });

  state.uploading = false;
  state.pauseRequested = false;
  state.uploadAbortController = null;
  await renderLibrary();
  renderCloudinaryState();
  rebuildPreparationPlan();

  const parts = [`Hoàn tất — Mới: ${addedCount} · Thay: ${replacedCount} · Bỏ qua: ${skippedIdenticalCount} · Lỗi: ${summary.failed}`];
  if (summary.failed) parts.push('bấm "🔁 Thử lại ảnh lỗi" để thử lại riêng các ảnh lỗi');
  if (summary.metaSaveFailed) parts.push(`${summary.metaSaveFailed} ảnh đã lên Cloudinary nhưng chưa lưu danh mục — bấm "💾 Lưu lại metadata chưa lưu" (không tải lại ảnh)`);
  if (summary.uncertain) parts.push(`${summary.uncertain} ảnh chưa chắc chắn do mất phản hồi`);
  if (summary.skipped) parts.push(`${summary.skipped} ảnh đã dừng chờ`);
  if (summary.stopReason) parts.push(`Lý do dừng: ${summary.stopReason}`);
  $('#upload-action-status').textContent = `${parts.join(' · ')}.`;
}

async function recoverPendingMetadataSaves() {
  if (!state.pendingMetadataSaves.size || state.uploading) return;
  let recovered = 0;
  let stillFailed = 0;

  for (const [rowId, entry] of [...state.pendingMetadataSaves.entries()]) {
    try {
      const { nextLibrary, finalRecordId, record, archivedEntry } = upsertLibraryRecordForUpload(entry.item, entry.remoteResult);
      const prevLibrary = state.library;
      state.library = nextLibrary;
      if (!state.latestImportIds.includes(finalRecordId)) {
        state.latestImportIds = [...state.latestImportIds, finalRecordId];
      }
      state.uploadJournal = recordJournalSuccess(state.uploadJournal, {
        recordId: finalRecordId,
        contentHash: entry.prepared?.contentHash || entry.remoteResult.contentHash,
        cloudName: state.hosting.cloudName,
        uploadPreset: state.hosting.uploadPreset,
        result: entry.remoteResult,
      });
      save();
      if (state.cloud?.authorized) {
        try {
          await cloudCtrl.syncRecordToSharedCatalog(record, archivedEntry);
        } catch (cloudErr) {
          state.library = prevLibrary;
          throw cloudErr;
        }
      }
      state.pendingMetadataSaves.delete(rowId);
      state.rowUploadRuntime.set(rowId, {
        state: 'uploaded',
        error: '',
        namingWarning: entry.remoteResult.namingWarning || '',
        uploadedUrl: entry.remoteResult.publicUrl,
        uploadedPublicId: entry.remoteResult.publicId,
        deduplicated: false,
      });
      recovered += 1;
    } catch (err) {
      stillFailed += 1;
      state.rowUploadRuntime.set(rowId, {
        state: 'meta-save-error',
        error: `Vẫn chưa lưu được vào danh mục: ${err?.message || 'lỗi lưu trữ'}. Không tải lại ảnh lên Cloudinary.`,
        uploadedUrl: entry.remoteResult.publicUrl,
        uploadedPublicId: entry.remoteResult.publicId,
        pendingResult: entry.remoteResult,
      });
    }
  }

  rematch();
  await renderLibrary();
  rebuildPreparationPlan();
  $('#upload-action-status').textContent = stillFailed
    ? `Đã khôi phục lưu ${recovered} mục; còn ${stillFailed} mục chưa lưu được danh mục (không tải lại ảnh lên Cloudinary).`
    : `✅ Đã khôi phục lưu ${recovered} mục vào danh mục mà không cần tải lại ảnh lên Cloudinary.`;
}

async function downloadRenamedZip() {
  if (!state.prepPlan || state.uploading) return;
  try {
    $('#upload-action-status').textContent = '⏳ Đang kiểm tra định dạng thật và đóng gói ZIP ảnh đã đổi tên…';
    const result = await buildApprovedRenamedZip(state.prepPlan.items, window.JSZip, {
      warnings: state.prepPlan.warnings,
    });
    download('waywall-renamed-images.zip', result.zipBytes, 'application/zip');
    $('#upload-action-status').textContent = `✅ Đã tải ZIP ảnh đã đổi tên (${result.included.length} ảnh kèm manifest.json & manifest.csv; loại trừ ${result.excluded.length} dòng chưa duyệt).`;
  } catch (err) {
    $('#upload-action-status').textContent = `❌ ${err.message}`;
  }
}

async function saveLocalImages() {
  const items = state.prepPlan?.items ?? [];
  const matched = items.filter((i) => i.file && i.existingMatch?.id);
  if (!matched.length) {
    $('#upload-action-status').textContent = 'Chưa có ảnh khớp với từ đã lưu trong kho. Bấm "💾 Lưu từ vào kho (chưa tải ảnh)" trước nếu chỉ muốn lưu ảnh xem trước tại máy.';
    return;
  }
  const assets = [];
  for (const item of matched) {
    try {
      const bytes = await item.file.getBytes();
      const mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' }[item.ext];
      if (!mime) continue;
      assets.push({
        recordId: item.existingMatch.id,
        imageId: item.sourceImageId || '',
        name: item.outputPath || item.sourceFileName,
        blob: new Blob([bytes], { type: mime }),
        updatedAt: new Date().toISOString(),
      });
    } catch {
      // skip unreadable file
    }
  }
  await saveImages(assets);
  assets.forEach((a) => {
    const prev = state.imageUrls.get(a.recordId);
    if (prev) URL.revokeObjectURL(prev);
    state.imageUrls.delete(a.recordId);
  });
  $('#upload-action-status').textContent = `Đã lưu ${assets.length} ảnh xem trước tại máy (chưa tải lên Cloudinary).`;
  renderLibrary();
}

function bindExcelDrop(zone, input, receiver) {
  ['dragenter', 'dragover'].forEach((type) => zone.addEventListener(type, (e) => {
    e.preventDefault();
    zone.classList.add('dragover');
  }));
  ['dragleave', 'drop'].forEach((type) => zone.addEventListener(type, (e) => {
    e.preventDefault();
    zone.classList.remove('dragover');
  }));
  zone.addEventListener('drop', (e) => receiver(e.dataTransfer.files[0]));
  input.addEventListener('change', (e) => {
    receiver(e.target.files[0]);
    e.target.value = '';
  });
}

function bindImageDropZone(zone) {
  ['dragenter', 'dragover'].forEach((type) => zone.addEventListener(type, (e) => {
    e.preventDefault();
    zone.classList.add('dragover');
  }));
  ['dragleave', 'drop'].forEach((type) => zone.addEventListener(type, (e) => {
    e.preventDefault();
    zone.classList.remove('dragover');
  }));
  zone.addEventListener('drop', (e) => {
    const files = [...(e.dataTransfer.files ?? [])];
    if (!files.length) return;
    if (files.length === 1 && /\.zip$/i.test(files[0].name)) {
      receiveImageZip(files[0]);
    } else {
      receiveMultipleImages(files);
    }
  });
}

// --- Wire up events ---
$('#match-paste').onclick = () => {
  const pasted = rowsFromEnglishPaste($('#word-paste').value);
  state.rows = matchWordList(pasted, state.library).map((r, i) => (
    pasted[i]?.vietnamese ? { ...r, requestedVietnamese: pasted[i].vietnamese } : r
  ));
  save();
  renderResults();
  renderMissing();
};

$('#word-excel').onchange = (e) => {
  const f = e.target.files[0];
  if (f) {
    readExcel(f, (d) => {
      const parsed = rowsFromImportedObjects(d).map((r, i) => ({
        sourceIndex: r.stt || i + 1,
        english: r.english,
        ...(r.vietnamese ? { vietnamese: r.vietnamese } : {}),
      }));
      state.rows = matchWordList(parsed, state.library).map((r, i) => (
        parsed[i]?.vietnamese ? { ...r, requestedVietnamese: parsed[i].vietnamese } : r
      ));
      save();
      renderResults();
      renderMissing();
    });
  }
};

$('#add-missing').onclick = () => {
  setTab('output');
  $('#missing-panel').scrollIntoView({ behavior: 'smooth' });
};

async function runOutputImageHealthCheck() {
  state.rows = refreshSessionRowsFromLibrary(state.rows, state.library);
  save();
  if (!state.rows.length) {
    $('#export-status').textContent = 'Chưa có danh sách từ để kiểm tra ảnh.';
    return { missing: 0, broken: 0, unverifiable: 0, ok: 0 };
  }
  $('#export-status').textContent = `⏳ Đang kiểm tra khả năng tải ảnh của ${state.rows.length} dòng…`;
  let missing = 0;
  let broken = 0;
  let unverifiable = 0;
  let ok = 0;

  for (const row of state.rows) {
    const res = await checkImageUrlHealth(row.imageUrl);
    if (isValidImageUrl(row.imageUrl)) {
      state.urlHealth.set(row.imageUrl, res);
    }
    if (res.status === 'missing') missing += 1;
    else if (res.status === 'broken' || res.status === 'invalid') broken += 1;
    else if (res.status === 'unverifiable') unverifiable += 1;
    else ok += 1;
  }

  renderResults();
  renderMissing();

  const parts = [`Kết quả kiểm tra ảnh: hợp lệ ${ok}`];
  if (missing) parts.push(`thiếu ảnh: ${missing}`);
  if (broken) parts.push(`không tải được ảnh: ${broken}`);
  if (unverifiable) parts.push(`chưa kiểm tra được do kết nối/quyền truy cập: ${unverifiable}`);
  $('#export-status').textContent = `${parts.join(' · ')}. (Lưu ý: kiểm tra trình duyệt không đảm bảo 100% Wayground sẽ chấp nhận mọi ảnh.)`;
  return { missing, broken, unverifiable, ok };
}

$('#check-output-images').onclick = () => {
  runOutputImageHealthCheck();
};

$('#output-direction')?.addEventListener('change', (e) => {
  state.outputConfig.direction = e.target.value === 'en-to-vi' ? 'en-to-vi' : 'vi-to-en';
  state.distractorOverrides = {};
  state.editingDistractorSlot = null;
  save();
  renderQuestionPreview();
  renderBlooketImageHelper();
});

$('#output-seconds')?.addEventListener('change', (e) => {
  const sec = Number(e.target.value);
  state.outputConfig.seconds = Number.isFinite(sec) && sec >= 5 && sec <= 300 ? Math.round(sec) : 20;
  e.target.value = String(state.outputConfig.seconds);
  save();
  renderQuestionPreview();
});

document.querySelectorAll('.segmented-btn[data-preview-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.outputConfig.previewMode = btn.dataset.previewMode === 'fitb' ? 'fitb' : 'mc';
    state.editingDistractorSlot = null;
    save();
    renderQuestionPreview();
  });
});

$('#regenerate-distractors')?.addEventListener('click', () => {
  state.distractorSeed += 1;
  state.distractorOverrides = {};
  state.editingDistractorSlot = null;
  renderQuestionPreview();
  $('#export-status').textContent = '🔄 Đã tạo lại bộ phương án nhiễu không đồng nghĩa mới (áp dụng cho cả Wayground Trắc nghiệm và Blooket CSV).';
});

$('#reset-distractor-overrides')?.addEventListener('click', () => {
  state.distractorOverrides = {};
  state.editingDistractorSlot = null;
  renderQuestionPreview();
  $('#export-status').textContent = '↩️ Đã đặt lại các phương án nhiễu về đề xuất tự động.';
});

$('#toggle-blooket-image-helper')?.addEventListener('click', () => {
  state.blooketHelperOpen = !state.blooketHelperOpen;
  renderBlooketImageHelper();
  if (state.blooketHelperOpen) {
    $('#blooket-image-helper-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
});

$('#close-blooket-helper')?.addEventListener('click', () => {
  state.blooketHelperOpen = false;
  renderBlooketImageHelper();
});

$('#reset-blooket-helper-progress')?.addEventListener('click', () => {
  state.blooketCopiedRows.clear();
  state.blooketJustCopiedKey = '';
  renderBlooketImageHelper();
});

$('#export-ready').onclick = async () => {
  try {
    // Always refresh open draft rows from latest active catalog URLs before export
    state.rows = refreshSessionRowsFromLibrary(state.rows, state.library);
    save();
    renderResults();
    renderMissing();

    const readyRows = assertAllRowsReadyForExport(state.rows);
    const health = await runOutputImageHealthCheck();
    if (health.broken > 0) {
      $('#export-status').textContent = `❌ Có ${health.broken} dòng không tải được ảnh (đã liệt kê ở bảng Kết quả và Bổ sung từ thiếu). Hãy bấm "🔄 Thay ảnh" ngay tại dòng đó rồi xuất lại.`;
      return;
    }

    const questions = readyRowsToWaygroundQuestions(readyRows, getOutputBuildOptions());
    window.XLSX.writeFile(makeWaygroundWorkbook(questions, window.XLSX), 'wayground-fitb-vocabulary.xlsx');
    const note = health.unverifiable > 0
      ? ` (Lưu ý: ${health.unverifiable} ảnh chưa kiểm tra được do kết nối/quyền truy cập; hãy kiểm chứng trực tiếp khi nhập vào Wayground.)`
      : ' (Đã làm mới liên kết hiện hành trước khi xuất; hãy kiểm chứng thực tế khi nhập vào Wayground.)';
    $('#export-status').textContent = `✅ Đã xuất Wayground Điền khuyết (${questions.length} câu · Question Text nguyên văn · ${state.outputConfig.seconds}s · có URL ảnh Cloudinary).${note}`;
  } catch (err) {
    $('#export-status').textContent = `❌ ${err.message}`;
  }
};

$('#export-wayground-mc')?.addEventListener('click', async () => {
  try {
    state.rows = refreshSessionRowsFromLibrary(state.rows, state.library);
    save();
    renderResults();
    renderMissing();

    const readyRows = assertAllRowsReadyForExport(state.rows);
    const health = await runOutputImageHealthCheck();
    if (health.broken > 0) {
      $('#export-status').textContent = `❌ Có ${health.broken} dòng không tải được ảnh (đã liệt kê ở bảng Kết quả và Bổ sung từ thiếu). Hãy bấm "🔄 Thay ảnh" ngay tại dòng đó rồi xuất lại.`;
      return;
    }

    const questions = readyRowsToWaygroundMultipleChoiceQuestions(readyRows, getOutputBuildOptions());
    window.XLSX.writeFile(makeWaygroundWorkbook(questions, window.XLSX), 'wayground-mc-vocabulary.xlsx');
    const note = health.unverifiable > 0
      ? ` (Lưu ý: ${health.unverifiable} ảnh chưa kiểm tra được; hãy kiểm chứng khi nhập vào Wayground.)`
      : ' (Option 1 = đáp án đúng, Option 5 trống, Correct Answer = 1, có URL ảnh Cloudinary.)';
    $('#export-status').textContent = `✅ Đã xuất Wayground Trắc nghiệm (${questions.length} câu · ${state.outputConfig.seconds}s · không trùng từ đồng nghĩa).${note}`;
  } catch (err) {
    $('#export-status').textContent = `❌ ${err.message}`;
  }
});

$('#export-blooket').onclick = () => {
  try {
    state.rows = refreshSessionRowsFromLibrary(state.rows, state.library);
    save();
    renderResults();
    renderMissing();

    const questions = readyRowsToBlooketQuestions(state.rows, getOutputBuildOptions());
    const csv = `\uFEFF${toBlooketCsv(questions)}`;
    download('blooket-vocabulary.csv', csv, 'text/csv;charset=utf-8');

    const withImages = state.rows.filter((r) => isValidImageUrl(r.imageUrl)).length;
    if (withImages > 0) {
      state.blooketHelperOpen = true;
      renderBlooketImageHelper();
    }
    $('#export-status').textContent = withImages > 0
      ? `✅ Đã xuất Blooket CSV (${questions.length} câu trắc nghiệm · Answer 1 = đáp án đúng · Correct Answer(s) = 1). Đã mở sẵn "🖼️ Bảng dán ảnh nhanh cho Blooket" (${withImages} ảnh Cloudinary) ngay bên dưới.`
      : `✅ Đã xuất Blooket CSV (${questions.length} câu trắc nghiệm · Answer 1 = đáp án đúng · Correct Answer(s) = 1). Lưu ý: CSV câu hỏi chữ — không kèm ảnh.`;
  } catch (err) {
    $('#export-status').textContent = `❌ ${err.message}`;
  }
};

$('#copy-url-table').onclick = async () => {
  await copyTextToClipboard(rowsToUrlTable(state.rows));
  $('#export-status').textContent = 'Đã sao chép bảng URL.';
};

$('#download-template').onclick = () => {
  window.XLSX.writeFile(makeInputTemplate(window.XLSX), 'Mau_nhap_tu_vung_Waywall.xlsx');
};

$('#add-draft-row').onclick = () => {
  state.prepRows = renumberPreparationRows(
    [...state.prepRows, { rowId: makePrepRowId(), ...blankDraftRow(), sourceImageId: '', rawSourceImageId: '' }],
    makePrepRowId,
  );
  save();
  rebuildPreparationPlan();
};

$('#sort-prep-az').onclick = () => {
  if (!state.prepRows.length || state.uploading) return;
  const dir = state.sortAscending ? 1 : -1;
  state.prepRows = reorderPreparationRows(
    state.prepRows,
    (a, b) => dir * String(a.english ?? '').localeCompare(String(b.english ?? ''), 'en', { sensitivity: 'base' }),
  );
  state.sortAscending = !state.sortAscending;
  save();
  rebuildPreparationPlan();
  $('#library-status').textContent = 'Đã sắp xếp lại thứ tự & đánh lại STT (mỗi từ vẫn giữ đúng ảnh theo ID_Anh).';
};

$('#import-library').onclick = () => {
  const rows = normalizeDraftRows(
    state.prepRows.map((r) => ({
      stt: r.stt,
      english: r.english,
      vietnamese: r.vietnamese,
      imageId: r.sourceImageId,
      ipa: r.ipa,
      imageUrl: r.imageUrl,
    })),
  );
  if (!rows.length) {
    $('#library-status').textContent = 'Bảng chuẩn bị chưa có English hợp lệ.';
    return;
  }
  const m = mergeLibraryRecords(state.library, rows, makeWordId);
  state.library = m.library;
  state.latestImportIds = m.latestImportIds;
  state.libraryView = 'latest';
  save();
  rematch();
  renderLibrary();
  rebuildPreparationPlan();
  $('#library-status').textContent = `Đã lưu ${m.added + m.updated} từ vào kho (${m.added} mới, ${m.updated} cập nhật). Bảng chuẩn bị vẫn giữ nguyên để bạn tiếp tục ghép/tải ảnh nếu cần.`;
};

$('#library-paste').oninput = () => {
  const parsed = parseDraftPaste($('#library-paste').value);
  state.prepRows = renumberPreparationRows(
    parsed.map((r) => ({
      rowId: makePrepRowId(),
      english: r.english,
      vietnamese: r.vietnamese,
      ipa: r.ipa,
      sourceImageId: r.imageId,
      rawSourceImageId: r.imageId,
      imageUrl: r.imageUrl,
    })),
    makePrepRowId,
  );
  state.rowUploadRuntime.clear();
  save();
  rebuildPreparationPlan();
};

$('#canva-zip').onchange = (e) => {
  receiveImageZip(e.target.files[0]);
  e.target.value = '';
};

$('#multi-images').onchange = (e) => {
  receiveMultipleImages(e.target.files);
  e.target.value = '';
};

$('#upload-select-all').onchange = (e) => {
  if (!state.prepPlan || state.uploading) return;
  const checked = e.target.checked;
  state.prepPlan.items.forEach((item) => {
    if (item.canApprove && item.status !== 'existing-keep' && item.uploadState !== 'uploaded') {
      updatePrepRow(item.rowId, { selected: checked });
    }
  });
  rebuildPreparationPlan();
};

$('#save-cloudinary-settings').onclick = () => {
  saveCloudinarySettingsFromInputs();
};

$('#test-cloudinary-upload').onclick = async () => {
  if (state.testingConnection || state.uploading) return;
  if (!saveCloudinarySettingsFromInputs()) return;
  if (!state.hosting.cloudName || !state.hosting.uploadPreset) {
    $('#cloudinary-status').textContent = '❌ Vui lòng nhập cả Cloud Name và Upload Preset trước khi thử tải ảnh.';
    return;
  }
  state.testingConnection = true;
  renderCloudinaryState();
  $('#cloudinary-status').textContent = '⏳ Đang tải thử 1 ảnh PNG nhỏ thật (70 byte, tên waywall-connection-test.png) lên Cloudinary…';
  try {
    const result = await uploadConnectionTestImage({
      cloudName: state.hosting.cloudName,
      uploadPreset: state.hosting.uploadPreset,
    });
    state.lastTestUpload = {
      cloudName: result.cloudName,
      uploadPreset: result.uploadPreset,
      secureUrl: result.secureUrl,
      publicId: result.publicId,
      assetId: result.assetId,
      version: result.version,
      bytes: result.bytes,
      uploadedAt: result.uploadedAt,
      namingMatched: result.namingMatched,
      namingWarning: result.namingWarning,
    };
    save();
    $('#cloudinary-status').textContent = result.namingMatched
      ? `✅ Tải thử thành công! Cloudinary đã lưu tên theo từ vựng (public_id: ${result.publicId}) và trả về URL HTTPS công khai.`
      : `⚠️ Tải thử lên được Cloudinary nhưng public_id bị lưu thành "${result.publicId}" thay vì tên từ vựng. Xem cảnh báo bên dưới để chỉnh preset.`;
  } catch (err) {
    $('#cloudinary-status').textContent = `❌ ${err.message}`;
  } finally {
    state.testingConnection = false;
    renderCloudinaryState();
  }
};

$('#upload-selected-images').onclick = () => {
  if (!state.prepPlan || state.uploading) return;
  const selected = state.prepPlan.items.filter(
    (i) => i.selected && i.canApprove && i.status !== 'existing-keep' && i.uploadState !== 'uploaded' && i.uploadState !== 'identical-skip',
  );
  if (!selected.length) return;
  // Fast replacement rule: clicking upload is the sole explicit user action — no confirmation popup!
  executeUploadBatch(selected);
};

$('#send-prep-to-output')?.addEventListener('click', () => {
  const validRows = normalizeDraftRows(
    state.prepRows.map((r) => ({
      stt: r.stt,
      english: r.english,
      vietnamese: r.vietnamese,
      imageId: r.sourceImageId,
      ipa: r.ipa,
      imageUrl: r.imageUrl,
    })),
  );
  if (!validRows.length) {
    $('#upload-action-status').textContent = 'Chưa có từ tiếng Anh hợp lệ trong bảng chuẩn bị để đưa sang Tạo bài.';
    return;
  }
  const merged = mergeLibraryRecords(state.library, validRows, makeWordId);
  state.library = merged.library;
  state.latestImportIds = merged.latestImportIds;
  const queryRows = validRows.map((r, i) => ({
    sourceIndex: i + 1,
    english: r.english,
    ...(r.vietnamese ? { vietnamese: r.vietnamese } : {}),
  }));
  state.rows = refreshSessionRowsFromLibrary(
    matchWordList(queryRows, state.library).map((r, i) => (
      queryRows[i]?.vietnamese ? { ...r, requestedVietnamese: queryRows[i].vietnamese } : r
    )),
    state.library,
  );
  save();
  setTab('output');
  renderResults();
  renderMissing();
  renderLibrary();
  const readyCount = state.rows.filter((r) => r.status === 'ready').length;
  const notReadyCount = state.rows.length - readyCount;
  $('#export-status').textContent = notReadyCount
    ? `Đã đưa ${state.rows.length} từ sang Tạo bài: ${readyCount} đủ URL ảnh, ${notReadyCount} chưa đủ ảnh/nghĩa (xem bảng bên dưới hoặc quay lại tải Cloudinary trước khi xuất Wayground).`
    : `✅ Đã đưa ${state.rows.length} từ sang Tạo bài (đủ nghĩa & URL ảnh Cloudinary). Bạn có thể bấm "🩺 Kiểm tra ảnh", "📥 Tải Wayground" hoặc "📥 Tải Blooket (CSV)".`;
});

$('#download-renamed-zip').onclick = downloadRenamedZip;

$('#pause-upload').onclick = () => {
  if (!state.uploading) return;
  state.pauseRequested = true;
  renderUploadControls();
};

$('#retry-failed-uploads').onclick = () => {
  if (!state.prepPlan || state.uploading) return;
  const failed = state.prepPlan.items.filter((i) => i.uploadState === 'error' && i.canApprove);
  if (!failed.length) return;
  executeUploadBatch(failed, { isRetry: true });
};

$('#recover-metadata-save').onclick = recoverPendingMetadataSaves;

$('#copy-preview-urls').onclick = async () => {
  if (!state.prepPlan) return;
  const lines = ['STT\tEnglish\tVietnamese\tID_Anh\tOutputFilename\tURL\tStatus'];
  state.prepPlan.items.forEach((item) => {
    const url = item.uploadedUrl || item.currentUrl || '';
    lines.push([item.stt, item.english, item.vietnamese, item.sourceImageId, item.outputPath, url, item.uploadState].join('\t'));
  });
  await navigator.clipboard.writeText(lines.join('\n'));
  $('#upload-action-status').textContent = 'Đã sao chép bảng URL từ danh sách xem trước.';
};

$('#save-local-images').onclick = saveLocalImages;

function triggerJsonBackupDownload() {
  const backup = createBackup(state.library, state.rows, {
    latestImportIds: state.latestImportIds,
    draft: state.prepRows,
    preparationRows: state.prepRows,
    manifest: state.manifest,
    hostingSettings: state.hosting,
    uploadJournal: state.uploadJournal,
    lastTestUpload: state.lastTestUpload,
  });
  download('waywall-library-backup.json', JSON.stringify(backup, null, 2), 'application/json');
}

$('#download-library').onclick = triggerJsonBackupDownload;
$('#quick-backup-json')?.addEventListener('click', triggerJsonBackupDownload);

$('#restore-library').onchange = (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = () => {
    const previewBox = $('#backup-preview');
    previewBox.replaceChildren();
    try {
      const p = previewBackupMerge(state.library, reader.result);
      const info = document.createElement('span');
      info.textContent = `Thêm ${p.added}, cập nhật ${p.updated} (khôi phục từ vựng, nghĩa, URL Cloudinary, cấu hình và nhật ký — không chứa tệp ảnh trên Cloudinary hay IndexedDB). `;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'confirm-restore';
      btn.textContent = 'Xác nhận khôi phục';
      btn.onclick = () => {
        const x = restoreBackupMerge(state.library, p.backup, makeWordId);
        state.library = x.library;
        state.rows = x.session.length ? x.session : state.rows;
        state.latestImportIds = p.backup.latestImportIds;
        if (x.preparationRows?.length) {
          state.prepRows = renumberPreparationRows(x.preparationRows, makePrepRowId);
        } else if (x.draft?.length) {
          state.prepRows = renumberPreparationRows(
            x.draft.map((r) => ({ ...r, sourceImageId: r.imageId, rawSourceImageId: r.imageId })),
            makePrepRowId,
          );
        }
        state.manifest = x.manifest;
        if (x.hostingSettings) {
          state.hosting = {
            provider: 'cloudinary',
            cloudName: x.hostingSettings.cloudName || state.hosting.cloudName,
            uploadPreset: x.hostingSettings.uploadPreset || state.hosting.uploadPreset,
          };
          syncCloudinaryInputs();
        }
        if (x.uploadJournal) {
          state.uploadJournal = mergeJournals(state.uploadJournal, x.uploadJournal);
        }
        if (x.lastTestUpload) {
          state.lastTestUpload = x.lastTestUpload;
          renderLastTestUpload();
        }
        save();
        rematch();
        renderLibrary();
        rebuildPreparationPlan();
        previewBox.textContent = `✅ Đã khôi phục xong (${x.added} thêm, ${x.updated} cập nhật). Có thể tra từ và xuất Wayground ngay không cần ID_Anh cũ.`;
      };
      previewBox.append(info, btn);
    } catch (err) {
      previewBox.textContent = err.message;
    }
  };
  reader.readAsText(f);
};

$('#library-search').oninput = renderLibrary;
$('.subtabs').onclick = (e) => {
  const b = e.target.closest('.subtab');
  if (b) {
    state.libraryView = b.dataset.libraryView;
    renderLibrary();
  }
};

$('#select-all').onchange = () => {
  state.selected = toggleScopeSelection(state.selected, libraryScope().map((r) => r.id));
  renderLibrary();
};

$('#clear-selected').onclick = () => {
  state.selected.clear();
  renderLibrary();
};

$('#use-selected').onclick = () => {
  const rows = state.library.filter((r) => state.selected.has(r.id));
  if (!rows.length) return;
  state.rows = matchWordList(
    rows.map((r, i) => ({ sourceIndex: i + 1, english: r.english })),
    state.library,
  ).map((r, i) => (r.status === 'choose' ? chooseMatch(r, rows[i].id) : r));
  save();
  setTab('output');
  renderResults();
  renderMissing();
};

$('#undo-delete').onclick = () => {
  if (!state.undo) return;
  const restoredIds = new Set((state.undo.records ?? []).map((item) => item.record?.id));
  state.library = undoDelete(state.library, state.undo);
  state.latestImportIds = state.library
    .filter((row) => restoredIds.has(row.id) || state.latestImportIds.includes(row.id))
    .map((row) => row.id);
  state.undo = null;
  save();
  rematch();
  renderLibrary();
  rebuildPreparationPlan();
  $('#library-status').textContent = 'Đã hoàn tác lần xóa gần nhất.';
};

$('#preview-delete').onclick = () => {
  const a = Number($('#delete-from').value);
  const b = Number($('#delete-to').value);
  if (!Number.isInteger(a) || !Number.isInteger(b) || a > b || a < 1 || b > state.library.length) {
    $('#library-status').textContent = 'Khoảng STT không hợp lệ.';
    return;
  }
  openDeletePreview(state.library.slice(a - 1, b).map((r) => r.id));
};

$('#preview-delete-all').onclick = () => openDeletePreview(state.library.map((r) => r.id));

$('.tabs').onclick = (e) => {
  const b = e.target.closest('.tab');
  if (b) setTab(b.dataset.tab);
};

bindExcelDrop($('#library-drop-zone'), $('#library-excel'), receiveLibraryExcel);
bindImageDropZone($('#canva-drop-zone'));

const cloudCtrl = createCloudAndModalController({
  state,
  save,
  rematch,
  renderLibrary,
  rebuildPreparationPlan,
  saveCloudinarySettingsFromInputs,
  triggerJsonBackupDownload,
  makeWordId,
});

// Never silently upload or auto-sync local library on page load — only render saved state & listen to Auth
syncCloudinaryInputs();
renderResults();
renderMissing();
renderLibrary();
renderDeletePreview();
rebuildPreparationPlan();
cloudCtrl.init();