'use strict';
/*
 * Đọc ảnh: JPG/PNG/WebP qua trình duyệt; RAW bằng cách trích ảnh JPEG xem trước lớn nhất được nhúng trong file
 * (CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2, PEF, SRW...). Đọc hướng xoay (orientation) từ TIFF/EXIF.
 */
const RawDec = {
  BROWSER_EXT: ['jpg', 'jpeg', 'png', 'webp', 'avif', 'bmp', 'gif'],

  isImageName(name) {
    const e = U.ext(name);
    return RawDec.BROWSER_EXT.includes(e) || RawDec.RAW_EXT.includes(e);
  },
  RAW_EXT: ['dng', 'cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'raf', 'orf', 'rw2', 'pef', 'srw', 'raw', '3fr', 'iiq', 'erf', 'kdc', 'mos', 'mrw', 'x3f', 'rwl', 'tif', 'tiff'],

  async decode(file, opts = {}) {
    const e = U.ext(file.name);
    if (RawDec.BROWSER_EXT.includes(e)) {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { bitmap: bmp, isRaw: false, note: '' };
    }
    // giải mã dữ liệu cảm biến ở luồng nền, song song với việc tìm ảnh JPEG nhúng bên dưới
    const wantFull = typeof RawFull !== 'undefined' && !opts.preview;
    const job = wantFull ? RawWorker.decode(file).catch(() => undefined) : null; // undefined = luồng nền không chạy được
    const buf = new Uint8Array(await file.arrayBuffer());
    const info = { orientation: 0, cands: [] };
    try { RawDec.parseContainer(buf, info); } catch (err) { console.warn('RAW parse', err); }
    RawDec.scanJpegs(buf, info.cands);
    // loại trùng, chỉ giữ JPEG giải được bằng trình duyệt (baseline/progressive)
    const seen = new Set();
    const list = [];
    for (const c of info.cands) {
      if (seen.has(c.start)) continue; seen.add(c.start);
      const j = RawDec.jpegInfo(buf, c.start, Math.min(buf.length, c.end || buf.length));
      if (!j || ![0xC0, 0xC1, 0xC2].includes(j.sof) || j.w < 160) continue;
      list.push(j);
    }
    list.sort((a, b) => b.w * b.h - a.w * a.h);
    // 1) thử giải mã dữ liệu cảm biến gốc
    let full = null, prep = null;
    if (wantFull) {
      const res = await job;
      if (res === undefined) { // dự phòng: giải mã ngay trên luồng chính
        try { full = RawFull.decode(buf); } catch (err) { console.warn('RAW gốc', err); full = null; }
        if (full) prep = RawFull.prepare(full);
      } else if (res) { full = res.meta; prep = res.raw; }
    }
    if (full) {
      let gain = 2, ref = null;
      for (const j of list.slice().reverse()) { // ảnh xem trước nhỏ nhất ≥ 160px là đủ để đo độ sáng
        try { ref = await createImageBitmap(new Blob([buf.subarray(j.start, j.end)], { type: 'image/jpeg' })); break; } catch (e) { /* tiếp */ }
      }
      if (ref) { gain = RawDec.matchGain(prep, ref); ref.close(); }
      const orientation = full.make === 'Fujifilm' ? (info.orientation || 1) : full.orientation;
      return { raw: prep, gain, orientation, isRaw: true,
        note: `RAW gốc (${full.label}) ${prep.w}×${prep.h}` };
    }
    for (const j of list) {
      try {
        const blob = new Blob([buf.subarray(j.start, j.end)], { type: 'image/jpeg' });
        let bmp = await createImageBitmap(blob, { imageOrientation: info.orientation ? 'none' : 'from-image' });
        if (info.orientation > 1) bmp = await RawDec.orient(bmp, info.orientation);
        return { bitmap: bmp, isRaw: true, note: `RAW: ảnh xem trước nhúng ${j.w}×${j.h}` };
      } catch (err) { /* thử ứng viên tiếp */ }
    }
    throw new Error('Không tìm thấy ảnh xem trước JPEG trong file RAW này (một số DNG từ điện thoại không có). Hãy xuất sang JPG/TIFF 16-bit rồi mở lại.');
  },

  /* Độ lợi phơi sáng nền: khớp độ sáng trung vị với ảnh JPEG máy ảnh nhúng sẵn */
  matchGain(p, ref) {
    const k = Math.min(1, 256 / Math.max(ref.width, ref.height));
    const w = Math.max(1, Math.round(ref.width * k)), h = Math.max(1, Math.round(ref.height * k));
    const cv = new OffscreenCanvas(w, h), ctx = cv.getContext('2d');
    ctx.drawImage(ref, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data, a = [];
    for (let i = 0; i < d.length; i += 4) a.push(0.2126 * Math.pow(d[i] / 255, 2.2) + 0.7152 * Math.pow(d[i + 1] / 255, 2.2) + 0.0722 * Math.pow(d[i + 2] / 255, 2.2));
    const Q = p.period || 2, m = p.m, b = [];
    const step = Math.max(Q, Math.floor(Math.sqrt(p.w * p.h / 60000) / Q) * Q);
    for (let y = 0; y + Q <= p.h; y += step) for (let x = 0; x + Q <= p.w; x += step) {
      const c = [0, 0, 0], n = [0, 0, 0];
      for (let i = 0; i < Q * Q; i++) { const v = (p.cfa[(p.cy + y + Math.floor(i / Q)) * p.W + p.cx + x + (i % Q)] - p.blk[i]) * p.mul[i]; c[p.pat[i]] += Math.min(1, Math.max(0, v)); n[p.pat[i]]++; }
      const r = c[0] / n[0], g = c[1] / n[1], bl = c[2] / n[2];
      b.push(0.2126 * (m[0] * r + m[1] * g + m[2] * bl) + 0.7152 * (m[3] * r + m[4] * g + m[5] * bl) + 0.0722 * (m[6] * r + m[7] * g + m[8] * bl));
    }
    const med = v => { v.sort((x, y) => x - y); return v[v.length >> 1] || 1e-4; };
    return U.clamp(med(a) / Math.max(1e-4, med(b)), 0.25, 16);
  },

  async orient(bmp, o) {
    const w = bmp.width, h = bmp.height, swap = o >= 5;
    const cv = new OffscreenCanvas(swap ? h : w, swap ? w : h);
    const ctx = cv.getContext('2d');
    switch (o) {
      case 2: ctx.transform(-1, 0, 0, 1, w, 0); break;
      case 3: ctx.transform(-1, 0, 0, -1, w, h); break;
      case 4: ctx.transform(1, 0, 0, -1, 0, h); break;
      case 5: ctx.transform(0, 1, 1, 0, 0, 0); break;
      case 6: ctx.transform(0, 1, -1, 0, h, 0); break;
      case 7: ctx.transform(0, -1, -1, 0, h, w); break;
      case 8: ctx.transform(0, -1, 1, 0, 0, w); break;
    }
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    return cv.transferToImageBitmap();
  },

  /* ---- TIFF / RAF / CR3 ---- */
  parseContainer(u8, info) {
    const s = String.fromCharCode(...u8.subarray(0, 16));
    if (s.startsWith('FUJIFILMCCD-RAW')) {
      const dv = new DataView(u8.buffer, u8.byteOffset);
      const off = dv.getUint32(84), len = dv.getUint32(88);
      info.cands.push({ start: off, end: off + len });
      // phần JPEG có EXIF -> đọc orientation từ nó
      const t = RawDec.findTiffInJpeg(u8, off);
      if (t >= 0) RawDec.parseTiff(u8, t, info, true);
      return;
    }
    if ((u8[0] === 0x49 && u8[1] === 0x49) || (u8[0] === 0x4D && u8[1] === 0x4D)) {
      RawDec.parseTiff(u8, 0, info, false);
      return;
    }
    if (s.slice(4, 8) === 'ftyp') { // CR3 (ISO BMFF): tìm hộp CMT1 chứa TIFF IFD0
      const idx = RawDec.indexOf(u8, [0x43, 0x4D, 0x54, 0x31], 0, Math.min(u8.length, 1 << 20));
      if (idx > 0) RawDec.parseTiff(u8, idx + 4, info, true);
    }
  },
  findTiffInJpeg(u8, off) {
    // APP1 "Exif\0\0"
    let p = off + 2;
    for (let i = 0; i < 20 && p < u8.length - 4; i++) {
      if (u8[p] !== 0xFF) return -1;
      const m = u8[p + 1], len = (u8[p + 2] << 8) | u8[p + 3];
      if (m === 0xE1 && u8[p + 4] === 0x45 && u8[p + 5] === 0x78) return p + 10;
      if (m === 0xDA) return -1;
      p += 2 + len;
    }
    return -1;
  },
  parseTiff(u8, base, info, onlyOrientation) {
    const le = u8[base] === 0x49;
    const dv = new DataView(u8.buffer, u8.byteOffset);
    const r16 = o => dv.getUint16(base + o, le), r32 = o => dv.getUint32(base + o, le);
    const typeSize = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };
    const visited = new Set();
    const readIFD = (off, depth, isFirst) => {
      if (!off || off + 2 > u8.length - base || visited.has(off) || depth > 4) return;
      visited.add(off);
      const n = r16(off);
      if (n > 1000) return;
      const tags = {};
      for (let i = 0; i < n; i++) {
        const e = off + 2 + i * 12;
        const tag = r16(e), type = r16(e + 2), count = r32(e + 4);
        const size = (typeSize[type] || 1) * count;
        const valOff = size <= 4 ? e + 8 : r32(e + 8);
        const val = idx => (type === 3 ? r16(valOff + idx * 2) : r32(valOff + idx * 4));
        tags[tag] = { type, count, valOff, val, size };
      }
      if (isFirst && tags[0x112]) info.orientation = tags[0x112].val(0);
      if (onlyOrientation) return;
      if (tags[0x201] && tags[0x202]) {
        const s = tags[0x201].val(0) + base, l = tags[0x202].val(0);
        info.cands.push({ start: s, end: s + l });
      }
      const comp = tags[0x103] ? tags[0x103].val(0) : 0;
      if ((comp === 6 || comp === 7 || comp === 99) && tags[0x111] && tags[0x117] && tags[0x111].count === 1) {
        const s = tags[0x111].val(0) + base, l = tags[0x117].val(0);
        info.cands.push({ start: s, end: s + l });
      }
      if (tags[0x2E]) { // RW2 JpgFromRaw
        info.cands.push({ start: tags[0x2E].valOff + base, end: tags[0x2E].valOff + base + tags[0x2E].count });
      }
      if (tags[0x14A]) for (let i = 0; i < Math.min(tags[0x14A].count, 8); i++) readIFD(tags[0x14A].val(i), depth + 1, false);
      if (tags[0x8769]) readIFD(tags[0x8769].val(0), depth + 1, false);
      const next = r32(off + 2 + n * 12);
      if (next) readIFD(next, depth, false);
    };
    readIFD(r32(4), 0, true);
  },
  indexOf(u8, pat, from, to) {
    outer: for (let i = from; i < to - pat.length; i++) {
      for (let j = 0; j < pat.length; j++) if (u8[i + j] !== pat[j]) continue outer;
      return i;
    }
    return -1;
  },

  /* Quét tìm mọi điểm bắt đầu JPEG (FFD8FF) */
  scanJpegs(u8, cands) {
    let found = 0;
    for (let i = 0; i < u8.length - 3 && found < 300; i++) {
      if (u8[i] === 0xFF && u8[i + 1] === 0xD8 && u8[i + 2] === 0xFF) {
        const m = u8[i + 3];
        if (m === 0xDB || m === 0xC4 || m === 0xE0 || m === 0xE1 || m === 0xC0 || m === 0xC2 || m === 0xDD || m === 0xFE || m === 0xEE) {
          cands.push({ start: i }); found++;
        }
      }
    }
  },

  /* Duyệt cấu trúc marker JPEG để biết kích thước, loại SOF và điểm kết thúc */
  jpegInfo(u8, start, maxEnd) {
    if (u8[start] !== 0xFF || u8[start + 1] !== 0xD8) return null;
    let p = start + 2, w = 0, h = 0, sof = 0;
    const be16 = o => (u8[o] << 8) | u8[o + 1];
    let guard = 0;
    while (p < maxEnd - 1 && guard++ < 100000) {
      if (u8[p] !== 0xFF) return null;
      const m = u8[p + 1];
      if (m === 0xFF) { p++; continue; }
      if (m === 0xD9) return w ? { start, end: p + 2, w, h, sof } : null;
      if (m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { p += 2; continue; }
      const len = be16(p + 2);
      if (len < 2) return null;
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
        sof = m; h = be16(p + 5); w = be16(p + 7);
      }
      p += 2 + len;
      if (m === 0xDA) {
        // dữ liệu entropy: tìm marker kế tiếp
        while (p < maxEnd - 1) {
          if (u8[p] === 0xFF) {
            const n = u8[p + 1];
            if (n === 0x00 || (n >= 0xD0 && n <= 0xD7) || n === 0xFF) { p += n === 0xFF ? 1 : 2; continue; }
            break;
          }
          p++;
        }
      }
    }
    // không thấy EOI nhưng đã có SOF: dùng đến maxEnd
    return w && sof ? { start, end: maxEnd, w, h, sof } : null;
  },
};

/* Luồng nền (Web Worker) cho giải mã RAW gốc. Khi không tạo được (mở bằng file://, trình duyệt chặn)
 * thì decode() bị từ chối và RawDec tự giải mã trên luồng chính. */
const RawWorker = {
  w: null, broken: false, seq: 0, jobs: new Map(),
  get() {
    if (RawWorker.broken) return null;
    if (RawWorker.w) return RawWorker.w;
    if (typeof Worker === 'undefined' || location.protocol === 'file:') { RawWorker.broken = true; return null; }
    try {
      const w = new Worker('js/raw-worker.js');
      w.onmessage = e => {
        const j = RawWorker.jobs.get(e.data.id); if (!j) return;
        RawWorker.jobs.delete(e.data.id);
        if (e.data.error) { console.warn('RAW gốc (luồng nền)', e.data.error); j.resolve(null); }
        else j.resolve(e.data.raw ? { raw: e.data.raw, meta: e.data.meta } : null);
      };
      w.onerror = ev => { // không tải được script của luồng nền: chuyển hẳn về luồng chính
        ev.preventDefault(); RawWorker.broken = true; RawWorker.w = null; w.terminate();
        for (const j of RawWorker.jobs.values()) j.reject(new Error('worker'));
        RawWorker.jobs.clear();
      };
      RawWorker.w = w;
      return w;
    } catch (err) { RawWorker.broken = true; return null; }
  },
  decode(file) {
    const w = RawWorker.get();
    if (!w) return Promise.reject(new Error('no worker'));
    const id = ++RawWorker.seq;
    return new Promise((resolve, reject) => { RawWorker.jobs.set(id, { resolve, reject }); w.postMessage({ id, file }); });
  },
};
