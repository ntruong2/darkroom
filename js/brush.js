'use strict';
/*
 * Cọ mặt nạ: lưu dạng nét vẽ vector (toạ độ uv ảnh gốc) trong settings -> undo/lưu được.
 * Raster hóa vào bộ đệm 2 kênh (R = thêm, G = bớt) ở độ phân giải mặt nạ (cạnh dài 1024).
 * "Tự động" (auto mask): chỉ tô các điểm có màu gần với màu tại tâm cọ -> tách tóc, áo, mặt... không cần AI.
 */
const Brush = {
  bufs: new Map(), // id -> {w,h,data:Float32Array, sig}
  small: null,     // ImageData ảnh gốc ở độ phân giải mặt nạ
  mw: 0, mh: 0,

  setSource(bitmap) {
    const k = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    Brush.mw = Math.max(1, Math.round(bitmap.width * k));
    Brush.mh = Math.max(1, Math.round(bitmap.height * k));
    const cv = new OffscreenCanvas(Brush.mw, Brush.mh);
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0, Brush.mw, Brush.mh);
    Brush.small = ctx.getImageData(0, 0, Brush.mw, Brush.mh).data;
    Brush.bufs.clear();
  },
  sig(m) { let n = 0; for (const s of m.strokes) n += s.p.length; return m.strokes.length + ':' + n; },
  get(m) {
    let b = Brush.bufs.get(m.id);
    if (!b || b.w !== Brush.mw || b.h !== Brush.mh) {
      b = { w: Brush.mw, h: Brush.mh, data: new Float32Array(Brush.mw * Brush.mh * 2), sig: '0:0' };
      Brush.bufs.set(m.id, b);
    }
    return b;
  },
  /* Đồng bộ toàn bộ mặt nạ với renderer (gọi sau undo / tải ảnh / đổi ảnh) */
  syncAll(s, renderer) {
    const live = new Set();
    for (const m of s.masks) {
      live.add(m.id);
      if (!m.strokes.length) { renderer.removeBrush(m.id); Brush.bufs.delete(m.id); continue; }
      const b = Brush.get(m);
      const sg = Brush.sig(m);
      if (b.sig !== sg) { Brush.rasterAll(m, b); b.sig = sg; Brush.upload(m, renderer); }
      else if (!renderer.brushTex.has(m.id)) Brush.upload(m, renderer);
    }
    for (const id of [...Brush.bufs.keys()]) if (!live.has(id)) { Brush.bufs.delete(id); renderer.removeBrush(id); }
  },
  rasterAll(m, b) {
    b.data.fill(0);
    for (const st of m.strokes) Brush.rasterStroke(b, st, 0);
  },
  rasterStroke(b, st, from) {
    const L = Math.max(b.w, b.h), r = Math.max(0.5, st.r * L);
    const pts = st.p;
    for (let i = Math.max(0, from); i < pts.length / 2; i++) {
      const x = pts[i * 2] * b.w, y = pts[i * 2 + 1] * b.h;
      if (i === 0) { Brush.dab(b, x, y, r, st); continue; }
      const px = pts[i * 2 - 2] * b.w, py = pts[i * 2 - 1] * b.h;
      const d = Math.hypot(x - px, y - py), sp = Math.max(0.75, r * 0.22), n = Math.ceil(d / sp);
      for (let j = 1; j <= n; j++) Brush.dab(b, px + (x - px) * j / n, py + (y - py) * j / n, r, st);
    }
  },
  dab(b, cx, cy, r, st) {
    const w = b.w, h = b.h, d = b.data, sm = Brush.small;
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(w - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(h - 1, Math.ceil(cy + r));
    const rin = r * (1 - st.f), flow = st.fl, erase = st.m === 'erase';
    let rr = 0, rg = 0, rb = 0;
    if (st.a && sm) {
      const i = (U.clamp(Math.round(cy), 0, h - 1) * w + U.clamp(Math.round(cx), 0, w - 1)) * 4;
      rr = sm[i]; rg = sm[i + 1]; rb = sm[i + 2];
    }
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dist = Math.hypot(x - cx, y - cy);
        if (dist > r) continue;
        let a = dist <= rin ? 1 : 1 - U.smooth(0, 1, (dist - rin) / Math.max(1e-3, r - rin));
        a *= flow;
        if (st.a && sm) {
          const j = (y * w + x) * 4;
          const dr = (sm[j] - rr) / 255, dg = (sm[j + 1] - rg) / 255, db = (sm[j + 2] - rb) / 255;
          a *= 1 - U.smooth(0.06, 0.15, Math.sqrt(dr * dr + dg * dg + db * db));
        }
        if (a <= 0.001) continue;
        const k = (y * w + x) * 2;
        if (!erase) { d[k] += a * (1 - d[k]); d[k + 1] *= 1 - a; }
        else { d[k + 1] += a * (1 - d[k + 1]); d[k] *= 1 - a; }
      }
    }
  },
  upload(m, renderer) {
    const b = Brush.bufs.get(m.id); if (!b) return;
    const u8 = new Uint8Array(b.w * b.h * 2), d = b.data;
    for (let i = 0; i < u8.length; i++) u8[i] = d[i] * 255 + 0.5;
    renderer.setBrush(m.id, b.w, b.h, u8);
  },
  /* vẽ trực tiếp khi đang kéo chuột */
  liveAppend(m, st, renderer) {
    const b = Brush.get(m);
    const from = st._done || 0;
    Brush.rasterStroke(b, st, from);
    st._done = st.p.length / 2;
    b.sig = Brush.sig(m);
    Brush.upload(m, renderer);
  },
  sample(u, v) {
    if (!Brush.small) return [0.5, 0.5, 0.5];
    const x = U.clamp(Math.round(u * (Brush.mw - 1)), 0, Brush.mw - 1), y = U.clamp(Math.round(v * (Brush.mh - 1)), 0, Brush.mh - 1);
    let r = 0, g = 0, b = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = U.clamp(x + dx, 0, Brush.mw - 1), yy = U.clamp(y + dy, 0, Brush.mh - 1), i = (yy * Brush.mw + xx) * 4;
      r += Brush.small[i]; g += Brush.small[i + 1]; b += Brush.small[i + 2]; n++;
    }
    return [r / n / 255, g / n / 255, b / n / 255];
  },
};
