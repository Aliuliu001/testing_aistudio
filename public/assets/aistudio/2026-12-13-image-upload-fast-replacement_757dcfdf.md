# Fast image replacement — Implementation Plan amendment

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Giảm thao tác thêm/thay ảnh; upload thành công là dùng ngay cho các lần xuất tiếp theo, không xác nhận từng ảnh.

**Architecture:** Một mục từ theo English + nghĩa tiếng Việt có một ảnh hiện hành trong danh mục dùng chung. Cloudinary giữ ảnh; danh mục dùng chung giữ liên kết và lịch sử. URL mỗi phiên bản phải độc lập để không đổi ảnh trong bài Wayground cũ.

**Tech Stack:** Web app Waywall-blucgim hiện có + Cloudinary; cơ chế lưu danh mục dùng chung cần kiểm tra bản AI Studio trước khi chọn cách triển khai.

**Scope:** Chỉ lập kế hoạch cho Google AI Studio. Chưa sửa code, chưa push/deploy, chưa xác minh tính năng. Bản bổ sung này thay thế quy tắc hỏi Giữ/Thay từng ảnh trong plan.md mục 4D, 7, 8; thay thế yêu cầu chuyển JSON giữa máy trong mục 5. Các luồng xuất và tính năng ổn định khác giữ nguyên. Không coi checkout GitHub là toàn bộ bản AI Studio đang có.

## 1. Quy tắc đã chốt

- Bỏ bước xác nhận thay từng ảnh. Sau khi người dùng chủ động bấm tải lên, ảnh hợp lệ upload VÀ lưu danh mục chung thành công trở thành ảnh hiện hành ngay.
- Thả/chọn file chỉ tạo bản xem trước, không tự gửi lên cloud. Nút tải lên là hành động chủ động duy nhất, không thêm popup xác nhận sau đó.
- Cùng English + nghĩa: giữ một dòng từ, đổi con trỏ ảnh hiện hành; ảnh trước vào lịch sử, không sinh apple 1/apple 2 và không thêm dòng apple.
- Khác nghĩa là mục từ khác hợp lệ. Nếu thiếu nghĩa và không thể phân biệt, chỉ đưa dòng mơ hồ vào danh sách cần sửa, không hỏi lại toàn bộ ảnh.
- Lần xuất kể từ khi cập nhật thành công lấy ảnh hiện hành từ danh mục chung, kể cả bài nháp đang mở; làm mới liên kết trước khi xuất. Bài đã nhập Wayground và file đã xuất giữ URL cũ, không tự đổi.
- Không ghi đè/xóa asset Cloudinary cũ. Mỗi phiên bản có URL độc lập; không hứa tên public_id giống nhau cho hai asset.
- Danh mục phải dùng được trên máy khác mà không chuyển JSON/nhập ZIP mỗi ngày. JSON chỉ là sao lưu sự cố. Folder Cloudinary không thay thế danh mục từ→URL.

## 2. Đề xuất xử lý trùng nhanh

Các chi tiết sau là đề xuất mặc định để AI Studio triển khai theo yêu cầu giảm thao tác:

- Cùng mục từ và nội dung file giống hệt ảnh hiện hành: bỏ qua upload, báo tổng số ảnh đã có. Dùng dấu vân tay nội dung khi có; không kết luận giống chỉ dựa vào tên file/kích thước. Ảnh cũ chưa có dấu vân tay không được tự đoán.
- Cùng mục từ nhưng nội dung khác: tải ảnh mới và áp dụng ngay, không hỏi riêng. Tóm tắt sau xử lý: mới / thay / bỏ qua / lỗi.
- Hai ảnh KHÁC NHAU cùng nhắm một mục từ trong cùng lượt: không tự chọn theo thứ tự file. Gom vào một bảng “Cần chọn ảnh”, cho chọn ngay tại dòng, rồi tải phần đã chọn một lượt; các dòng rõ ràng vẫn xử lý bình thường.
- Gom ảnh cũ trong “Xem lịch sử ảnh”; không chen vào thư viện chính, không bắt xử lý lúc tạo bài. Nếu cần khôi phục, chọn ảnh cũ và bấm “Dùng ảnh này”, không tải lại.
- Chưa làm công cụ dọn/xóa cloud hay cảnh báo dung lượng trong đợt này. Không tự xóa bất kỳ ảnh lịch sử nào vì bài cũ còn dùng URL đó.

## 3. Hai luồng thao tác

### Dùng ảnh đã có để tạo bài
1. Nhập/dán từ.
2. Tự lấy ảnh hiện hành từ danh mục dùng chung; chỉ báo thiếu hoặc mơ hồ.
3. Xuất Wayground hoặc định dạng đang hỗ trợ.

### Thêm ảnh lẻ hoặc sửa ảnh thiếu/hỏng
- Ngay dòng từ có nút “📷 Thêm ảnh” hoặc “🔄 Thay ảnh”. Chọn/thả một file, xem trước và bấm “☁️ Tải ảnh lên”; không nhập lại bảng từ, ID_Anh hoặc ZIP và không xác nhận thêm sau upload.
- Cùng cơ chế upload/lưu danh mục/lịch sử như upload nhiều ảnh; không tạo luồng dữ liệu riêng.
- Có thể chọn nhiều dòng thiếu/hỏng rồi bổ sung ảnh một lượt. Với ảnh từ Canva, giữ luồng bảng từ + ZIP + ghép ID_Anh hiện có trong kế hoạch; không bắt người thêm ảnh lẻ đi qua luồng Canva.

