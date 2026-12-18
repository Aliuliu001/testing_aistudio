# Waywall Image Hosting Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Upload ZIP/images inside Waywall, obtain public HTTPS image URLs, and attach them to the existing vocabulary library without storing image binaries in the app repository.

**Architecture:** GitHub Pages hosts the frontend. A separately deployed Cloudflare Worker authenticates administrative uploads and writes images into R2. Existing vocabulary persistence and export remain in place; this phase does not introduce shared multi-device vocabulary synchronization.

**Tech Stack:** Preserve the actual repository stack after inspection; Cloudflare Worker, R2 Standard, browser image decoding/compression, existing ZIP parser or a small maintained alternative.

## Status and boundaries

Planning only. Repository source and current Cloudflare deployment have not been inspected in this turn. Recalled project history is not proof of current implementation. First inspect and reuse existing R2/upload code if present. Do not implement a parallel storage system.

The user will hand this plan to Google AI Studio. File names below are proposed new module paths, not claims about existing files. Adapt names to the discovered stack and provide the exact changed-file list before implementation.

## Non-negotiable cost boundary

R2 is usage-billed beyond its allowance. Do not promise unlimited free hosting or guaranteed zero cost. Upload size caps and alerts are not a billing cap: existing public image reads can still consume request allowances. Worker free-tier settings do not cap R2 charges.

Do not activate R2, add payment methods, purchase domains, enable paid Workers, or deploy potentially chargeable resources without explicit user approval. If zero possible charges is mandatory and the account cannot enforce that, stop at this gate and propose another design; do not silently substitute a paid solution. Recheck official pricing and account controls at deployment, not from remembered numbers.

## Phase 1 — Inspect and preserve

1. Identify build scripts, frontend entry, vocabulary schema, image resolver, ZIP importer, export logic, backup/restore, and deployment configuration.
2. Trace English/Vietnamese/IPA/image ID/image URL through import → save → reload → export → backup → restore.
3. Inventory any Worker/R2 integration and determine what is already working with actual evidence.
4. Record existing data and settings in a backup before migration. Migration must be additive and reversible.
5. Produce an exact proposed changed-file list and update the project's existing plan/task/context documents if present. Do not refactor unrelated features.

Acceptance: baseline build/tests run; baseline failures reported; existing exports and library remain functional.

## Phase 2 — Define data and matching

- Preserve stable existing word IDs. Do not identify vocabulary solely by a lowercased slug.
- Preserve distinctions such as `apple` versus `an apple`, case, punctuation and existing English/Vietnamese content.
- Image record: imageId, objectKey, publicUrl, originalName, mimeType, bytes, contentHash, uploadedAt; associate by stable vocabulary ID.
- Proposed object key: `images/<stable-image-id>/<content-hash>.<extension>`. Sanitize path components server-side. Human-readable filenames may be used for download labels but not unique identity.
- Parse Canva numeric filenames numerically: 1, 2, 10, not lexicographically. Show a mapping preview before attaching files to vocabulary. Never silently guess missing indexes, mismatched counts, or ambiguous duplicate names.
- Identical bytes may reuse the uploaded object; that must not merge different vocabulary entries.
- Never convert a local blob URL into a claimed permanent URL. Only store remote status after confirmed server success.

Tests: case differences, punctuation, duplicate words with different senses, numeric order, missing indexes, duplicate upload and mismatch confirmation.

## Phase 3 — Server upload service

Proposed files, adapt after inspection:
- `worker/src/index.ts`
- `worker/wrangler.jsonc`
- `worker/.dev.vars.example` (placeholders only)
- `worker/test/upload.test.ts`
- `docs/image-hosting-setup.md`

API contract:
- `GET /health`: non-sensitive readiness only.
- `POST /api/images`: authenticated upload of one image; return `{imageId, objectKey, publicUrl, bytes, mimeType, contentHash}` only after R2 confirms success.
- Optional authenticated batch-lookup endpoint for deduplication; no public bucket enumeration.
- Public image URLs must work without an admin login or session. Choose and document R2 public endpoint versus custom domain; do not invent an endpoint. Evaluate production suitability and limits of the chosen endpoint.

Security:
- R2 accessed through Worker binding. Never embed Cloudflare API tokens or R2 credentials in frontend, repository, browser storage, or logs.
- Use an actual server-verified administrative session. For a small single-owner implementation, a high-entropy upload passphrase entered at runtime may be verified against a Worker secret and exchanged for a short-lived in-memory token. Do not hardcode the passphrase into the app or persist it in localStorage. Prefer an established identity provider if already configured.
- Document login, expiry, logout, rate limits and brute-force defenses. CORS is not authentication; reject unauthenticated direct HTTP requests too.
- Exact origin allowlist for administrative endpoints, not wildcard. Limit MIME, decoded format, bytes, dimensions, request rate and active uploads. Reject SVG/HTML for this phase. Do not trust extension or Content-Type alone.
- Proposed conservative limits: 5 MiB per image, 100 MiB compressed ZIP, 200 MiB cumulative uncompressed ZIP, 200 files per batch, concurrency 3. Make limits explicit and validate on both relevant sides. Check ZIP expansion budget before inflating all entries.
- Usage guardrails require durable server-side accounting/reservations that are concurrency-safe; a browser-only counter is not enforcement. Explain additional services/costs before selecting them.
- No delete endpoint is needed in the first release. Removal from the library is reversible and does not automatically delete remote images used by quizzes.

