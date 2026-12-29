# Tasks

## Hoàn tất nền tảng & luồng ảnh Canva → Cloudinary
- [x] Create and test the canonical MC/FITB question model and validation foundation.
- [x] Build browser input/import and flat editing UI.
- [x] Build initial CSV/text exports: Blooket, Gimkit, Wordwall, and Wayground XLSX.
- [x] Implement the three work tabs and preserve existing quiz exports, local backup compatibility, and `apple` / `an apple` / `apples` distinctions.
- [x] Re-architect image workflow (Canva numbered images → vocabulary names → Cloudinary):
  - [x] Strict `ID_Anh` matching engine (`src/vocab-rename.js`) with display-only `STT`, safe ZIP path & magic-byte validation, and meaning-based collision subfolders (`con-doi/bat.png`).
  - [x] Unified editable review & rename table in Tab 1 with inline file-pairing selector on every row, unmistakable `👁 Xem trước tại máy` vs `☁️ Đã tải Cloudinary` badges, and `📤 Đưa danh sách này sang Tạo bài`.
  - [x] Local renamed ZIP export (`buildApprovedRenamedZip`) with real magic-byte extension matching and embedded `manifest.json` / `manifest.csv`.
  - [x] Vocabulary-based Cloudinary upload (`src/cloudinary-upload.js`, `src/upload-journal.js`), fixed `bipmcppx` → `bipmcpxx`, fixed `Overwrite: false` / `existing: true` silent image reuse via non-destructive versioned `public_id` retry, and preserved `latestImportIds` on single-row error retry.
  - [x] Hardened zero-dependency static server (`server.js`) and local-first browser mode (`💻 Cục bộ · Chưa đồng bộ`, clear reload persistence notice, top-bar `💾 Tải sao lưu JSON`).

## Hoàn tất nâng cấp 4 dạng xuất bài & bộ lọc nhiễu thông minh (2026-12-27)
- [x] Kế hoạch triển khai & kiểm chứng thực tế Blooket/Quizlet (`docs/output-formats-plan-and-notes.md`).
- [x] Xây dựng bộ chọn đáp án nhiễu thông minh 100% cục bộ cho GitHub Pages (`src/distractor-engine.js`): chặn cứng từ đồng nghĩa / trùng cụm nghĩa (ví dụ `sleep`, `asleep`, `go to bed`, `go to sleep`), chấm điểm độ nhiễu hợp lý theo cấu trúc/hình thái/cùng bài học, tự bổ sung từ kho cục bộ khi bài ngắn.
- [x] Nâng cấp `src/vocabulary-output.js` cho cả 4 dạng:
  - [x] **Dạng 1 — Wayground Điền khuyết (`.xlsx`):** mặc định lấy cột `Viet` nguyên văn làm `Question Text` (không chèn câu mẫu), đáp án Tiếng Anh ở `Option 1`, `Time = 20`, kèm `Image Link` (có tuỳ chọn đổi chiều `Anh → Việt`).
  - [x] **Dạng 2 — Wayground Trắc nghiệm (`.xlsx`):** `Question Text` = `Viet` nguyên văn, `Option 1` = đáp án đúng, `Option 2–4` = 3 từ nhiễu không đồng nghĩa, `Option 5` trống, `Correct Answer = 1`, `Time = 20`, kèm `Image Link`.
  - [x] **Dạng 3 — Blooket CSV (`.csv`):** dùng chung logic trắc nghiệm, `Question Text` = `Viet` nguyên văn, `Answer 1` = đáp án đúng, `Correct Answer(s) = 1`, `Time Limit = 20`, giữ nhãn `CSV câu hỏi chữ — không kèm ảnh`.
  - [x] **Dạng 4 — Bảng dán ảnh nhanh cho Blooket:** danh sách khớp thứ tự `Câu #1 → #N` kèm ảnh thu nhỏ, nút **Copy URL 1 chạm**, thanh tiến độ và tự chuyển tiêu điểm sang câu kế tiếp.
- [x] Thêm bảng **Xem trước câu hỏi & chỉnh đáp án nhiễu** cho phép đổi từng phương án nhiễu bằng danh sách ứng viên an toàn hoặc tự nhập tay trước khi tải, áp dụng chung cho cả Wayground MC và Blooket CSV.
- [x] Mở rộng kiểm thử tự động (`100/100` unit tests đạt qua `npm test`, `npm run check` đạt, xác minh round-trip `.xlsx` / `.csv` và toàn bộ DOM ID).
- [x] Cập nhật đầy đủ tài liệu lưu vết `.md` (`docs/output-formats-plan-and-notes.md`, `bug.md`, `task.md`, `context.md`, `README.md`).

## Chờ thực hiện / Giai đoạn sau
- [ ] CHỦ DỰ ÁN: Bấm đẩy thay đổi lên GitHub từ thanh công cụ AI Studio để cập nhật repo `Aliuliu001/Waywall-blucgim` và GitHub Pages.
- [ ] CHỦ DỰ ÁN: Nhập thử thực tế `wayground-fitb-vocabulary.xlsx`, `wayground-mc-vocabulary.xlsx` vào tài khoản Wayground và `blooket-vocabulary.csv` + Bảng dán ảnh nhanh vào Blooket.
- [ ] GIAI ĐOẠN SAU (tạm hoãn theo ưu tiên): Kiểm thử thư viện dùng chung Firebase Auth + Firestore với tài khoản Google thứ hai và đồng bộ nhóm thử nghiệm 3–5 từ.
