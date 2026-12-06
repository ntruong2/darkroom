'use strict';
/* Lớp phủ tương tác: cắt/xoay, tay cầm mặt nạ, cọ, lấy màu, kéo/thu phóng */
const Tools = {
  ov: null, ctx: null, drag: null, mouse: null, space: false,

  init() {
    const ov = Tools.ov = document.getElementById('overlay');
    Tools.ctx = ov.getContext('2d');
    ov.addEventListener('pointerdown', Tools.down);
    ov.addEventListener('pointermove', Tools.move);
    ov.addEventListener('pointerup', Tools.up);
    ov.addEventListener('pointercancel', Tools.up);
    ov.addEventListener('pointerleave', () => { Tools.mouse = null; Tools.draw(); App.pixelInfo(null); });
    ov.addEventListener('wheel', Tools.wheel, { passive: false });
    ov.addEventListener('dblclick', e => {
      if (App.tab === 'crop' || Tools.brushActive()) return;
      const p = Tools.pt(e);
      App.toggleZoom(p);
    });
    window.addEventListener('keydown', e => { if (e.code === 'Space' && !e.repeat && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) { Tools.space = true; Tools.cursor(); e.preventDefault(); } });
    window.addEventListener('keyup', e => { if (e.code === 'Space') { Tools.space = false; Tools.cursor(); } });
  },
  dpr() { return window.devicePixelRatio || 1; },
  pt(e) { const r = Tools.ov.getBoundingClientRect(), d = Tools.dpr(); return { x: (e.clientX - r.left) * d, y: (e.clientY - r.top) * d }; },

  // ----- chuyển đổi toạ độ
  outToScreen(o) { const v = App.v; return { x: o.x * v.scale + v.offX, y: o.y * v.scale + v.offY }; },
  screenToOut(p) { const v = App.v; return { x: (p.x - v.offX) / v.scale, y: (p.y - v.offY) / v.scale }; },
  geomToScreen(x, y) { return Tools.outToScreen(Geo.geomToOut(App.L, x, y)); },
  screenToGeom(p) { const o = Tools.screenToOut(p); return Geo.outToGeom(App.L, o.x, o.y); },
  srcToScreen(u, v) { const q = Geo.fwdSrc(App.L.G, u, v); return Tools.geomToScreen(q.x, q.y); },
  screenToSrc(p) { const q = Tools.screenToGeom(p); return Geo.inv(App.L.G, q.x, q.y); },

  mask() { return App.tab === 'masks' ? App.s.masks[App.maskSel] : null; },
  brushActive() {
    const m = Tools.mask();
    return !!m && !App.tool && m.type === 'brush' || (!!m && App.tool === 'brush');
  },
  brushScreenR() {
    const L = Math.max(App.img.W, App.img.H);
    return App.brush.size / 100 * 0.25 * L * App.v.scale * (App.s.geometry.scale / 100);
  },
  cursor() {
    const ov = Tools.ov; if (!ov) return;
    let c = 'default';
    if (Tools.space || (Tools.drag && Tools.drag.type === 'pan')) c = Tools.drag ? 'grabbing' : 'grab';
    else if (App.tool === 'eyedrop' || App.tool === 'wbpick') c = 'crosshair';
    else if (Tools.brushActive()) c = 'none';
    else if (Tools.hover) c = Tools.hover;
    else if (!App.view.fit) c = 'grab';
    ov.style.cursor = c;
  },

  // ----- vẽ lớp phủ
  draw() {
    const ov = Tools.ov, ctx = Tools.ctx;
    if (!ov) return;
    ctx.clearRect(0, 0, ov.width, ov.height);
    if (!App.img || !App.L) return;
    const d = Tools.dpr();
    if (App.tab === 'crop' && !App.before) Tools.drawCrop(ctx, d);
    else if (App.grid) Tools.drawGrid(ctx, d);
    const m = Tools.mask();
    if (m && !App.before) {
      if (m.type === 'linear') Tools.drawLinear(ctx, m, d);
      if (m.type === 'radial') Tools.drawRadial(ctx, m, d);
      if (Tools.brushActive() && Tools.mouse) {
        const r = Tools.brushScreenR();
        ctx.lineWidth = 1.5 * d;
        ctx.strokeStyle = '#000a'; ctx.beginPath(); ctx.arc(Tools.mouse.x, Tools.mouse.y, r + d, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.arc(Tools.mouse.x, Tools.mouse.y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([3 * d, 3 * d]);
        ctx.beginPath(); ctx.arc(Tools.mouse.x, Tools.mouse.y, r * (1 - App.brush.feather / 100), 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        const erase = App.brush.erase !== !!Tools.alt;
        ctx.fillStyle = '#fff'; ctx.font = `${14 * d}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(erase ? '−' : '+', Tools.mouse.x, Tools.mouse.y);
      }
    }
    if (Tools.splitOn()) Tools.drawSplit(ctx, d);
  },
  drawGrid(ctx, d) {
    const L = App.L, a = Tools.outToScreen({ x: L.img.x, y: L.img.y }), b = Tools.outToScreen({ x: L.img.x + L.img.w, y: L.img.y + L.img.h });
    ctx.strokeStyle = '#ffffff55'; ctx.lineWidth = d;
    const n = 6;
    for (let i = 1; i < n; i++) {
      const x = a.x + (b.x - a.x) * i / n, y = a.y + (b.y - a.y) * i / n;
      ctx.beginPath(); ctx.moveTo(x, a.y); ctx.lineTo(x, b.y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(a.x, y); ctx.lineTo(b.x, y); ctx.stroke();
    }
  },
  cropScreenRect() {
    const r = App.L.cropRect;
    const a = Tools.geomToScreen(r.cx - r.w / 2, r.cy - r.h / 2), b = Tools.geomToScreen(r.cx + r.w / 2, r.cy + r.h / 2);
    return { x0: a.x, y0: a.y, x1: b.x, y1: b.y };
  },
  drawCrop(ctx, d) {
    const R = Tools.cropScreenRect(), W = Tools.ov.width, H = Tools.ov.height;
    ctx.fillStyle = '#000000a0';
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.rect(R.x0, R.y0, R.x1 - R.x0, R.y1 - R.y0); ctx.fill('evenodd');
    // viền ảnh
    if (App.L.poly) {
      ctx.strokeStyle = '#ffffff40'; ctx.lineWidth = d; ctx.beginPath();
      App.L.poly.forEach((p, i) => { const s = Tools.geomToScreen(p.x, p.y); i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y); });
      ctx.closePath(); ctx.stroke();
    }
    ctx.strokeStyle = '#ffffffaa'; ctx.lineWidth = d;
    const rot = Tools.drag && Tools.drag.type === 'crop' && Tools.drag.h === 'rotate';
    const n = rot ? 9 : 3;
    for (let i = 1; i < n; i++) {
      const x = R.x0 + (R.x1 - R.x0) * i / n, y = R.y0 + (R.y1 - R.y0) * i / n;
      ctx.beginPath(); ctx.moveTo(x, R.y0); ctx.lineTo(x, R.y1); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(R.x0, y); ctx.lineTo(R.x1, y); ctx.stroke();
    }
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * d; ctx.strokeRect(R.x0, R.y0, R.x1 - R.x0, R.y1 - R.y0);
    // tay cầm góc
    ctx.lineWidth = 4 * d; const hl = 18 * d;
    [[R.x0, R.y0, 1, 1], [R.x1, R.y0, -1, 1], [R.x0, R.y1, 1, -1], [R.x1, R.y1, -1, -1]].forEach(([x, y, sx, sy]) => {
      ctx.beginPath(); ctx.moveTo(x + sx * hl, y); ctx.lineTo(x, y); ctx.lineTo(x, y + sy * hl); ctx.stroke();
    });
    const mx = (R.x0 + R.x1) / 2, my = (R.y0 + R.y1) / 2;
    [[mx, R.y0, 1, 0], [mx, R.y1, 1, 0], [R.x0, my, 0, 1], [R.x1, my, 0, 1]].forEach(([x, y, hx, vy]) => {
      ctx.beginPath(); ctx.moveTo(x - hx * 10 * d, y - vy * 10 * d); ctx.lineTo(x + hx * 10 * d, y + vy * 10 * d); ctx.stroke();
    });
    // kích thước
    const r = App.L.cropRect;
    ctx.font = `${12 * d}px sans-serif`; ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    const txt = `${Math.round(r.w)} × ${Math.round(r.h)}  ${App.s.crop.angle ? '  ' + App.s.crop.angle.toFixed(1) + '°' : ''}`;
    ctx.fillStyle = '#000a'; const tw = ctx.measureText(txt).width;
    ctx.fillRect(R.x0, R.y1 + 6 * d, tw + 12 * d, 20 * d);
    ctx.fillStyle = '#fff'; ctx.fillText(txt, R.x0 + 6 * d, R.y1 + 10 * d);
  },
  handle(ctx, p, d, filled, r = 7) {
    ctx.beginPath(); ctx.arc(p.x, p.y, r * d, 0, Math.PI * 2);
    ctx.fillStyle = filled ? '#fff' : '#0006'; ctx.fill();
    ctx.lineWidth = 2 * d; ctx.strokeStyle = filled ? '#000' : '#fff'; ctx.stroke();
  },
  linPts(m) {
    const A = Tools.srcToScreen(m.geo.ax, m.geo.ay), B = Tools.srcToScreen(m.geo.bx, m.geo.by);
    return { A, B, C: { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 } };
  },
  drawLinear(ctx, m, d) {
    const { A, B, C } = Tools.linPts(m);
    const dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len, E = 3000;
    ctx.lineWidth = 1.5 * d; ctx.strokeStyle = '#fff';
    [A, B, C].forEach((p, i) => {
      ctx.setLineDash(i === 2 ? [6 * d, 5 * d] : []);
      ctx.beginPath(); ctx.moveTo(p.x - nx * E, p.y - ny * E); ctx.lineTo(p.x + nx * E, p.y + ny * E); ctx.stroke();
    });
    ctx.setLineDash([]);
    Tools.handle(ctx, A, d, true); Tools.handle(ctx, B, d, false); Tools.handle(ctx, C, d, true, 5);
  },
  radPts(m) {
    const G = App.L.G, W = G.W, H = G.H, Lg = Math.max(W, H), g = m.geo;
    const a = g.angle * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    const P = (t, k = 1) => {
      const ex = Math.cos(t) * g.rx * Lg * k, ey = Math.sin(t) * g.ry * Lg * k;
      const x = g.cx * W + ex * ca - ey * sa, y = g.cy * H + ex * sa + ey * ca;
      return Tools.srcToScreen(x / W, y / H);
    };
    return { P, C: Tools.srcToScreen(g.cx, g.cy), R: P(0), T: P(-Math.PI / 2), L: P(Math.PI), B: P(Math.PI / 2), Rot: P(-Math.PI / 2, 1.25) };
  },
  drawRadial(ctx, m, d) {
    const q = Tools.radPts(m);
    ctx.lineWidth = 1.5 * d; ctx.strokeStyle = '#fff';
    ctx.beginPath();
    for (let i = 0; i <= 72; i++) { const p = q.P(i / 72 * Math.PI * 2); i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }
    ctx.stroke();
    const f = 1 - m.geo.feather / 100;
    if (f > 0.02) {
      ctx.setLineDash([5 * d, 5 * d]); ctx.beginPath();
      for (let i = 0; i <= 72; i++) { const p = q.P(i / 72 * Math.PI * 2, f); i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }
      ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.beginPath(); ctx.moveTo(q.T.x, q.T.y); ctx.lineTo(q.Rot.x, q.Rot.y); ctx.stroke();
    Tools.handle(ctx, q.C, d, true);
    [q.R, q.T, q.L, q.B].forEach(p => Tools.handle(ctx, p, d, false, 6));
    Tools.handle(ctx, q.Rot, d, true, 5);
  },

  // ----- tương tác
  hitCrop(p) {
    const R = Tools.cropScreenRect(), t = 16 * Tools.dpr();
    const nearL = Math.abs(p.x - R.x0) < t, nearR = Math.abs(p.x - R.x1) < t, nearT = Math.abs(p.y - R.y0) < t, nearB = Math.abs(p.y - R.y1) < t;
    const inX = p.x > R.x0 - t && p.x < R.x1 + t, inY = p.y > R.y0 - t && p.y < R.y1 + t;
    if (nearL && nearT) return 'nw'; if (nearR && nearT) return 'ne'; if (nearL && nearB) return 'sw'; if (nearR && nearB) return 'se';
    if (nearT && inX) return 'n'; if (nearB && inX) return 's'; if (nearL && inY) return 'w'; if (nearR && inY) return 'e';
    if (p.x > R.x0 && p.x < R.x1 && p.y > R.y0 && p.y < R.y1) return 'move';
    return 'rotate';
  },
  hitMask(p, m) {
    const t = 12 * Tools.dpr(), near = (a) => Math.hypot(a.x - p.x, a.y - p.y) < t;
    if (m.type === 'linear') { const q = Tools.linPts(m); if (near(q.A)) return 'A'; if (near(q.B)) return 'B'; if (near(q.C)) return 'C'; }
    if (m.type === 'radial') {
      const q = Tools.radPts(m);
      if (near(q.Rot)) return 'rot'; if (near(q.C)) return 'C';
      if (near(q.R) || near(q.L)) return 'rx'; if (near(q.T) || near(q.B)) return 'ry';
      // bên trong ellipse -> di chuyển
      const s = Tools.screenToSrc(p);
      if (s) {
        const G = App.L.G, Lg = Math.max(G.W, G.H), g = m.geo, a = -g.angle * Math.PI / 180;
        const dx = (s.u - g.cx) * G.W, dy = (s.v - g.cy) * G.H;
        const x = dx * Math.cos(a) - dy * Math.sin(a), y = dx * Math.sin(a) + dy * Math.cos(a);
        if ((x / (g.rx * Lg)) ** 2 + (y / (g.ry * Lg)) ** 2 < 1) return 'C';
      }
    }
    return null;
  },

  splitOn() { return App.viewMode === 'split' && App.tab !== 'crop'; },
  hitSplit(p) { return Tools.splitOn() && Math.abs(p.x - App.splitX * Tools.ov.width) < 8 * Tools.dpr(); },
  drawSplit(ctx, d) {
    const x = Math.round(App.splitX * Tools.ov.width) + 0.5, H = Tools.ov.height;
    ctx.strokeStyle = '#000a'; ctx.lineWidth = 3 * d; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1 * d; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, H / 2, 9 * d, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#333'; ctx.font = `${10 * d}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('◂▸', x, H / 2 + 0.5 * d);
    ctx.font = `600 ${11 * d}px system-ui`;
    const lab = (t, cx) => {
      const w = ctx.measureText(t).width + 14 * d;
      ctx.fillStyle = '#000b'; ctx.fillRect(cx - w / 2, 10 * d, w, 20 * d);
      ctx.fillStyle = '#eee'; ctx.fillText(t, cx, 20 * d);
    };
    lab('Trước', x - 36 * d); lab('Sau', x + 32 * d);
  },

  down(e) {
    if (!App.img) return;
    const p = Tools.pt(e);
    Tools.ov.setPointerCapture(e.pointerId);
    Tools.alt = e.altKey;
    if (Tools.hitSplit(p) && !Tools.space) { Tools.drag = { type: 'split' }; return; }
    if (Tools.space || e.button === 1 || App.before) { Tools.drag = { type: 'pan', p0: p, v0: { ...App.view }, s0: App.v.scale }; Tools.cursor(); return; }
    if (App.tool === 'wbpick' || App.tool === 'eyedrop') {
      const s = Tools.screenToSrc(p);
      if (s && s.u >= 0 && s.u <= 1 && s.v >= 0 && s.v <= 1) {
        const c = Brush.sample(s.u, s.v);
        if (App.tool === 'wbpick') App.whiteBalanceFrom(c);
        else { const m = Tools.mask(); if (m) { m.range.color = c; App.changed(); App.commit(); } }
        App.tool = null; Panels.rebuild(); Tools.cursor();
      }
      return;
    }
    if (App.tab === 'crop') {
      const h = Tools.hitCrop(p);
      const r0 = { ...App.L.cropRect };
      const R = Tools.cropScreenRect();
      Tools.drag = { type: 'crop', h, p0: p, g0: Tools.screenToGeom(p), r0, a0: App.s.crop.angle,
        c: { x: (R.x0 + R.x1) / 2, y: (R.y0 + R.y1) / 2 }, L0: App.L };
      return;
    }
    const m = Tools.mask();
    if (m) {
      const h = Tools.hitMask(p, m);
      if (h) { Tools.drag = { type: 'mask', h, p0: p, geo0: { ...m.geo } }; return; }
      if (Tools.brushActive()) {
        const s = Tools.screenToSrc(p);
        if (!s) return;
        const L = Math.max(App.img.W, App.img.H);
        const st = { m: (App.brush.erase !== e.altKey) ? 'erase' : 'add', r: App.brush.size / 100 * 0.25 * (App.s.geometry.scale ? 1 : 1),
          f: App.brush.feather / 100, fl: App.brush.flow / 100, a: App.brush.auto, p: [+s.u.toFixed(5), +s.v.toFixed(5)] };
        void L;
        m.strokes.push(st);
        Brush.liveAppend(m, st, App.renderer);
        Tools.drag = { type: 'paint', st, m };
        App.changed();
        return;
      }
    }
    if (!App.view.fit) Tools.drag = { type: 'pan', p0: p, v0: { ...App.view }, s0: App.v.scale };
    Tools.cursor();
  },

  move(e) {
    if (!App.img) return;
    const p = Tools.pt(e);
    Tools.mouse = p; Tools.alt = e.altKey;
    const D = Tools.drag;
    if (!D) {
      // con trỏ khi rê chuột
      let hv = null;
      if (App.tab === 'crop') {
        const h = Tools.hitCrop(p);
        hv = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', move: 'move', rotate: 'alias' }[h];
      } else if (Tools.mask()) {
        const h = Tools.hitMask(p, Tools.mask());
        if (h) hv = h === 'rot' ? 'alias' : 'move';
      }
      if (!hv && Tools.hitSplit(p)) hv = 'ew-resize';
      Tools.hover = hv; Tools.cursor();
      App.pixelInfo(p);
      if (Tools.brushActive()) Tools.draw();
      return;
    }
    if (D.type === 'split') { App.splitX = U.clamp(p.x / Tools.ov.width, 0.02, 0.98); App.requestRender(); return; }
    if (D.type === 'pan') {
      const v = App.view, ow = App.L.outW, oh = App.L.outH;
      if (v.fit) { App.unfit(); D.v0 = { ...App.view }; D.p0 = p; }
      v.cx = D.v0.cx - (p.x - D.p0.x) / (v.zoom * ow);
      v.cy = D.v0.cy - (p.y - D.p0.y) / (v.zoom * oh);
      App.requestRender();
      return;
    }
    if (D.type === 'paint') {
      const s = Tools.screenToSrc(p);
      if (!s) return;
      const pts = D.st.p, lu = pts[pts.length - 2], lv = pts[pts.length - 1];
      const minD = D.st.r * 0.15 / Math.max(App.img.W, App.img.H) * Math.max(App.img.W, App.img.H);
      if (Math.hypot((s.u - lu) * App.img.W, (s.v - lv) * App.img.H) / Math.max(App.img.W, App.img.H) < minD * 0.5) { Tools.draw(); return; }
      pts.push(+s.u.toFixed(5), +s.v.toFixed(5));
      Brush.liveAppend(D.m, D.st, App.renderer);
      App.changed();
      return;
    }
    if (D.type === 'mask') { Tools.dragMask(D, p); return; }
    if (D.type === 'crop') { Tools.dragCrop(D, p, e.shiftKey); return; }
  },

  up() {
    const D = Tools.drag;
    Tools.drag = null;
    if (!D) return;
    if (D.type === 'paint') { delete D.st._done; App.commit(); }
    else if (D.type === 'mask' || D.type === 'crop') App.commit();
    Tools.cursor();
    App.requestRender();
  },

  dragMask(D, p) {
    const m = Tools.mask(); if (!m) return;
    const s = Tools.screenToSrc(p), s0 = Tools.screenToSrc(D.p0);
    if (!s || !s0) return;
    const g = m.geo, G = App.L.G, Lg = Math.max(G.W, G.H);
    if (m.type === 'linear') {
      if (D.h === 'A') { g.ax = s.u; g.ay = s.v; }
      else if (D.h === 'B') { g.bx = s.u; g.by = s.v; }
      else { const du = s.u - s0.u, dv = s.v - s0.v; g.ax = D.geo0.ax + du; g.ay = D.geo0.ay + dv; g.bx = D.geo0.bx + du; g.by = D.geo0.by + dv; }
    } else if (m.type === 'radial') {
      if (D.h === 'C') { g.cx = D.geo0.cx + s.u - s0.u; g.cy = D.geo0.cy + s.v - s0.v; }
      else {
        const dx = (s.u - g.cx) * G.W, dy = (s.v - g.cy) * G.H;
        const a = g.angle * Math.PI / 180;
        if (D.h === 'rot') { g.angle = Math.atan2(dy, dx) * 180 / Math.PI + 90; }
        else if (D.h === 'rx') g.rx = Math.max(0.005, Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) / Lg);
        else if (D.h === 'ry') g.ry = Math.max(0.005, Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) / Lg);
      }
    }
    App.changed();
  },

  dragCrop(D, p, shift) {
    const s = App.s, c = s.crop;
    if (D.h === 'rotate') {
      const a0 = Math.atan2(D.p0.y - D.c.y, D.p0.x - D.c.x), a1 = Math.atan2(p.y - D.c.y, p.x - D.c.x);
      let da = (a1 - a0) * 180 / Math.PI; if (da > 180) da -= 360; if (da < -180) da += 360;
      c.angle = Math.round(U.clamp(D.a0 + da, -45, 45) * 10) / 10;
      App.changed(); UI.refreshAll();
      return;
    }
    // làm việc trong geom px theo bố cục lúc bắt đầu kéo (ổn định)
    const L0 = D.L0, v = App.v;
    const toG = pt => { const o = { x: (pt.x - v.offX) / v.scale, y: (pt.y - v.offY) / v.scale }; return Geo.outToGeom(L0, o.x, o.y); };
    const g = toG(p), g0 = toG(D.p0), dx = g.x - g0.x, dy = g.y - g0.y;
    const r0 = D.r0;
    let x0 = r0.cx - r0.w / 2, x1 = r0.cx + r0.w / 2, y0 = r0.cy - r0.h / 2, y1 = r0.cy + r0.h / 2;
    const G = L0.G, minS = 16;
    let ratio = c.aspect === 'original' ? G.Wo / G.Ho : U.parseRatio(c.aspect);
    if (!ratio && shift) ratio = r0.w / r0.h;
    if (D.h === 'move') { x0 += dx; x1 += dx; y0 += dy; y1 += dy; }
    else {
      if (D.h.includes('w')) x0 = Math.min(x0 + dx, x1 - minS);
      if (D.h.includes('e')) x1 = Math.max(x1 + dx, x0 + minS);
      if (D.h.includes('n')) y0 = Math.min(y0 + dy, y1 - minS);
      if (D.h.includes('s')) y1 = Math.max(y1 + dy, y0 + minS);
      if (ratio) {
        let w = x1 - x0, h = y1 - y0;
        if (D.h === 'n' || D.h === 's') { w = h * ratio; const cx = (x0 + x1) / 2; x0 = cx - w / 2; x1 = cx + w / 2; }
        else if (D.h === 'e' || D.h === 'w') { h = w / ratio; const cy = (y0 + y1) / 2; y0 = cy - h / 2; y1 = cy + h / 2; }
        else {
          if (w / h > ratio) h = w / ratio; else w = h * ratio;
          if (D.h.includes('w')) x0 = x1 - w; else x1 = x0 + w;
          if (D.h.includes('n')) y0 = y1 - h; else y1 = y0 + h;
        }
      }
    }
    let r = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
    if (c.constrain && !c.expand && !Geo.rectInside(G, r)) {
      // tìm tỷ lệ t lớn nhất để còn nằm trong ảnh
      let lo = 0, hi = 1;
      const lerp = t => ({ cx: U.lerp(r0.cx, r.cx, t), cy: U.lerp(r0.cy, r.cy, t), w: U.lerp(r0.w, r.w, t), h: U.lerp(r0.h, r.h, t) });
      if (!Geo.rectInside(G, r0)) { App.changed(); return; }
      for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (Geo.rectInside(G, lerp(m))) lo = m; else hi = m; }
      r = lerp(lo);
    }
    Geo.setCropRect(s, G, r);
    App.changed();
  },

  wheel(e) {
    if (!App.img) return;
    e.preventDefault();
    if (Tools.brushActive() && (e.ctrlKey === false && e.altKey)) {
      App.brush.size = U.clamp(App.brush.size * (e.deltaY < 0 ? 1.1 : 0.9), 1, 100); UI.refreshAll(); Tools.draw(); return;
    }
    const p = Tools.pt(e);
    const f = Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015));
    App.zoomAt(p, App.v.scale * f);
  },
};
