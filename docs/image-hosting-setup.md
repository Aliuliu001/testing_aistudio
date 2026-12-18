# Hướng dẫn cấu hình Cloudflare R2 & Worker cho Waywall (từng bước bằng tiếng Việt)

> **Lưu ý quan trọng:**
> - Bản xem trước trong Google AI Studio **không phải** là Cloudflare Worker đã triển khai.
> - AI Studio chỉ viết mã nguồn; toàn bộ thao tác tạo kho ảnh R2, cài đặt mật khẩu bí mật (Secrets) và triển khai Worker phải thực hiện trực tiếp bằng tài khoản Cloudflare của bạn.
> - **Chi phí:** Cloudflare R2 có hạn mức miễn phí hàng tháng nhưng **tính phí theo mức sử dụng nếu vượt hạn mức** (lưu trữ và lượt đọc/ghi). Khi bật R2 lần đầu, Cloudflare thường yêu cầu gắn phương thức thanh toán. Giới hạn upload trên Worker **không phải là khóa hóa đơn** (lượt xem ảnh công khai từ bài quiz vẫn tính lượt đọc R2). Hãy kiểm tra lại bảng giá chính thức của Cloudflare R2 trước khi kích hoạt.

---

## Phần 1 — Tạo kho ảnh R2 và bật địa chỉ xem ảnh công khai (`r2.dev`)