## 4. Ảnh hỏng và lỗi Wayground

- Kiểm tra file mở/giải mã được, loại và dung lượng trước upload. Kiểm tra URL trả về có thể tải ảnh thật, không chỉ kiểm tra chuỗi URL.
- Trước xuất, rà thiếu URL và thử tải ảnh; báo riêng “thiếu ảnh”, “không tải được ảnh”, “chưa kiểm tra được do kết nối/quyền truy cập”. Không coi lỗi mạng tạm thời là ảnh hỏng chắc chắn.
- Không hứa kiểm tra trước sẽ phát hiện mọi lỗi Wayground. Nền tảng có thể từ chối ảnh mà trình duyệt vẫn mở được.
- Nếu Wayground báo lỗi ảnh, người dùng tìm đúng từ trong app rồi dùng “🔄 Thay ảnh”; không bắt nhập lại cả bộ. Chọn lại/xuất riêng các dòng cần sửa nếu định dạng hỗ trợ; để cập nhật bài Wayground đã tạo, người dùng sửa ảnh trong bài đó hoặc nhập lại phần/file phù hợp theo khả năng Wayground thực tế.
- Không tuyên bố sửa được bài Wayground từ xa hoặc đồng bộ báo lỗi Wayground tự động nếu chưa có tích hợp được kiểm chứng.
- Upload lỗi giữ ảnh hiện hành cũ, đánh dấu dòng lỗi và cho “Thử lại ảnh lỗi”; không gửi lại các ảnh đã thành công.
- Upload thành công nhưng lưu danh mục chung lỗi: chưa báo hoàn tất, giữ kết quả upload để thử lưu lại, không upload thêm asset trùng.

## 5. Trình tự triển khai sau khi được yêu cầu

1. Kiểm tra bản AI Studio hiện tại: schema mục từ, upload, URL, danh mục dùng chung, luồng xuất Wayground và khả năng sửa/xuất dòng lẻ; không tự đặt tên file code chưa đọc.
2. Xác định chính xác các file thực tế cần sửa rồi bổ sung vào kế hoạch triển khai. Ưu tiên danh mục dùng chung trước; nếu chưa có backend phù hợp, nêu rõ lựa chọn/giới hạn để duyệt, không dùng localStorage như giải pháp xuyên máy.
3. Viết và chạy test lỗi trước cho một dòng/một ảnh hiện hành, thay ảnh không xác nhận, không tác động URL bài cũ, retry không trùng.
4. Sửa đường upload+lưu chung và tái sử dụng cho ảnh lẻ/ZIP. Giữ STT tách biệt ID_Anh, không đổi luồng xuất đang hoạt động.
5. Bổ sung tổng kết lượt upload và bảng gộp xung đột thật; lịch sử tách khỏi luồng chính.
6. Bổ sung kiểm tra ảnh và sửa tại dòng thiếu/hỏng; hướng dẫn tiếng Việt đánh số, trùng tên nút thực tế.
7. Chạy test, build và thử trình duyệt; chỉ báo các kết quả thật. Push/deploy cần yêu cầu riêng.

## 6. Nghiệm thu bắt buộc

- apple/quả táo đã có A; tải B: không popup xác nhận thay, vẫn một dòng, B hiện hành, A trong lịch sử.
- Bài/file xuất trước vẫn URL A; lần xuất sau dùng B, kể cả từ nháp mở trước lúc tải B. URL A vẫn hoạt động.
- Tải lại đúng B: nếu có bằng chứng nội dung trùng thì không thêm asset; tên file giống nhưng nội dung khác không bị bỏ qua sai.
- Hai file khác nhau cho apple trong một lượt: một bảng cần chọn, không chọn âm thầm, không cản các từ khác.
- bat/con dơi và bat/gậy không gộp sai; thiếu nghĩa khi mơ hồ thì báo đúng dòng.
- Máy/trình duyệt sạch tìm apple được B từ danh mục chung, không JSON/ZIP.
- Ảnh lẻ được thêm/thay ngay tại dòng, không yêu cầu ID_Anh hay bảng Canva.
- File hỏng bị chặn trước upload; URL lỗi và URL chưa kiểm tra được có trạng thái khác nhau.
- Lỗi 1 trong nhiều ảnh: thử lại riêng ảnh lỗi, không upload lại ảnh thành công; lỗi lưu danh mục có phục hồi không nhân đôi asset.
- Kiểm chứng nhập Wayground thực tế với quyền truy cập phù hợp; kiểm chứng cách sửa ảnh trong bài cũ hoặc ghi rõ còn chờ. Kiểm tra trình duyệt không thay thế được thử Wayground.

## 7. Giới hạn/rủi ro

- Hai máy sửa cùng mục từ cần kiểm soát phiên bản ghi để không mất cập nhật; xung đột thật báo gộp, không thêm xác nhận cho mọi ảnh.
- Không đặt secret Cloudinary trong frontend. Không thay dịch vụ/đăng ký gói trả phí vì bản bổ sung này.
- Lưu lịch sử tăng dung lượng; xử lý dọn dẹp là đợt riêng, không tự xóa URL bài cũ.
- Đây là yêu cầu và test dự kiến, không phải báo cáo tính năng đã hoạt động.
