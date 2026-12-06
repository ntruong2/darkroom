'use strict';
/* Các hàm tiện ích dùng chung */
const U = {
  clamp(x, a, b) { return Math.min(b, Math.max(a, x)); },
  lerp(a, b, t) { return a + (b - a) * t; },
  smooth(e0, e1, x) { const t = U.clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); },
  clone(o) { return JSON.parse(JSON.stringify(o)); },
  luma(r, g, b) { return 0.2126 * r + 0.7152 * g + 0.0722 * b; },
  uid() { return Math.random().toString(36).slice(2, 10); },

  hslToRgb(h, s, l) {
    h = (((h % 360) + 360) % 360) / 360;
    if (s === 0) return [l, l, l];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = t => {
      if (t < 0) t += 1; if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
  },
  hexToRgb(hex) {
    const n = parseInt(String(hex).replace('#', ''), 16) || 0;
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  },
  rgbToHex(r, g, b) {
    return '#' + [r, g, b].map(v => Math.round(U.clamp(v, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
  },

  getPath(o, p) { return p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o); },
  setPath(o, p, v) {
    const ks = p.split('.'); let a = o;
    for (let i = 0; i < ks.length - 1; i++) { if (a[ks[i]] == null) a[ks[i]] = {}; a = a[ks[i]]; }
    a[ks[ks.length - 1]] = v;
  },
  deepMerge(dst, src) {
    for (const k in src) {
      const v = src[k];
      if (v && typeof v === 'object' && !Array.isArray(v) && dst[k] && typeof dst[k] === 'object' && !Array.isArray(dst[k])) U.deepMerge(dst[k], v);
      else dst[k] = v === undefined ? v : U.clone(v);
    }
    return dst;
  },

  /* Spline đơn điệu (Fritsch–Carlson) từ các điểm [[x,y]] trong 0..255 -> hàm f(x 0..1) = y 0..1 */
  spline(points) {
    const P = points.slice().sort((a, b) => a[0] - b[0]);
    const n = P.length;
    const xs = P.map(p => p[0] / 255), ys = P.map(p => p[1] / 255);
    if (n === 0) return x => x;
    if (n === 1) return () => ys[0];
    const d = [], m = new Array(n);
    for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / Math.max(1e-6, xs[i + 1] - xs[i]));
    m[0] = d[0]; m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
      if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
      const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
      if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
    }
    return x => {
      if (x <= xs[0]) return ys[0];
      if (x >= xs[n - 1]) return ys[n - 1];
      let k = 0; while (k < n - 2 && x > xs[k + 1]) k++;
      const h = xs[k + 1] - xs[k], t = (x - xs[k]) / h, t2 = t * t, t3 = t2 * t;
      const y = (2 * t3 - 3 * t2 + 1) * ys[k] + (t3 - 2 * t2 + t) * h * m[k] + (-2 * t3 + 3 * t2) * ys[k + 1] + (t3 - t2) * h * m[k + 1];
      return U.clamp(y, 0, 1);
    };
  },

  h(tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  },
  download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  },
  baseName(n) { return String(n).replace(/\.[^.]+$/, ''); },
  ext(n) { const m = String(n).match(/\.([^.]+)$/); return m ? m[1].toLowerCase() : ''; },
  esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); },
  toast(msg, ms = 2600) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(U._tt); U._tt = setTimeout(() => t.classList.remove('show'), ms);
  },
  parseRatio(r) {
    if (!r || r === 'free' || r === 'original' || r === 'keep') return null;
    const m = String(r).split(':'); const a = parseFloat(m[0]), b = parseFloat(m[1]);
    return a > 0 && b > 0 ? a / b : null;
  },
};