1. Đăng nhập vào [Cloudflare Dashboard](https://dash.cloudflare.com).
2. Ở menu bên trái, bấm **Storage & Databases** → **R2 Object Storage**.
   - Nếu lần đầu bật R2, Cloudflare sẽ hiển thị màn hình kích hoạt dịch vụ và bảng giá (có thể yêu cầu thêm thẻ/PayPal). Hãy đọc kỹ trước khi bấm xác nhận.
3. Bấm nút **Create bucket**.
4. Nhập tên bucket (ví dụ: `waywall-images`), giữ nguyên chuẩn lưu trữ **Standard**, bấm **Create bucket**.
5. Mở bucket vừa tạo → chuyển sang tab **Settings**.
6. Kéo xuống mục **Public Development URL** (hoặc **R2.dev subdomain**) → bấm **Enable**.
7. Cloudflare sẽ hỏi xác nhận — gõ `allow` và xác nhận.
8. Sao chép lại địa chỉ công khai dạng `https://pub-xxxxxxxxxxxx.r2.dev` (đây là giá trị `PUBLIC_IMAGE_BASE_URL`).

> **Ghi chú về `r2.dev` vs Tên miền riêng (Custom Domain):**
> - Địa chỉ `r2.dev` có sẵn miễn phí (không cần mua tên miền), rất tiện để dùng cá nhân hoặc thử nghiệm.
> - Tuy nhiên Cloudflare áp giới hạn tốc độ (rate limit) cho `r2.dev` và khuyến nghị dùng **Custom Domain** nếu sau này lượng học sinh truy cập cùng lúc rất đông. Bạn có thể gắn Custom Domain bất kỳ lúc nào trong tab **Settings → Custom Domains** của bucket mà không cần sửa code Worker (chỉ cập nhật biến `PUBLIC_IMAGE_BASE_URL`).

---

## Phần 2 — Cấu hình file `worker/wrangler.jsonc`

Mở tệp `worker/wrangler.jsonc` và thay 3 giá trị mẫu bằng thông tin thật của bạn (**tuyệt đối không điền mật khẩu hay secret vào tệp này**):

1. `bucket_name`: thay `REPLACE_WITH_YOUR_R2_BUCKET_NAME` bằng tên bucket R2 bạn vừa tạo (ví dụ `waywall-images`).
2. `ALLOWED_ORIGINS`: thay `https://REPLACE_WITH_YOUR_GITHUB_PAGES_DOMAIN` bằng đúng địa chỉ gốc trang web Waywall của bạn (không có dấu `/` ở cuối), ví dụ:
   `"ALLOWED_ORIGINS": "https://aliuliu001.github.io"`
   *(Nếu muốn cho phép nhiều nguồn, ngăn cách bằng dấu phẩy; không bao giờ dùng `*`).*
3. `PUBLIC_IMAGE_BASE_URL`: thay `https://pub-REPLACE_WITH_YOUR_R2_DEV_ID.r2.dev` bằng địa chỉ `r2.dev` bạn vừa sao chép ở Phần 1 (không có dấu `/` ở cuối).

---

## Phần 3 — Triển khai Worker & đặt mật khẩu bí mật (Secrets)

Thực hiện trên máy tính của bạn (đã cài Node.js 20+):

1. Mở Terminal tại thư mục `worker` của dự án:
   ```bash
   cd worker
   ```
2. Đăng nhập Wrangler vào tài khoản Cloudflare của bạn:
   ```bash
   npx wrangler login
   ```
   Trình duyệt sẽ mở trang xác nhận — bấm **Allow**.
3. Triển khai Worker:
   ```bash
   npx wrangler deploy
   ```
   Sau khi chạy xong, Terminal sẽ in ra địa chỉ Worker dạng:
   `https://waywall-image-worker.<ten-tai-khoan>.workers.dev`
   → Ghi lại địa chỉ này (đây là **Worker URL** để nhập trên web Waywall).
4. Đặt **2 biến bí mật** trực tiếp lên Cloudflare (không lưu trong repo GitHub):
   - Đặt mật khẩu quản trị upload (chọn chuỗi dài, khó đoán, ví dụ ít nhất 16 ký tự ngẫu nhiên):
     ```bash
     npx wrangler secret put UPLOAD_PASSPHRASE
     ```
   - Đặt khóa ký phiên đăng nhập (tạo chuỗi ngẫu nhiên 64 ký tự hex bằng lệnh `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` rồi dán vào):
     ```bash
     npx wrangler secret put SESSION_SECRET
     ```

> **Cách đặt Secret qua giao diện web Cloudflare (nếu không muốn gõ lệnh secret):**
> Vào **Workers & Pages** → chọn `waywall-image-worker` → tab **Settings** → mục **Variables and Secrets** → bấm **Add** → chọn loại **Secret** → thêm lần lượt `UPLOAD_PASSPHRASE` và `SESSION_SECRET` → bấm **Deploy**.

---

## Phần 4 — Kết nối và kiểm thử thật trên web Waywall

1. Mở trang web Waywall của bạn (GitHub Pages).
2. Vào tab **📥 Nhập từ & ảnh** → mở mục **☁️ Kết nối Worker upload ảnh công khai (R2)**.
3. Dán **Worker URL** (từ Phần 3) vào ô *Địa chỉ Worker* → bấm **💾 Lưu địa chỉ** → bấm **🔌 Kiểm tra kết nối**.
   - Nếu thấy `✅ Kết nối thành công` là Worker đã sẵn sàng.
4. Nhập **Mật khẩu upload** (`UPLOAD_PASSPHRASE`) → bấm **🔐 Đăng nhập upload**.
   - Mật khẩu chỉ dùng để đổi lấy phiên đăng nhập ngắn hạn (2 giờ) giữ trong RAM tab hiện tại; đóng tab hoặc bấm **🚪 Đăng xuất** là xóa sạch.
5. Chọn **📦 Tải ZIP ảnh** hoặc **🖼 Tải ảnh** → kiểm tra bảng xem trước ghép đúng ảnh với từng từ → bấm **🔗 Tạo URL cho ảnh đang chọn**.
6. **Kiểm tra bắt buộc sau khi upload xong:**
   - Bấm vào 1 URL ảnh vừa tạo, sao chép và mở trong **Cửa sổ ẩn danh (Incognito)** (không đăng nhập Cloudflare) → ảnh phải hiển thị rõ, đúng tỷ lệ và nền trong suốt (nếu là PNG/WebP).
   - Tải lại trang Waywall (`F5`) → kiểm tra URL ảnh vẫn còn gắn đúng vào từng từ.
   - Chuyển sang tab **📤 Tạo & tải bài** → tra các từ vừa gắn ảnh → bấm **📥 Tải Wayground** và thử nhập vào Wayground để xác nhận ảnh hiện đúng.
   - Mở **🛟 Sao lưu / khôi phục dữ liệu** → tải tệp JSON sao lưu về máy để dự phòng danh sách từ vựng.

---

## Phần 5 — Chính sách bảo vệ dữ liệu & giới hạn an toàn

- **Không tự xóa ảnh trên R2:** Worker không có API xóa ảnh. Khi bạn xóa từ trong thư viện trên trình duyệt, ảnh trên R2 vẫn nguyên vẹn để các bài quiz đã tạo trước đó không bị mất hình.
- **Giới hạn an toàn mặc định:**
  - Mỗi ảnh tối đa **5 MiB**, kích thước tối đa **8192×8192 px**.
  - Tệp ZIP nén tối đa **100 MiB**, tổng giải nén tối đa **200 MiB**, tối đa **200 tệp/lô**.
  - Upload song song tối đa **3 ảnh cùng lúc**.
  - Chặn tuyệt đối SVG, HTML và file đổi đuôi giả mạo (kiểm tra cả trên trình duyệt và trên Worker).
- **Sao lưu dữ liệu:** Tệp JSON sao lưu trong Waywall chỉ lưu danh sách từ, nghĩa, IPA, `ID_Anh`, `imageUrl` và metadata ảnh — **không chứa dữ liệu file ảnh trên R2**. Hãy giữ thêm bản ZIP ảnh gốc trên máy tính hoặc Google Drive của bạn nếu muốn sao lưu toàn bộ file ảnh.
