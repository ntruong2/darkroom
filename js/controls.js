'use strict';
/* Các điều khiển giao diện: thanh trượt, mục thu gọn, đường cong, bánh xe màu... */
const UI = {
  refreshers: [],
  labels: {},
  closed: JSON.parse(localStorage.getItem('dr:closed') || '{}'),
  clear() { UI.refreshers = []; },
  refreshAll() { UI.refreshers.forEach(f => f()); },

  section(parent, title, opts = {}) {
    const key = opts.key || title;
    const sec = U.h('div', 'sec' + (UI.closed[key] ? ' closed' : ''));
    const head = U.h('div', 'sec-h', `<span class="chev">▼</span><span class="title">${title}</span>`);
    if (opts.onReset) {
      const r = U.h('span', 'sec-reset', 'Đặt lại');
      r.title = 'Đặt lại bảng này';
      r.onclick = e => { e.stopPropagation(); opts.onReset(); App.changed(); App.commit(); UI.refreshAll(); };
      head.appendChild(r);
    }
    if (opts.toggle) {
      const sw = U.h('span', 'switch');
      sw.title = 'Bật/tắt hiệu ứng của bảng này';
      const upd = () => { const off = !!(App.s.off || {})[opts.toggle]; sw.classList.toggle('on', !off); sec.classList.toggle('disabled', off); };
      sw.onclick = e => { e.stopPropagation(); App.s.off = App.s.off || {}; App.s.off[opts.toggle] = !App.s.off[opts.toggle]; App.changed(); App.commit(); upd(); };
      head.appendChild(sw);
      UI.refreshers.push(upd); upd();
    }
    head.onclick = () => {
      sec.classList.toggle('closed');
      UI.closed[key] = sec.classList.contains('closed');
      localStorage.setItem('dr:closed', JSON.stringify(UI.closed));
    };
    const body = U.h('div', 'sec-b');
    sec.append(head, body);
    parent.appendChild(sec);
    return body;
  },
  sub(parent, title) { parent.appendChild(U.h('div', 'sub-title', title)); },

  slider(parent, o) {
    const get = o.get || (() => App.get(o.path));
    const set = o.set || (v => App.set(o.path, v));
    const def = o.def ?? 0, step = o.step ?? 1;
    const wrap = U.h('div', 'sl');
    const lab = U.h('label', 'sl-label', o.label);
    lab.title = o.label + ' — nhấp đúp để đặt lại';
    if (o.path) UI.labels[o.path] = o.label;
    const val = U.h('input', 'sl-val'); val.type = 'text';
    const rng = U.h('input', 'sl-range');
    rng.type = 'range'; rng.min = o.min; rng.max = o.max; rng.step = step;
    if (o.track) rng.style.setProperty('--track', o.track);
    const fmt = o.fmt || (v => {
      const s = step < 1 ? v.toFixed(step < 0.1 ? 2 : 1) : String(Math.round(v));
      return o.min < 0 && v > 0 ? '+' + s : s;
    });
    const fill = v => {
      if (o.track) return;
      const pct = x => ((x - o.min) / (o.max - o.min)) * 100;
      const z = pct(U.clamp(def, o.min, o.max)), p = pct(v);
      rng.style.setProperty('--lo', Math.min(z, p) + '%');
      rng.style.setProperty('--hi', Math.max(z, p) + '%');
    };
    const upd = () => {
      const v = +get();
      rng.value = v; val.value = fmt(v); fill(v);
      wrap.classList.toggle('changed', Math.abs(v - def) > 1e-9);
    };
    rng.addEventListener('input', () => {
      const v = +rng.value; set(v); val.value = fmt(v); fill(v);
      wrap.classList.toggle('changed', Math.abs(v - def) > 1e-9);
      if (o.onInput) o.onInput(v);
    });
    rng.addEventListener('change', () => App.commit());
    const reset = () => { set(def); upd(); App.commit(); if (o.onInput) o.onInput(def); };
    lab.addEventListener('dblclick', reset);
    rng.addEventListener('dblclick', reset);
    val.addEventListener('change', () => {
      let v = parseFloat(val.value.replace(',', '.'));
      if (isNaN(v)) { upd(); return; }
      v = U.clamp(v, o.min, o.max); set(v); upd(); App.commit();
      if (o.onInput) o.onInput(v);
    });
    val.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') val.blur(); });
    wrap.append(lab, rng, val);
    parent.appendChild(wrap);
    UI.refreshers.push(upd); upd();
    return wrap;
  },

  /* nhiều thanh trượt cùng nhóm: [[key,label,min,max,step,track]] */
  sliders(parent, base, list, defs = {}) {
    list.forEach(([k, label, min, max, step, track]) =>
      UI.slider(parent, { path: base + '.' + k, label, min, max, step, track, def: defs[k] ?? 0 }));
  },

  select(parent, o) {
    const row = U.h('label', 'row', `<span>${o.label}</span>`);
    const sel = U.h('select');
    o.options.forEach(([v, t]) => { const op = U.h('option', null, t); op.value = v; sel.appendChild(op); });
    const get = o.get || (() => App.get(o.path)), set = o.set || (v => App.set(o.path, v));
    sel.onchange = () => { set(sel.value); App.commit(); if (o.onChange) o.onChange(sel.value); };
    sel.addEventListener('keydown', e => e.stopPropagation());
    row.appendChild(sel); parent.appendChild(row);
    const upd = () => { sel.value = get(); };
    UI.refreshers.push(upd); upd();
    return row;
  },
  check(parent, o) {
    const row = U.h('label', 'row check');
    const cb = U.h('input'); cb.type = 'checkbox';
    row.append(cb, document.createTextNode(' ' + o.label));
    const get = o.get || (() => App.get(o.path)), set = o.set || (v => App.set(o.path, v));
    cb.onchange = () => { set(cb.checked); App.commit(); if (o.onChange) o.onChange(cb.checked); };
    parent.appendChild(row);
    const upd = () => { cb.checked = !!get(); };
    UI.refreshers.push(upd); upd();
    return row;
  },
  color(parent, o) {
    const row = U.h('label', 'row', `<span>${o.label}</span>`);
    const inp = U.h('input'); inp.type = 'color';
    const get = o.get || (() => App.get(o.path)), set = o.set || (v => App.set(o.path, v));
    inp.oninput = () => set(inp.value);
    inp.onchange = () => App.commit();
    row.appendChild(inp); parent.appendChild(row);
    const upd = () => { inp.value = get(); };
    UI.refreshers.push(upd); upd();
    return row;
  },
  buttons(parent, list, cls = 'btnrow') {
    const row = U.h('div', cls);
    list.forEach(b => {
      const el = U.h('button', 'btn' + (b.cls ? ' ' + b.cls : ''), b.label);
      if (b.title) el.title = b.title;
      el.onclick = b.fn;
      if (b.on) { const upd = () => el.classList.toggle('on', !!b.on()); UI.refreshers.push(upd); upd(); }
      row.appendChild(el);
    });
    parent.appendChild(row);
    return row;
  },
  seg(parent, opts, get, set) {
    const row = U.h('div', 'seg');
    const btns = opts.map(([v, t]) => {
      const b = U.h('button', null, t);
      b.onclick = () => { set(v); upd(); };
      row.appendChild(b); return [v, b];
    });
    const upd = () => btns.forEach(([v, b]) => b.classList.toggle('on', get() === v));
    UI.refreshers.push(upd); upd();
    parent.appendChild(row);
    return row;
  },

  /* ---------- Trình sửa đường cong ---------- */
  curveEditor(parent) {
    const wrap = U.h('div', 'curve-wrap');
    let ch = 'rgb';
    const chs = U.h('div', 'curve-ch');
    const btns = [['rgb', 'RGB', ''], ['r', 'Đỏ', 'r'], ['g', 'Lục', 'g'], ['b', 'Lam', 'b']].map(([k, t, c]) => {
      const b = U.h('button', 'btn ' + c, t);
      b.onclick = () => { ch = k; btns.forEach(x => x.classList.toggle('on', x === b)); draw(); };
      chs.appendChild(b); return b;
    });
    btns[0].classList.add('on');
    const cv = U.h('canvas', 'curve-canvas');
    cv.width = 512; cv.height = 512;
    const ctx = cv.getContext('2d');
    const col = { rgb: '#e8e8e8', r: '#ff6060', g: '#5cd65c', b: '#6a8cff' };
    const pts = () => App.s.curve[ch];
    const draw = () => {
      const W = cv.width, H = cv.height;
      ctx.clearRect(0, 0, W, H);
      ctx.strokeStyle = '#2c2c2c'; ctx.lineWidth = 1;
      for (let i = 1; i < 4; i++) {
        ctx.beginPath(); ctx.moveTo(i * W / 4, 0); ctx.lineTo(i * W / 4, H); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i * H / 4); ctx.lineTo(W, i * H / 4); ctx.stroke();
      }
      if (App.histData) {
        const hd = App.histData.l; let mx = 1; for (let i = 2; i < 254; i++) mx = Math.max(mx, hd[i]);
        ctx.fillStyle = '#ffffff10'; ctx.beginPath(); ctx.moveTo(0, H);
        for (let i = 0; i < 256; i++) ctx.lineTo(i / 255 * W, H - Math.min(1, hd[i] / mx) * H * 0.9);
        ctx.lineTo(W, H); ctx.fill();
      }
      ctx.strokeStyle = '#444'; ctx.beginPath(); ctx.moveTo(0, H); ctx.lineTo(W, 0); ctx.stroke();
      const f = U.spline(pts());
      ctx.strokeStyle = col[ch]; ctx.lineWidth = 2.5; ctx.beginPath();
      for (let i = 0; i <= 256; i++) { const x = i / 256, y = f(x); i ? ctx.lineTo(x * W, H - y * H) : ctx.moveTo(x * W, H - y * H); }
      ctx.stroke();
      pts().forEach((p, i) => {
        ctx.beginPath(); ctx.arc(p[0] / 255 * W, H - p[1] / 255 * H, 8, 0, Math.PI * 2);
        ctx.fillStyle = i === drag ? '#fff' : '#1b1b1b'; ctx.fill();
        ctx.strokeStyle = col[ch]; ctx.lineWidth = 2.5; ctx.stroke();
      });
    };
    let drag = -1;
    const pos = e => {
      const r = cv.getBoundingClientRect();
      return [U.clamp((e.clientX - r.left) / r.width * 255, 0, 255), U.clamp((1 - (e.clientY - r.top) / r.height) * 255, 0, 255)];
    };
    cv.addEventListener('pointerdown', e => {
      const [x, y] = pos(e), P = pts();
      const r = cv.getBoundingClientRect(), tol = 14 / r.width * 255;
      drag = P.findIndex(p => Math.hypot(p[0] - x, p[1] - y) < tol);
      if (drag < 0) {
        let i = P.findIndex(p => p[0] > x); if (i < 0) i = P.length;
        if (i > 0 && Math.abs(P[i - 1][0] - x) < 2) return;
        P.splice(i, 0, [x, y]); drag = i;
      }
      cv.setPointerCapture(e.pointerId);
      App.changed(); draw();
    });
    cv.addEventListener('pointermove', e => {
      if (drag < 0) return;
      const [x, y] = pos(e), P = pts();
      const lo = drag > 0 ? P[drag - 1][0] + 1 : 0, hi = drag < P.length - 1 ? P[drag + 1][0] - 1 : 255;
      P[drag] = [U.clamp(x, lo, hi), y];
      App.changed(); draw();
    });
    const up = () => { if (drag >= 0) { drag = -1; App.commit(); draw(); } };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('dblclick', e => {
      const [x, y] = pos(e), P = pts();
      const r = cv.getBoundingClientRect(), tol = 14 / r.width * 255;
      const i = P.findIndex(p => Math.hypot(p[0] - x, p[1] - y) < tol);
      if (i > 0 && i < P.length - 1) P.splice(i, 1);
      else if (i < 0) App.s.curve[ch] = [[0, 0], [255, 255]];
      App.changed(); App.commit(); draw();
    });
    wrap.append(chs, cv);
    wrap.appendChild(U.h('div', 'hint', 'Nhấp để thêm điểm, kéo để chỉnh, nhấp đúp vào điểm để xóa (nhấp đúp vùng trống để đặt lại kênh).'));
    parent.appendChild(wrap);
    UI.refreshers.push(draw);
    UI.curveDraw = draw;
    draw();
  },

  /* ---------- Bánh xe màu (phân cấp màu) ---------- */
  wheel(parent, label, base) {
    const w = U.h('div', 'wheel');
    w.appendChild(U.h('div', 'wl', label));
    const cv = U.h('canvas'); cv.width = 236; cv.height = 236;
    const vv = U.h('div', 'wv');
    w.append(cv, vv);
    parent.appendChild(w);
    const ctx = cv.getContext('2d'), R = 100, C = 118;
    const draw = () => {
      ctx.clearRect(0, 0, 236, 236);
      const g = ctx.createConicGradient(0, C, C);
      for (let i = 0; i <= 12; i++) { const t = i / 12; g.addColorStop(t, `hsl(${(360 - 360 * t) % 360},85%,55%)`); }
      ctx.beginPath(); ctx.arc(C, C, R, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
      const rg = ctx.createRadialGradient(C, C, 0, C, C, R);
      rg.addColorStop(0, '#808080ff'); rg.addColorStop(1, '#80808000');
      ctx.fillStyle = rg; ctx.fill();
      ctx.strokeStyle = '#111'; ctx.lineWidth = 2; ctx.stroke();
      const z = App.get(base), a = z.h * Math.PI / 180, d = z.s / 100 * R;
      const x = C + Math.cos(a) * d, y = C - Math.sin(a) * d;
      ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
      ctx.strokeStyle = '#000'; ctx.lineWidth = 2; ctx.stroke();
      vv.textContent = `S ${Math.round(z.h)}° · B ${Math.round(z.s)}`;
    };
    let down = false;
    const setFrom = e => {
      const r = cv.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width * 236 - C, y = (e.clientY - r.top) / r.height * 236 - C;
      let h = Math.atan2(-y, x) * 180 / Math.PI; if (h < 0) h += 360;
      const s = U.clamp(Math.hypot(x, y) / R, 0, 1) * 100;
      App.set(base + '.h', Math.round(h)); App.set(base + '.s', Math.round(s)); draw();
    };
    cv.addEventListener('pointerdown', e => { down = true; cv.setPointerCapture(e.pointerId); setFrom(e); });
    cv.addEventListener('pointermove', e => { if (down) setFrom(e); });
    cv.addEventListener('pointerup', () => { if (down) { down = false; App.commit(); } });
    cv.addEventListener('dblclick', () => { App.set(base + '.h', 0); App.set(base + '.s', 0); App.commit(); draw(); });
    UI.slider(w, { path: base + '.l', label: 'Độ sáng', min: -100, max: 100 });
    UI.refreshers.push(draw); draw();
  },
};
