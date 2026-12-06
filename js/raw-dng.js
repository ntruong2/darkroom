'use strict';
/*
 * Giải mã DNG gốc (dữ liệu CFA Bayer 2x2):
 *  - Nén 1 (không nén, 8/10/12/14/16 bit; khác 8/16 bit đóng gói bit cao trước theo đặc tả DNG)
 *  - Nén 7 (JPEG không mất dữ liệu, mọi bộ dự đoán 1–7, nhiều thành phần, ví dụ 2 thành phần × rộng/2 của Adobe DNG Converter)
 *  - Dải (strip) hoặc ô (tile)
 * Trả null (không ném lỗi) cho: LinearRaw (ProRAW, DNG đã khử khảm), DNG nén mất dữ liệu (34892), JPEG XL (52546),
 * deflate (8), số thực, CFA không phải 2x2 hoặc có màu ngoài R/G/B.
 */
(function (R) {
  /* Nhiệt độ màu gần đúng của các mã nguồn sáng EXIF/DNG (dùng để chọn ma trận gần D65 nhất) */
  const ILLUM_K = { 1: 5500, 2: 4200, 3: 2856, 4: 5500, 9: 5500, 10: 6500, 11: 7500, 12: 6400, 13: 5000, 14: 4200, 15: 3450, 16: 2940,
    17: 2856, 18: 4874, 19: 6774, 20: 5503, 21: 6504, 22: 7504, 23: 5003, 24: 3200 };

  /* JPEG không mất dữ liệu (SOF3) tổng quát: trả { data (H × W*nc mẫu, xen kẽ thành phần), H, W: W*nc, P } hoặc null */
  function ljpeg(u8, off, end) {
    end = Math.min(end || u8.length, u8.length);
    if (u8[off] !== 0xFF || u8[off + 1] !== 0xD8) return null;
    let p = off + 2, P = 0, H = 0, W = 0, nc = 0, pred = 0, pt = 0, ri = 0;
    const tabs = [], comp = [], sofIds = [];
    let found = false;
    while (p < end - 4) {
      if (u8[p] !== 0xFF) { p++; continue; }
      const mk = u8[p + 1];
      if (mk === 0xFF) { p++; continue; }
      const len = (u8[p + 2] << 8) | u8[p + 3];
      if (mk === 0xC4) {
        let q = p + 4;
        while (q < p + 2 + len) {
          const id = u8[q] & 0x0f, counts = u8.subarray(q + 1, q + 17);
          let tot = 0; for (let i = 0; i < 16; i++) tot += counts[i];
          tabs[id] = R.huff(counts, u8.subarray(q + 17, q + 17 + tot));
          q += 17 + tot;
        }
      } else if (mk === 0xC3) {
        P = u8[p + 4]; H = (u8[p + 5] << 8) | u8[p + 6]; W = (u8[p + 7] << 8) | u8[p + 8]; nc = u8[p + 9];
        for (let i = 0; i < nc; i++) {
          sofIds[i] = u8[p + 10 + i * 3];
          if (u8[p + 11 + i * 3] !== 0x11) return null; // chỉ hỗ trợ lấy mẫu 1x1
        }
      } else if ((mk >= 0xC0 && mk <= 0xCF) && mk !== 0xC4 && mk !== 0xC8 && mk !== 0xCC) {
        return null; // không phải lossless
      } else if (mk === 0xDD) {
        ri = (u8[p + 4] << 8) | u8[p + 5];
      } else if (mk === 0xDA) {
        const ns = u8[p + 4];
        if (ns !== nc) return null;
        for (let i = 0; i < ns; i++) {
          const cid = u8[p + 5 + i * 2];
          const k = sofIds.indexOf(cid);
          comp[k >= 0 ? k : i] = u8[p + 6 + i * 2] >> 4;
        }
        pred = u8[p + 5 + ns * 2];
        pt = u8[p + 7 + ns * 2] & 15;
        p += 2 + len;
        found = true;
        break;
      }
      p += 2 + len;
    }
    if (!found || !H || !W || !nc || nc > 4 || pred < 1 || pred > 7 || P < 2 || P > 16) return null;
    const T = [];
    for (let c = 0; c < nc; c++) { T[c] = tabs[comp[c]]; if (!T[c]) return null; }
    const rw = W * nc, out = new Uint16Array(H * rw);
    const init = 1 << (P - pt - 1);
    let buf = 0, n = 0, pos = p;
    let rstLeft = ri ? ri : -1, fresh = true; // fresh: hàng đầu sau khởi động/khởi động lại
    for (let row = 0; row < H; row++) {
      const ro = row * rw, pr = ro - rw;
      for (let col = 0, c = 0; col < rw; col++) {
        if (rstLeft === 0 && c === 0) {
          // đến điểm khởi động lại: bỏ bit thừa, tìm mã RSTn
          n = 0; buf = 0;
          while (pos < end - 1 && !(u8[pos] === 0xFF && u8[pos + 1] >= 0xD0 && u8[pos + 1] <= 0xD7)) pos++;
          pos += 2;
          rstLeft = ri; fresh = true;
        }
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
        if (s === 16) diff = 32768;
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
        let pv;
        if (fresh) {
          // hàng đầu (của ảnh hoặc sau RST): mẫu đầu dùng giá trị khởi tạo, sau đó dùng bên trái
          pv = col < nc ? init : out[ro + col - nc];
        } else if (col < nc) {
          pv = out[pr + col];
        } else {
          const ra = out[ro + col - nc];
          switch (pred) {
            case 1: pv = ra; break;
            case 2: pv = out[pr + col]; break;
            case 3: pv = out[pr + col - nc]; break;
            case 4: pv = ra + out[pr + col] - out[pr + col - nc]; break;
            case 5: pv = ra + ((out[pr + col] - out[pr + col - nc]) >> 1); break;
            case 6: pv = out[pr + col] + ((ra - out[pr + col - nc]) >> 1); break;
            default: pv = (ra + out[pr + col]) >> 1;
          }
        }
        out[ro + col] = pv + diff; // Uint16Array tự lấy modulo 2^16
        if (++c === nc) { c = 0; if (rstLeft > 0) rstLeft--; }
      }
      fresh = false;
    }
    if (pt) for (let i = 0; i < out.length; i++) out[i] <<= pt;
    return { data: out, H, W: rw, P };
  }

  /* Đọc dữ liệu không nén: w×h mẫu vào dst (rộng dstW) tại (x0, y0), cắt theo biên ảnh */
  function unpack(u8, off, len, w, h, bps, le, dst, dstW, dstH, x0, y0) {
    const pitchPad = Math.ceil(w * bps / 8);
    const padded = len >= pitchPad * h || bps % 8 === 0;
    const xm = Math.min(w, dstW - x0), ym = Math.min(h, dstH - y0);
    const end = Math.min(u8.length, off + len);
    if (bps === 8) {
      for (let y = 0; y < ym; y++) {
        const s = off + y * w, d = (y0 + y) * dstW + x0;
        for (let x = 0; x < xm; x++) dst[d + x] = s + x < end ? u8[s + x] : 0;
      }
    } else if (bps === 16) {
      for (let y = 0; y < ym; y++) {
        const s = off + y * w * 2, d = (y0 + y) * dstW + x0;
        if (le) for (let x = 0; x < xm; x++) { const q = s + x * 2; dst[d + x] = q + 1 < end ? u8[q] | (u8[q + 1] << 8) : 0; }
        else for (let x = 0; x < xm; x++) { const q = s + x * 2; dst[d + x] = q + 1 < end ? (u8[q] << 8) | u8[q + 1] : 0; }
      }
    } else {
      // bit cao trước (FillOrder 1)
      const mask = (1 << bps) - 1;
      for (let y = 0; y < ym; y++) {
        let bit = padded ? y * pitchPad * 8 : y * w * bps;
        const d = (y0 + y) * dstW + x0;
        for (let x = 0; x < xm; x++, bit += bps) {
          const q = off + (bit >> 3);
          let v;
          if (q + 2 < end) v = (u8[q] << 16) | (u8[q + 1] << 8) | u8[q + 2];
          else if (q < end) v = (u8[q] << 16) | (q + 1 < end ? u8[q + 1] << 8 : 0);
          else { dst[d + x] = 0; continue; }
          dst[d + x] = (v >>> (24 - (bit & 7) - bps)) & mask;
        }
      }
    }
  }

  function decode(u8, T) {
    const t0 = T.ifds[0];
    const g = (t, tag, i = 0, d = 0) => (t && t[tag] && t[tag].count > i ? t[tag].v(i) : d);
    // IFD dữ liệu gốc: NewSubFileType 0 + CFA
    let Rt = T.ifds.find(t => g(t, 0xFE, 0, 0) === 0 && g(t, 0x106) === 32803);
    if (!Rt) Rt = T.ifds.find(t => g(t, 0x106) === 32803);
    if (!Rt) return null; // LinearRaw (34892) hoặc dạng khác
    const W = g(Rt, 0x100), H = g(Rt, 0x101), bps = g(Rt, 0x102, 0, 0), comp = g(Rt, 0x103, 0, 1);
    const spp = g(Rt, 0x115, 0, 1), fmt = g(Rt, 0x153, 0, 1);
    if (!W || !H || spp !== 1 || fmt !== 1 || W * H > 400e6) return null;
    if (comp !== 1 && comp !== 7) return null; // 8 deflate, 34892 lossy, 52546 JPEG XL…
    if (comp === 1 && !(bps >= 8 && bps <= 16)) return null;

    // mẫu CFA
    let rh = 0, rwd = 0, cp = null;
    if (Rt[0x828D] && Rt[0x828E]) {
      rh = g(Rt, 0x828D, 0); rwd = g(Rt, 0x828D, 1);
      cp = []; for (let i = 0; i < Rt[0x828E].count; i++) cp.push(Rt[0x828E].v(i));
    } else if (Rt[0xA302] && Rt[0xA302].count >= 8) {
      const o = Rt[0xA302].off;
      let a = (u8[o] << 8) | u8[o + 1], b = (u8[o + 2] << 8) | u8[o + 3];
      if (a > 16 || b > 16) { a = u8[o] | (u8[o + 1] << 8); b = u8[o + 2] | (u8[o + 3] << 8); }
      rwd = a; rh = b; cp = Array.from(u8.subarray(o + 4, o + 4 + a * b));
    }
    if (rh !== 2 || rwd !== 2 || !cp || cp.length < 4) return null;
    let plane = [0, 1, 2];
    if (Rt[0xC616]) { plane = []; for (let i = 0; i < Rt[0xC616].count; i++) plane.push(Rt[0xC616].v(i)); }
    const pat = cp.slice(0, 4).map(v => plane[v]);
    if (pat.some(v => v === undefined || v > 2)) return null;

    // giải mã dữ liệu
    const cfa = new Uint16Array(W * H);
    const le = T.le;
    const tiled = !!(Rt[0x142] && Rt[0x143] && Rt[0x144]);
    let pieces = [];
    if (tiled) {
      const tw = g(Rt, 0x142), th = g(Rt, 0x143);
      const ta = Math.ceil(W / tw), td = Math.ceil(H / th);
      const offs = Rt[0x144], cnts = Rt[0x145];
      if (offs.count < ta * td) return null;
      for (let i = 0; i < ta * td; i++) pieces.push({ off: offs.v(i), len: cnts ? cnts.v(i) : u8.length - offs.v(i), w: tw, h: th, x: (i % ta) * tw, y: Math.floor(i / ta) * th });
    } else if (Rt[0x111]) {
      const rps = g(Rt, 0x116, 0, H) || H, offs = Rt[0x111], cnts = Rt[0x117];
      for (let i = 0; i < offs.count; i++) {
        const y = i * rps;
        if (y >= H) break;
        pieces.push({ off: offs.v(i), len: cnts ? cnts.v(i) : u8.length - offs.v(i), w: W, h: Math.min(rps, H - y), x: 0, y });
      }
    } else return null;
    if (!pieces.length) return null;
    let P = bps;
    for (const pc of pieces) {
      if (pc.off >= u8.length) return null;
      if (comp === 1) {
        unpack(u8, pc.off, pc.len, pc.w, pc.h, bps, le, cfa, W, H, pc.x, pc.y);
      } else {
        const lj = ljpeg(u8, pc.off, pc.off + pc.len);
        if (!lj) return null;
        P = lj.P;
        // ánh xạ tuyến tính mẫu JPEG -> điểm ảnh của ô (đúng cho cả rộng = W*nc và 2 thành phần × rộng/2)
        const src = lj.data, tw = pc.w, n = Math.min(src.length, tw * pc.h);
        const xm = Math.min(tw, W - pc.x);
        const rows = Math.min(Math.ceil(n / tw), H - pc.y);
        for (let r = 0; r < rows; r++) {
          const s = r * tw, d = (pc.y + r) * W + pc.x;
          const m = Math.min(xm, n - s);
          if (m > 0) cfa.set(src.subarray(s, s + m), d);
        }
      }
    }

    // bảng tuyến tính hoá
    let maxv = (1 << (comp === 7 ? P : bps)) - 1;
    if (Rt[0xC618] && Rt[0xC618].count > 1) {
      const L = Rt[0xC618], n = L.count, lut = new Uint16Array(65536);
      for (let i = 0; i < 65536; i++) lut[i] = L.v(i < n ? i : n - 1);
      for (let i = 0; i < cfa.length; i++) cfa[i] = lut[cfa[i]];
      maxv = lut[n - 1];
    }

    // vùng hoạt động + vùng cắt mặc định (tương đối với vùng hoạt động)
    let aT = 0, aL = 0, aB = H, aR = W;
    if (Rt[0xC68D] && Rt[0xC68D].count >= 4) {
      aT = g(Rt, 0xC68D, 0); aL = g(Rt, 0xC68D, 1); aB = g(Rt, 0xC68D, 2); aR = g(Rt, 0xC68D, 3);
      if (!(aB > aT && aR > aL && aB <= H && aR <= W)) { aT = 0; aL = 0; aB = H; aR = W; }
    }
    let cx = aL, cy = aT, cw = aR - aL, ch = aB - aT;
    if (Rt[0xC61F] && Rt[0xC620]) {
      const ox = Math.round(g(Rt, 0xC61F, 0)), oy = Math.round(g(Rt, 0xC61F, 1));
      const sw = Math.round(g(Rt, 0xC620, 0)), sh = Math.round(g(Rt, 0xC620, 1));
      if (sw > 0 && sh > 0 && ox + sw <= aR - aL && oy + sh <= aB - aT) { cx = aL + ox; cy = aT + oy; cw = sw; ch = sh; }
    }
    cw -= cw & 1; ch -= ch & 1;

    // mức đen theo vị trí 2x2 (toạ độ toàn khung), gốc mẫu lặp là góc vùng hoạt động
    const black = [0, 0, 0, 0];
    if (Rt[0xC61A]) {
      const bl = Rt[0xC61A];
      let bh = g(Rt, 0xC619, 0, 1) || 1, bw = g(Rt, 0xC619, 1, 1) || 1;
      if (bl.count < bh * bw) { bh = 1; bw = 1; }
      for (let k = 0; k < 4; k++) {
        const Y = k >> 1, X = k & 1;
        // trung bình các phần tử của mẫu lặp có cùng chẵn/lẻ với vị trí này
        let s = 0, m = 0;
        for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) {
          if (bh > 1 && ((aT + yy) & 1) !== Y && bh % 2 === 0) continue;
          if (bw > 1 && ((aL + xx) & 1) !== X && bw % 2 === 0) continue;
          s += bl.v(yy * bw + xx); m++;
        }
        black[k] = m ? s / m : 0;
      }
      const dH = Rt[0xC61B], dV = Rt[0xC61C];
      if (dH && dH.count) for (let X = 0; X < 2; X++) {
        let s = 0, m = 0;
        for (let i = 0; i < dH.count; i++) if (((aL + i) & 1) === X) { s += dH.v(i); m++; }
        if (m) { black[X] += s / m; black[2 + X] += s / m; }
      }
      if (dV && dV.count) for (let Y = 0; Y < 2; Y++) {
        let s = 0, m = 0;
        for (let i = 0; i < dV.count; i++) if (((aT + i) & 1) === Y) { s += dV.v(i); m++; }
        if (m) { black[Y * 2] += s / m; black[Y * 2 + 1] += s / m; }
      }
    }
    let white = Rt[0xC61D] ? g(Rt, 0xC61D) : maxv;
    if (!(white > Math.max(...black))) white = maxv;

    // màu: chọn ma trận gần D65 nhất
    const m9 = (t, tag) => (t[tag] && t[tag].count >= 9 ? Array.from({ length: 9 }, (_, i) => t[tag].v(i)) : null);
    const cm1 = m9(t0, 0xC621), cm2 = m9(t0, 0xC622);
    const k1 = ILLUM_K[g(t0, 0xC65A)] || 0, k2 = ILLUM_K[g(t0, 0xC65B)] || 0;
    let use2 = !!cm2 && (!cm1 || g(t0, 0xC65B) === 21 || (g(t0, 0xC65A) !== 21 && Math.abs(k2 - 6504) < Math.abs(k1 - 6504)));
    let cm = use2 ? cm2 : cm1, camXyz = null;
    if (cm) {
      const cc = m9(t0, use2 ? 0xC624 : 0xC623);
      if (cc) cm = R.mul3(cc, cm);
      if (t0[0xC627] && t0[0xC627].count >= 3) {
        const ab = [0, 1, 2].map(i => t0[0xC627].v(i));
        cm = cm.map((v, i) => v * ab[Math.floor(i / 3)]);
      }
      camXyz = cm.map(v => v * 10000);
    }
    // cân bằng trắng lúc chụp
    let wb = null;
    if (t0[0xC628] && t0[0xC628].count >= 3) {
      const n = [0, 1, 2].map(i => t0[0xC628].v(i));
      if (n.every(v => v > 0)) wb = n.map(v => 1 / v);
    } else if (t0[0xC629] && t0[0xC629].count >= 2 && cm) {
      const x = t0[0xC629].v(0), y = t0[0xC629].v(1);
      if (y > 0) {
        const xyz = [x / y, 1, (1 - x - y) / y];
        const n = [0, 1, 2].map(r => cm[r * 3] * xyz[0] + cm[r * 3 + 1] * xyz[1] + cm[r * 3 + 2] * xyz[2]);
        if (n.every(v => v > 0)) wb = n.map(v => 1 / v);
      }
    }

    const make = t0[0x10F] ? t0[0x10F].str() : '';
    let model = t0[0x110] ? t0[0x110].str() : (t0[0xC614] ? t0[0xC614].str() : '');
    if (make && model.toLowerCase().startsWith(make.toLowerCase())) model = model.slice(make.length).trim();
    return {
      make, model, W, H, cfa, cx, cy, cw, ch, pat, black, white, wb,
      orientation: g(t0, 0x112, 0, 1) || 1, camXyz,
      label: `DNG ${comp === 7 ? P : bps}-bit ${comp === 7 ? 'nén lossless' : 'không nén'}${tiled ? ' (ô)' : ''}`,
    };
  }

  R.dng = function (u8, T) {
    try { return decode(u8, T || R.tiff(u8)); } catch (e) { return null; }
  };
  R.dngLjpeg = ljpeg;
})(typeof RawFull !== 'undefined' ? RawFull : require('./rawfull.js'));
