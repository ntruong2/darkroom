'use strict';
/*
 * Sony ARW nén lossless (Compression = 7; A1, A7 IV, A7R V, A6700, ZV-E1…).
 * Dữ liệu CFA chia thành các ô (TileWidth/TileLength, thường 512×512); mỗi ô là một
 * JPEG không mất dữ liệu (SOF3) 4 thành phần, kích thước (tw/2)×(th/2): mỗi "điểm" JPEG
 * chứa một khối 2×2 của lưới Bayer theo thứ tự [trên-trái, trên-phải, dưới-trái, dưới-phải]
 * (giống sony_ljpeg_load_raw của LibRaw).
 * Trả Uint16Array(W*H) hoặc null nếu biến thể chưa hỗ trợ (vd. ARW lossless cỡ M/S dạng YCbCr).
 */
(function (R) {
  /* Đọc phần đầu JPEG lossless của một ô: bảng Huffman, SOF3, SOS, DRI */
  function header(u8, off, end, cache) {
    if (u8[off] !== 0xFF || u8[off + 1] !== 0xD8) return null;
    let p = off + 2, P = 0, H = 0, W = 0, nc = 0, psv = 0, pt = 0, restart = 0;
    const tabs = [], comp = [];
    for (let guard = 0; p + 4 <= end && guard < 64; guard++) {
      if (u8[p] !== 0xFF) return null;
      const mk = u8[p + 1];
      if (mk === 0xFF) { p++; continue; }
      const len = (u8[p + 2] << 8) | u8[p + 3];
      if (len < 2 || p + 2 + len > end) return null;
      if (mk === 0xC4) {
        let q = p + 4;
        while (q < p + 2 + len) {
          const id = u8[q] & 0x0f, counts = u8.subarray(q + 1, q + 17);
          let tot = 0; for (let i = 0; i < 16; i++) tot += counts[i];
          const key = Array.prototype.join.call(u8.subarray(q, q + 17 + tot), ',');
          let t = cache.get(key);
          if (!t) { t = R.huff(counts, u8.subarray(q + 17, q + 17 + tot)); cache.set(key, t); }
          tabs[id] = t;
          q += 17 + tot;
        }
      } else if (mk === 0xC3) {
        P = u8[p + 4]; H = (u8[p + 5] << 8) | u8[p + 6]; W = (u8[p + 7] << 8) | u8[p + 8]; nc = u8[p + 9];
      } else if (mk === 0xC0 || mk === 0xC1 || mk === 0xC2) {
        return null; // không phải lossless
      } else if (mk === 0xDD) {
        restart = (u8[p + 4] << 8) | u8[p + 5];
      } else if (mk === 0xDA) {
        const ns = u8[p + 4];
        if (ns !== nc) return null;
        for (let i = 0; i < ns; i++) comp[i] = u8[p + 6 + i * 2] >> 4;
        psv = u8[p + 5 + ns * 2]; pt = u8[p + 7 + ns * 2] & 15;
        p += 2 + len;
        const T = [];
        for (let i = 0; i < nc; i++) { T[i] = tabs[comp[i]] || tabs[0]; if (!T[i]) return null; }
        return { P, H, W, nc, psv, pt, restart, T, data: p };
      }
      p += 2 + len;
    }
    return null;
  }

  /* Giải mã một ô vào cfa. Mẫu (jcol, c) của hàng jrow ghi tới
     (y0 + jrow*ry + (c>>1)*dy, x0 + jcol*rx + (c&1)) tùy bố cục. Trả false nếu lỗi. */
  function tile(u8, end, h, cfa, Wimg, Himg, x0, y0, tw, th) {
    const nc = h.nc, wide = h.W, high = h.H, psv = h.psv;
    let layout; // 4: khối 2×2; 1: phẳng (wide*nc mẫu mỗi hàng)
    if (nc === 4 && wide * 2 === tw && high * 2 === th) layout = 4;
    else if (wide * nc === tw && high === th) layout = 1;
    else return false;
    if (psv < 1 || psv > 7 || h.P - h.pt < 1 || h.P > 16) return false;
    const rw = wide * nc;
    let cur = new Int32Array(rw), prev = new Int32Array(rw);
    const vp = new Int32Array(nc), init = 1 << (h.P - h.pt - 1);
    const T0 = h.T[0], T1 = h.T[nc > 1 ? 1 : 0], T2 = h.T[nc > 2 ? 2 : 0], T3 = h.T[nc > 3 ? 3 : 0];
    const restart = h.restart;
    let buf = 0, n = 0, pos = h.data;
    for (let c = 0; c < nc; c++) vp[c] = init;
    for (let jrow = 0; jrow < high; jrow++) {
      // khoảng khởi động lại (DRI): đặt lại dự đoán, bỏ qua marker RSTn
      let first = jrow === 0;
      if (restart && jrow && (jrow * wide) % restart === 0) {
        let q = pos - 2 < h.data ? h.data : pos - 2;
        while (q + 1 < end && !(u8[q] === 0xFF && u8[q + 1] >= 0xD0 && u8[q + 1] <= 0xD7)) q++;
        pos = q + 2; buf = 0; n = 0;
        for (let c = 0; c < nc; c++) vp[c] = init;
        first = true;
      }
      for (let col = 0, c = 0, i = 0; i < rw; i++) {
        if (n < 16) {
          while (n <= 24) {
            let b = 0;
            if (pos < end) { b = u8[pos]; if (b === 0xFF) { if (u8[pos + 1] === 0) pos += 2; else b = 0; } else pos++; }
            buf = ((buf << 8) | b) >>> 0; n += 8;
          }
        }
        const t = c === 0 ? T0 : c === 1 ? T1 : c === 2 ? T2 : T3;
        const e = t[(buf >>> (n - 16)) & 0xffff];
        n -= e >> 8;
        const s = e & 0xff;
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
        let pred;
        if (col === 0) { pred = vp[c]; vp[c] = pred + diff; }
        else if (first || psv === 1) pred = cur[i - nc];
        else {
          const a = cur[i - nc], b = prev[i], cc = prev[i - nc];
          switch (psv) {
            case 2: pred = b; break;
            case 3: pred = cc; break;
            case 4: pred = a + b - cc; break;
            case 5: pred = a + ((b - cc) >> 1); break;
            case 6: pred = b + ((a - cc) >> 1); break;
            default: pred = (a + b) >> 1;
          }
        }
        cur[i] = (pred + diff) & 0xffff;
        if (++c === nc) { c = 0; col++; }
      }
      // ghi hàng vào lưới CFA (cắt ở mép ảnh)
      if (layout === 4) {
        const y = y0 + jrow * 2;
        if (y < Himg) {
          const r0 = y * Wimg, r1 = r0 + Wimg, has1 = y + 1 < Himg;
          const xm = Math.min(wide, (Wimg - x0 + 1) >> 1);
          for (let j = 0, k = 0; j < xm; j++, k += 4) {
            const x = x0 + j * 2;
            cfa[r0 + x] = cur[k];
            if (x + 1 < Wimg) cfa[r0 + x + 1] = cur[k + 1];
            if (has1) { cfa[r1 + x] = cur[k + 2]; if (x + 1 < Wimg) cfa[r1 + x + 1] = cur[k + 3]; }
          }
        }
      } else {
        const y = y0 + jrow;
        if (y < Himg) {
          const r0 = y * Wimg + x0, xm = Math.min(rw, Wimg - x0);
          for (let j = 0; j < xm; j++) cfa[r0 + j] = cur[j];
        }
      }
      const tmp = prev; prev = cur; cur = tmp;
    }
    return true;
  }

  R.sonyLossless = function (u8, T, R0) {
    try {
      const W = R0[0x100].v(), H = R0[0x101].v();
      const spp = R0[0x115] ? R0[0x115].v() : 1;
      if (spp !== 1 || !W || !H) return null; // YCbCr (cỡ M/S) chưa hỗ trợ
      const tw = R0[0x142] ? R0[0x142].v() : 0, th = R0[0x143] ? R0[0x143].v() : 0;
      const TO = R0[0x144], TB = R0[0x145];
      if (!tw || !th || !TO) return null;
      const across = Math.ceil(W / tw), down = Math.ceil(H / th);
      if (TO.count < across * down) return null;
      const cfa = new Uint16Array(W * H), cache = new Map();
      for (let ty = 0, k = 0; ty < down; ty++) {
        for (let tx = 0; tx < across; tx++, k++) {
          const off = TO.v(k) + T.base;
          const end = TB ? Math.min(u8.length, off + TB.v(k)) : u8.length;
          if (off >= u8.length) return null;
          const h = header(u8, off, end, cache);
          if (!h) return null;
          if (!tile(u8, end, h, cfa, W, H, tx * tw, ty * th, tw, th)) return null;
        }
      }
      return cfa;
    } catch (e) {
      return null;
    }
  };
})(typeof RawFull !== 'undefined' ? RawFull : require('./rawfull.js'));
