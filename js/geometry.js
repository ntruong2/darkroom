'use strict';
/*
 * Hình học: xoay 90°, lật, méo ống kính, phối cảnh (Upright thủ công), xoay thẳng, cắt, khung.
 * Không gian:
 *   source uv (0..1)  --orientation-->  oriented uv  --> pixel tâm (Wo,Ho)  --lens-->  --H (phối cảnh/xoay/scale)-->  "geom px"
 * Vùng cắt là hình chữ nhật thẳng trục trong geom px. Shader dùng ma trận nghịch đảo để lấy mẫu.
 */
const Geo = {
  mul3(a, b) {
    const r = new Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    return r;
  },
  inv3(m) {
    const [a, b, c, d, e, f, g, h, i] = m;
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C || 1e-12;
    const D = -(b * i - c * h), E = a * i - c * g, F = -(a * h - b * g);
    const G = b * f - c * e, H = -(a * f - c * d), I = a * e - b * d;
    return [A / det, D / det, G / det, B / det, E / det, H / det, C / det, F / det, I / det];
  },

  build(s, W, H) {
    const c = s.crop, g = s.geometry;
    const rot = ((c.rot90 % 4) + 4) % 4;
    const Wo = rot % 2 ? H : W, Ho = rot % 2 ? W : H;
    // oriented uv -> source uv
    let F = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    if (c.flipH) F = Geo.mul3([-1, 0, 1, 0, 1, 0, 0, 0, 1], F);
    if (c.flipV) F = Geo.mul3([1, 0, 0, 0, -1, 1, 0, 0, 1], F);
    const R = [
      [1, 0, 0, 0, 1, 0, 0, 0, 1],
      [0, 1, 0, -1, 0, 1, 0, 0, 1],
      [-1, 0, 1, 0, -1, 1, 0, 0, 1],
      [0, -1, 1, 1, 0, 0, 0, 0, 1],
    ][rot];
    const M = Geo.mul3(R, F);
    const kf = 0.45;
    const K = [1, 0, 0, 0, 1, 0, (g.horizontal / 100) * kf / (Wo / 2), (g.vertical / 100) * kf / (Ho / 2), 1];
    const fa = Math.pow(2, (g.aspect / 100) * 0.5);
    const A = [fa, 0, 0, 0, 1 / fa, 0, 0, 0, 1];
    const th = ((c.angle + g.rotate) * Math.PI) / 180, cs = Math.cos(th), sn = Math.sin(th);
    const Rm = [cs, -sn, 0, sn, cs, 0, 0, 0, 1];
    const sc = Math.max(0.05, g.scale / 100);
    const S = [sc, 0, 0, 0, sc, 0, 0, 0, 1];
    const T = [1, 0, (g.x / 100) * Wo / 2, 0, 1, (g.y / 100) * Ho / 2, 0, 0, 1];
    const Hm = Geo.mul3(T, Geo.mul3(S, Geo.mul3(Rm, Geo.mul3(A, K))));
    return {
      W, H, Wo, Ho, rot, M, Minv: Geo.inv3(M), Hm, Hinv: Geo.inv3(Hm),
      k: (-s.optics.distortion / 100) * 0.3, hd: 0.5 * Math.hypot(Wo, Ho),
    };
  },

  /* geom px -> source uv (null nếu ngoài mặt phẳng) */
  inv(G, qx, qy) {
    const m = G.Hinv;
    let x = m[0] * qx + m[1] * qy + m[2], y = m[3] * qx + m[4] * qy + m[5];
    const w = m[6] * qx + m[7] * qy + m[8];
    if (w <= 0) return null;
    x /= w; y /= w;
    const f = 1 + G.k * (x * x + y * y) / (G.hd * G.hd);
    x *= f; y *= f;
    const uo = x / G.Wo + 0.5, vo = y / G.Ho + 0.5, M = G.M;
    return { u: M[0] * uo + M[1] * vo + M[2], v: M[3] * uo + M[4] * vo + M[5], uo, vo };
  },
  /* oriented uv -> geom px */
  fwdO(G, uo, vo) {
    const px = (uo - 0.5) * G.Wo, py = (vo - 0.5) * G.Ho;
    let x = px, y = py;
    for (let i = 0; i < 6; i++) { const f = 1 + G.k * (x * x + y * y) / (G.hd * G.hd); x = px / f; y = py / f; }
    const m = G.Hm;
    const X = m[0] * x + m[1] * y + m[2], Y = m[3] * x + m[4] * y + m[5], Wt = m[6] * x + m[7] * y + m[8];
    return { x: X / Wt, y: Y / Wt };
  },
  /* source uv -> geom px */
  fwdSrc(G, u, v) {
    const m = G.Minv;
    return Geo.fwdO(G, m[0] * u + m[1] * v + m[2], m[3] * u + m[4] * v + m[5]);
  },
  inside(G, qx, qy) {
    const r = Geo.inv(G, qx, qy);
    return !!r && r.u >= -1e-4 && r.u <= 1 + 1e-4 && r.v >= -1e-4 && r.v <= 1 + 1e-4;
  },
  rectInside(G, r) {
    const n = 6, x0 = r.cx - r.w / 2, y0 = r.cy - r.h / 2, x1 = r.cx + r.w / 2, y1 = r.cy + r.h / 2;
    for (let i = 0; i <= n; i++) {
      const t = i / n, xs = x0 + t * r.w, ys = y0 + t * r.h;
      if (!Geo.inside(G, xs, y0) || !Geo.inside(G, xs, y1) || !Geo.inside(G, x0, ys) || !Geo.inside(G, x1, ys)) return false;
    }
    return true;
  },
  fit(G, r) {
    if (Geo.rectInside(G, r)) return r;
    let cx = r.cx, cy = r.cy;
    if (!Geo.inside(G, cx, cy)) { const o = Geo.fwdO(G, 0.5, 0.5); cx = o.x; cy = o.y; }
    let lo = 0, hi = 1;
    for (let i = 0; i < 24; i++) {
      const m = (lo + hi) / 2;
      if (Geo.rectInside(G, { cx, cy, w: r.w * m, h: r.h * m })) lo = m; else hi = m;
    }
    return { cx, cy, w: Math.max(2, r.w * lo), h: Math.max(2, r.h * lo) };
  },
  bounds(G) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const n = 24, pts = [];
    const add = (u, v) => { const p = Geo.fwdO(G, u, v); if (!isFinite(p.x) || !isFinite(p.y)) return; pts.push(p); x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); };
    for (let i = 0; i < n; i++) add(i / n, 0);
    for (let i = 0; i < n; i++) add(1, i / n);
    for (let i = 0; i < n; i++) add(1 - i / n, 1);
    for (let i = 0; i < n; i++) add(0, 1 - i / n);
    const lim = 4 * Math.max(G.Wo, G.Ho);
    return { x0: Math.max(x0, -lim), y0: Math.max(y0, -lim), x1: Math.min(x1, lim), y1: Math.min(y1, lim), pts };
  },
  /* vùng cắt hiệu lực (đã ràng buộc trong ảnh nếu cần) */
  cropRect(s, G) {
    const c = s.crop;
    let r = { cx: c.cx * G.Wo, cy: c.cy * G.Ho, w: c.w * G.Wo, h: c.h * G.Ho };
    if (!c.expand && c.constrain) r = Geo.fit(G, r);
    return r;
  },
  setCropRect(s, G, r) {
    s.crop.cx = r.cx / G.Wo; s.crop.cy = r.cy / G.Ho; s.crop.w = r.w / G.Wo; s.crop.h = r.h / G.Ho;
  },
  /*
   * Bố cục khung xuất:
   *  crop: {cx,cy,w,h} vùng geom px được hiển thị trong img rect
   *  img : vị trí của vùng ảnh trong khung xuất (out px)
   */
  layout(s, W, H, mode) {
    const G = Geo.build(s, W, H);
    const cropRect = Geo.cropRect(s, G);
    if (mode === 'crop') {
      const b = Geo.bounds(G);
      let x0 = Math.min(b.x0, cropRect.cx - cropRect.w / 2), x1 = Math.max(b.x1, cropRect.cx + cropRect.w / 2);
      let y0 = Math.min(b.y0, cropRect.cy - cropRect.h / 2), y1 = Math.max(b.y1, cropRect.cy + cropRect.h / 2);
      const pad = 0.03 * Math.max(x1 - x0, y1 - y0);
      x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
      const w = x1 - x0, h = y1 - y0;
      return { G, mode, cropRect, crop: { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w, h }, outW: w, outH: h, img: { x: 0, y: 0, w, h }, poly: b.pts };
    }
    const crop = cropRect;
    let outW = crop.w, outH = crop.h, img = { x: 0, y: 0, w: crop.w, h: crop.h };
    const f = s.frame;
    if (f.on) {
      const b = (f.size / 100) * Math.max(crop.w, crop.h);
      let FW = crop.w + 2 * b, FH = crop.h + 2 * b;
      const ratio = U.parseRatio(f.ratio);
      if (ratio) { if (FW / FH < ratio) FW = FH * ratio; else FH = FW / ratio; }
      outW = FW; outH = FH;
      img = { x: (FW - crop.w) / 2, y: (FH - crop.h) / 2, w: crop.w, h: crop.h };
    }
    return { G, mode, cropRect, crop, outW, outH, img };
  },
  geomToOut(L, x, y) { return { x: x - L.crop.cx + L.crop.w / 2 + L.img.x, y: y - L.crop.cy + L.crop.h / 2 + L.img.y }; },
  outToGeom(L, x, y) { return { x: x - L.img.x + L.crop.cx - L.crop.w / 2, y: y - L.img.y + L.crop.cy - L.crop.h / 2 }; },
};
