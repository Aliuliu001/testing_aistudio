export function imageIdFromFilename(filename) {
  const name = String(filename ?? '').split('/').pop() ?? '';
  const match = name.match(/^(\d+)\.(jpe?g|png|webp|gif)$/i);
  return match && Number(match[1]) > 0 ? String(Number(match[1])) : '';
}

export function matchZipImages(rows, filenames) {
  const byImageId = new Map(); const invalid = []; const duplicateIds = [];
  for (const filename of filenames ?? []) {
    const imageId = imageIdFromFilename(filename);
    if (!imageId) { invalid.push(filename); continue; }
    if (byImageId.has(imageId)) duplicateIds.push(imageId); else byImageId.set(imageId, filename);
  }
  const requested = [...new Set((rows ?? []).map((row) => String(row.imageId ?? '').trim()).filter(Boolean))];
  const mapped = (rows ?? []).filter((row) => requested.includes(String(row.imageId ?? '').trim()) && byImageId.has(String(row.imageId).trim())).map((row) => ({ recordId: row.id ?? '', imageId: String(row.imageId).trim(), file: byImageId.get(String(row.imageId).trim()) }));
  const missing = requested.filter((imageId) => !byImageId.has(imageId));
  const unmatched = [...byImageId.keys()].filter((imageId) => !requested.includes(imageId));
  return { mapped, missing, unmatched, duplicateIds: [...new Set(duplicateIds)], invalid, decodable: byImageId.size - new Set(duplicateIds).size };
}
