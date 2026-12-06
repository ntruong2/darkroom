'use strict';
/*
 * Giải mã dữ liệu cảm biến RAW gốc (không qua ảnh xem trước nhúng):
 *  - Sony ARW: cRAW nén (ARW2, 8 bit/điểm ảnh) và không nén 14/12-bit
 *  - Panasonic RW2: định dạng nén cổ điển 12-bit (RawFormat 4, ví dụ GH5, G9, GX9…)
 * Trả về lưới Bayer (Uint16) + mức đen/trắng + cân bằng trắng + ma trận màu.
 * Khử khảm, cân bằng trắng và đổi không gian màu chạy trên GPU (renderer.setRaw).
 */
const RawFull = {
  /* Ma trận XYZ -> camera (×10000), theo bảng adobe_coeff của dcraw/LibRaw */
  CAM_XYZ: {
    'ILCE-7M3': [7374, -2389, -551, -5435, 13162, 2519, -1006, 1795, 6552],
    'ILCE-7RM3': [6640, -1847, -503, -5238, 13010, 2474, -993, 1673, 6527],
    'ILCE-7M2': [5271, -712, -347, -6153, 13653, 2763, -1601, 2366, 7242],
    'ILCE-6000': [5991, -1456, -455, -4764, 12135, 2980, -707, 1425, 6701],
    'EOS 5D Mark III': [6722, -635, -963, -4287, 12460, 2028, -908, 2162, 5668],
    'D750': [9020, -2890, -715, -4535, 12436, 2348, -934, 1919, 7086],
    'X-T3': [13426, -6334, -1177, -4244, 12136, 2371, -580, 1303, 5980],
    'X-T30': [13426, -6334, -1177, -4244, 12136, 2371, -580, 1303, 5980],
    'DC-GH5': [7641, -2336, -605, -3218, 11299, 2187, -485, 1338, 5121],
    'DC-G9': [7685, -2375, -634, -3687, 11700, 2249, -748, 1546, 5111],
    'DC-GX9': [7564, -2263, -606, -3148, 11239, 2177, -540, 1435, 4853],
  },

  /* ---------- đọc TIFF ---------- */
  tiff(u8, base = 0) {
    const le = u8[base] === 0x49;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const r16 = o => dv.getUint16(base + o, le), r32 = o => dv.getUint32(base + o, le);
    const TS = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };
    const ifds = [], seen = new Set();
    const parse = off => {
      if (!off || off + 2 > u8.length - base) return null;
      const n = r16(off);
      if (n > 1000) return null;
      const tags = { _n: n };
      for (let i = 0; i < n; i++) {
        const e = off + 2 + i * 12;
        const tag = r16(e), type = r16(e + 2), count = r32(e + 4);
        const size = (TS[type] || 1) * count;
        const vo = size <= 4 ? e + 8 : r32(e + 8);
        tags[tag] = {
          type, count, off: vo + base,
          v(i = 0) {
            const o = vo + i * (TS[type] || 1);
            switch (type) {
              case 3: return r16(o);
              case 8: return dv.getInt16(base + o, le);
              case 4: case 13: return r32(o);
              case 9: return dv.getInt32(base + o, le);
              case 5: return r32(o) / (r32(o + 4) || 1);
              case 10: return dv.getInt32(base + o, le) / (dv.getInt32(base + o + 4, le) || 1);
              default: return u8[base + o];
            }
          },
          str() { let s = ''; for (let i = 0; i < count; i++) { const c = u8[base + vo + i]; if (!c) break; s += String.fromCharCode(c); } return s.trim(); },
        };
      }
      return tags;
    };
    const read = (off, depth) => {
      if (!off || seen.has(off) || depth > 3) return;
      seen.add(off);
      const tags = parse(off);
      if (!tags) return;
      ifds.push(tags);
      const n = tags._n;
      if (tags[0x14A]) for (let i = 0; i < Math.min(tags[0x14A].count, 8); i++) read(tags[0x14A].v(i), depth + 1);
      read(r32(off + 2 + n * 12), depth);
    };
    read(r32(4), 0);
    return { ifds, le, dv, at: parse, base };
  },

  /* Thử giải mã; trả null nếu định dạng chưa hỗ trợ (khi đó dùng ảnh xem trước nhúng) */
  decode(u8) {
    const r = RawFull._decode(u8);
    if (r && !r.camXyz) r.camXyz = RawFull.lookupXyz(r.make, r.model);
    return r;
  },
  /* Tìm ma trận màu theo hãng + tên máy (khớp tiền tố dài nhất, như LibRaw) trong bảng camdata.js */
  lookupXyz(make, model) {
    if (!model) return null;
    let m = String(model).trim()
      .replace(/^(canon|nikon|sony|fujifilm|panasonic)\s+/i, '')
      .replace(/^(EOS .*?)m2$/i, '$1 Mark II').replace(/^(EOS .*?)m3$/i, '$1 Mark III');
    // máy chưa có trong bảng: dùng ma trận của máy cùng cảm biến
    m = m.replace(/^GFX(\d)/i, 'GFX $1'); // 'GFX50S II' -> 'GFX 50S II' như bảng LibRaw
    m = ({ 'X-T5': 'X-H2', 'X-T50': 'X-H2' })[m] || m;
    if (RawFull.CAM_XYZ[m]) return RawFull.CAM_XYZ[m];
    const list = RawFull.CAM_DB && RawFull.CAM_DB[(make || '').replace(/^./, c => c.toUpperCase())];
    if (!list) return null;
    const lm = m.toLowerCase();
    let best = null;
    for (const e of list) if (lm.startsWith(e[0].toLowerCase()) && (!best || e[0].length > best[0].length)) best = e;
    return best ? best.slice(1) : null;
  },
  _decode(u8) {
    if (u8.length < 16) return null;
    if (String.fromCharCode(...u8.subarray(0, 15)) === 'FUJIFILMCCD-RAW') return RawFull.fuji(u8);
    // Canon CR3 (ISO BMFF, thương hiệu 'crx ') — raw-cr3.js
    if (String.fromCharCode(...u8.subarray(4, 12)) === 'ftypcrx ') return RawFull.cr3 ? RawFull.cr3(u8) : null;
    const isTiff = (u8[0] === 0x49 && u8[1] === 0x49) || (u8[0] === 0x4D && u8[1] === 0x4D);
    if (!isTiff) return null;
    const T = RawFull.tiff(u8);
    const t0 = T.ifds[0] || {};
    // DNG (thẻ DNGVersion) — raw-dng.js
    if (t0[0xC612]) return RawFull.dng ? RawFull.dng(u8, T) : null;
    const make = t0[0x10F] ? t0[0x10F].str() : '';
    if (u8[2] === 0x55 && u8[0] === 0x49) return RawFull.panasonic(u8, T);
    if (/sony/i.test(make)) return RawFull.sony(u8, T);
    if (/canon/i.test(make) && u8[8] === 0x43 && u8[9] === 0x52) return RawFull.canon(u8, T);
    if (/nikon/i.test(make)) return RawFull.nikon(u8, T);
    return null;
  },

  /* ---------- tiện ích ---------- */
  exif(T) { const t0 = T.ifds[0]; return t0 && t0[0x8769] ? T.at(t0[0x8769].v()) : null; },
  /* Mức trắng: nếu nhiều điểm dồn ở giá trị cao nhất (vùng cháy) thì lấy giá trị đó, nếu không dùng mức tối đa theo số bit */
  whiteFrom(cfa, W, cx, cy, cw, ch, bitMax) {
    let mx = 0;
    for (let y = cy; y < cy + ch; y += 3) { const r = y * W; for (let x = cx; x < cx + cw; x += 3) if (cfa[r + x] > mx) mx = cfa[r + x]; }
    const lo = mx - Math.max(4, mx >> 7);
    let n = 0, tot = 0;
    for (let y = cy; y < cy + ch; y += 3) { const r = y * W; for (let x = cx; x < cx + cw; x += 3) { tot++; if (cfa[r + x] >= lo) n++; } }
    return n > tot * 0.0003 ? Math.min(lo, bitMax) : bitMax;
  },
  /* Bảng tra Huffman 16 bit: (độ dài << 8) | ký hiệu */
  huff(counts, syms) {
    const t = new Uint16Array(65536);
    let code = 0, k = 0;
    for (let len = 1; len <= 16; len++) {
      for (let i = 0; i < counts[len - 1]; i++, k++) {
        const sh = 16 - len, start = code << sh, end = start + (1 << sh);
        for (let c = start; c < end && c < 65536; c++) t[c] = (len << 8) | syms[k];
        code++;
      }
      code <<= 1;
    }
    return t;
  },
  /* Bộ đọc bit (bit cao trước); stuff = bỏ byte 00 sau FF như JPEG */
  bits(u8, pos, stuff) {
    const B = { buf: 0, n: 0, pos };
    B.fill = () => {
      while (B.n <= 24) {
        let b = 0;
        if (B.pos < u8.length) {
          b = u8[B.pos];
          if (stuff && b === 0xFF) { if (u8[B.pos + 1] === 0) B.pos += 2; else b = 0; }
          else B.pos++;
        }
        B.buf = ((B.buf << 8) | b) >>> 0; B.n += 8;
      }
    };
    B.get = k => { if (!k) return 0; if (B.n < k) B.fill(); B.n -= k; return (B.buf >>> B.n) & ((1 << k) - 1); };
    B.peek16 = () => { if (B.n < 16) B.fill(); return (B.buf >>> (B.n - 16)) & 0xffff; };
    return B;
  },

  /* ---------- JPEG không mất dữ liệu (Canon CR2) ---------- */
  ljpeg(u8, off) {
    let p = off + 2, P = 0, H = 0, W = 0, nc = 0, pred = 0;
    const tabs = [], comp = [];
    while (p < u8.length - 4) {
      if (u8[p] !== 0xFF) { p++; continue; }
      const mk = u8[p + 1], len = (u8[p + 2] << 8) | u8[p + 3];
      if (mk === 0xC4) {
        let q = p + 4;
        while (q < p + 2 + len) {
          const id = u8[q] & 0x0f, counts = u8.subarray(q + 1, q + 17);
          let tot = 0; for (const c of counts) tot += c;
          tabs[id] = RawFull.huff(counts, u8.subarray(q + 17, q + 17 + tot));
          q += 17 + tot;
        }
      } else if (mk === 0xC3) {
        P = u8[p + 4]; H = (u8[p + 5] << 8) | u8[p + 6]; W = (u8[p + 7] << 8) | u8[p + 8]; nc = u8[p + 9];
      } else if (mk === 0xDA) {
        const ns = u8[p + 4];
        for (let i = 0; i < ns; i++) comp[i] = u8[p + 6 + i * 2] >> 4;
        pred = u8[p + 5 + ns * 2];
        p += 2 + len;
        break;
      }
      p += 2 + len;
    }
    if (!H || !W || !nc || pred !== 1) return null;
    const rw = W * nc, out = new Uint16Array(H * rw);
    const vp = new Int32Array(nc).fill(1 << (P - 1)), T = comp.map(c => tabs[c]);
    // bộ đọc bit viết thẳng trong vòng lặp (nhanh hơn gọi hàm cho từng mẫu)
    const end = u8.length;
    let buf = 0, n = 0, pos = p;
    for (let row = 0; row < H; row++) {
      const ro = row * rw;
      for (let col = 0, c = 0; col < rw; col++) {
        if (n < 16) {
          while (n <= 24) {
            let b = 0;
            if (pos < end) { b = u8[pos]; if (b === 0xFF) { if (u8[pos + 1] === 0) pos += 2; else b = 0; } else pos++; }
            buf = ((buf << 8) | b) >>> 0; n += 8;
          }
        }
        const h = T[c][(buf >>> (n - 16)) & 0xffff];
        n -= h >> 8;
        const s = h & 0xff;
        let diff = 0;
        if (s === 16) diff = -32768;
        else if (s) {
          if (n < s) {
            while (n <= 24) {
              let b = 0;
              if (pos < end) { b = u8[pos]; if (b === 0xFF) { if (u8[pos + 1] === 0) pos += 2; else b = 0; } else pos++; }
              buf = ((buf << 8) | b) >>> 0; n += 8;
            }
          }
          n -= s;
          diff = (buf >>> n) & ((1 << s) - 1);
          if (diff < (1 << (s - 1))) diff -= (1 << s) - 1;
        }
        if (col < nc) { const v = vp[c] + diff; vp[c] = v; out[ro + col] = v; }
        else out[ro + col] = out[ro + col - nc] + diff;
        if (++c === nc) c = 0;
      }
    }
    return { data: out, H, W: rw, P };
  },

  /* ---------- Canon CR2 ---------- */
  canon(u8, T) {
    const t0 = T.ifds[0];
    const model = t0[0x110] ? t0[0x110].str().replace(/^Canon\s+/i, '') : '';
    const R = T.ifds.find(t => t[0xC640]) || T.ifds[3];
    if (!R || !R[0x111]) return null;
    const lj = RawFull.ljpeg(u8, R[0x111].v());
    if (!lj) return null;
    const ex = RawFull.exif(T), mn = ex && ex[0x927C] ? T.at(ex[0x927C].off) : null;
    const W = lj.W, H = lj.H;
    let cfa = lj.data;
    if (R[0xC640] && R[0xC640].v(0)) { // ghép các lát cắt dọc
      const s0 = R[0xC640].v(0), s1 = R[0xC640].v(1), s2 = R[0xC640].v(2);
      // mỗi lát là H hàng × độ rộng lát, nằm liền nhau trong dữ liệu: chép theo khối
      const o = new Uint16Array(W * H);
      let src = 0;
      for (let i = 0; i <= s0; i++) {
        const sw = i < s0 ? s1 : s2, x0 = i * s1;
        if (x0 + sw > W) break;
        for (let row = 0; row < H; row++, src += sw) o.set(cfa.subarray(src, src + sw), row * W + x0);
      }
      cfa = o;
    }
    let cx = 0, cy = 0, cw = W, ch = H;
    if (mn && mn[0xE0] && mn[0xE0].count >= 9) {
      const si = i => mn[0xE0].v(i);
      if (si(1) === W && si(2) === H) { cx = si(5); cy = si(6); cw = si(7) - cx + 1; ch = si(8) - cy + 1; }
    }
    cx += cx & 1; cy += cy & 1; cw -= cw & 1; ch -= ch & 1;
    let black = 0; // trung bình vùng che sáng bên trái
    if (cx > 12) {
      let s = 0, n = 0;
      for (let y = cy; y < cy + ch; y += 4) for (let x = 4; x < cx - 6; x++) { s += cfa[y * W + x]; n++; }
      black = n ? s / n : 0;
    }
    const white = RawFull.whiteFrom(cfa, W, cx, cy, cw, ch, (1 << lj.P) - 1);
    let wb = null;
    if (mn && mn[0x4001] && mn[0x4001].count > 500) {
      const c = mn[0x4001].count;
      const idx = c === 582 ? 25 : c === 653 ? 34 : c === 5120 ? 71 : 63;
      const a = [0, 1, 2, 3].map(i => mn[0x4001].v(idx + i));
      if (a[0] > 100 && a[1] > 100 && a[3] > 100) wb = [a[0], (a[1] + a[2]) / 2, a[3]];
    }
    return {
      make: 'Canon', model, W, H, cfa, cx, cy, cw, ch, pat: [0, 1, 1, 2], black: [black, black, black, black], white, wb,
      orientation: t0[0x112] ? t0[0x112].v() : 1, camXyz: RawFull.CAM_XYZ[model] || null, label: `Canon CR2 ${lj.P}-bit`,
    };
  },

  /* ---------- Nikon NEF ---------- */
  NIKON_TREE: [
    [0, 1, 5, 1, 1, 1, 1, 1, 1, 2, 0, 0, 0, 0, 0, 0, 5, 4, 3, 6, 2, 7, 1, 0, 8, 9, 11, 10, 12],
    [0, 1, 5, 1, 1, 1, 1, 1, 1, 2, 0, 0, 0, 0, 0, 0, 0x39, 0x5a, 0x38, 0x27, 0x16, 5, 4, 3, 2, 1, 0, 11, 12, 12],
    [0, 1, 4, 2, 3, 1, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 4, 6, 3, 7, 2, 8, 1, 9, 0, 10, 11, 12],
    [0, 1, 4, 3, 1, 1, 1, 1, 1, 2, 0, 0, 0, 0, 0, 0, 5, 6, 4, 7, 8, 3, 9, 2, 1, 0, 10, 11, 12, 13, 14],
    [0, 1, 5, 1, 1, 1, 1, 1, 1, 1, 2, 0, 0, 0, 0, 0, 8, 0x5c, 0x4b, 0x3a, 0x29, 7, 6, 5, 4, 3, 2, 1, 0, 13, 14],
    [0, 1, 4, 2, 2, 3, 1, 2, 0, 0, 0, 0, 0, 0, 0, 0, 7, 6, 8, 5, 9, 4, 10, 3, 11, 12, 2, 0, 1, 13, 14],
  ],
  nikon(u8, T) {
    const t0 = T.ifds[0];
    const model = t0[0x110] ? t0[0x110].str().replace(/^NIKON\s+/i, '') : '';
    const R = T.ifds.find(t => t[0x103] && (t[0x103].v() === 34713 || t[0x103].v() === 1) && t[0x106] && t[0x106].v() === 32803);
    if (!R) return null;
    const W = R[0x100].v(), H = R[0x101].v(), bps = R[0x102].v(), comp = R[0x103].v();
    const off = R[0x111].v(), len = R[0x117].v();
    const ex = RawFull.exif(T);
    if (!ex || !ex[0x927C]) return null;
    const mo = ex[0x927C].off;
    if (String.fromCharCode(...u8.subarray(mo, mo + 5)) !== 'Nikon') return null;
    const MT = RawFull.tiff(u8, mo + 10), mn = MT.at(MT.dv.getUint32(mo + 14, MT.le));
    if (!mn) return null;
    const cfa = new Uint16Array(W * H);
    if (comp === 1) {
      if (len < W * H * 2) return null;
      for (let i = 0; i < W * H; i++) cfa[i] = T.dv.getUint16(off + i * 2, T.le);
    } else {
      if (!mn[0x96]) return null;
      const m0 = mn[0x96].off, g2 = o => MT.dv.getUint16(o, MT.le);
      const ver0 = u8[m0], ver1 = u8[m0 + 1];
      let q = m0 + 2;
      if (ver0 === 0x49 || ver1 === 0x58) q += 2110;
      let tree = ver0 === 0x46 ? 2 : 0;
      if (bps === 14) tree += 3;
      const vpred = [[g2(q), g2(q + 2)], [g2(q + 4), g2(q + 6)]]; q += 8;
      const max = (1 << bps) & 0x7fff, csize = g2(q); q += 2;
      const curve = new Uint16Array(0x10000);
      for (let i = 0; i < curve.length; i++) curve[i] = i;
      let step = 0, split = 0;
      if (csize > 1) step = Math.floor(max / (csize - 1));
      if (ver0 === 0x44 && ver1 === 0x20 && step > 0) {
        for (let i = 0; i < csize; i++) curve[i * step] = g2(q + i * 2);
        for (let i = 0; i < max; i++) { const r = i % step, a = i - r; curve[i] = Math.floor((curve[a] * (step - r) + curve[a + step] * r) / step); }
        split = g2(m0 + 562);
      } else if (ver0 !== 0x46 && csize <= 0x4001) {
        for (let i = 0; i < csize; i++) curve[i] = g2(q + i * 2);
      }
      const mk = t => { const a = RawFull.NIKON_TREE[t]; return RawFull.huff(a.slice(0, 16), a.slice(16)); };
      let huff = mk(tree);
      const end = u8.length;
      let buf = 0, n = 0, pos = off, h0 = 0, h1 = 0;
      for (let row = 0; row < H; row++) {
        if (split && row === split) huff = mk(tree + 1);
        const ro = row * W, vp = vpred[row & 1];
        for (let col = 0; col < W; col++) {
          if (n < 16) while (n <= 24) { buf = ((buf << 8) | (pos < end ? u8[pos++] : 0)) >>> 0; n += 8; }
          const h = huff[(buf >>> (n - 16)) & 0xffff];
          n -= h >> 8;
          const i = h & 0xff, ln = i & 15, shl = i >> 4, k = ln - shl;
          let g = 0;
          if (k > 0) {
            if (n < k) while (n <= 24) { buf = ((buf << 8) | (pos < end ? u8[pos++] : 0)) >>> 0; n += 8; }
            n -= k; g = (buf >>> n) & ((1 << k) - 1);
          }
          let diff = (((g << 1) + 1) << shl) >> 1;
          if ((diff & (1 << (ln - 1))) === 0) diff -= (1 << ln) - (shl ? 0 : 1);
          let v;
          if (col < 2) { vp[col] = (vp[col] + diff) & 0xffff; v = vp[col]; if (col) h1 = v; else h0 = v; }
          else if (col & 1) v = h1 = (h1 + diff) & 0xffff;
          else v = h0 = (h0 + diff) & 0xffff;
          if (v >= 0x8000) v -= 0x10000;
          cfa[ro + col] = curve[v < 0 ? 0 : v > 0x3fff ? 0x3fff : v];
        }
      }
    }
    let pat = [0, 1, 1, 2];
    if (R[0x828E] && R[0x828E].count === 4) pat = [0, 1, 2, 3].map(i => R[0x828E].v(i));
    let blk = 0;
    if (mn[0x3D] && mn[0x3D].count >= 4) blk = mn[0x3D].v(0) / (bps === 12 ? 4 : 1);
    let wb = null;
    if (mn[0x0C] && mn[0x0C].count >= 2) { const r = mn[0x0C].v(0), b = mn[0x0C].v(1); if (r > 0.3 && b > 0.3) wb = [r, 1, b]; }
    const white = RawFull.whiteFrom(cfa, W, 0, 0, W, H, (1 << bps) - 1);
    return {
      make: 'Nikon', model, W, H, cfa, cx: 0, cy: 0, cw: W - (W & 1), ch: H - (H & 1), pat, black: [blk, blk, blk, blk], white, wb,
      orientation: t0[0x112] ? t0[0x112].v() : 1, camXyz: RawFull.CAM_XYZ[model] || null, label: `Nikon NEF ${bps}-bit`,
    };
  },

  /* ---------- Fujifilm RAF không nén (X-Trans hoặc Bayer) ---------- */
  fuji(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const model = String.fromCharCode(...u8.subarray(28, 60)).replace(/\0[\s\S]*$/, '').trim();
    const hdr = dv.getUint32(92, false), cfaOff = dv.getUint32(100, false);
    let top = 0, left = 0, ch = 0, cw = 0, xt = null, wb = null;
    const n = dv.getUint32(hdr, false);
    for (let i = 0, p = hdr + 4; i < n && p < u8.length - 4; i++) {
      const tag = dv.getUint16(p, false), len = dv.getUint16(p + 2, false), v = p + 4;
      const s = k => dv.getUint16(v + k * 2, false);
      if (tag === 0x110) { top = s(0); left = s(1); }
      else if (tag === 0x111) { ch = s(0); cw = s(1); }
      else if (tag === 0x131 && len === 36) { xt = new Array(36); for (let c = 0; c < 36; c++) xt[35 - c] = u8[v + c] & 3; }
      else if (tag === 0x2FF0) wb = [s(1), s(0), s(3)];
      p += 4 + len;
    }
    if (!(u8[cfaOff] === 0x49 && u8[cfaOff + 1] === 0x49)) return null;
    const T = RawFull.tiff(u8, cfaOff), t0 = T.ifds[0];
    if (!t0 || !t0[0xF000]) return null;
    const F = T.at(t0[0xF000].v());
    if (!F) return null;
    const g = (t, i = 0) => (F[t] ? F[t].v(i) : 0);
    const W = g(0xF001), H = g(0xF002), bps = g(0xF003) || 14;
    const off = cfaOff + g(0xF007), len = g(0xF008);
    if (!W || !H || off >= u8.length) return null;
    let cfa, compressed = false;
    if (len >= W * H * 2 && off + W * H * 2 <= u8.length) {
      cfa = new Uint16Array(W * H);
      for (let i = 0; i < W * H; i++) cfa[i] = dv.getUint16(off + i * 2, true);
    } else {
      // RAF nén — raw-fujicomp.js; trả Uint16Array W*H hoặc null
      cfa = RawFull.fujiComp ? RawFull.fujiComp(u8.subarray(off, Math.min(u8.length, off + len)), W, H, bps, xt) : null;
      if (!cfa) return null;
      compressed = true;
    }
    const black = F[0xF00A] ? g(0xF00A) : 1024;
    if (F[0xF00E] && F[0xF00E].count >= 3) wb = [g(0xF00E, 1), g(0xF00E, 0), g(0xF00E, 2)];
    if (!cw || !ch) { cw = W - left; ch = H - top; }
    const white = RawFull.whiteFrom(cfa, W, left, top, cw, ch, (1 << bps) - 1);
    const base = { make: 'Fujifilm', model, W, H, cfa, cx: left, cy: top, cw, ch, black: [black, black, black, black], white, wb,
      orientation: 1, camXyz: RawFull.CAM_XYZ[model] || null };
    if (xt) return { ...base, period: 6, pat: xt, label: `Fujifilm X-Trans ${bps}-bit${compressed ? ' nén' : ''}` };
    return { ...base, pat: [0, 1, 1, 2], label: `Fujifilm RAF ${bps}-bit${compressed ? ' nén' : ''}` };
  },

  /* ---------- Sony ARW ---------- */
  sony(u8, T) {
    const t0 = T.ifds[0];
    const model = t0[0x110] ? t0[0x110].str() : '';
    const R = T.ifds.find(t => t[0x103] && [32767, 1, 7].includes(t[0x103].v()) && t[0x106] && t[0x106].v() === 32803);
    if (!R) return null;
    const W = R[0x100].v(), H = R[0x101].v(), comp = R[0x103].v(), bps = R[0x102].v();
    let cfa, white = 16383;
    if (comp === 7) {
      // Sony nén lossless (JPEG không mất dữ liệu theo ô) — raw-sonyll.js; trả Uint16Array W*H hoặc null
      cfa = RawFull.sonyLossless ? RawFull.sonyLossless(u8, T, R) : null;
      if (!cfa) return null;
      white = (1 << bps) - 1;
    }
    const off = R[0x111] ? R[0x111].v() : 0, len = R[0x117] ? R[0x117].v() : 0;
    if (comp !== 7 && off + len > u8.length) return null;
    if (comp === 7) { /* đã giải mã ở trên */ } else if (comp === 32767 && len >= W * H && len < W * H * 1.5) {
      // cRAW: mỗi khối 16 byte chứa 16 điểm cùng màu (cột cách 2)
      const curve = new Uint16Array(0x4001);
      for (let i = 0; i < curve.length; i++) curve[i] = i;
      const sc = [0, 0, 0, 0, 0, 4095];
      if (R[0x7010]) for (let c = 0; c < 4; c++) sc[c + 1] = (R[0x7010].v(c) >> 2) & 0xfff;
      for (let i = 0; i < 5; i++) for (let j = sc[i] + 1; j <= sc[i + 1]; j++) curve[j] = curve[j - 1] + (1 << i);
      cfa = new Uint16Array(W * H);
      const pix = new Uint16Array(16);
      for (let row = 0; row < H; row++) {
        let dp = off + row * W;
        const rowOff = row * W;
        for (let col = 0; col < W - 30; dp += 16) {
          const val = (u8[dp] | u8[dp + 1] << 8 | u8[dp + 2] << 16 | u8[dp + 3] << 24) >>> 0;
          const max = 0x7ff & val, min = 0x7ff & (val >>> 11);
          const imax = 0x0f & (val >>> 22), imin = 0x0f & (val >>> 26);
          let sh = 0;
          while (sh < 4 && (0x80 << sh) <= max - min) sh++;
          for (let bit = 30, i = 0; i < 16; i++) {
            if (i === imax) pix[i] = max;
            else if (i === imin) pix[i] = min;
            else {
              const b = dp + (bit >> 3);
              let p = (((u8[b] | u8[b + 1] << 8) >> (bit & 7)) & 0x7f) << sh;
              p += min;
              pix[i] = p > 0x7ff ? 0x7ff : p;
              bit += 7;
            }
          }
          for (let i = 0; i < 16; i++, col += 2) cfa[rowOff + col] = curve[pix[i] << 1];
          col -= (col & 1) ? 1 : 31;
        }
      }
      white = curve[0x7ff << 1];
    } else if (comp === 1 && len >= W * H * 2) {
      cfa = new Uint16Array(W * H);
      const dv = T.dv, le = T.le;
      for (let i = 0; i < W * H; i++) cfa[i] = dv.getUint16(off + i * 2, le);
      white = (1 << bps) - 1;
    } else return null;
    if (R[0xC61D]) white = Math.min(white, R[0xC61D].v());
    const black = R[0x7310] ? [0, 1, 2, 3].map(i => R[0x7310].v(i)) : [512, 512, 512, 512];
    // vùng ảnh hữu ích
    let cx = 0, cy = 0, cw = W, ch = H;
    if (R[0xC61F] && R[0xC620]) { cx = R[0xC61F].v(0); cy = R[0xC61F].v(1); cw = R[0xC620].v(0); ch = R[0xC620].v(1); }
    // CFA pattern (0=R,1=G,2=B), thứ tự 2x2
    let pat = [0, 1, 1, 2];
    if (R[0x828E] && R[0x828E].count === 4) pat = [0, 1, 2, 3].map(i => R[0x828E].v(i));
    let wb = null;
    const wbT = R[0x7313] || R[0x7303];
    if (wbT) {
      const a = [0, 1, 2, 3].map(i => wbT.v(i));
      wb = wbT === R[0x7313] ? [a[0], (a[1] + a[2]) / 2, a[3]] : [a[1], (a[0] + a[3]) / 2, a[2]];
    }
    return {
      make: 'Sony', model, W, H, cfa, cx, cy, cw, ch, pat, black, white, wb,
      orientation: t0[0x112] ? t0[0x112].v() : 1, camXyz: RawFull.CAM_XYZ[model] || null,
      label: comp === 32767 ? 'Sony cRAW' : comp === 7 ? 'Sony ARW nén lossless' : 'Sony ARW không nén',
    };
  },

  /* ---------- Panasonic RW2 ---------- */
  panasonic(u8, T) {
    const t0 = T.ifds[0];
    const g = (tag, d) => (t0[tag] ? t0[tag].v() : d);
    const fmt = g(0x2D, 0), comp = g(0x0B, 0);
    if (fmt !== 4 && fmt !== 2 && fmt !== 3) return null;
    if (comp && comp !== 34316) return null;
    const W = g(0x02, 0), H = g(0x03, 0);
    const off = t0[0x118] ? t0[0x118].v() : (t0[0x111] ? t0[0x111].v() : 0);
    if (!W || !H || !off || off >= u8.length) return null;
    const model = t0[0x110] ? t0[0x110].str() : '';
    const cfa = new Uint16Array(W * H);
    // bộ đọc bit: khối 0x4000 byte, xoay 0x2008 byte
    const LF = 0x2008, buf = new Uint8Array(0x4000);
    let p = off, vbits = 0;
    const bits = n => {
      if (!vbits) {
        const a = u8.subarray(p, p + 0x4000 - LF); buf.set(a, LF);
        const b = u8.subarray(p + 0x4000 - LF, p + 0x4000); buf.set(b, 0);
        p += 0x4000;
      }
      vbits = (vbits - n) & 0x1ffff;
      const byte = (vbits >> 3) ^ 0x3ff0;
      return ((buf[byte] | buf[byte + 1] << 8) >> (vbits & 7)) & ~(-1 << n);
    };
    const pred = [0, 0], nonz = [0, 0];
    let sh = 0;
    for (let row = 0; row < H; row++) {
      const ro = row * W;
      for (let col = 0; col < W; col++) {
        const i = col % 14;
        if (i === 0) { pred[0] = pred[1] = nonz[0] = nonz[1] = 0; }
        if (i % 3 === 2) sh = 4 >> (3 - bits(2));
        const k = i & 1;
        if (nonz[k]) {
          const j = bits(8);
          if (j) {
            if ((pred[k] -= 0x80 << sh) < 0 || sh === 4) pred[k] &= ~(-1 << sh);
            pred[k] += j << sh;
          }
        } else if ((nonz[k] = bits(8)) || i > 11) {
          pred[k] = (nonz[k] << 4) | bits(4);
        }
        cfa[ro + col] = pred[col & 1];
      }
    }
    const top = g(0x04, 0), left = g(0x05, 0), bottom = g(0x06, H), right = g(0x07, W);
    // Panasonic tag 9: 1=RGGB 2=GRBG 3=GBRG 4=BGGR
    const pats = { 1: [0, 1, 1, 2], 2: [1, 0, 2, 1], 3: [1, 2, 0, 1], 4: [2, 1, 1, 0] };
    let pat = pats[g(0x09, 1)] || [0, 1, 1, 2];
    // CFA tính theo toạ độ vùng cắt: nếu lệch lẻ thì dịch mẫu
    const blk = [g(0x1C, 0), g(0x1D, 0), g(0x1E, 0)].map(v => v + 15);
    const black = [blk[0], blk[1], blk[1], blk[2]];
    const wbR = g(0x24, 0), wbG = g(0x25, 0), wbB = g(0x26, 0);
    const wb = wbR && wbG && wbB ? [wbR, wbG, wbB] : (g(0x11, 0) ? [g(0x11, 0), 256, g(0x12, 0)] : null);
    return {
      make: 'Panasonic', model, W, H, cfa, cx: left, cy: top, cw: right - left, ch: bottom - top, pat,
      black, white: Math.max(g(0x0E, 4095), 4095), wb,
      orientation: g(0x112, 1), camXyz: RawFull.CAM_XYZ[model] || null, label: 'Panasonic RW2 12-bit',
    };
  },

  /* ---------- màu ---------- */
  inv3(m) {
    const [a, b, c, d, e, f, g, h, i] = m;
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det,
      B / det, (a * i - c * g) / det, -(a * f - c * d) / det,
      C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
  },
  mul3(a, b) {
    const r = new Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    return r;
  },
  /* camera RGB (đã cân bằng trắng) -> sRGB tuyến tính */
  rgbCam(camXyz) {
    if (!camXyz) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const XYZ_RGB = [0.412453, 0.357580, 0.180423, 0.212671, 0.715160, 0.072169, 0.019334, 0.119193, 0.950227];
    const cx = camXyz.map(v => v / 10000);
    const camRgb = RawFull.mul3(cx, XYZ_RGB);
    for (let r = 0; r < 3; r++) { // chuẩn hoá: trắng sRGB -> camera (1,1,1)
      const s = camRgb[r * 3] + camRgb[r * 3 + 1] + camRgb[r * 3 + 2];
      for (let c = 0; c < 3; c++) camRgb[r * 3 + c] /= s;
    }
    return RawFull.inv3(camRgb);
  },

  /* Chuẩn bị tham số cho GPU: mẫu màu, mức đen và hệ số (cân bằng trắng / mức trắng) theo vị trí trong mẫu */
  prepare(raw) {
    const { W, cfa, cx, cy, cw, ch, black, white } = raw;
    const P = raw.period || 2;
    const wb = raw.wb ? raw.wb.map(v => v / Math.min(...raw.wb)) : [2, 1, 1.6];
    // mẫu màu theo gốc vùng cắt, chu kỳ P (2: Bayer, 6: X-Trans)
    const pat = [], mul = [], blk = [];
    for (let i = 0; i < P * P; i++) {
      const yy = cy + Math.floor(i / P), xx = cx + (i % P);
      pat[i] = raw.pat[(yy % P) * P + (xx % P)];
      blk[i] = black[((yy & 1) << 1) | (xx & 1)];
      mul[i] = wb[pat[i]] / (white - blk[i]);
    }
    // không tạo mảng số thực: GPU tự trừ đen và nhân hệ số (renderer.setRaw)
    return { cfa, W, cx, cy, w: cw, h: ch, period: P, pat, blk, mul, wb, m: RawFull.rgbCam(raw.camXyz) };
  },
};
if (typeof module !== 'undefined') module.exports = RawFull;
