# Hướng dẫn cấu hình & vận hành Cloudinary cho Waywall (Đổi tên từ vựng → Upload)

Tài liệu này hướng dẫn cấu hình **Cloudinary Unsigned Upload Preset** theo quy trình mới của Waywall:
**Ảnh số từ Canva (`20.png`, `22.png`, …) → ghép chặt theo `ID_Anh` → đổi tên theo từ vựng (`apple.png`, `banana.png`) → xem trước & duyệt → tải lên Cloudinary (và/hoặc tải ZIP đã đổi tên) → dùng lại chỉ bằng từ vựng.**

> **Các giới hạn & nguyên tắc trung thực cần biết trước khi dùng:**
> - **Gói Free dùng hệ thống credit dùng chung (pooled Free credits)** cho lưu trữ, băng thông và biến đổi ảnh. Trình duyệt dùng chế độ `Unsigned` **không thể đọc** số liệu sử dụng/quota riêng của tài khoản, nên Waywall **không hiển thị số quota/đã dùng giả** — hãy xem mức sử dụng thật trong Dashboard Cloudinary của bạn.
> - **Không cam kết miễn phí hoặc lưu trữ vĩnh viễn tuyệt đối:** điều khoản gói Free, hạn mức credit và chính sách của Cloudinary có thể thay đổi theo thời gian.
> - **Rủi ro lạm dụng Unsigned Preset:** vì `Cloud Name` và `Upload Preset` là thông tin công khai phía trình duyệt, bất kỳ ai biết hai tên này đều có thể gửi ảnh vào preset đó nếu không đặt giới hạn. Xem mục **Khóa an toàn & xoay vòng/tắt Preset** bên dưới.
> - **Không dùng API Secret / API Key / Admin API trên trình duyệt:** xóa từ trong Waywall chỉ xóa cục bộ, **không bao giờ tự xóa ảnh trên Cloudinary** (kể cả ảnh thử kết nối). Muốn xóa ảnh trên Cloudinary, bạn cần tự xóa thủ công trong **Media Library**.
> - **Lưu trữ cục bộ trên trình duyệt:** bảng chuẩn bị (`ID_Anh`), thư viện từ vựng và nhật ký upload nằm trong `localStorage` của trình duyệt hiện tại — **không phải cơ sở dữ liệu đồng bộ nhiều thiết bị**. Tệp JSON sao lưu chỉ chứa từ vựng, URL ảnh, bảng chuẩn bị, cấu hình Cloudinary và nhật ký upload (**không chứa** tệp ảnh cục bộ trong `IndexedDB` và không chứa tệp ảnh trên Cloudinary).

---

## 1. Cấu hình Upload Preset để lưu đúng tên theo từ vựng (`apple`, `banana`, …)

Trong tài khoản Cloudinary của bạn:

1. Mở **Settings (⚙️)** → **Upload** → **Upload presets** → mở preset `waywall_unsigned` (hoặc tạo mới).
2. Kiểm tra đúng các mục sau để Cloudinary nhận `public_id` theo từ vựng thay vì lưu mã ngẫu nhiên hay số Canva:
   - **Upload preset name:** `waywall_unsigned` (hoặc tên mới nếu bạn xoay vòng preset).
   - **Signing mode:** `Unsigned`.
   - **Asset folder:** `waywall` *(Waywall để preset tự quản lý thư mục gốc trên Cloudinary, không tự ép `folder` từ trình duyệt)*.
   - **Disallow public ID:** **`Off` (Tắt)** — bắt buộc tắt để trình duyệt gửi `public_id` theo từ vựng (`apple`, `banana`, `con-doi/bat`).
   - **Use filename or externally defined Public ID:** **`On` (Bật)** — để Cloudinary dùng tên từ vựng đã đổi tên làm `public_id` thay vì sinh mã ngẫu nhiên.
   - **Unique filename:**
     - Tắt (`Off`) nếu bạn muốn tên lưu đúng gọn là `apple`, `banana`.
     - Hoặc bật (`On`) nếu bạn muốn Cloudinary tự thêm hậu tố chống trùng (`apple_abc123`).
   - **Overwrite:** **`Off` (Tắt)** — để tránh vô tình ghi đè làm hỏng ảnh đang dùng ở các bài quiz cũ. Khi bạn chủ động chọn **Thay ảnh** trên Waywall, ứng dụng tự gửi `public_id` mới tách biệt không ghi đè ảnh cũ.
