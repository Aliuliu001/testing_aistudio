# Plan — Canva numbered images → vocabulary names → Cloudinary

Status: workflow approved by Ngọc Trương; implementation not started by this document.
Repository: https://github.com/Aliuliu001/Waywall-blucgim

## 1. Instructions for Google AI Studio

Read this entire plan and inspect the CURRENT project before editing. Implement this workflow instead of extending the old numeric-ID workflow. Preserve existing quiz generators, platform exports, vocabulary library, input controls, and existing saved data. Do not rewrite unrelated features or deploy automatically. If AI Studio contains unpublished Cloudinary work, reconcile it with this plan rather than assuming the GitHub checkout has that work.

This document supersedes older R2-only and permanent-numeric-image-ID assumptions in context.md/task.md for this feature. Cloudinary is the selected image host. Do not activate R2 or paid services. Do not delete historical documents; update conflicting current guidance when implementation is ready.

## 2. Owner-approved goal

Numbers are TEMPORARY source-file matching aids only. After matching and approval, images acquire vocabulary-based names (20.png → apple.png). Upload those renamed files to Cloudinary. Later, the owner enters vocabulary words to obtain their already stored Cloudinary image URLs. The owner must never need the original Canva number again for normal reuse.

Provide an optional download of the renamed ZIP for archiving. Downloading and re-uploading that ZIP is NOT a required intermediate step.

## 3. Input table

Required columns for adding numbered Canva images:

| STT | English | Vietnamese | ID_Anh |
| --- | --- | --- | --- |
| 1 | apple | quả táo | 20 |
| 2 | banana | quả chuối | 22 |
| 3 | orange | quả cam | 23 |

- STT is the displayed row number, starting from 1. It is NEVER an image matching key. It may be recalculated for display without changing associations.
- ID_Anh is the Canva source filename reference: 20 matches 20.png. Accept 20 or 20.png; trim whitespace and handle supported image extensions consistently.
- English and Vietnamese describe the library entry. Preserve optional existing fields such as IPA; do not force a conflicting legacy column layout.
- Allow pasted tables and existing supported file imports; show explicit column mapping when headers/layout are ambiguous.
- Persist the preparation table and associations locally so reload does not force another vocabulary import.

## 4. User-facing workflow

### Step A — Nhập bảng từ

Import/paste the table. Validate missing English/ID_Anh fields before matching. Keep editable rows.

### Step B — Thả ZIP Canva

Extract supported images safely. Match each source image by ID_Anh, not STT, ZIP order, alphabetical order, or row position.

Examples: 20.png → apple; 22.png → banana; 23.png → orange.

Preview locally first: no automatic Cloudinary uploads. Reject unsafe ZIP paths, unsupported files and oversized inputs with clear messages. Ignore known ZIP system metadata files. If several files match the same ID, flag the ambiguity rather than selecting one silently. Never fall back to STT when an ID is missing.

### Step C — Kiểm tra và đổi tên

Use one editable table: selection checkbox | STT | image thumbnail | English | Vietnamese | ID_Anh | output filename | status.

- Show missing images, unmatched extra files, duplicate/ambiguous IDs and existing library entries.
- Allow correction/replacement inline; avoid a mandatory popup for every row.
- Each verified association produces a renamed File: apple.png, banana.png, etc. For non-PNG originals preserve the actual extension unless genuinely converting the bytes. Never rename JPG bytes to .png without conversion.
- Preserve word distinctions: apple, an apple and apples remain separate. Normalize case and redundant whitespace for lookup only; do not stem, remove articles or singularize.
- Preserve multiword vocabulary in display. Define and test safe filename/Cloudinary-name rules; show the resulting name before upload. Detect collisions introduced by sanitization, case normalization, OS-reserved names or ZIP paths; do not silently merge them.
- Matching names proves only filename association, not semantic correctness. The owner must see image + word together before approval.

### Step D — Upload approved renamed images

Button: “☁️ Tải các ảnh đã duyệt”. Include select-all and per-row selection.

- Upload only selected, valid, approved rows; never upload on merely dropping a ZIP.
- Upload vocabulary-named File objects. For the ordinary unique example, the resulting Cloudinary asset name/public ID should be vocabulary-based (apple, banana), NOT 20, 22 or random names caused by an overlooked preset.
- Record the returned secure_url, public_id, actual format/version and success state. Never construct URLs by guessing a path such as base + apple.png.
- Mark saved only after upload response AND local library metadata save succeed. If the remote upload succeeded but saving metadata failed, retain the returned result and offer recovery without uploading another copy.
- Per-file progress, limited concurrency, per-file error/retry. Retrying must not repeat successful uploads. Retain draft/progress for recovery where possible.
- Existing word+meaning entry: keep its current image by default; ask “Giữ ảnh cũ / Thay ảnh” before replacement. Never silently overwrite.
- Same English word with different meanings: show Vietnamese meanings for an explicit choice or separate entry. Do not invent visible words like “bat 1”, “bat 2”.
- Two distinct assets with exactly the same public_id in one Cloudinary namespace cannot coexist. Use meaning-based folders or a non-visible internal namespace where needed; keep vocabulary-based final basename and original vocabulary display. Explain this distinction in UI/docs instead of promising identical full paths for different images.
- Replacement may update the library pointer to a new asset rather than destroy/overwrite the old asset. Do not perform destructive Cloudinary deletion from browser-only unsigned credentials.

### Step E — Download renamed ZIP (optional)

Button: “📦 Tải ZIP ảnh đã đổi tên”. Works after local matching/approval, without requiring Cloudinary upload. Package the approved renamed images and a mapping manifest (English, Vietnamese, output filename, original ID_Anh and Cloudinary URL if available).

