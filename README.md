# Waywall-blucgim

Ứng dụng web thuần HTML/CSS/JS (chạy tĩnh 100% trên **GitHub Pages**, không cần máy chủ backend) giúp giáo viên quản lý **thư viện từ vựng English–Vietnamese → URL ảnh Cloudinary**, ghép ảnh hàng loạt từ ZIP Canva, và xuất bài nhanh sang **Wayground** (Điền khuyết & Trắc nghiệm có ảnh) và **Blooket** (CSV trắc nghiệm + Bảng dán ảnh nhanh 1 chạm).

## Hướng dẫn sử dụng nhanh (trùng đúng tên nút)

1. **Nhập từ & ảnh từ Canva (không cần đăng nhập Google):**
   - Mở thẻ **📥 Nhập từ & ảnh** → Bước A chọn Excel/CSV hoặc dán bảng (`STT | English | Vietnamese | ID_Anh`) → Bước B bấm **📦 Chọn ZIP Canva** hoặc **🖼 Chọn nhiều ảnh** (chỉ xem trước tại máy, ghép nghiêm ngặt theo `ID_Anh`, có thể sửa ghép ngay trên từng dòng).
   - Tích chọn các dòng cần tải → bấm **☁️ Tải các ảnh đã duyệt** (ảnh mới áp dụng ngay, ảnh cũ tự lưu vào lịch sử và **không bị ghi đè/xóa** trên Cloudinary).
   - Bấm **📤 Đưa danh sách này sang Tạo bài** để chuyển thẳng sang màn hình xuất bài.
2. **Xem trước câu hỏi, chỉnh đáp án nhiễu & xuất 4 dạng bài:**
   - Mở thẻ **📤 Tạo & tải bài** (dán danh sách English rồi bấm **🔎 Tra trong thư viện**, hoặc dùng danh sách vừa chuyển sang).
   - Chọn chiều câu hỏi (mặc định **Việt → Anh**: lấy nguyên văn cột `Viet` làm `Question Text`, không chèn câu mẫu) và thời gian làm bài (mặc định `20` giây).
   - Rà soát bảng **Xem trước câu hỏi & chỉnh đáp án nhiễu**: hệ thống tự động loại các từ đồng nghĩa/trùng nghĩa (ví dụ `sleep`, `asleep`, `go to bed`, `go to sleep` không đứng chung câu) và ưu tiên từ có độ nhiễu hợp lý; có thể đổi nhanh từng ô nhiễu hoặc bấm **🔄 Tạo lại bộ nhiễu**.
   - Bấm **🩺 Kiểm tra ảnh** rồi chọn định dạng xuất:
     - **📥 Tải Wayground · Điền khuyết** (`wayground-fitb-vocabulary.xlsx`): `Question Text` = `Viet` nguyên văn, `Option 1` = English, kèm `Image Link` Cloudinary.
     - **📥 Tải Wayground · Trắc nghiệm** (`wayground-mc-vocabulary.xlsx`): `Option 1` luôn là đáp án đúng, `Option 2–4` nhiễu hợp lý, `Option 5` trống, `Correct Answer = 1`, `Time = 20`, kèm `Image Link` Cloudinary.
     - **📥 Tải Blooket (CSV)** (`blooket-vocabulary.csv` — *CSV câu hỏi chữ — không kèm ảnh*): `Answer 1` luôn là đáp án đúng, `Correct Answer(s) = 1`, `Time Limit = 20`.
     - **🖼️ Bảng dán ảnh Blooket**: tự mở ngay khi xuất Blooket CSV nếu danh sách có ảnh Cloudinary, hỗ trợ **Copy URL 1 chạm** theo đúng thứ tự `Câu #1 → #N` kèm theo dõi tiến độ.
3. **Thêm/thay ảnh lẻ & xem lịch sử ảnh cũ:**
   - Tại dòng từ ở **📚 Chọn từ trong kho** hoặc **📤 Tạo & tải bài**, bấm **📷 Thêm ảnh** / **🔄 Thay ảnh** để tải nhanh 1 ảnh lẻ, hoặc bấm **📜 Lịch sử** → **Dùng ảnh này** để khôi phục ảnh cũ.
4. **Sao lưu dữ liệu cục bộ:**
   - Bấm **💾 Tải sao lưu JSON** ngay thanh đầu trang (hoặc mục **🛟 Sao lưu / khôi phục dữ liệu**) để lưu dự phòng từ vựng, nghĩa, URL ảnh Cloudinary và lịch sử ảnh.

## Tài liệu dự án & lưu vết cải tiến

- `docs/output-formats-plan-and-notes.md` — Kế hoạch chi tiết 4 dạng đầu ra, luật sinh đáp án nhiễu, nhật ký thay đổi và lộ trình tiếp theo.
- `context.md` — Nguồn thông tin kỹ thuật hiện hành của hệ thống.
- `task.md` — Danh sách hạng mục đã hoàn tất và chờ thực hiện.
- `bug.md` — Các lỗi đã sửa, giới hạn nền tảng và mục chờ kiểm chứng thực tế.
- `docs/cloudinary-setup.md` — Hướng dẫn cấu hình Cloudinary Unsigned Upload Preset.

## Kiểm tra kỹ thuật

```bash
npm test
npm run check
npx eslint firestore.rules
```