3. **Khuyến nghị khóa an toàn trên preset (trong Cloudinary Settings):**
   - Giới hạn **Allowed formats** chỉ nhận ảnh: `jpg, jpeg, png, webp, gif`.
   - Giới hạn dung lượng tối đa mỗi tệp ảnh trên preset (ví dụ `5 MB`, khớp với mức chặn 5 MiB phía trình duyệt Waywall).
4. Bấm **Save** để lưu preset trên Cloudinary.

> **Lưu ý kiểm tra trung thực:** Nếu preset trên Cloudinary vẫn chặn `public_id` hoặc vẫn trả về mã ngẫu nhiên (như `x9k2m8`), Waywall sẽ **báo cảnh báo rõ ràng** ngay tại dòng vừa upload thay vì giả vờ rằng Cloudinary đã lưu đúng tên từ vựng.

---

## 2. Thiết lập trên web Waywall & thử kết nối trung thực

1. Mở Waywall → tab **📥 Nhập & đổi tên ảnh** → khung **☁️ Cấu hình Cloudinary**.
2. Kiểm tra đúng từng ký tự 2 ô (có thể sửa bất cứ lúc nào):
   - **Cloud Name:** sao chép chính xác từ góc trên trái Dashboard Cloudinary *(nếu sai 1 ký tự hoặc preset chưa lưu ở chế độ Unsigned, Cloudinary sẽ trả `HTTP 401: Unknown API key`)*.
   - **Upload Preset (Unsigned):** `waywall_unsigned`.
3. Bấm **💾 Lưu cấu hình**.
4. Bấm **🧪 Tải thử 1 ảnh nhỏ thật lên Cloudinary**:
   - Nút này **chỉ chạy khi bạn bấm**, không bao giờ tự tải ảnh khi mở trang.
   - Waywall gửi 1 ảnh PNG nhỏ thật (70 byte) kèm `desiredPublicId = waywall-connection-test` để kiểm tra đồng thời cả quyền `Unsigned` lẫn việc preset có cho phép lưu tên `public_id` theo tên tệp hay không.
   - Sau khi thành công, Waywall giữ và hiển thị URL `https://res.cloudinary.com/...` cùng `public_id` và `asset_id`. Hãy mở URL đó trong **Cửa sổ ẩn danh (Incognito)** để xác nhận ảnh mở công khai không cần đăng nhập.

---

## 3. Quy trình 6 bước: Số Canva → Tên từ vựng → Cloudinary → Dùng lại theo từ

1. **Bước A — Nhập bảng từ (`STT | English | Vietnamese | ID_Anh`):**
   - Dán bảng hoặc tải tệp Excel/CSV vào tab **📥 Nhập & đổi tên ảnh**.
   - `STT` chỉ để hiển thị thứ tự `1, 2, 3…`, **không bao giờ dùng để ghép ảnh**.
   - `ID_Anh` chấp nhận cả `20` hoặc `20.png` — chỉ là mã tạm để tìm đúng tệp ảnh gốc từ Canva.
   - Bảng chuẩn bị và liên kết `ID_Anh` được lưu cục bộ để tải lại trang không mất dữ liệu (nếu cần upload/tải ZIP sau khi reload, chỉ cần thả lại tệp ZIP gốc vì trình duyệt không lưu RAM tệp ZIP qua lần reload).
2. **Bước B — Thả tệp ZIP Canva hoặc nhiều ảnh:**
   - Giải nén an toàn (chặn `..`, đường dẫn tuyệt đối, bỏ qua `__MACOSX`/`.DS_Store`, từ chối tệp không phải PNG/JPG/WebP/GIF).
   - Ghép **nghiêm ngặt theo `ID_Anh`**, bất kể thứ tự trong ZIP hay thứ tự dòng trong bảng. Khi bấm **↕ Sắp xếp A–Z**, `STT` tự đánh lại `1..N` nhưng mỗi từ vẫn giữ nguyên đúng ảnh của nó.
   - **Không bao giờ tự đoán** khi thiếu `ID_Anh`, thiếu ảnh hoặc trùng `ID_Anh` giữa các thư mục; **chưa tải gì lên mạng** ở bước này.