If several entries would produce the same filename, do not silently overwrite ZIP entries. Use meaning-based subfolders or require an explicit choice; preserve vocabulary-based basenames. Report exclusions and unresolved rows.

### Step F — Reuse by vocabulary

The owner pastes/imports words for a new quiz. Search the saved library and obtain the recorded Cloudinary URL. Do NOT require ID_Anh, the original ZIP, another preparation-table import, or another image upload.

- Exact normalized English match first; use Vietnamese meaning to disambiguate if supplied.
- Multiple valid meanings/images → owner chooses; never guess.
- Missing word → show in a missing-images list for later preparation.
- Keep all existing supported quiz exports working, using only verified public HTTPS image URLs (never blob/data/local preview URLs).
- Entering a word does not mean searching an unsigned Cloudinary account directly from the browser. The application resolves it through its saved vocabulary→URL library.

## 5. Data model and persistence

Keep these concepts separate:
1. Draft import row: row number, English, Vietnamese, temporary source ID_Anh, selected source file, preview, validation and upload state.
2. Durable vocabulary entry: internal stable entry key, English, Vietnamese, optional IPA, selected image reference and dates.
3. Image metadata: vocabulary-based filename, returned Cloudinary public_id/secure_url/format/version and optional original-source provenance.

ID_Anh may remain in history/manifests but is not a durable lookup key and must not be requested during reuse. Reordering or renumbering the preparation table must not change the chosen image.

Cloudinary stores the images, not automatically the application’s vocabulary index. Persist the mapping explicitly. Local browser storage alone does NOT make the library available on another computer. Preserve existing backup/restore and provide a portable library JSON containing vocabulary, meanings and all Cloudinary references. Prove restore on a clean browser. If a shared index already exists, reuse and verify it. Otherwise state clearly that cross-device reuse requires importing this backup; do not introduce a new backend or claim automatic cross-device synchronization without owner approval.

Migrate existing entries conservatively: retain working URLs, meanings and associations; back up before migration. Do not rename/move existing Cloudinary assets merely to enforce the new naming convention. Apply new naming to newly uploaded assets unless the owner explicitly approves a separate migration.

## 6. Cloudinary configuration constraints

Previously confirmed account information (verify in current project/account): cloud name bipmcppx; unsigned preset waywall_unsigned. These identifiers are not API secrets.

Before implementation claims, verify real preset behavior for use_filename, unique_filename, explicit public_id, folders/asset folders, allowed formats and overwrite restrictions. A File named apple.png alone does NOT prove the stored public_id will be apple. Configure/test the supported public-ID naming flow; if the current unsigned preset cannot meet the approved naming requirement, report the exact limitation and required owner action rather than quietly accepting numeric/random asset names.

Never place API secret, signed Admin API credentials or destructive cloud management calls in frontend code or this repository. Do not enable billing or paid upgrades. Limit format, size, count and concurrency; unsigned upload access is public and must be restricted as far as the preset supports. Test true uploads only with owner-authorized test files; do not delete remote assets automatically.

## 7. Implementation sequence

- [ ] Inspect current GitHub and AI Studio code, storage schema, upload preset handling and existing exports. Identify unpublished differences.
- [ ] Back up current data; add tests for STT/ID_Anh separation and naming/collision rules.
- [ ] Implement preparation table, ZIP matching, local previews, validation and renamed ZIP download.
- [ ] Verify reload preserves preparation metadata and chosen associations; handle missing persisted source files honestly.
- [ ] Implement approved-only Cloudinary uploads and returned-metadata persistence; verify stored asset naming with a real upload.
- [ ] Implement duplicate/meaning choices, safe replacement, failure recovery and retry without duplicates.
- [ ] Implement vocabulary-only reuse and portable index backup/restore; preserve old entries and platform exports.
- [ ] Run tests, build/syntax checks and browser checks; document actual results and remaining blockers. Record fixed bugs in bug.md.
- [ ] Present changes for owner review. Commit/push implementation or deploy only with a fresh owner request; this plan’s GitHub commit is documentation only.

## 8. Acceptance tests (must actually run)

1. Input STT 1/2/3 with ID_Anh 20/22/23. Supply ZIP files in shuffled order. Verify apple←20, banana←22, orange←23.
2. Sort/reorder rows and recalculate STT. Verify each word retains its image.
3. Missing 22.png, duplicate 20 across folders, extra 99.png: explicit row/list warnings, no guessed associations.
4. Before approval: zero network uploads. ZIP download contains apple.png, banana.png, orange.png when sources are PNG; bytes and extensions agree.
5. Real authorized Cloudinary upload: confirm vocabulary-based stored asset names AND working returned HTTPS URLs. State preset blockers honestly.
6. Refresh and request apple without ID_Anh/ZIP: same stored image URL resolves, no re-upload.
7. Existing apple with same meaning asks keep/replace; different meaning asks an explicit choice; apple/an apple/apples stay distinct.
8. Simulate one upload failure and one post-upload metadata-save failure; retry/recovery does not repeat successful uploads.
9. Multiple same-word meanings and sanitized-name collisions neither overwrite ZIP entries nor cloud assets silently.
10. Backup → clean browser storage → restore: vocabulary lookup and all Cloudinary URLs work without original numeric IDs. Clearly state that backup does not contain cloud image bytes unless separately included.
11. Existing supported quiz generation/export and existing saved entries remain functional. Validate export URLs publicly and perform the actual Wayground import trial when owner login is available; if not, explicitly mark that test pending.

## 9. Definition of done

The owner imports a table and Canva ZIP once, checks the matched images, uploads vocabulary-named images and optionally archives a renamed ZIP. Later the owner only supplies vocabulary words to reuse saved Cloudinary URLs. Original Canva numbers never enter the normal reuse workflow. No fabricated upload, naming, deployment or export-test success is acceptable.
