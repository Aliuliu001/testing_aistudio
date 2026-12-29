# Kế hoạch & Ghi chú cải tiến luồng xuất bài Wayground / Blooket

Tài liệu lưu trữ lâu dài kế hoạch thiết kế, các quyết định đã chốt, thay đổi đã triển khai và lộ trình cải tiến cho **Waywall-blucgim** (chạy thuần trình duyệt trên GitHub Pages).

---

## 1. Các quyết định sản phẩm đã chốt (2026-12-27)

1. **Chiều câu hỏi mặc định (`Viet` nguyên văn → đáp án Tiếng Anh)**
   - `Question Text` lấy nguyên văn giá trị cột `Viet` nhập vào (ví dụ `"Mì Ý"`, `"hoạt động"`), **không** chèn câu mẫu kiểu `"What is the Vietnamese meaning of ..."`.
   - Đáp án đúng (`Option 1` / `Answer 1`) là từ Tiếng Anh tương ứng.
   - Có tuỳ chọn đảo chiều sang `Anh → Việt` và chỉnh thời gian làm bài (mặc định `20` giây).

2. **4 dạng đầu ra chuẩn**
   - **Dạng 1 — Wayground Điền khuyết (`.xlsx`, Fill-in-the-Blank):** `Question Text` = `Viet` nguyên văn, `Option 1` = English, `Option 2..5` trống, `Correct Answer` trống, `Time in seconds` = `20`, `Image Link` = URL Cloudinary công khai.
   - **Dạng 2 — Wayground Trắc nghiệm (`.xlsx`, Multiple Choice):** `Question Text` = `Viet` nguyên văn, `Option 1` = đáp án đúng (English), `Option 2..4` = 3 phương án nhiễu độ nhiễu cao & không đồng nghĩa, `Option 5` = trống (`""`), `Correct Answer` = `1`, `Time in seconds` = `20`, `Image Link` = URL Cloudinary công khai.
   - **Dạng 3 — Blooket CSV (`.csv`, Multiple Choice):** `Question Text` = `Viet` nguyên văn, `Answer 1` = đáp án đúng (English), `Answer 2..4` = 3 phương án nhiễu dùng chung bộ lọc với Wayground MC, `Time Limit (sec)` = `20`, `Correct Answer(s)` = `1`. Giữ nhãn rõ cạnh nút: `CSV câu hỏi chữ — không kèm ảnh`.
   - **Dạng 4 — Hỗ trợ ảnh cho Blooket (Bảng dán ảnh nhanh 1 chạm):**
     - *Kiểm chứng thực tế:* File CSV chính thức của Blooket không có cột URL ảnh, và tính năng *Import from Quizlet* của Blooket chỉ nhập chữ (loại bỏ toàn bộ ảnh; ngoài ra tải ảnh tuỳ chỉnh lên Quizlet cần gói trả phí).
     - *Giải pháp đã chọn:* Thêm **Bảng dán ảnh nhanh cho Blooket** ngay trong tab *Tạo & tải bài*, đánh số khớp 1–1 theo `Câu #1 → #N` của file CSV, hiển thị ảnh thu nhỏ Cloudinary, từ `Viet → English`, thanh tiến độ và nút **Copy URL 1 chạm** (bấm xong tự đánh dấu đã dán và chuyển tiêu điểm sang câu tiếp theo). Bài nhiều ảnh vẫn ưu tiên Wayground `.xlsx` để nhập ảnh tự động 100%.

3. **Bộ sinh phương án nhiễu thông minh (100% cục bộ cho GitHub Pages)**
   - **Chặn cứng từ đồng nghĩa & trùng nghĩa 3 lớp:**
     1. Nhóm từ đồng nghĩa tiếng Anh tích hợp sẵn (ví dụ nhóm `sleep`, `asleep`, `go to bed`, `go to sleep`, `nap`, `sleepy` không bao giờ đứng chung một câu — kể cả giữa 2 đáp án sai với nhau).
     2. Tách gốc/từ cốt lõi Tiếng Anh để chặn các từ chung gốc (như `sleep` / `asleep` / `sleeping` / `go to sleep`).
     3. Chuẩn hoá cụm nghĩa Tiếng Việt (bỏ dấu, tách phân cách, lược bổ ngữ trạng thái như `đang`, `đi`, `bị`, `được`…) để chặn từ trùng nghĩa nhưng vẫn cho phép các từ cùng loại danh từ (như `quả táo` / `quả chuối`, `con mèo` / `con chó`) làm nhiễu hợp lý cho nhau.
   - **Chấm điểm độ nhiễu cao:** ưu tiên từ cùng danh sách bài đang soạn (tự bổ sung từ kho cục bộ nếu bài quá ngắn hoặc nhiều từ đồng nghĩa, không tự bịa từ ngoài kho); ưu tiên cùng cấu trúc (từ đơn vs cụm từ), cùng đuôi từ (`-ing`, `-ed`, `-tion`…), gần độ dài, gần chữ cái đầu, cùng loại danh từ Tiếng Việt và phân bổ đều để không lặp dày 1–2 từ nhiễu.
   - **Xem trước & đổi nhanh trước khi tải:** bảng xem trước ngay trong tab *Tạo & tải bài* cho phép đổi từng ô `Option 2..4` bằng danh sách ứng viên an toàn hoặc nhập tay, và nút **🔄 Tạo lại bộ nhiễu**. Mọi chỉnh tay áp dụng đồng thời cho cả **Wayground Trắc nghiệm** và **Blooket CSV**.