3. **Bước C — Bảng duyệt & đổi tên thống nhất:**
   - Xem ảnh thu nhỏ cạnh `English`, `Vietnamese`, `ID_Anh` và **Tên ảnh đầu ra** (`20.png → apple.png`, giữ đúng đuôi thật theo byte ảnh — không đổi ảnh JPG thành `.png`).
   - Giữ riêng biệt `apple`, `an apple`, `apples`.
   - Từ cùng chữ tiếng Anh nhưng khác nghĩa (vd `bat` = `con dơi` / `bat` = `gậy bóng chày`) hoặc trùng tên sau chuẩn hóa (`a-b` / `a b`) sẽ tự tách vào thư mục con theo nghĩa (`con-doi/bat.png`, `gay-bong-chay/bat.png`) để **không bao giờ ghi đè nhau** trong ZIP hay trên Cloudinary, đồng thời giữ nguyên từ gốc hiển thị.
   - Từ đã có ảnh hợp lệ trong kho mặc định ở trạng thái **Giữ ảnh cũ** (có nút chọn nhanh **Giữ ảnh cũ / Thay ảnh** ngay trên dòng).
4. **Bước D — Bấm `☁️ Tải các ảnh đã duyệt`:**
   - Chỉ upload các dòng đã tick duyệt với tên tệp và `public_id` theo từ vựng.
   - Chỉ đánh dấu đã lưu khi **cả Cloudinary trả về URL HTTPS lẫn lưu metadata cục bộ đều thành công**. Nếu lưu trình duyệt bị lỗi sau khi Cloudinary đã nhận ảnh, dùng nút **💾 Lưu lại metadata chưa lưu** để khôi phục cục bộ mà **không tải trùng thêm bản ảnh mới**.
5. **Bước E — Bấm `📦 Tải ZIP ảnh đã đổi tên` (tùy chọn, dùng được cả khi chưa upload):**
   - Đóng gói các ảnh đã duyệt với đuôi khớp 100% byte ảnh thật, không ghi đè tệp trùng tên, kèm `manifest.json` và `manifest.csv`.
6. **Bước F — Dùng lại về sau chỉ bằng từ vựng:**
   - Vào tab **📤 Tạo & tải bài**, chỉ cần dán danh sách từ tiếng Anh (hoặc kèm cột nghĩa tiếng Việt nếu muốn tự tách từ đa nghĩa) — **không cần `ID_Anh`, không cần ZIP, không cần upload lại** — để lấy ngay URL Cloudinary và xuất Wayground `.xlsx` / Blooket / Gimkit / Wordwall.

---

## 4. Xoay vòng hoặc tắt Upload Preset nếu nghi ngờ bị lạm dụng

Nếu bạn thấy ảnh lạ trong **Media Library** hoặc nghi ngờ tên preset bị người khác dùng:

1. Đăng nhập Cloudinary → **Settings (⚙️)** → **Upload** → **Upload presets**.
2. Tìm preset cũ (`waywall_unsigned`), chuyển **Signing mode** sang **Signed** hoặc bấm **Delete** để khóa ngay mọi lượt upload công khai qua preset đó *(các URL ảnh đã tải lên trước đó vẫn mở được bình thường)*.
3. Tạo một preset mới với tên khó đoán hơn (ví dụ `waywall_2026_x7k9`), bật lại các thiết lập đặt tên (`Disallow public ID: Off`, `Use filename or externally defined Public ID: On`, `Overwrite: Off`) cùng giới hạn định dạng ảnh và dung lượng tối đa.
4. Cập nhật tên preset mới vào ô **Upload Preset (Unsigned)** trên Waywall rồi bấm **💾 Lưu cấu hình**.
