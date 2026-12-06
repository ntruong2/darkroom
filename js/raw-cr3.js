'use strict';
/*
 * Giải mã Canon CR3 (bộ mã CRX) — RAW đầy đủ (imageLevels 0) và C-RAW (biến đổi wavelet 5/3, imageLevels 1–3).
 * Phần giải mã CRX là bản chuyển ngữ (port) trung thành từ LibRaw:
 *   src/decoders/crx.cpp      — Copyright (C) 2018-2019 Alexey Danilchenko, (C) 2019-2026 Alex Tutubalin, LibRaw LLC
 *   src/metadata/cr3_parser.cpp, src/metadata/canon.cpp — LibRaw LLC
 * LibRaw được phát hành theo LGPL 2.1 hoặc CDDL 1.0 (tuỳ chọn).
 * Trả null với biến thể chưa hỗ trợ (encType 1/3, 1 mặt phẳng…) — khi đó ứng dụng dùng ảnh xem trước nhúng.
 */
(function (R) {
  /* ---------- bảng hằng (crx.cpp) ---------- */
  const EX_COEF = new Int32Array([
    1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0,
    0, 1, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 1, 0, 1, 0,
    0, 0, 1, 2, 2, 1, 0, 0, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0, 1, 2, 2,
    1, 0, 0, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 0, 1, 0, 1, 0, 1, 2, 2, 2, 2, 1, 1, 1,
    1, 2, 2, 1, 1, 1, 1, 2, 2, 1, 1, 0, 1, 1, 1, 1, 1, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  const Q_STEP = new Int32Array([0x28, 0x2D, 0x33, 0x39, 0x40, 0x48, 0, 0]);
  const JS = new Int32Array([1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 8, 8, 8, 8, 0x10, 0x10, 0x20, 0x20, 0x40, 0x40,
    0x80, 0x80, 0x100, 0x200, 0x400, 0x800, 0x1000, 0x2000, 0x4000, 0x8000]);
  const J = new Int32Array([0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  const LEFT = 2, RIGHT = 1, BOTTOM = 4, TOP = 8; // E_HAS_TILES_ON_THE_*

  function Fail() { this.stack = new Error().stack; }
  const fail = () => { throw new Fail(); };

  /* ---------- luồng bit (CrxBitstream), đọc liên tục trong u8[pos..end) ---------- */
  function Bits(u8, pos, size) {
    this.d = u8; this.pos = pos; this.end = Math.min(u8.length, pos + size); this.data = 0; this.left = 0;
  }
  function getZeros(s) {
    const data = s.data;
    if (data !== 0) {
      const nz = Math.clz32(data);
      s.data = nz === 31 ? 0 : data << (nz + 1);
      s.left -= nz + 1;
      return nz;
    }
    const d = s.d, end = s.end;
    let left = s.left, pos = s.pos, nb = 0;
    for (;;) {
      while (pos + 4 <= end) {
        const w = (d[pos] << 24) | (d[pos + 1] << 16) | (d[pos + 2] << 8) | d[pos + 3];
        pos += 4;
        if (w !== 0) {
          const nz = Math.clz32(w);
          s.data = nz === 31 ? 0 : w << (nz + 1);
          s.left = 31 - nz;
          s.pos = pos;
          return left + nz;
        }
        left += 32;
      }
      if (end < pos + 1) break; // lỗi: hết dữ liệu
      nb = d[pos++];
      if (nb) break;
      left += 8;
    }
    s.pos = pos;
    if (!nb) { s.data = 0; s.left = 0; return left; }
    const nzb = 31 - Math.clz32(nb);
    s.data = nzb === 0 ? 0 : nb << (32 - nzb);
    s.left = nzb;
    return left + 7 - nzb;
  }
  function getBits(s, bits) {
    let left = s.left, data = s.data;
    if (left < bits) {
      const p = s.pos;
      if (p + 4 <= s.end) {
        const d = s.d;
        const w = (d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3];
        s.pos = p + 4;
        s.left = 32 - (bits - left);
        const r = ((w >>> left) | data) >>> (32 - bits);
        s.data = w << (bits - left);
        return r;
      }
      do {
        if (s.pos >= s.end) break;
        left += 8;
        data |= s.d[s.pos++] << (32 - left);
      } while (left < bits);
    }
    s.data = data << bits;
    s.left = left - bits;
    return data >>> (32 - bits);
  }
  /* mã Golomb-Rice thích nghi */
  function readCode(s, k) {
    let c = getZeros(s);
    if (c >= 41) c = getBits(s, 21);
    else if (k) c = getBits(s, k) | (c << k);
    return c;
  }
  function predK(prevK, code, maxVal) {
    const nk = prevK - (code < ((1 << prevK) >> 1) ? 1 : 0) + ((code >>> prevK) > 2 ? 1 : 0) + ((code >>> prevK) > 5 ? 1 : 0);
    return !maxVal || nk < maxVal ? nk : maxVal;
  }
  /* đọc độ dài chuỗi lặp; trả -1 nếu lỗi */
  function runLen(p, s, length) {
    let n = 1;
    while (getBits(s, 1)) {
      n += JS[p.sParam];
      if (n > length) { n = length; break; }
      if (p.sParam < 31) ++p.sParam;
      if (n === length) break;
    }
    if (n < length) {
      if (J[p.sParam]) n += getBits(s, J[p.sParam]);
      if (p.sParam > 0) --p.sParam;
    }
    return n;
  }

  /* ---------- tham số dải con (CrxBandParam) ---------- */
  function BandParam(u8, off, size, width, height, partial, rbm) {
    this.bs = new Bits(u8, off, size);
    this.width = width; this.height = height;
    this.rbm = rbm; this.rb = 0; this.curLine = 0;
    this.sParam = 0; this.kParam = 0;
    this.buf = new Int32Array(2 * width + 4);
    this.nb = partial ? null : new Int32Array(width + 2);
    this.partial = partial;
  }

  // crxDecodeSymbolL1
  function symL1(p, b, i0, i1, med, notEOL) {
    if (med) {
      const delta = b[i0 + 1] - b[i0] | 0, neg = delta < 0;
      const idx = (((b[i0] < b[i1]) !== neg) ? 2 : 0) + (((b[i1] < b[i0 + 1]) !== neg) ? 1 : 0);
      b[i1 + 1] = idx < 2 ? delta + b[i1] : idx === 2 ? b[i1] : b[i0 + 1];
    } else b[i1 + 1] = b[i0 + 1];
    let code = readCode(p.bs, p.kParam);
    b[i1 + 1] += -(code & 1) ^ (code >>> 1);
    if (notEOL) {
      const nd = (b[i0 + 2] - b[i0 + 1]) << 1;
      code = (code + Math.abs(nd)) >>> 1;
    }
    p.kParam = predK(p.kParam, code, 15);
  }
  // crxDecodeLine (tham chiếu dòng trước)
  function decLine(p) {
    const b = p.buf, s = p.bs;
    let i0 = p.i0, i1 = p.i1, length = p.width;
    b[i1] = b[i0 + 1];
    for (; length > 1; --length) {
      if (b[i1] !== b[i0 + 1] || b[i1] !== b[i0 + 2]) {
        symL1(p, b, i0, i1, 1, 1); i0++; i1++;
      } else {
        if (getBits(s, 1)) {
          let n = runLen(p, s, length);
          if (n > length) return -1;
          length -= n;
          i0 += n;
          while (n-- > 0) { b[i1 + 1] = b[i1]; ++i1; }
        }
        if (length > 0) {
          const ne = length > 1 ? 1 : 0;
          symL1(p, b, i0, i1, 0, ne); i0 += ne; i1++;
        }
      }
    }
    if (length === 1) { symL1(p, b, i0, i1, 1, 0); i1++; }
    b[i1 + 1] = b[i1] + 1;
    return 0;
  }
  // crxDecodeSymbolL1Rounded
  function symL1R(p, b, i0, i1, doSym, doCode) {
    let sym = b[i0 + 1];
    if (doSym) {
      const deltaH = b[i0 + 1] - b[i0] | 0, neg = deltaH < 0;
      const idx = (((b[i0] < b[i1]) !== neg) ? 2 : 0) + (((b[i1] < b[i0 + 1]) !== neg) ? 1 : 0);
      sym = idx < 2 ? deltaH + b[i1] : idx === 2 ? b[i1] : b[i0 + 1];
    }
    const code = readCode(p.bs, p.kParam);
    let c = -(code & 1) ^ (code >>> 1);
    b[i1 + 1] = Math.imul(p.rbm * 2, c) + (c >> 31) + sym;
    if (doCode) {
      if (b[i0 + 2] > b[i0 + 1]) c = (b[i0 + 2] - b[i0 + 1] + p.rbm - 1) >> p.rb;
      else c = -((b[i0 + 1] - b[i0 + 2] + p.rbm) >> p.rb);
      p.kParam = predK(p.kParam, (code + 2 * Math.abs(c)) >>> 1, 15);
    } else p.kParam = predK(p.kParam, code, 15);
  }
  function decLineRounded(p) {
    const b = p.buf, s = p.bs, rbm = p.rbm;
    let i0 = p.i0, i1 = p.i1, length = p.width, reached = 0;
    b[i0] = b[i0 + 1];
    b[i1] = b[i0 + 1];
    for (; length > 1; --length) {
      if (Math.abs(b[i0 + 2] - b[i0 + 1]) > rbm) {
        symL1R(p, b, i0, i1, 1, 1); i1++; i0++; reached = 1;
      } else if (reached || Math.abs(b[i0] - b[i1]) > rbm) {
        symL1R(p, b, i0, i1, 1, 1); i1++; i0++; reached = 0;
      } else {
        let n = 0;
        if (getBits(s, 1)) {
          n = runLen(p, s, length);
          if (n > length) return -1;
        }
        length -= n;
        i0 += n;
        while (n-- > 0) { b[i1 + 1] = b[i1]; ++i1; }
        if (length > 1) {
          symL1R(p, b, i0, i1, 0, 1); i1++; ++i0;
          reached = Math.abs(b[i0 + 1] - b[i0]) > rbm ? 1 : 0;
        } else if (length === 1) { symL1R(p, b, i0, i1, 0, 0); i1++; }
      }
    }
    if (length === 1) { symL1R(p, b, i0, i1, 1, 0); i1++; }
    b[i1 + 1] = b[i1] + 1;
    return 0;
  }
  // crxDecodeLineNoRefPrevLine
  function decLineNoRef(p) {
    const b = p.buf, nb = p.nb, s = p.bs, W = p.width, i0 = p.i0, i1 = p.i1;
    let i = 0, k = p.kParam, code;
    for (; i < W - 1; i++) {
      if (b[i0 + i + 2] | b[i0 + i + 1] | b[i1 + i]) {
        code = readCode(s, k);
        b[i1 + i + 1] = -(code & 1) ^ (code >>> 1);
        k = predK(k, code, 0);
        if (nb[i + 1] - k <= 1) { if (k >= 15) k = 15; } else ++k;
      } else {
        let n = 0;
        if (getBits(s, 1)) {
          n = 1;
          if (i !== W - 1) {
            while (getBits(s, 1)) {
              n += JS[p.sParam];
              if (i + n > W) { n = W - i; break; }
              if (p.sParam < 31) ++p.sParam;
              if (i + n === W) break;
            }
            if (i + n < W) {
              if (J[p.sParam]) n += getBits(s, J[p.sParam]);
              if (p.sParam > 0) --p.sParam;
            }
            if (i + n > W) return -1;
          }
        } else if (i > W) return -1;
        if (n > 0) {
          b.fill(0, i1 + i + 1, i1 + i + 1 + n);
          nb.fill(0, i, i + n);
          i += n;
        }
        if (i >= W - 1) {
          if (i === W - 1) {
            code = readCode(s, k);
            b[i1 + i + 1] = -((code + 1) & 1) ^ ((code + 1) >>> 1);
            k = predK(k, code, 15);
            nb[i] = k;
          }
          continue;
        } else {
          code = readCode(s, k);
          b[i1 + i + 1] = -((code + 1) & 1) ^ ((code + 1) >>> 1);
          k = predK(k, code, 0);
          if (nb[i + 1] - k <= 1) { if (k >= 15) k = 15; } else ++k;
        }
      }
      nb[i] = k;
    }
    if (i === W - 1) {
      code = readCode(s, k);
      b[i1 + i + 1] = -(code & 1) ^ (code >>> 1);
      k = predK(k, code, 15);
      nb[i] = k;
    }
    p.kParam = k;
    return 0;
  }
  // crxDecodeTopLine
  function decTopLine(p) {
    const b = p.buf, s = p.bs;
    let j = p.i1, length = p.width, code;
    b[j] = 0;
    for (; length > 1; --length) {
      if (b[j]) b[j + 1] = b[j];
      else {
        if (getBits(s, 1)) {
          let n = runLen(p, s, length);
          if (n > length) return -1;
          length -= n;
          while (n-- > 0) { b[j + 1] = b[j]; ++j; }
          if (length <= 0) break;
        }
        b[j + 1] = 0;
      }
      code = readCode(s, p.kParam);
      b[j + 1] += -(code & 1) ^ (code >>> 1);
      p.kParam = predK(p.kParam, code, 15);
      ++j;
    }
    if (length === 1) {
      b[j + 1] = b[j];
      code = readCode(s, p.kParam);
      b[j + 1] += -(code & 1) ^ (code >>> 1);
      p.kParam = predK(p.kParam, code, 15);
      ++j;
    }
    b[j + 1] = b[j] + 1;
    return 0;
  }
  // crxDecodeTopLineRounded
  function decTopLineRounded(p) {
    const b = p.buf, s = p.bs, rbm = p.rbm;
    let j = p.i1, length = p.width, code;
    b[j] = 0;
    for (; length > 1; --length) {
      if (Math.abs(b[j]) > rbm) b[j + 1] = b[j];
      else {
        let n = 0;
        if (getBits(s, 1)) {
          n = runLen(p, s, length);
          if (n > length) return -1;
        }
        length -= n;
        while (n-- > 0) { b[j + 1] = b[j]; ++j; }
        if (length <= 0) break;
        b[j + 1] = 0;
      }
      code = readCode(s, p.kParam);
      const v = -(code & 1) ^ (code >>> 1);
      b[j + 1] += Math.imul(rbm * 2, v) + (v >> 31);
      p.kParam = predK(p.kParam, code, 15);
      ++j;
    }
    if (length === 1) {
      code = readCode(s, p.kParam);
      const v = -(code & 1) ^ (code >>> 1);
      b[j + 1] += Math.imul(rbm * 2, v) + (v >> 31);
      p.kParam = predK(p.kParam, code, 15);
      ++j;
    }
    b[j + 1] = b[j] + 1;
    return 0;
  }
  // crxDecodeTopLineNoRefPrevLine
  function decTopLineNoRef(p) {
    const b = p.buf, nb = p.nb, s = p.bs;
    let j1 = p.i1, j2 = 0, length = p.width, code;
    b[p.i0] = 0;
    b[j1] = 0;
    for (; length > 1; --length) {
      if (b[j1]) {
        code = readCode(s, p.kParam);
        b[j1 + 1] = -(code & 1) ^ (code >>> 1);
        p.kParam = predK(p.kParam, code, 15);
      } else {
        let n = 0;
        if (getBits(s, 1)) {
          n = runLen(p, s, length);
          if (n > length) return -1;
        }
        length -= n;
        while (n-- > 0) { nb[j2] = 0; b[j1 + 1] = 0; ++j1; ++j2; }
        if (length <= 0) break;
        code = readCode(s, p.kParam);
        b[j1 + 1] = -((code + 1) & 1) ^ ((code + 1) >>> 1);
        p.kParam = predK(p.kParam, code, 15);
      }
      nb[j2] = p.kParam;
      ++j2;
      ++j1;
    }
    if (length === 1) {
      code = readCode(s, p.kParam);
      b[j1 + 1] = -(code & 1) ^ (code >>> 1);
      p.kParam = predK(p.kParam, code, 15);
      nb[j2] = p.kParam;
      ++j1;
    }
    b[j1 + 1] = 0;
    return 0;
  }
  /* crxDecodeLine(param, bandBuf): giải 1 dòng, chép vào M[dst..] */
  function decodeBandLine(p, M, dst) {
    if (p.curLine >= p.height) fail();
    const L = p.width + 2;
    let r;
    if (p.curLine === 0) {
      p.sParam = 0; p.kParam = 0;
      p.i0 = 0; p.i1 = L;
      if (p.partial) {
        if (p.rbm <= 0) r = decTopLine(p);
        else {
          p.rb = 1;
          if (p.rbm & ~1) while (p.rbm >> p.rb) ++p.rb;
          r = decTopLineRounded(p);
        }
      } else r = decTopLineNoRef(p);
    } else {
      if (p.curLine & 1) { p.i1 = 0; p.i0 = L; } else { p.i0 = 0; p.i1 = L; }
      if (!p.partial) r = decLineNoRef(p);
      else if (p.rbm <= 0) r = decLine(p);
      else r = decLineRounded(p);
    }
    if (r) fail();
    M.set(p.buf.subarray(p.i1 + 1, p.i1 + 1 + p.width), dst);
    ++p.curLine;
  }

  /* ---------- lượng tử ngược ---------- */
  function updateQparam(band) {
    const s = band.param.bs;
    let c = getZeros(s);
    if (c >= 23) c = getBits(s, 8);
    else if (band.kParam) c = getBits(s, band.kParam) | (c << band.kParam);
    band.qParam += -(c & 1) ^ (c >>> 1);
    band.kParam = predK(band.kParam, c, 0);
    if (band.kParam > 7) fail();
  }
  function subbandRow(band, row) {
    return row < band.rowStartAddOn ? 0
      : (row < band.height - band.rowEndAddOn ? row - band.rowEndAddOn
        : band.height - band.rowEndAddOn - band.rowStartAddOn - 1);
  }
  function lim(i, m) { return i < 0 ? 0 : i > m ? m : i; }
  function qv(band, q, idx) {
    const t = q.tbl[q.base + lim(idx, q.maxidx)] >>> 0;
    const v = (band.qStepBase + (Math.imul(t, band.qStepMult) >>> 3)) | 0;
    return v < 1 ? 1 : v > 0x168000 ? 0x168000 : v;
  }
  function decodeLineIQ(band, q, M) {
    const off = band.bufOff, w = band.width;
    if (!band.dataSize) { M.fill(0, off, off + w); return; }
    if (band.supportsPartial && !q) updateQparam(band);
    decodeBandLine(band.param, M, off);
    if (w <= 0) return;
    if (q) {
      const baseoff = q.width * subbandRow(band, band.param.curLine - 1);
      const cs = band.colStartAddOn, ce = band.colEndAddOn, ls = band.levelShift;
      let i = 0;
      for (; i < cs; ++i) M[off + i] = Math.imul(M[off + i], qv(band, q, baseoff));
      for (; i < w - ce; ++i) M[off + i] = Math.imul(M[off + i], qv(band, q, baseoff + ((i - cs) >> ls)));
      const lastIdx = (w - ce - cs - 1) >> ls;
      const ql = qv(band, q, baseoff + lastIdx);
      for (i = w - ce; i < w; ++i) M[off + i] = Math.imul(M[off + i], ql);
    } else {
      const qp = band.qParam, d6 = (qp / 6) | 0, m6 = qp % 6;
      let qs = Q_STEP[Math.max(0, m6)] >> (6 - d6);
      if (d6 >= 6) qs = Math.imul(Q_STEP[m6], 1 << (d6 + 26));
      if (qs !== 1) for (let i = 0; i < w; ++i) M[off + i] = Math.imul(M[off + i], qs);
    }
  }

  /* ---------- biến đổi wavelet 5/3 ngược ---------- */
  // dòng ngang: lineBufLA/LB từ dải (0,1) và (2,3)
  function horiz53(M, la, lb, wv, flag) {
    let b0 = wv.sb0, b1 = wv.sb1, b2 = wv.sb2, b3 = wv.sb3;
    const width = wv.width;
    if (width <= 1) { M[la] = M[b0]; M[lb] = M[b2]; return; }
    if (flag & LEFT) {
      M[la] = M[b0] - ((M[b1] + M[b1 + 1] + 2) >> 2);
      M[lb] = M[b2] - ((M[b3] + M[b3 + 1] + 2) >> 2);
      ++b1; ++b3;
    } else {
      M[la] = M[b0] - ((M[b1] + 1) >> 1);
      M[lb] = M[b2] - ((M[b3] + 1) >> 1);
    }
    ++b0; ++b2;
    for (let i = 0; i < width - 3; i += 2) {
      let d = M[b0] - ((M[b1] + M[b1 + 1] + 2) >> 2);
      M[la + 1] = M[b1] + ((d + M[la]) >> 1);
      M[la + 2] = d;
      d = M[b2] - ((M[b3] + M[b3 + 1] + 2) >> 2);
      M[lb + 1] = M[b3] + ((d + M[lb]) >> 1);
      M[lb + 2] = d;
      ++b0; ++b1; ++b2; ++b3; la += 2; lb += 2;
    }
    if (flag & RIGHT) {
      const dA = M[b0] - ((M[b1] + M[b1 + 1] + 2) >> 2);
      M[la + 1] = M[b1] + ((dA + M[la]) >> 1);
      const dB = M[b2] - ((M[b3] + M[b3 + 1] + 2) >> 2);
      M[lb + 1] = M[b3] + ((dB + M[lb]) >> 1);
      if (width & 1) { M[la + 2] = dA; M[lb + 2] = dB; }
    } else if (width & 1) {
      M[la + 1] = M[b1] + ((M[la] + M[b0] - ((M[b1] + 1) >> 1)) >> 1);
      M[la + 2] = M[b0] - ((M[b1] + 1) >> 1);
      M[lb + 1] = M[b3] + ((M[lb] + M[b2] - ((M[b3] + 1) >> 1)) >> 1);
      M[lb + 2] = M[b2] - ((M[b3] + 1) >> 1);
    } else {
      M[la + 1] = M[la] + M[b1];
      M[lb + 1] = M[lb] + M[b3];
    }
  }
  // một cặp dải (L,H) theo chiều ngang -> dst
  function horizOne(M, dst, b0, b1, width, flag, rightAlways) {
    if (width <= 1) { M[dst] = M[b0]; return; }
    if (flag & LEFT) { M[dst] = M[b0] - ((M[b1] + M[b1 + 1] + 2) >> 2); ++b1; }
    else M[dst] = M[b0] - ((M[b1] + 1) >> 1);
    ++b0;
    for (let i = 0; i < width - 3; i += 2) {
      const d = M[b0] - ((M[b1] + M[b1 + 1] + 2) >> 2);
      M[dst + 1] = M[b1] + ((M[dst] + d) >> 1);
      M[dst + 2] = d;
      ++b0; ++b1; dst += 2;
    }
    if (flag & RIGHT) {
      const d = M[b0] - ((M[b1] + M[b1 + 1] + 2) >> 2);
      M[dst + 1] = M[b1] + ((M[dst] + d) >> 1);
      if (rightAlways || (width & 1)) M[dst + 2] = d;
    } else if (width & 1) {
      const d = M[b0] - ((M[b1] + 1) >> 1);
      M[dst + 1] = M[b1] + ((M[dst] + d) >> 1);
      M[dst + 2] = d;
    } else M[dst + 1] = M[b1] + M[dst];
  }
  function getLine(comp, level) {
    const w = comp.wv[level];
    const r = w.lb[(w.fltTapH - w.curH + 5) % 5 + 3];
    w.curH--;
    return r;
  }
  function idwtDecode(comp, level, qStep) {
    const wv = comp.wv[level];
    if (wv.curH) return;
    const sb = 3 * level, B = comp.bands, M = comp.M;
    const q = qStep ? qStep[level] : null;
    if (wv.height - 3 <= wv.curLine && !(comp.flag & BOTTOM)) {
      if (wv.height & 1) {
        if (level) idwtDecode(comp, level - 1, qStep);
        else decodeLineIQ(B[sb], q, M);
        decodeLineIQ(B[sb + 1], q, M);
      }
    } else {
      if (level) idwtDecode(comp, level - 1, qStep);
      else decodeLineIQ(B[sb], q, M);
      decodeLineIQ(B[sb + 1], q, M);
      decodeLineIQ(B[sb + 2], q, M);
      decodeLineIQ(B[sb + 3], q, M);
    }
  }
  function idwtTransform(comp, level) {
    const wv = comp.wv[level], M = comp.M, flag = comp.flag, width = wv.width, lb = wv.lb;
    if (wv.curH) return;
    if (wv.curLine >= wv.height - 3) {
      if (!(flag & BOTTOM)) {
        if (wv.height & 1) {
          if (level) {
            if (!comp.wv[level - 1].curH) idwtTransform(comp, level - 1);
            wv.sb0 = getLine(comp, level - 1);
          }
          const h0 = lb[wv.fltTapH + 3], h1 = lb[(wv.fltTapH + 1) % 5 + 3], h2 = lb[(wv.fltTapH + 2) % 5 + 3];
          const l0 = lb[0], l1o = lb[1];
          lb[1] = lb[2]; lb[2] = l1o;
          horizOne(M, l0, wv.sb0, wv.sb1, width, flag, false);
          const L0 = lb[0], L1 = lb[1];
          for (let i = 0; i < width; i++) {
            const d = M[L0 + i] - ((M[L1 + i] + 1) >> 1);
            M[h1 + i] = M[L1 + i] + ((d + M[h0 + i]) >> 1);
            M[h2 + i] = d;
          }
          wv.curH += 3; wv.curLine += 3; wv.fltTapH = (wv.fltTapH + 3) % 5;
        } else {
          const l2 = lb[2], h0 = lb[wv.fltTapH + 3], h1 = lb[(wv.fltTapH + 1) % 5 + 3];
          lb[1] = l2; lb[2] = lb[1];
          for (let i = 0; i < width; i++) M[h1 + i] = M[h0 + i] + M[l2 + i];
          wv.curH += 2; wv.curLine += 2; wv.fltTapH = (wv.fltTapH + 2) % 5;
        }
      }
    } else {
      if (level) {
        if (!comp.wv[level - 1].curH) idwtTransform(comp, level - 1);
        wv.sb0 = getLine(comp, level - 1);
      }
      const l0 = lb[0], l1 = lb[1];
      const h0 = lb[wv.fltTapH + 3], h1 = lb[(wv.fltTapH + 1) % 5 + 3], h2 = lb[(wv.fltTapH + 2) % 5 + 3];
      lb[1] = lb[2]; lb[2] = l1;
      horiz53(M, l0, l1, wv, flag);
      const L0 = lb[0], L1 = lb[1], L2 = lb[2];
      for (let i = 0; i < width; i++) {
        const d = M[L0 + i] - ((M[L2 + i] + M[L1 + i] + 2) >> 2);
        M[h1 + i] = M[L1 + i] + ((d + M[h0 + i]) >> 1);
        M[h2 + i] = d;
      }
      if (wv.curLine >= wv.height - 3 && (wv.height & 1)) {
        wv.curH += 3; wv.curLine += 3; wv.fltTapH = (wv.fltTapH + 3) % 5;
      } else {
        wv.curH += 2; wv.curLine += 2; wv.fltTapH = (wv.fltTapH + 2) % 5;
      }
    }
  }
  function idwtInit(comp, levels, qStep) {
    const M = comp.M, B = comp.bands, flag = comp.flag;
    for (let lv = 0, cb = 0; lv < levels; lv++, cb += 3) {
      const q = qStep ? qStep[lv] : null;
      const wv = comp.wv[lv], lb = wv.lb, width = wv.width;
      if (lv) wv.sb0 = getLine(comp, lv - 1);
      else decodeLineIQ(B[cb], q, M);
      const h0 = lb[wv.fltTapH + 3];
      if (wv.height > 1) {
        decodeLineIQ(B[cb + 1], q, M);
        decodeLineIQ(B[cb + 2], q, M);
        decodeLineIQ(B[cb + 3], q, M);
        const l0 = lb[0], l1 = lb[1], l2 = lb[2];
        if (flag & TOP) {
          horiz53(M, l0, lb[1], wv, flag);
          decodeLineIQ(B[cb + 3], q, M);
          decodeLineIQ(B[cb + 2], q, M);
          horizOne(M, l2, wv.sb2, wv.sb3, width, flag, false);
          for (let i = 0; i < width; i++) M[h0 + i] = M[l0 + i] - ((M[l1 + i] + M[l2 + i] + 2) >> 2);
        } else {
          horiz53(M, l0, lb[2], wv, flag);
          for (let i = 0; i < width; i++) M[h0 + i] = M[l0 + i] - ((M[l2 + i] + 1) >> 1);
        }
        idwtDecode(comp, lv, qStep);
        idwtTransform(comp, lv);
      } else {
        decodeLineIQ(B[cb + 1], q, M);
        // ở nhánh này LibRaw luôn ghi phần tử cuối khi có ô bên phải
        horizOne(M, h0, wv.sb0, wv.sb1, width, flag, true);
        ++wv.curLine; ++wv.curH; wv.fltTapH = (wv.fltTapH + 1) % 5;
      }
    }
  }

  /* ---------- tiêu đề ô / mặt phẳng / dải con ---------- */
  const be16 = (u8, o) => (u8[o] << 8) | u8[o + 1];
  const be32 = (u8, o) => ((u8[o] << 24) | (u8[o + 1] << 16) | (u8[o + 2] << 8) | u8[o + 3]) >>> 0;

  function setupBandIdx(hdr, band, level, colStart, bandWEx, rowStart, bandHEx) {
    if (hdr.version === 0x200) {
      band.rowStartAddOn = rowStart; band.rowEndAddOn = bandHEx;
      band.colStartAddOn = colStart; band.colEndAddOn = bandWEx;
      band.levelShift = 3 - level;
    } else {
      band.rowStartAddOn = band.rowEndAddOn = band.colStartAddOn = band.colEndAddOn = band.levelShift = 0;
    }
  }
  function processSubbands(hdr, img, tile, comp) {
    const B = comp.bands;
    let bi = img.subbandCount - 1;
    let bandHeight = tile.height, bandWidth = tile.width, bwEx = 0, bhEx = 0;
    if (img.levels) {
      const rowEx = 0x30 * (img.levels - 1) + 6 * (tile.width & 7);
      const colEx = 0x30 * (img.levels - 1) + 6 * (tile.height & 7);
      for (let level = 0; level < img.levels; ++level) {
        const wOdd = bandWidth & 1, hOdd = bandHeight & 1;
        bandWidth = (wOdd + bandWidth) >> 1;
        bandHeight = (hOdd + bandHeight) >> 1;
        let bw0 = 0, bw1 = 0, bh0 = 0, bh1 = 0, colStart = 0, rowStart = 0;
        if (tile.flag & RIGHT) { bw0 = EX_COEF[rowEx + 2 * level]; bw1 = EX_COEF[rowEx + 2 * level + 1]; }
        if (tile.flag & LEFT) { ++bw0; colStart = 1; }
        if (tile.flag & BOTTOM) { bh0 = EX_COEF[colEx + 2 * level]; bh1 = EX_COEF[colEx + 2 * level + 1]; }
        if (tile.flag & TOP) { ++bh0; rowStart = 1; }
        B[bi].width = bandWidth + bw0 - wOdd;
        B[bi].height = bandHeight + bh0 - hOdd;
        setupBandIdx(hdr, B[bi], level + 1, colStart, bw0 - colStart, rowStart, bh0 - rowStart);
        B[bi - 1].width = bandWidth + bw1;
        B[bi - 1].height = bandHeight + bh0 - hOdd;
        setupBandIdx(hdr, B[bi - 1], level + 1, 0, bw1, rowStart, bh0 - rowStart);
        B[bi - 2].width = bandWidth + bw0 - wOdd;
        B[bi - 2].height = bandHeight + bh1;
        setupBandIdx(hdr, B[bi - 2], level + 1, colStart, bw0 - colStart, 0, bh1);
        bi -= 3;
      }
      if (tile.flag & RIGHT) bwEx = EX_COEF[rowEx + 2 * img.levels - 1];
      if (tile.flag & BOTTOM) bhEx = EX_COEF[colEx + 2 * img.levels - 1];
    }
    B[bi].width = bwEx + bandWidth;
    B[bi].height = bhEx + bandHeight;
    if (img.levels) setupBandIdx(hdr, B[bi], img.levels, 0, bwEx, 0, bhEx);
  }
  function readSubbandHeaders(img, comp, u8, st) {
    let sbOff = 0;
    for (let n = 0; n < img.subbandCount; n++) {
      const band = comp.bands[n], p = st.p;
      if (st.size < 4) fail();
      const sign = be16(u8, p), hs = be16(u8, p + 2);
      if (st.size < hs + 4) fail();
      if ((sign !== 0xFF03 || hs !== 8) && (sign !== 0xFF13 || hs !== 16)) fail();
      const sz = be32(u8, p + 4);
      if (n !== (u8[p + 8] & 0xF0) >> 4) fail();
      band.dataOffset = sbOff; band.kParam = 0; band.param = null;
      if (sign === 0xFF03) {
        const bd = be32(u8, p + 8);
        band.dataSize = sz - (bd & 0x7FFFF);
        band.supportsPartial = (bd & 0x8000000) !== 0;
        band.qParam = (bd >>> 19) & 0xFF;
        band.qStepBase = 0; band.qStepMult = 0;
      } else {
        if (be16(u8, p + 8) & 0xFFF) fail();
        if (be16(u8, p + 18)) fail();
        band.supportsPartial = false;
        band.qParam = 0;
        band.dataSize = sz - be16(u8, p + 16);
        band.qStepBase = be32(u8, p + 12) | 0;
        band.qStepMult = be16(u8, p + 10);
      }
      sbOff += sz;
      st.p += hs + 4; st.size -= hs + 4;
    }
  }
  function readQP(s, k) {
    let qp = getZeros(s);
    if (qp >= 23) qp = getBits(s, 8);
    else if (k) qp = getBits(s, k) | (qp << k);
    return qp;
  }
  function makeQStep(img, tile, qpTable) {
    if (img.levels > 3 || img.levels < 1) fail();
    const qpW = (tile.width >> 3) + ((tile.width & 7) !== 0 ? 1 : 0);
    const qpH = (tile.height >> 1) + (tile.height & 1);
    const qpH4 = (tile.height >> 2) + ((tile.height & 3) !== 0 ? 1 : 0);
    const qpH8 = (tile.height >> 3) + ((tile.height & 7) !== 0 ? 1 : 0);
    let totalH = qpH;
    if (img.levels > 1) totalH += qpH4;
    if (img.levels > 2) totalH += qpH8;
    const maxidx = totalH * qpW;
    const tbl = new Uint32Array(2 * maxidx + 2); // LibRaw có thể đọc vượt bảng của cấp: cấp phát dư
    const conv = v => {
      const d = (v / 6) | 0, m = v % 6;
      return (d >= 6 ? Q_STEP[m] << ((d - 6) & 0x1f) : Q_STEP[Math.max(0, m)] >> (6 - d)) >>> 0;
    };
    const qs = [];
    let t = 0;
    if (img.levels >= 3) {
      qs.push({ tbl, base: t, width: qpW, height: qpH8, maxidx });
      for (let r = 0; r < qpH8; ++r) {
        let r0 = qpW * Math.min(4 * r, qpH - 1), r1 = qpW * Math.min(4 * r + 1, qpH - 1);
        let r2 = qpW * Math.min(4 * r + 2, qpH - 1), r3 = qpW * Math.min(4 * r + 3, qpH - 1);
        for (let c = 0; c < qpW; ++c, ++t) {
          let v = qpTable[r0++] + qpTable[r1++] + qpTable[r2++] + qpTable[r3++];
          v = ((v < 0 ? 3 : 0) + v) >> 2;
          tbl[t] = conv(v);
        }
      }
    }
    if (img.levels >= 2) {
      qs.push({ tbl, base: t, width: qpW, height: qpH4, maxidx });
      for (let r = 0; r < qpH4; ++r) {
        let r0 = qpW * Math.min(2 * r, qpH - 1), r1 = qpW * Math.min(2 * r + 1, qpH - 1);
        for (let c = 0; c < qpW; ++c, ++t) tbl[t] = conv(((qpTable[r0++] + qpTable[r1++]) / 2) | 0);
      }
    }
    qs.push({ tbl, base: t, width: qpW, height: qpH, maxidx });
    for (let i = 0; i < qpH * qpW; ++i, ++t) tbl[t] = conv(qpTable[i]);
    tile.qStep = qs;
  }
  function readImageHeaders(hdr, img, u8, hdrOff, hdrSize) {
    const nTiles = img.tileRows * img.tileCols;
    if (!nTiles) fail();
    img.tiles = [];
    for (let t = 0; t < nTiles; t++) {
      const tile = { flag: 0, number: t, comps: [], qStep: null };
      if ((t + 1) % img.tileCols) {
        tile.width = hdr.tileWidth;
        if (img.tileCols > 1) { tile.flag = RIGHT; if (t % img.tileCols) tile.flag |= LEFT; }
      } else {
        tile.width = img.planeWidth - hdr.tileWidth * (img.tileCols - 1);
        if (img.tileCols > 1) tile.flag = LEFT;
      }
      if (t < nTiles - img.tileCols) {
        tile.height = hdr.tileHeight;
        if (img.tileRows > 1) { tile.flag |= BOTTOM; if (t >= img.tileCols) tile.flag |= TOP; }
      } else {
        tile.height = img.planeHeight - hdr.tileHeight * (img.tileRows - 1);
        if (img.tileRows > 1) tile.flag |= TOP;
      }
      for (let c = 0; c < img.nPlanes; c++) {
        const bands = [];
        for (let b = 0; b < img.subbandCount; b++) bands.push({ supportsPartial: false, qParam: 4, param: null, dataSize: 0,
          width: 0, height: 0, dataOffset: 0, kParam: 0, qStepBase: 0, qStepMult: 0,
          rowStartAddOn: 0, rowEndAddOn: 0, colStartAddOn: 0, colEndAddOn: 0, levelShift: 0, bufOff: 0 });
        tile.comps.push({ number: c, supportsPartial: true, flag: tile.flag, bands, M: null, wv: null });
      }
      img.tiles.push(tile);
    }
    let tileOffset = 0;
    const st = { p: hdrOff, size: hdrSize };
    for (let t = 0; t < nTiles; ++t) {
      const tile = img.tiles[t];
      if (st.size < 4) fail();
      let p = st.p;
      let sign = be16(u8, p), hs = be16(u8, p + 2);
      if ((sign !== 0xFF01 || hs !== 8) && (sign !== 0xFF11 || (hs !== 8 && hs !== 16))) fail();
      if (st.size < hs + 4) fail();
      const tail = be16(u8, p + 10);
      if ((hs === 8 && tail) || (hs === 16 && tail !== 0x4000)) fail();
      if (be16(u8, p + 8) !== t) fail();
      st.size -= hs + 4;
      tile.tileSize = be32(u8, p + 4);
      tile.dataOffset = tileOffset;
      if (hs === 16) {
        if (be16(u8, p + 18) !== 0) fail();
        tile.hasQPData = true;
        tile.qpSize = be32(u8, p + 12);
        tile.extraSize = be16(u8, p + 16);
      } else { tile.hasQPData = false; tile.qpSize = 0; tile.extraSize = 0; }
      st.p += hs + 4;
      tileOffset += tile.tileSize;
      let compOffset = 0;
      for (let c = 0; c < img.nPlanes; ++c) {
        const comp = tile.comps[c];
        p = st.p;
        if (st.size < 0xC) fail();
        sign = be16(u8, p); hs = be16(u8, p + 2);
        if ((sign !== 0xFF02 && sign !== 0xFF12) || hs !== 8) fail();
        if (c !== u8[p + 8] >> 4) fail();
        if (u8[p + 9] || u8[p + 10] || u8[p + 11]) fail();
        comp.compSize = be32(u8, p + 4);
        const rbits = (u8[p + 8] >> 1) & 3;
        comp.supportsPartial = (u8[p + 8] & 8) !== 0;
        comp.dataOffset = compOffset;
        comp.flag = tile.flag;
        compOffset += comp.compSize;
        st.size -= 0xC; st.p += 0xC;
        comp.roundedBitsMask = 0;
        if (rbits) {
          if (img.levels || !comp.supportsPartial) fail();
          comp.roundedBitsMask = 1 << (rbits - 1);
        }
        readSubbandHeaders(img, comp, u8, st);
        processSubbands(hdr, img, tile, comp);
      }
    }
    if (hdr.version !== 0x200) return;
    for (const tile of img.tiles) {
      if (!tile.hasQPData) continue;
      const s = new Bits(u8, img.mdatOffset + tile.dataOffset, tile.qpSize);
      const qpW = (tile.width >> 3) + ((tile.width & 7) !== 0 ? 1 : 0);
      const qpH = (tile.height >> 1) + (tile.height & 1);
      const totalQP = qpH * qpW;
      const qpTable = new Int32Array(totalQP + 2 * (qpW + 2));
      const lb = totalQP;
      let cur = 0, k = 0;
      for (let r = 0; r < qpH; ++r) {
        const l0 = r & 1 ? lb + qpW + 2 : lb, l1 = r & 1 ? lb : lb + qpW + 2;
        const T = qpTable;
        if (r) { // crxDecodeGolombNormal
          let a = l0, b = l1, width = qpW;
          T[b] = T[a + 1];
          let deltaH = T[a + 1] - T[a];
          while (width-- > 0) {
            // crxPrediction(left=T[b], top=T[a+1], deltaH, deltaV=T[a]-T[b])
            const left = T[b], top = T[a + 1], deltaV = T[a] - T[b];
            const idx = (((deltaV < 0) !== (deltaH < 0)) ? 2 : 0) + (((left < top) !== (deltaH < 0)) ? 1 : 0);
            T[b + 1] = idx < 2 ? left + deltaH : idx === 2 ? left : top;
            const qp = readQP(s, k);
            T[b + 1] += -(qp & 1) ^ (qp >>> 1);
            if (width) {
              deltaH = T[a + 2] - T[a + 1];
              k = predK(k, (qp + 2 * Math.abs(deltaH)) >>> 1, 7);
              ++a;
            } else k = predK(k, qp, 7);
            ++b;
          }
          T[b + 1] = T[b] + 1;
        } else { // crxDecodeGolombTop
          let b = l1, width = qpW;
          T[b] = 0;
          while (width-- > 0) {
            T[b + 1] = T[b];
            const qp = readQP(s, k);
            T[b + 1] += -(qp & 1) ^ (qp >>> 1);
            k = predK(k, qp, 7);
            ++b;
          }
          T[b + 1] = T[b] + 1;
        }
        for (let c = 0; c < qpW; ++c) qpTable[cur++] = qpTable[l1 + c + 1] + 4;
      }
      makeQStep(img, tile, qpTable);
    }
  }

  /* ---------- chuẩn bị bộ đệm cho một thành phần (crxSetupSubbandData) ---------- */
  function setupSubbandData(img, comp, tile, mdatOff, u8) {
    const B = comp.bands, n = img.subbandCount;
    let size = 0;
    for (let i = 0; i < n; i++) { B[i].bufOff = size; size += B[i].width; }
    const lineOff = size + 8;
    let total = lineOff;
    if (img.levels) {
      for (let lv = 0; lv < img.levels; ++lv)
        total += 8 * (lv < img.levels - 1 ? B[3 * (lv + 1) + 2].width : tile.width);
    }
    const M = comp.M = new Int32Array(total + 8);
    comp.wv = null;
    if (img.levels) {
      comp.wv = [];
      let pd = lineOff;
      for (let lv = 0; lv < img.levels; ++lv) {
        const band = 3 * lv + 1;
        const height = lv >= img.levels - 1 ? tile.height : B[band + 3].height;
        const tw = lv >= img.levels - 1 ? tile.width : B[band + 4].width;
        const lb = new Int32Array(8);
        for (let i = 0; i < 8; i++) lb[i] = pd + i * tw;
        comp.wv.push({ height, width: tw, lb, curLine: 0, curH: 0, fltTapH: 0,
          sb0: lv === 0 ? B[0].bufOff : 0, sb1: B[band].bufOff, sb2: B[band + 1].bufOff, sb3: B[band + 2].bufOff });
        pd += 8 * tw;
      }
    }
    for (let i = 0; i < n; i++) {
      const b = B[i];
      if (!b.dataSize) continue;
      const partial = comp.supportsPartial && i === 0;
      const rbm = partial ? comp.roundedBitsMask : 0;
      b.param = new BandParam(u8, img.mdatOffset + mdatOff + b.dataOffset, b.dataSize, b.width, b.height, partial, rbm);
    }
    return M;
  }

  /* ---------- giải một mặt phẳng màu (crxDecodePlane) ---------- */
  function decodePlane(img, plane, u8) {
    const out = img.out, base = img.outBase[plane], pw = img.planeWidth;
    const median = 1 << (img.nBits - 1), maxVal = (1 << img.nBits) - 1;
    const conv = (M, src, row, col, len) => {
      let o = base + 4 * pw * row + 2 * col;
      if (o + 2 * len - 1 > out.length) fail();
      for (let i = 0; i < len; i++, o += 2) {
        const v = median + M[src + i];
        out[o] = v < 0 ? 0 : v > maxVal ? maxVal : v;
      }
    };
    let imageRow = 0;
    for (let tr = 0; tr < img.tileRows; tr++) {
      let imageCol = 0;
      for (let tc = 0; tc < img.tileCols; tc++) {
        const tile = img.tiles[tr * img.tileCols + tc];
        const comp = tile.comps[plane];
        const off = tile.dataOffset + tile.qpSize + tile.extraSize + comp.dataOffset;
        const M = setupSubbandData(img, comp, tile, off, u8);
        if (img.levels) {
          idwtInit(comp, img.levels, tile.qStep);
          for (let i = 0; i < tile.height; ++i) {
            idwtDecode(comp, img.levels - 1, tile.qStep);
            idwtTransform(comp, img.levels - 1);
            const line = getLine(comp, img.levels - 1);
            conv(M, line, imageRow + i, imageCol, tile.width);
          }
        } else {
          const b0 = comp.bands[0];
          if (!b0.dataSize) return; // như LibRaw
          for (let i = 0; i < tile.height; ++i) {
            decodeBandLine(b0.param, M, b0.bufOff);
            conv(M, b0.bufOff, imageRow + i, imageCol, tile.width);
          }
        }
        comp.M = null; comp.wv = null; // giải phóng
        for (const b of comp.bands) b.param = null;
        imageCol += tile.width;
      }
      imageRow += img.tiles[tr * img.tileCols].height;
    }
  }

  /* ---------- tiêu đề CMP1 (crxParseImageHeader) ---------- */
  function parseCMP1(u8, o, size) {
    if (size < 32) return null;
    const h = {
      version: be16(u8, o + 4), f_width: be32(u8, o + 8), f_height: be32(u8, o + 12),
      tileWidth: be32(u8, o + 16), tileHeight: be32(u8, o + 20), nBits: u8[o + 24],
      nPlanes: u8[o + 25] >> 4, cfaLayout: u8[o + 25] & 15, encType: u8[o + 26] >> 4, imageLevels: u8[o + 26] & 15,
      hasTileCols: u8[o + 27] >> 7, hasTileRows: (u8[o + 27] >> 6) & 1, mdatHdrSize: be32(u8, o + 28),
    };
    h.medianBits = h.nBits;
    if (size > 32 && (u8[o + 32] >> 7) && size >= 56 && h.nPlanes === 4 && ((u8[o + 56] >> 6) & 1) && size >= 84) h.medianBits = u8[o + 84];
    if ((h.version !== 0x100 && h.version !== 0x200) || !h.mdatHdrSize) return null;
    if (h.encType === 1) { if (h.nBits > 15) return null; }
    else { if (h.encType && h.encType !== 3) return null; if (h.nBits > 14) return null; }
    if (h.nPlanes === 1) { if (h.cfaLayout || h.encType || h.nBits !== 8) return null; }
    else if (h.nPlanes !== 4 || (h.f_width & 1) || (h.f_height & 1) || (h.tileWidth & 1) || (h.tileHeight & 1) ||
      h.cfaLayout > 3 || h.nBits === 8) return null;
    if (h.tileWidth > h.f_width || h.tileHeight > h.f_height) return null;
    if (h.imageLevels > 3 || h.hasTileCols > 1 || h.hasTileRows > 1) return null;
    return h;
  }

  /* ---------- giải mã toàn bộ ảnh CRX (crxLoadRaw + crxSetupImageData) ---------- */
  function crxLoadRaw(u8, H0, dataOff, dataSize) {
    const hdr = Object.assign({}, H0);
    if (dataSize < hdr.mdatHdrSize) fail();
    hdr.f_width >>= 1; hdr.f_height >>= 1; hdr.tileWidth >>= 1; hdr.tileHeight >>= 1; // 4 mặt phẳng
    const img = { planeWidth: hdr.f_width, planeHeight: hdr.f_height };
    if (hdr.tileWidth < 0x16 || hdr.tileHeight < 0x16 || img.planeWidth > 0x7FFF || img.planeHeight > 0x7FFF) fail();
    img.tileCols = ((img.planeWidth + hdr.tileWidth - 1) / hdr.tileWidth) | 0;
    img.tileRows = ((img.planeHeight + hdr.tileHeight - 1) / hdr.tileHeight) | 0;
    if (img.tileCols > 0xFF || img.tileRows > 0xFF || img.planeWidth - hdr.tileWidth * (img.tileCols - 1) < 0x16 ||
      img.planeHeight - hdr.tileHeight * (img.tileRows - 1) < 0x16) fail();
    img.levels = hdr.imageLevels;
    img.subbandCount = 3 * img.levels + 1;
    img.nPlanes = hdr.nPlanes;
    img.nBits = hdr.nBits;
    img.encType = hdr.encType;
    img.mdatOffset = dataOff + hdr.mdatHdrSize;
    const W = 2 * img.planeWidth, H = 2 * img.planeHeight, rs = W;
    img.out = new Uint16Array(W * H);
    const ob = [0, 0, 0, 0];
    switch (hdr.cfaLayout) {
      case 0: ob[0] = 0; ob[1] = 1; ob[2] = rs; ob[3] = rs + 1; break; // R G / G B
      case 1: ob[1] = 0; ob[0] = 1; ob[3] = rs; ob[2] = rs + 1; break; // G R / B G
      case 2: ob[2] = 0; ob[3] = 1; ob[0] = rs; ob[1] = rs + 1; break; // G B / R G
      default: ob[3] = 0; ob[2] = 1; ob[1] = rs; ob[0] = rs + 1; break; // B G / G R
    }
    img.outBase = ob;
    readImageHeaders(hdr, img, u8, dataOff, hdr.mdatHdrSize);
    for (let p = 0; p < 4; p++) decodePlane(img, p, u8);
    return { cfa: img.out, W, H };
  }

  /* ---------- ISO BMFF ---------- */
  const CANON_UUID = [0x85, 0xc0, 0xb6, 0x87, 0x82, 0x0f, 0x11, 0xe0, 0x81, 0x11, 0xf4, 0xce, 0x46, 0x2b, 0x6a, 0x48];
  function eachBox(u8, o, e, cb) {
    while (o + 8 <= e) {
      let sz = be32(u8, o), h = 8;
      const name = String.fromCharCode(u8[o + 4], u8[o + 5], u8[o + 6], u8[o + 7]);
      if (sz === 1) { sz = be32(u8, o + 8) * 4294967296 + be32(u8, o + 12); h = 16; }
      else if (sz === 0) sz = e - o;
      if (sz < h || o + sz > e) break;
      cb(name, o + h, o + sz, o);
      o += sz;
    }
  }
  function parseBoxes(u8) {
    const info = { cmt1: -1, cmt3: -1, tracks: [] };
    eachBox(u8, 0, u8.length, (n, s, e) => {
      if (n !== 'moov') return;
      eachBox(u8, s, e, (n2, s2, e2) => {
        if (n2 === 'uuid' && CANON_UUID.every((v, i) => u8[s2 + i] === v)) {
          eachBox(u8, s2 + 16, e2, (n3, s3) => {
            if (n3 === 'CMT1') info.cmt1 = s3;
            else if (n3 === 'CMT3') info.cmt3 = s3;
          });
        } else if (n2 === 'trak') {
          const tr = { hdr: null, offset: 0, size: 0, ctmd: false };
          info.tracks.push(tr);
          const walk = (s4, e4) => eachBox(u8, s4, e4, (n4, s5, e5) => {
            if (n4 === 'mdia' || n4 === 'minf' || n4 === 'stbl') walk(s5, e5);
            else if (n4 === 'stsd' && e5 - s5 >= 16) {
              const es = s5 + 8, esz = be32(u8, es);
              const fmt = String.fromCharCode(...u8.subarray(es + 4, es + 8));
              if (fmt === 'CTMD') tr.ctmd = true;
              if (fmt !== 'CRAW') return;
              eachBox(u8, es + 8 + 82, Math.min(e5, es + esz), (n6, s6, e6) => {
                if (n6 === 'CMP1' && e6 - s6 >= 40) tr.hdr = parseCMP1(u8, s6, Math.min(85, e6 - s6));
              });
            } else if (n4 === 'stsz' && e5 - s5 >= 12) {
              const ss = be32(u8, s5 + 4);
              tr.size = ss || (be32(u8, s5 + 8) ? be32(u8, s5 + 12) : 0);
            } else if (n4 === 'co64' && e5 - s5 >= 16) {
              tr.offset = be32(u8, s5 + 8) * 4294967296 + be32(u8, s5 + 12);
            } else if (n4 === 'stco' && e5 - s5 >= 12) {
              tr.offset = be32(u8, s5 + 8);
            }
          });
          walk(s2, e2);
        }
      });
    });
    return info;
  }

  /* ---------- siêu dữ liệu Canon (canon.cpp: ColorData 0x4001) ---------- */
  function colorData(mn) {
    const t = mn && mn[0x4001];
    if (!t || t.count <= 500) return null;
    const c = t.count;
    let wbo = 0, blo = 0, blo2 = 0, wlo = 0;
    if (c === 1816 || c === 1820 || c === 1824) { wbo = 0x47; blo2 = 0x47 + 0x102; blo = 0x47 + 0x2d1; wlo = 0x47 + 0x2d5; }
    else if (c === 1770 || c === 2024 || c === 3656) { wbo = 0x55; blo2 = 0x55 + 0x102; blo = 0x55 + 0x2d1; wlo = 0x55 + 0x2d5; }
    else if (c === 3973 || c === 3778) {
      wbo = 0x69;
      const sub = t.v(1);
      if (sub === 65 || sub === 66) { blo2 = 0x69 + 0x116; blo = 0x69 + 0x227; wlo = 0x69 + 0x22b; }
      else { blo2 = 0x69 + 0x102; blo = 0x69 + 0x213; wlo = 0x69 + 0x217; }
    } else if (c === 1890 || c === 4528) { wbo = 0x69; blo2 = 0x69 + 0x116; blo = 0x69 + 0x227; wlo = 0x69 + 0x22b; }
    else return null;
    const g = i => (i < c ? t.v(i) : 0);
    const wb = [0, 1, 2, 3].map(i => g(wbo + i)); // R G G B
    let bl = [0, 1, 2, 3].map(i => g(blo + i));
    if (!(bl[0] + bl[1] + bl[2] + bl[3] >= 4)) bl = [0, 1, 2, 3].map(i => g(blo2 + i));
    return { wb, bl, normalWhite: g(wlo), specWhite: g(wlo + 1) };
  }

  /* makernote nằm trong bản ghi CTMD kiểu 7/8 (parseCR3_CTMD) — có thể chứa 0x4001 khi CMT3 không có */
  function ctmdMakernotes(u8, tr) {
    const res = [], le32 = o => (u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16) | (u8[o + 3] << 24)) >>> 0;
    const base = tr.offset, size = Math.min(tr.size, u8.length - base);
    let rel = 0;
    while (rel + 6 < size) {
      const szItem = le32(base + rel), tItem = u8[base + rel + 4] | (u8[base + rel + 5] << 8);
      if (szItem < 1 || rel + szItem > size) break;
      if (tItem === 7 || tItem === 8) {
        let rb = rel + 12;
        while (rb + 8 < rel + szItem) {
          const lTag = le32(base + rb), tag = le32(base + rb + 4);
          if (lTag < 8 || rb + lTag > rel + szItem) break;
          const o = base + rb + 8;
          if (tag === 0x927c && (u8[o] === 0x49 || u8[o] === 0x4D) && u8[o] === u8[o + 1]) {
            const t = R.tiff(u8, o).ifds[0];
            if (t) res.push(t);
          }
          rb += lTag;
        }
      }
      rel += szItem;
    }
    return res;
  }

  function decodeCr3(u8) {
    const info = parseBoxes(u8);
    // chọn track RAW lớn nhất (selectCRXTrack)
    let best = null, bits = 0;
    for (const t of info.tracks) {
      if (!t.hdr || !t.offset || !t.size) continue;
      const b = t.hdr.nBits * t.hdr.f_width * t.hdr.f_height;
      if (b > bits) { bits = b; best = t; }
    }
    if (!best) return null;
    const h = best.hdr;
    // chỉ hỗ trợ Bayer 4 mặt phẳng, encType 0 (RAW / C-RAW thường)
    if (h.nPlanes !== 4 || h.encType !== 0) return null;
    if (best.offset + best.size > u8.length) return null;
    const dec = crxLoadRaw(u8, h, best.offset, best.size);
    const { cfa, W, H } = dec;

    let model = '', orientation = 1;
    if (info.cmt1 >= 0) {
      const t0 = R.tiff(u8, info.cmt1).ifds[0];
      if (t0) {
        if (t0[0x110]) model = t0[0x110].str().replace(/^Canon\s+/i, '');
        if (t0[0x112]) orientation = t0[0x112].v();
      }
    }
    const mn = info.cmt3 >= 0 ? R.tiff(u8, info.cmt3).ifds[0] : null;

    // vùng ảnh hữu ích (SensorInfo 0xE0)
    let cx = 0, cy = 0, cw = W, ch = H;
    if (mn && mn[0xE0] && mn[0xE0].count >= 9) {
      const si = i => mn[0xE0].v(i);
      if (si(1) === W && si(2) === H && si(7) > si(5) && si(8) > si(6) && si(7) < W && si(8) < H) {
        cx = si(5); cy = si(6); cw = si(7) - cx + 1; ch = si(8) - cy + 1;
      }
    }
    cx += cx & 1; cy += cy & 1; cw -= cw & 1; ch -= ch & 1;
    if (cx + cw > W) cw = (W - cx) & ~1;
    if (cy + ch > H) ch = (H - cy) & ~1;

    // mặt phẳng tại từng vị trí 2x2 (0=R 1=G1 2=G2 3=B)
    const planeAt = [[0, 1, 2, 3], [1, 0, 3, 2], [2, 3, 0, 1], [3, 2, 1, 0]][h.cfaLayout];
    const pat = planeAt.map(p => [0, 1, 1, 2][p]);
    let cd = colorData(mn);
    if (!cd) for (const t of info.tracks) {
      if (!t.ctmd || !t.offset || !t.size) continue;
      for (const m of ctmdMakernotes(u8, t)) { cd = colorData(m); if (cd) break; }
      if (cd) break;
    }
    let black;
    if (cd && cd.bl[0] + cd.bl[1] + cd.bl[2] + cd.bl[3] >= 4) black = planeAt.map(p => cd.bl[p]);
    else {
      let b = 0;
      if (cx > 12) { // trung bình vùng che sáng bên trái
        let s = 0, n = 0;
        for (let y = cy; y < cy + ch; y += 4) for (let x = 4; x < cx - 6; x++) { s += cfa[y * W + x]; n++; }
        b = n ? s / n : 0;
      }
      black = [b, b, b, b];
    }
    const bitMax = (1 << h.nBits) - 1;
    let wl = bitMax;
    if (cd && cd.specWhite > Math.max(...black) && cd.specWhite <= bitMax) wl = cd.specWhite;
    else if (cd && cd.normalWhite > Math.max(...black) && cd.normalWhite <= bitMax) wl = cd.normalWhite;
    const white = R.whiteFrom(cfa, W, cx, cy, cw, ch, wl);
    let wb = null;
    if (cd) {
      const a = cd.wb;
      if (a[0] > 100 && a[1] > 100 && a[3] > 100) wb = [a[0], (a[1] + a[2]) / 2, a[3]];
    }
    return {
      make: 'Canon', model, W, H, cfa, cx, cy, cw, ch, pat, black, white, wb,
      orientation, camXyz: R.CAM_XYZ[model] || null,
      label: h.imageLevels ? 'Canon CR3 C-RAW' : 'Canon CR3',
    };
  }

  R.cr3 = function (u8) {
    try {
      return decodeCr3(u8);
    } catch (e) {
      R.cr3.lastError = e; // để gỡ lỗi
      return null;
    }
  };
})(typeof RawFull !== 'undefined' ? RawFull : require('./rawfull.js'));