---

## 2. Nhật ký thay đổi gần nhất (Changelog)

### Đợt 2026-12-27 — 4 dạng xuất bài & Bộ lọc nhiễu không đồng nghĩa
- Thêm bộ sinh phương án nhiễu không đồng nghĩa chạy thuần trình duyệt (`src/distractor-engine.js`).
- Nâng cấp `src/vocabulary-output.js`: mặc định `vi-to-en` lấy nguyên văn `Viet`, bổ sung `readyRowsToWaygroundMultipleChoiceQuestions`, `buildMultipleChoicePreview`, `buildBlooketImageHelperRows`, và chuẩn hoá `readyRowsToBlooketQuestions` dùng chung bộ chọn nhiễu (đáp án đúng luôn ở Cột 1, `Correct Answer = 1`, mặc định 20 giây).
- Nâng cấp giao diện tab *Tạo & tải bài* (`index.html`, `styles.css`, `src/app.js`):
  - Thanh cấu hình chiều câu hỏi (`Việt → Anh` / `Anh → Việt`), thời gian làm bài (`20` giây) và nút chuyển chế độ xem trước (`Trắc nghiệm` / `Điền khuyết`).
  - Tách rõ 2 nút xuất Wayground (`📥 Tải Wayground · Điền khuyết` → `wayground-fitb-vocabulary.xlsx`, `📥 Tải Wayground · Trắc nghiệm` → `wayground-mc-vocabulary.xlsx`) và giữ `📥 Tải Blooket (CSV)` kèm nhãn `CSV câu hỏi chữ — không kèm ảnh`.
  - Thêm bảng **Xem trước câu hỏi & chỉnh đáp án nhiễu** hỗ trợ đổi nhanh từng phương án nhiễu và tự nhập tay.
  - Thêm **🖼️ Bảng dán ảnh nhanh cho Blooket** (tự mở khi xuất Blooket CSV nếu danh sách có ảnh Cloudinary, hỗ trợ Copy URL 1 chạm, tiến độ `X/N` và tự chuyển tiêu điểm sang câu kế tiếp).
- Mở rộng bộ kiểm thử tự động lên **100/100 test đạt** (`tests/vocabulary-output.test.js`, `npm test`, `npm run check`).

### Đợt 2026-12-18 — Ổn định luồng cục bộ & sửa lỗi trùng tên Cloudinary
- Chuyển `server.js` sang máy chủ tĩnh Node thuần không phụ thuộc gói ngoài (`node:http`, `node:fs`, `node:path`) để khởi chạy ổn định tuyệt đối trong preview.
- Khôi phục ưu tiên luồng làm việc cục bộ trên trình duyệt không bắt buộc đăng nhập Google; hiển thị rõ nhãn `💻 Cục bộ · Chưa đồng bộ`, cảnh báo dữ liệu nào lưu/không lưu khi tải lại trang và nút `💾 Tải sao lưu JSON` ngay đầu trang.
- Sửa lỗi Cloudinary `Overwrite: false` trả `existing: true` âm thầm tái sử dụng ảnh cũ khi tải ảnh khác cùng tên (`apple.png`): kiểm tra kích thước/số byte/SHA-256 và tự động thử lại bằng `public_id` có phiên bản không ghi đè (`v-<timestamp>-<hash8>/<publicId>`), giữ nguyên asset cũ trên Cloudinary.
- Cho phép sửa ghép ảnh trực tiếp trên mọi dòng ở bảng chuẩn bị (Tab 1), hiển thị rõ `👁 Xem trước tại máy` vs `☁️ Đã tải Cloudinary`, thêm nút `📤 Đưa danh sách này sang Tạo bài`.
- Sửa lỗi thử lại dòng tải lỗi (`🔁 Thử lại ảnh lỗi`) chỉ chạy lại các dòng lỗi và không làm mất danh sách `Vừa nạp`.

---

## 3. Lộ trình cải tiến tiếp theo (Gợi ý cho các đợt sau)

1. **Kiểm chứng thực tế trên nền tảng:** Nhập thử tệp `wayground-fitb-vocabulary.xlsx`, `wayground-mc-vocabulary.xlsx` vào tài khoản Wayground thật và `blooket-vocabulary.csv` + Bảng dán ảnh nhanh vào tài khoản Blooket thật.
2. **Mở rộng từ điển đồng nghĩa / nhóm từ cấm đi cùng (tuỳ chọn):** Nếu trong quá trình dạy phát sinh thêm cụm từ đồng nghĩa chuyên biệt theo giáo trình, có thể bổ sung trực tiếp vào `ENGLISH_SYNONYM_GROUPS` / `VIET_SYNONYM_GROUPS` trong `src/distractor-engine.js` hoặc thêm ô khai báo nhóm từ cấm ngay trong giao diện.
3. **Giai đoạn thư viện dùng chung (Firebase Auth + Firestore — đang tạm hoãn, vẫn giữ nguyên cấu hình & Security Rules):** Khi sẵn sàng bật dùng chung cho nhóm giáo viên, kiểm thử thực tế với tài khoản Google thứ hai theo đúng kịch bản phân quyền (link mời, đổi/tắt link, gỡ quyền + chặn tham gia lại) và đồng bộ thử 3–5 từ sau khi sao lưu JSON.
