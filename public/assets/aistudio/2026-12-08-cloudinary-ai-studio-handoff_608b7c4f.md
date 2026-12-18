# Cloudinary Upload Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Add real, explicitly selected browser uploads from Waywall to Cloudinary and export the returned public HTTPS image URLs in Wayground XLSX.

**Architecture:** Preserve the vanilla browser app and its local library. Add a small unsigned-upload adapter, persistent configuration and an upload journal keyed by stable record identity plus file digest and cloud account. Do not migrate to React, add a backend or activate R2.

**Tech Stack:** Vanilla HTML/CSS/JS, JSZip, SheetJS, IndexedDB, localStorage, Node tests, Cloudinary unsigned Upload API.

## Verified baseline and configuration

Repository: https://github.com/Aliuliu001/Waywall-blucgim.git
Pages: https://aliuliu001.github.io/Waywall-blucgim/
Cloud name supplied in the conversation: bipmcppx
Upload preset: waywall_unsigned
Signing mode: Unsigned
Asset folder: waywall
Disallow public ID: off
Generated public ID: auto-generated unguessable value; unique suffix enabled; prepend path off.
These settings were shown by the owner; Save completion and a live upload have not been independently tested. No API secret/key is required in the browser.

Snapshot inspected here has no Cloudinary controls, adapter or docs/cloudinary-setup.md. Re-read the latest branch and AI Studio working tree before editing: it may contain newer unpushed work. Existing files include index.html, styles.css, src/app.js, src/library-store.js, src/image-store.js, src/image-match.js, src/canva-zip.js, src/vocabulary-output.js, src/wayground-xlsx.js, tests/, README.md, task.md, context.md and bug.md.

## Task 1: Inspect and protect the baseline

Read the listed modules and package.json; run npm test and npm run check. Record actual results, not assumed counts. Preserve all tabs, editable fields, Excel imports, local ZIP previews, selections, deletion/undo, meanings, IPA, IDs and old saved data. Identify and reconcile stale R2-only documentation. No unrelated refactor or deployment.

## Task 2: Upload API adapter (TDD)

Create src/cloudinary-upload.js and tests/cloudinary-upload.test.js. Inject fetch for unit tests. First test request composition, then implement POST https://api.cloudinary.com/v1_1/{cloudName}/image/upload with FormData file and upload_preset. Let the preset determine the asset folder/public ID; do not force a user-derived public_id. Use safe English-derived filenames only for the uploaded file/display name; public URL IDs need not contain the vocabulary.

Validate file types and a documented conservative per-file byte cap before upload. Implement timeout/cancellation and readable Cloudinary JSON error handling, including invalid preset/cloud, 429, quota and network failure. Use returned secure_url and save asset_id, public_id, version, bytes and uploadedAt; do not invent paths or export blob/data URLs. Render provider messages as text, never HTML.

## Task 3: Configuration and honest connection test

Modify index.html, styles.css and src/app.js. Add an inline Cloudinary section to the import tab with prefilled editable cloud name/preset, save-config action and clear status. Store settings locally and keep existing storage compatible.

A non-upload reachability check cannot prove unsigned upload permission. Label the connection test as uploading one small real image, disclose storage/credit usage, require an explicit click, and retain/show its returned URL. Never silently upload on page load. Explain that deletion of the test image is manual in Cloudinary. No API secret or Admin API in frontend.

## Task 4: Safe mapping and upload selection (TDD)

Add tests in tests/import-images.test.js or a dedicated upload workflow suite. Inspect receiveImageZip and saveLocalImages: current global imageId lookups can choose the wrong record when separate batches reuse 1.jpg. Resolve within the active import/mapping scope and bind each chosen asset to a stable library record ID before uploading; persist that mapping. Do not map by current table position or global imageId alone. Missing, duplicate or ambiguous mappings require correction, never guessing. Editing/deleting a record during upload must not assign a result to another record.

Offer a checkbox upload table with select-all for the visible scope, English, meaning, filename, thumbnail, existing URL and status. Require saving draft rows into the library first, or implement a demonstrably safe draft-to-record transition. Default to skipping records with valid URLs. Replacing an existing URL requires an explicit choice and preview; no overwrite of the Cloudinary asset.

## Task 5: Upload queue and durable recovery (TDD)

Concurrency at most 2-3; prevent duplicate clicks and simultaneous queues. Show progress and per-row result. Persist each success immediately into the target record and upload journal. Recompute output matches without resetting selected meanings or word order. Retain completed URLs on partial failure/reload and retry failed rows only.

Use record ID + file SHA-256 + cloud/preset in the local upload journal to skip completed identical work, not filename alone. If the server succeeded but the response was lost, mark uncertain rather than promise exactly-once uploads; document that unsigned auto-generated IDs cannot guarantee server-side deduplication across devices or lost responses. Stop queued work on quota/rate errors and apply bounded retries only where safe. Keep image uploads explicit; never automatically upload the entire library.

## Task 6: Persistence and exports (TDD)

Modify src/library-store.js, src/vocabulary-output.js and src/wayground-xlsx.js only where needed. Save returned HTTPS URLs into the existing imageUrl field. Preserve URLs and useful metadata/config/journal in version-compatible backup/restore without invalidating old JSON files. Backups with URLs do not automatically contain local IndexedDB image bytes; state the boundary clearly.

Verify returned URL placement in generated XLSX, no silent omission of incomplete rows, and no blob/data URLs. Deleting a library record must not delete a cloud asset; manual cloud deletion is separate. Do not claim browser-local vocabulary becomes a shared multi-device database.

## Task 7: Verification and documentation

Run all tests and syntax checks; test browser selection, partial failure, retry, duplicate clicks, reload, backup/restore, reused image IDs across batches and unchanged existing imports/exports. Mock tests do not establish real integration. Perform one disclosed real upload, open its returned HTTPS URL without Cloudinary login, generate an XLSX and read it back to confirm the same URL. Actual Wayground import must be tested by the owner if no authorized account/session is available; report pending rather than successful.

Create docs/cloudinary-setup.md matching current dynamic-folder labels. Update README.md, task.md, context.md and bug.md with verified behavior and remaining limits. Mention pooled Free credits, unsigned preset abuse risk, image-only/size restrictions configured in Cloudinary, rotation/disable guidance, and no guaranteed forever availability. Do not display fake usage/quota numbers: unsigned browser code cannot read private account usage.

Final report: changed files; real command results; real upload URL if tested; XLSX verification; remaining owner actions; implementation versus deployment state. Publish only after the owner explicitly requests approval-stage checking/deployment. If publishing is authorized later, bump cache-busters and verify the live version.
