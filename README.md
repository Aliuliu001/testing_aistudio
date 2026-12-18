# Waywall-blucgim

Ứng dụng web thuần HTML/CSS/JS giúp quản lý **thư viện từ vựng → URL ảnh dùng chung giữa các máy** (Firebase Auth + Firestore) với file ảnh lưu trên **Cloudinary (Unsigned Upload Preset)**, hỗ trợ thay ảnh nhanh không popup xác nhận, thêm/thay ảnh lẻ tại dòng từ, xem/khôi phục lịch sử ảnh, và xuất tệp **Wayground `.xlsx`** (cùng các bộ xuất Blooket, Gimkit, Wordwall).

## Hướng dẫn sử dụng nhanh (trùng đúng tên nút)

1. **Dùng ảnh đã có để tạo bài:**
   - Mở thẻ **📤 Tạo & tải bài** → dán danh sách từ tiếng Anh → bấm **🔎 Tra trong thư viện**.
   - Bấm **🩺 Kiểm tra ảnh** (tùy chọn) để phân biệt rõ `thiếu ảnh`, `không tải được ảnh` và `chưa kiểm tra được do kết nối/quyền truy cập`.
   - Bấm **📥 Tải Wayground** (hệ thống tự làm mới liên kết ảnh hiện hành trước khi xuất; bài đã xuất trước đó giữ nguyên URL cũ).
2. **Thêm hoặc thay ảnh lẻ ngay tại dòng từ:**
   - Ở **📚 Chọn từ trong kho** hoặc **📤 Tạo & tải bài**, bấm **📷 Thêm ảnh** hoặc **🔄 Thay ảnh** ngay trên dòng từ.
   - Chọn hoặc thả 1 tệp ảnh → xem trước tại máy → bấm **☁️ Tải ảnh lên** (không cần nhập bảng Canva hay `ID_Anh`, không hỏi xác nhận thêm sau upload).
3. **Tải ảnh hàng loạt từ Canva (ZIP):**
   - Mở thẻ **📥 Nhập từ & ảnh** → Bước A chọn Excel/dán bảng (`STT | English | Vietnamese | ID_Anh`) → Bước B bấm **📦 Chọn ZIP Canva** hoặc **🖼 Chọn nhiều ảnh** (chỉ xem trước tại máy, ghép nghiêm ngặt theo `ID_Anh`, không dùng `STT`).
   - Bấm **☁️ Tải các ảnh đã duyệt**: ảnh thay mới được áp dụng ngay, ảnh cũ tự vào lịch sử (không ghi đè/xóa asset cũ trên Cloudinary), ảnh trùng nội dung SHA-256 tự bỏ qua. Nếu 2 file khác nhau cùng nhắm một mục từ trong cùng lượt, chọn nhanh tại bảng **⚠️ Cần chọn ảnh** mà không cản các từ khác.
   - Hỗ trợ **📦 Tải ZIP ảnh đã đổi tên**, **🔁 Thử lại ảnh lỗi**, và **💾 Lưu lại metadata chưa lưu**.
4. **Xem và khôi phục ảnh cũ:**
   - Bấm **📜 Lịch sử** ngay tại dòng từ → chọn phiên bản ảnh trước → bấm **Dùng ảnh này** để áp dụng lại ngay mà không phải tải lên Cloudinary lần nữa.
5. **Dùng chung nhiều máy & mời giáo viên (Firebase Auth + Firestore):**
   - Chủ thư viện bấm **🔐 Đăng nhập Google** → mở **🔐 Quản lý link mời, thành viên & đồng bộ an toàn** → bấm **📋 Sao chép link mời** gửi cho giáo viên tin tưởng.
   - Giáo viên mở link mời, bấm **🔐 Đăng nhập Google** → bấm **✅ Tham gia thư viện nhóm** một lần rồi dùng chung (tự tra cứu, thêm từ, tải/thay ảnh và xuất bài).
   - Khi cần thu hồi: chủ thư viện bấm **🔄 Đổi link mời**, **🚫 Tắt link mời**, hoặc bấm **🚫 Gỡ quyền** trên thành viên (tài khoản bị gỡ mất quyền ngay lập tức và bị Firestore Rules chặn tự tham gia lại bằng link mời; chỉ chủ thư viện được bấm **✅ Bỏ chặn**).
   - Đồng bộ dữ liệu cục bộ lên đám mây **không tự chạy khi mở trang**: chủ thư viện bấm **💾 Tải sao lưu JSON trước khi đồng bộ** → **🔍 So sánh kho cục bộ & đám mây** → chọn nhóm nhỏ → **☁️ Đồng bộ các mục đã chọn**.

## Ranh giới dữ liệu & bảo mật

- **Cloudinary:** chỉ giữ tệp ảnh công khai; trình duyệt chỉ dùng `Cloud Name` và `Upload Preset (Unsigned)`, không chứa API Secret / API Key.
- **Firebase Firestore:** chỉ lưu danh mục từ → URL ảnh và lịch sử ảnh dùng chung, bảo vệ bằng `firestore.rules` (chặn chưa đăng nhập, chặn người ngoài nhóm, cố định tài khoản chủ thư viện, cấm thành viên tự xóa/tự nâng quyền).
- **JSON sao lưu (`🛟 Sao lưu / khôi phục dữ liệu`):** chỉ là sao lưu dự phòng sự cố, không phải giải pháp đồng bộ hằng ngày.

## Kiểm tra kỹ thuật

```bash
npm test
npm run check
npx eslint firestore.rules
```