Tests first: unauthorized requests; expired sessions; disallowed origin; spoofed MIME; oversize files; malformed files; path injection; R2 failure; duplicate upload; concurrent quota reservations; rate-limit behavior. Unit mocks do not prove real deployment works.

## Phase 4 — Upload UI

Proposed modules: `src/services/imageHosting.ts`, `src/services/imageProcessing.ts`, `src/components/ImageUploadPanel.*`, plus tests. Reuse actual paths where equivalents exist.

- Controls: `📦 Tải ZIP ảnh`, `🖼 Tải ảnh`, `🔗 Tạo URL cho ảnh đang chọn`, `🔁 Thử lại ảnh lỗi`, `📋 Sao chép URL`.
- Review table: checkbox, thumbnail, original file, English, Vietnamese, URL, status and error. Include select-all; do not force individual popups.
- Settings: Worker URL, public image base URL, connection check, login/logout; no cloud account API key field.
- Distinguish local-only previews from remotely hosted images. Keep existing IndexedDB previews for offline/fallback behavior.
- Compress supported still images to WebP when beneficial; preserve aspect ratio and transparency and retain original if conversion is worse. Do not silently discard GIF animation; either retain validated GIF within limits or report unsupported format.
- Process bounded batches, not every decoded image simultaneously. Pause/cancel stops scheduling new work; reconcile in-flight success before retry.
- Show X/N progress, remote-success count, failure list and total bytes. A successful subset stays saved when remaining uploads fail. Retry only failures.
- Attach a new URL only after upload success, without resetting unrelated fields or imported meanings.

Acceptance: 39-image real user batch; 100+ image batch; interrupted network; reload after partial success; same ZIP twice without duplicate library entries.

## Phase 5 — Compatibility and safeguards

- Existing list-paste/Excel → library lookup → quiz export must not require renaming or re-uploading known images.
- Preserve latest-upload/all-library views, editable table, existing duplicate policy, Wayground default, other current exports, and missing-image export behavior.
- Before replacing an image association or URL, show affected saved Wayground links that the app actually tracks. Do not claim to inspect remote quizzes or enumerate unrecorded uses.
- Existing quizzes keep old URLs working. Retain old objects; no automatic cleanup. A future deliberate delete needs selection, affected-use warning and confirmation.
- Backups include all vocabulary fields, associations, remote metadata and existing local image backup capability. A URL-only metadata backup is not a backup of cloud image bytes; label clearly and document separate image archive export/restore.
- Clearing browser storage does not remove R2 images, but can remove the local vocabulary list unless restored. No cross-device synchronization is promised.

## Phase 6 — User setup and real verification

1. Deliver setup instructions with exact dashboard clicks in Vietnamese, taken from the current Cloudflare interface; identify what AI Studio can code versus what requires the user's Cloudflare account.
2. Stop for explicit cost approval before resource activation/payment or production deployment.
3. Provide Worker source, configuration template, secret-setting instructions and deployment command separately from the Pages frontend. AI Studio preview is not a deployed backend.
4. Run build, unit/integration tests, secret scan and baseline regression tests; report actual commands/results rather than invented pass counts.
5. With approval, deploy Worker then frontend; verify exact production URLs.
6. Upload actual test images through production UI; copy a returned URL and open in a private window without login. Check thumbnail, MIME, dimensions and transparency. Import at least one image URL into Wayground if available; otherwise mark that check pending user verification.
7. Verify save → reload → export → backup → clear local data → restore → reload with controlled test data.
8. Verify quota/connection failures preserve local originals and all previously working library entries.
9. Report verified items and pending checks separately. Record confirmed defects and fixes in existing `bug.md`. Do not call deployment complete based only on build success.

## Google AI Studio handoff prompt

Bạn tiếp tục phát triển dự án Waywall hiện có theo plan này. Trước khi code, đọc source thật, tóm tắt đường import/lưu/xuất hiện tại, tìm phần Worker/R2 có sẵn và nêu chính xác file sẽ sửa. Không đoán cấu trúc, không làm lại ứng dụng. Nếu chưa có source hoặc chưa đọc được repo, hãy yêu cầu tôi cung cấp source, không dựng dự án thay thế.

Mục tiêu: tải ZIP Canva/ảnh ngay trên web → xem bảng ghép ảnh với từ → upload qua Worker có xác thực → nhận URL HTTPS công khai → gắn vào thư viện từ hiện có. Repo app không chứa ảnh upload. Giữ nguyên các quy tắc bảo vệ dữ liệu, bảo mật, chi phí và kiểm thử trong plan này.

Làm theo từng phase; test trước, chạy kiểm tra thật sau mỗi phần. Viết đầy đủ frontend, Worker, mẫu config không có secret và hướng dẫn Cloudflare từng bước bằng tiếng Việt. Không dùng mock làm bản hoàn thành. Phần nào chưa có tài khoản hay chưa được deploy phải báo đang chờ. Không tự kích hoạt thanh toán, mua dịch vụ hoặc hứa miễn phí tuyệt đối. Chỉ tiếp tục triển khai sau khi tôi duyệt danh sách thay đổi và điểm có khả năng phát sinh phí.
