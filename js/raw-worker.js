'use strict';
/*
 * Luồng nền giải mã RAW gốc: nhận File, giải mã dữ liệu cảm biến + chuẩn bị tham số GPU,
 * trả về mảng CFA (chuyển quyền sở hữu, không sao chép) để giao diện không bị đứng.
 */
importScripts('rawfull.js', 'camdata.js', 'raw-cr3.js', 'raw-dng.js', 'raw-fujicomp.js', 'raw-sonyll.js');

self.onmessage = async e => {
  const { id, file } = e.data;
  try {
    const u8 = new Uint8Array(await file.arrayBuffer());
    const full = RawFull.decode(u8);
    if (!full) { self.postMessage({ id, raw: null }); return; }
    const raw = RawFull.prepare(full);
    const meta = { label: full.label, make: full.make, model: full.model, orientation: full.orientation };
    self.postMessage({ id, raw, meta }, [raw.cfa.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
