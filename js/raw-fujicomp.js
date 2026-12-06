'use strict';
/* Giải mã RAF nén của Fujifilm (nén lossless và nén "compressed"/lossy), X-Trans và Bayer.
 * Chuyển ngữ từ LibRaw src/decoders/fuji_compressed.cpp
 * (Copyright (C) 2016-2019 Alexey Danilchenko, (C) 2016-2026 LibRaw LLC; LGPL 2.1 / CDDL 1.0).
 * RawFull.fujiComp(data, W, H, bps, xt) -> Uint16Array(W*H) hoặc null. */
(function (R) {
  // chỉ số các dòng đệm (enum _xt_lines)
  const R0 = 0, R1 = 1, R2 = 2, R3 = 3, R4 = 4, G0 = 5, G1 = 6, G2 = 7, G3 = 8, G4 = 9, G5 = 10, G6 = 11, G7 = 12,
    B0 = 13, B1 = 14, B2 = 15, B3 = 16, B4 = 17, LTOTAL = 18;
  const NPAIR = 56; // 41 grads + 3*5 lossy_grads cho mỗi bộ

  function log2ceil(val) {
    let r = 0;
    if (val--) do ++r; while ((val >>= 1));
    return r;
  }

  function setupQlut(qt, qp) {
    let i = 0;
    for (let v = -qp[4]; v <= qp[4]; ++v, ++i) {
      let q;
      if (v <= -qp[3]) q = -4;
      else if (v <= -qp[2]) q = -3;
      else if (v <= -qp[1]) q = -2;
      else if (v < -qp[0]) q = -1;
      else if (v <= qp[0]) q = 0;
      else if (v < qp[1]) q = 1;
      else if (v < qp[2]) q = 2;
      else if (v < qp[3]) q = 3;
      else q = 4;
      qt[i] = q;
    }
  }

  function decode(data, W, H, xt) {
    if (data.length < 16) return null;
    const be16 = p => (data[p] << 8) | data[p + 1];
    const sig = be16(0), lossless = data[2], rawType = data[3], bits = data[4];
    const rawH = be16(5), roundW = be16(7), rawW = be16(9), bw = be16(11), blocks = data[13], lines = be16(14);
    if (sig !== 0x4953 || lossless > 1 || rawH > 0x4002 || rawH < 6 || rawH % 6 || bw < 1 || rawW > 0x4200 || rawW < 0x300 ||
      rawW % 24 || roundW > 0x4200 || roundW < bw || roundW % bw || roundW - rawW >= bw || bw !== 0x300 || blocks > 0x10 ||
      blocks === 0 || blocks !== roundW / bw || lines > 0xAAB || lines === 0 || lines !== rawH / 6 ||
      (bits !== 12 && bits !== 14 && bits !== 16) || (rawType !== 16 && rawType !== 0)) return null;
    const isX = rawType === 16;
    if (isX && (!xt || xt.length !== 36)) return null;
    if ((isX && bw % 3) || (!isX && (bw & 1))) return null;

    /* ---- tham số chung ---- */
    const lw = isX ? (bw * 2) / 3 : bw >> 1;
    const LS = lw + 2; // bước giữa các dòng đệm
    const minValue = 0x40, maxValue = (1 << bits) - 1;
    const qsize = 2 << bits;
    // 4 bảng q: [0] chính, [1..3] phụ cho lossy
    // bảng chính q0 (đổi theo q_base từng dòng ở chế độ lossy — lưu đệm theo q_base), 3 bảng phụ trong qAux
    const qAux = new Int8Array(3 * qsize);
    const qCache = new Map();
    let q0 = null;
    const qBase = new Int32Array(4), qMaxGrad = new Int32Array(4), qMult = new Int32Array(4),
      qTotal = new Int32Array(4), qRawBits = new Int32Array(4);
    let maxBits = 0;
    const qp = [0, 0, 0, 0, 0];
    function initMainQ(qb) {
      const maxV = maxValue + 1;
      qp[0] = qb; qp[1] = 3 * qb + 0x12; qp[2] = 5 * qb + 0x43; qp[3] = 7 * qb + 0x114; qp[4] = maxValue;
      if (qp[1] >= maxV || qp[1] < qb + 1) qp[1] = qb + 1;
      if (qp[2] < qp[1] || qp[2] >= maxV) qp[2] = qp[1];
      if (qp[3] < qp[2] || qp[3] >= maxV) qp[3] = qp[2];
      q0 = qCache.get(qb);
      if (!q0) { q0 = new Int8Array(qsize); setupQlut(q0, qp); qCache.set(qb, q0); }
      qBase[0] = qb; qMaxGrad[0] = 0;
      qTotal[0] = ((qp[4] + 2 * qb) / (2 * qb + 1) | 0) + 1;
      qRawBits[0] = log2ceil(qTotal[0]);
      qMult[0] = 9;
      maxBits = 4 * log2ceil(qp[4] + 1);
    }
    if (!lossless) {
      const t = [[0, 5, 1, 0x12, 0x43, 0x114], [1, 6, 3, 0x15, 0x48, 0x11B], [2, 7, 5, 0x18, 0x4D, 0x122]];
      for (let k = 0; k < 3; k++) {
        const [b, mg, div, a1, a2, a3] = t[k], i = k + 1;
        qBase[i] = b; qMaxGrad[i] = mg; qMult[i] = 3;
        qTotal[i] = ((maxValue + 2 * b) / div | 0) + 1;
        qRawBits[i] = log2ceil(qTotal[i]);
        qp[0] = b; qp[4] = maxValue;
        qp[1] = maxValue >= a1 ? a1 : qp[0] + 1;
        qp[2] = maxValue >= a2 ? a2 : qp[1];
        qp[3] = maxValue >= a3 ? a3 : qp[2];
        setupQlut(qAux.subarray(k * qsize, (k + 1) * qsize), qp);
      }
    }

    /* ---- bảng kích thước khối, q_bases ---- */
    if (data.length < 16 + blocks * 4) return null;
    const bsizes = new Array(blocks);
    for (let i = 0; i < blocks; i++) {
      const p = 16 + i * 4;
      bsizes[i] = ((data[p] << 24) | (data[p + 1] << 16) | (data[p + 2] << 8) | data[p + 3]) >>> 0;
    }
    let rawOff = 16 + (((blocks * 4) + 0xF) & ~0xF);
    const lineStep = (lines + 0xF) & ~0xF;
    let qBases = null;
    if (!lossless) {
      qBases = data.subarray(rawOff, rawOff + blocks * lineStep);
      rawOff += blocks * lineStep;
    }
    const boffs = new Array(blocks);
    boffs[0] = rawOff;
    for (let i = 1; i < blocks; i++) boffs[i] = boffs[i - 1] + bsizes[i - 1];

    // bản sao có đệm 0 ở cuối để đọc bit vượt biên an toàn (như fillbytes của LibRaw)
    const buf = new Uint8Array(data.length + 16);
    buf.set(data);
    const totalBits = buf.length * 8 - 64;

    /* ---- trạng thái khối ---- */
    const lb = new Uint16Array(LTOTAL * LS);
    const g1 = new Int32Array(6 * NPAIR), g2 = new Int32Array(6 * NPAIR); // value1/value2; bộ 0..2 = even, 3..5 = odd
    let bp = 0; // vị trí bit tuyệt đối

    function initMainGrads() {
      const md = Math.max(2, (qTotal[0] + 0x20) >> 6);
      for (let s = 0; s < 6; s++) for (let i = 0; i < 41; i++) { g1[s * NPAIR + i] = md; g2[s * NPAIR + i] = 1; }
    }

    // giải mã một mẫu tại lb[cur] (fuji_decode_sample_even / fuji_decode_sample_odd)
    function decodeEven(cur, set) {
      const Rb = lb[cur - 2 - lw], Rc = lb[cur - 3 - lw], Rd = lb[cur - 1 - lw], Rf = lb[cur - 4 - 2 * lw];
      let dcb = Rc - Rb, dfb = Rf - Rb, ddb = Rd - Rb;
      if (dcb < 0) dcb = -dcb; if (dfb < 0) dfb = -dfb; if (ddb < 0) ddb = -ddb;
      let interp;
      if (dcb > dfb && dcb > ddb) interp = (Rf + Rd + 2 * Rb) >> 2;
      else if (ddb > dcb && ddb > dfb) interp = (Rf + Rc + 2 * Rb) >> 2;
      else interp = (Rd + Rc + 2 * Rb) >> 2;
      entropy(cur, set, interp, Rb - Rf, Rc - Rb, dfb + dcb);
    }
    function decodeOdd(cur, set) {
      const Ra = lb[cur - 1], Rb = lb[cur - 2 - lw], Rc = lb[cur - 3 - lw], Rd = lb[cur - 1 - lw], Rg = lb[cur + 1];
      let interp;
      if ((Rb > Rc && Rb > Rd) || (Rb < Rc && Rb < Rd)) interp = (Rg + Ra + 2 * Rb) >> 2;
      else interp = (Ra + Rg) >> 1;
      const x = Rb - Rc, y = Rc - Ra;
      entropy(cur, set, interp, x, y, (x < 0 ? -x : x) + (y < 0 ? -y : y));
    }
    function entropy(cur, set, interp, d1, d2, sumDiff) {
      let qi = 0, gbase = set * NPAIR;
      const qb0 = qBase[0];
      for (let i = 1; qb0 >= i && i < 4; ++i)
        if (sumDiff <= qMaxGrad[i]) { qi = i; gbase = set * NPAIR + 41 + (i - 1) * 5; break; }
      const qa = qi ? qAux : q0, qo = (qi ? (qi - 1) * qsize : 0) + maxValue;
      const grad = qMult[qi] * qa[qo + d1] + qa[qo + d2];
      const gi = gbase + (grad < 0 ? -grad : grad);
      // zerobits (nội tuyến)
      let sample = 0, p = bp >>> 3;
      let w = ((buf[p] << 24) | (buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3]) << (bp & 7);
      let n = Math.clz32(w);
      while (n >= 24) {
        sample += 24; bp += 24;
        if (bp > totalBits) throw new Error('fujicomp: hết dữ liệu');
        p = bp >>> 3;
        w = ((buf[p] << 24) | (buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3]) << (bp & 7);
        n = Math.clz32(w);
      }
      sample += n; bp += n + 1;
      let code, nb, extra;
      if (sample < maxBits - qRawBits[qi] - 1) {
        const v1 = g1[gi], v2 = g2[gi];
        nb = 0;
        if (v2 < v1) while (nb <= 14 && (v2 << ++nb) < v1);
        extra = sample << nb;
      } else { nb = qRawBits[qi]; extra = 1; }
      if (nb) {
        p = bp >>> 3;
        w = ((buf[p] << 24) | (buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3]) << (bp & 7);
        bp += nb;
        code = (w >>> (32 - nb)) + extra;
      } else code = extra;
      code = (code & 1) ? -1 - (code >> 1) : code >> 1;
      g1[gi] += code < 0 ? -code : code;
      if (g2[gi] === minValue) { g1[gi] >>= 1; g2[gi] >>= 1; }
      ++g2[gi];
      const step = 2 * qBase[qi] + 1;
      if (grad < 0) interp -= code * step; else interp += code * step;
      if (interp < -qBase[qi]) interp += qTotal[qi] * step;
      else if (interp > qBase[qi] + maxValue) interp -= qTotal[qi] * step;
      lb[cur] = interp >= 0 ? (interp < maxValue ? interp : maxValue) : 0;
    }

    function interpEven(cur) {
      const Rb = lb[cur - 2 - lw], Rc = lb[cur - 3 - lw], Rd = lb[cur - 1 - lw], Rf = lb[cur - 4 - 2 * lw];
      const dcb = Math.abs(Rc - Rb), dfb = Math.abs(Rf - Rb), ddb = Math.abs(Rd - Rb);
      if (dcb > dfb && dcb > ddb) lb[cur] = (Rf + Rd + 2 * Rb) >> 2;
      else if (ddb > dcb && ddb > dfb) lb[cur] = (Rf + Rc + 2 * Rb) >> 2;
      else lb[cur] = (Rd + Rc + 2 * Rb) >> 2;
    }

    function extend(start, end) {
      for (let i = start; i <= end; i++) {
        lb[i * LS] = lb[(i - 1) * LS + 1];
        lb[i * LS + lw + 1] = lb[(i - 1) * LS + lw];
      }
    }

    /* Một lượt trong khối: hai dòng a, b (chỉ số dòng đệm).
     * modeA/modeB cho mẫu chẵn: 0 = giải mã, 1 = nội suy, 2 = giải mã nếu (pos&3)!=0 ngược lại nội suy,
     * 3 = nội suy nếu (pos&3)==2 ngược lại giải mã. set = bộ gradient 0..2 */
    function pass(a, modeA, b, modeB, set) {
      const baseA = a * LS + 1, baseB = b * LS + 1;
      let ae = 0, ao = 1, be = 0, bo = 1;
      // vòng lặp được điều khiển bởi dòng xanh — ở mọi lượt độ dài 2 dòng như nhau
      while (ae < lw || ao < lw) {
        if (ae < lw) {
          if (isDec(ae, modeA)) decodeEven(baseA + ae, set); else interpEven(baseA + ae);
          ae += 2;
          if (isDec(be, modeB)) decodeEven(baseB + be, set); else interpEven(baseB + be);
          be += 2;
        }
        if (ae > 8) {
          decodeOdd(baseA + ao, set + 3); ao += 2;
          decodeOdd(baseB + bo, set + 3); bo += 2;
        }
      }
    }
    function isDec(pos, mode) {
      return mode === 0 ? true : mode === 1 ? false : mode === 2 ? (pos & 3) !== 0 : (pos & 3) !== 2;
    }

    function xtransBlock() {
      pass(R2, 1, G2, 0, 0); extend(R2, R4); extend(G2, G7);
      pass(G3, 0, B2, 1, 1); extend(G2, G7); extend(B2, B4);
      pass(R3, 2, G4, 1, 2); extend(R2, R4); extend(G2, G7);
      pass(G5, 0, B3, 3, 0); extend(G2, G7); extend(B2, B4);
      pass(R4, 3, G6, 0, 1); extend(R2, R4); extend(G2, G7);
      pass(G7, 1, B4, 2, 2); extend(G2, G7); extend(B2, B4);
    }
    function bayerBlock() {
      pass(R2, 0, G2, 0, 0); extend(R2, R4); extend(G2, G7);
      pass(G3, 0, B2, 0, 1); extend(G2, G7); extend(B2, B4);
      pass(R3, 0, G4, 0, 2); extend(R2, R4); extend(G2, G7);
      pass(G5, 0, B3, 0, 0); extend(G2, G7); extend(B2, B4);
      pass(R4, 0, G6, 0, 1); extend(R2, R4); extend(G2, G7);
      pass(G7, 0, B4, 0, 2); extend(G2, G7); extend(B2, B4);
    }

    /* bảng ánh xạ pixel trong khối 6 dòng -> vị trí trong lb */
    const srcMap = new Int32Array(6 * bw);
    for (let r = 0; r < 6; r++) for (let p = 0; p < bw; p++) {
      let line, idx;
      if (isX) {
        const c = xt[r * 6 + (p % 6)];
        line = c === 0 ? R2 + (r >> 1) : c === 2 ? B2 + (r >> 1) : G2 + r;
        idx = (((p * 2 / 3 | 0) & 0x7FFFFFFE) | ((p % 3) & 1)) + ((p % 3) >> 1);
      } else {
        // Bayer RGGB tại gốc dữ liệu thô
        const c = (r & 1) ? ((p & 1) ? 2 : 1) : ((p & 1) ? 1 : 0);
        line = c === 0 ? R2 + (r >> 1) : c === 2 ? B2 + (r >> 1) : G2 + r;
        idx = p >> 1;
      }
      srcMap[r * bw + p] = line * LS + 1 + idx;
    }

    if (lossless) initMainQ(0);
    const out = new Uint16Array(W * H);
    const mt = [[R0, R3], [R1, R4], [G0, G6], [G1, G7], [B0, B3], [B1, B4]];
    const zt = [[R2, 3], [G2, 6], [B2, 3]];
    for (let blk = 0; blk < blocks; blk++) {
      bp = boffs[blk] * 8;
      if (boffs[blk] >= data.length) break;
      lb.fill(0);
      let cbw = bw;
      if (blk + 1 === blocks) cbw = rawW - bw * blk;
      const x0 = bw * blk;
      const cw = Math.max(0, Math.min(cbw, W - x0));
      if (lossless) initMainGrads();
      else {
        for (let k = 0; k < 3; k++) {
          const md = Math.max(2, (qTotal[k + 1] + 0x20) >> 6);
          for (let s = 0; s < 6; s++) for (let i = 0; i < 5; i++) {
            const j = s * NPAIR + 41 + k * 5 + i;
            g1[j] = md; g2[j] = 1;
          }
        }
        qBase[0] = -1;
      }
      const qbs = qBases ? blk * lineStep : 0;
      for (let line = 0; line < lines; line++) {
        if (!lossless) {
          const qb = qBases[qbs + line] || 0;
          if (!line || qb !== qBase[0]) { initMainQ(qb); initMainGrads(); }
        }
        if (isX) xtransBlock(); else bayerBlock();
        for (let i = 0; i < 6; i++) lb.copyWithin(mt[i][0] * LS, mt[i][1] * LS, mt[i][1] * LS + LS);
        // chép ra ảnh
        const y0 = line * 6;
        for (let r = 0; r < 6; r++) {
          const y = y0 + r;
          if (y >= H) break;
          const o = y * W + x0, m = r * bw;
          for (let p = 0; p < cw; p++) out[o + p] = lb[srcMap[m + p]];
        }
        for (let i = 0; i < 3; i++) {
          const a = zt[i][0];
          lb.fill(0, a * LS, (a + zt[i][1]) * LS);
          lb[a * LS] = lb[(a - 1) * LS + 1];
          lb[a * LS + lw + 1] = lb[(a - 1) * LS + lw];
        }
      }
    }
    return out;
  }

  R.fujiComp = function (data, W, H, bps, xt) {
    try { return decode(data, W, H, xt); } catch (e) { return null; }
  };
})(typeof RawFull !== 'undefined' ? RawFull : require('./rawfull.js'));
