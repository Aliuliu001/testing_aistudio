import { toWaygroundRows } from './wayground.js';

export function makeWaygroundWorkbook(rows, XLSX) {
  const sheet = XLSX.utils.aoa_to_sheet(toWaygroundRows(rows));
  sheet['!cols'] = [
    { wch: 40 }, { wch: 22 }, { wch: 24 }, { wch: 24 }, { wch: 24 },
    { wch: 24 }, { wch: 12 }, { wch: 16 }, { wch: 16 }, { wch: 48 }, { wch: 42 },
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, 'Wayground');
  return workbook;
}
