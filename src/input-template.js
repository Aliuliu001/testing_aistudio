export const TEMPLATE_HEADERS = ['STT', 'English', 'Viet', 'ID_Anh', 'IPA', 'Image URL'];
export const TEMPLATE_ROWS = [[1, 'apple', 'quả táo', 1, '/ˈæp.əl/', ''], [2, 'book', 'quyển sách', 2, '/bʊk/', ''], [3, 'cat', 'con mèo', 3, '/kæt/', '']];
export function makeInputTemplate(XLSX) {
  const input = XLSX.utils.aoa_to_sheet([TEMPLATE_HEADERS, ...TEMPLATE_ROWS]);
  input['!cols'] = [{ wch: 8 }, { wch: 22 }, { wch: 24 }, { wch: 10 }, { wch: 16 }, { wch: 42 }];
  const guide = XLSX.utils.aoa_to_sheet([
    ['HƯỚNG DẪN NHẬP TỪ VỰNG'],
    ['Cột bắt buộc', 'English. Các cột khác có thể để trống.'],
    ['Viet', 'Nghĩa tiếng Việt. Mẫu 4 cột cũ vẫn dùng được.'],
    ['ID_Anh', 'Số nguyên dương để ghép đúng tên ảnh: 1 ghép 1.jpg, 1.png hoặc 1.webp. ID_Anh không cần giống STT.'],
    ['Image URL', 'Chỉ điền khi ảnh đã có đường link công khai thật. Không tự tạo URL.'],
  ]);
  guide['!cols'] = [{ wch: 20 }, { wch: 95 }];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, input, 'Nhap_tu_vung'); XLSX.utils.book_append_sheet(wb, guide, 'Huong_dan'); return wb;
}
