# Nhật ký lỗi đã sửa, giới hạn hiện có & mục chờ kiểm chứng

## 1. Các lỗi đã phát hiện & đã sửa

1. **[Đã sửa] Trùng tên ảnh trên Cloudinary âm thầm tái sử dụng ảnh cũ (`Overwrite: false` / `existing: true`):**
   - *Nguyên nhân:* Khi preset Cloudinary bật `Overwrite: false` và người dùng tải 2 ảnh có nội dung khác nhau nhưng cùng `public_id` (ví dụ `apple.png`), Cloudinary có thể trả `HTTP 200` kèm `existing: true` và URL của ảnh cũ.
   - *Cách xử lý (`src/cloudinary-upload.js`):* Kiểm tra cờ `existing: true` cùng đối chiếu byte/kích thước/SHA-256; nếu là ảnh mới thực sự, tự động tải lại dưới `public_id` có hậu tố phiên bản không ghi đè (`v-<timestamp>-<hash8>/<publicId>`), vừa áp dụng đúng ảnh mới vừa không xóa/ghi đè ảnh cũ.
2. **[Đã sửa] Dev server khởi động lỗi do phụ thuộc gói ngoài trong preview:**
   - *Cách xử lý (`server.js`):* Chuyển sang máy chủ HTTP tĩnh thuần Node (`node:http`, `node:fs`, `node:path`) không phụ thuộc gói bên thứ ba; không ảnh hưởng bản chạy tĩnh trên GitHub Pages.
3. **[Đã sửa] Thử lại dòng tải ảnh lỗi làm lệch danh sách `Vừa nạp` (`latestImportIds`):**
   - *Cách xử lý (`src/app.js`):* Bảo toàn các bản ghi đã thành công trước đó trong `latestImportIds` khi bấm `🔁 Thử lại ảnh lỗi`, và chỉ tải lại đúng các dòng bị lỗi.
4. **[Đã sửa] Async race condition ở `renderLibrary()` và lỗi gõ nhầm Cloud Name `bipmcppx` → `bipmcpxx`:**
   - *Cách xử lý (`src/app.js`, `src/cloudinary-upload.js`):* Chặn ghi đè DOM bằng bộ đếm tuần tự `libraryRenderSeq` và chuẩn hoá mặc định `bipmcpxx` / `waywall_unsigned`.

---

## 2. Giới hạn đã biết (By Design / Ranh giới nền tảng)

- **Blooket CSV không có cột URL ảnh & Quizlet không chuyển ảnh sang Blooket:**
  - Blooket chỉ nhận CSV câu hỏi chữ; tính năng *Import from Quizlet* của Blooket loại bỏ toàn bộ ảnh.
  - Ứng dụng giữ nhãn rõ `CSV câu hỏi chữ — không kèm ảnh` cạnh nút tải Blooket và cung cấp **Bảng dán ảnh nhanh cho Blooket** (Copy URL 1 chạm theo số câu `#1..#N`). Với bài nhiều hình ảnh, ưu tiên xuất **Wayground `.xlsx`** (tự động 100%).
- **Phạm vi từ điển đồng nghĩa chạy phía trình duyệt (`src/distractor-engine.js`):**
  - Bộ chặn đồng nghĩa chạy 100% cục bộ trên GitHub Pages (kết hợp chuẩn hoá nghĩa Tiếng Việt, tách gốc Tiếng Anh và nhóm đồng nghĩa phổ biến). Các cụm đồng nghĩa chuyên ngành hiếm gặp vẫn có thể cần lướt qua bảng **Xem trước câu hỏi & chỉnh đáp án nhiễu** để đổi nhanh 1 chạm trước khi tải.
- **Tải lại trang & tệp ZIP cục bộ:**
  - Từ vựng, nghĩa, URL Cloudinary hiện hành, lịch sử ảnh, cấu hình và bảng chuẩn bị được lưu trong `localStorage` của trình duyệt này.
  - Tệp ZIP Canva hoặc ảnh cục bộ vừa chọn ở Bước B nhưng **chưa bấm tải lên Cloudinary** chỉ nằm trong RAM phiên hiện tại (trình duyệt không giữ sau khi tải lại trang) — cần chọn lại ZIP nếu tải lại trước khi tải lên.
- **Thư viện cục bộ vs thư viện dùng chung Firebase (đang tạm hoãn):**
  - Ứng dụng hiện chạy mặc định ở chế độ **cục bộ trên trình duyệt này** (`💻 Cục bộ · Chưa đồng bộ`) để không bị cản bởi đăng nhập Google. Cấu hình Firebase Auth + Firestore (`firestore.rules`, `firebase-applet-config.json`) vẫn được giữ nguyên trạng và bảo vệ chặt (chưa mở công khai, chưa đồng bộ hàng loạt) cho giai đoạn dùng chung sau này.
- **Ranh giới bảo mật Cloudinary Unsigned Preset:**
  - Trình duyệt chỉ gửi `Cloud Name` và `Upload Preset (Unsigned)` công khai, không có API Secret / API Key. Nên giữ giới hạn định dạng ảnh & dung lượng tối đa trong cài đặt Preset trên Cloudinary (`docs/cloudinary-setup.md`).
  - Xóa từ trong Waywall **không bao giờ xóa ảnh trên Cloudinary**; muốn dọn ảnh thử nghiệm (như `waywall-connection-test`) cần xóa thủ công trong Cloudinary Media Library.
- **Không có cam kết exactly-once phía máy chủ khi rớt mạng giữa chừng:**
  - Nếu mất kết nối sau khi Cloudinary đã nhận tệp nhưng trình duyệt không nhận được phản hồi, dòng đó được đánh dấu `Chưa chắc chắn (mất phản hồi)` trong nhật ký tải lên.
- **Tệp phụ trợ không kích hoạt & phụ thuộc ghim phiên bản:**
  - Thư mục `worker/*` và `docs/image-hosting-setup.md` (R2 cũ) nằm ở trạng thái không kích hoạt. `jszip@3.10.1` và `xlsx@0.18.5` giữ nguyên phiên bản ghim để bảo toàn tương thích ZIP/Excel.

---

## 3. Hạng mục chờ chủ dự án kiểm chứng thực tế

- [ ] Nhập thực tế 2 tệp mới (`wayground-fitb-vocabulary.xlsx` và `wayground-mc-vocabulary.xlsx`) vào tài khoản **Wayground** thật để xác nhận hiển thị `Question Text` (`Viet` nguyên văn), `Option 1–4`, thời gian `20s` và `Image Link`.
- [ ] Nhập thực tế tệp `blooket-vocabulary.csv` vào **Blooket** và thử luồng dán URL ảnh bằng **Bảng dán ảnh nhanh cho Blooket**.
- [ ] (Khi quay lại giai đoạn thư viện chung) Kiểm thử đăng nhập Google bằng tài khoản thứ hai với link mời, tắt/đổi link mời và gỡ quyền/chặn tham gia lại.