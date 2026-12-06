'use strict';
/* Ứng dụng chính: trạng thái, lịch sử, tệp, xuất ảnh, phím tắt */
const App = {
  s: newSettings(),
  items: [], cur: -1,
  img: null,                 // {W,H,name,note,isRaw}
  tab: 'edit', viewMode: 'after', splitX: 0.5, clip: false, preview: null,
  view: { fit: true, zoom: 1, cx: 0.5, cy: 0.5 },
  v: { scale: 1, offX: 0, offY: 0, fitScale: 1 },
  L: null,
  hist: [], hi: -1,
  maskSel: -1, overlay: true, grid: false, before: false, tool: null,
  brush: { erase: false, size: 12, feather: 60, flow: 70, auto: false },
  histData: null,
  clipboard: null,

  init() {
    try {
      App.renderer = new Renderer(document.getElementById('gl'));
    } catch (err) {
      document.getElementById('empty').innerHTML = `<div class="empty-card"><h2>Không khởi tạo được WebGL2</h2><p>${U.esc(err.message)}</p><p>Hãy dùng Chrome, Edge hoặc Firefox bản mới.</p></div>`;
      console.error(err);
      return;
    }
    Panels.buildTools();
    Panels.build();
    Tools.init();
    App.bindUI();
    App.bindHist();
    App.bindNav();
    App.bindRawToggle();
    new ResizeObserver(() => App.requestRender()).observe(document.getElementById('viewer'));
    App.updateButtons();
  },
  /* ---------------- trạng thái ---------------- */
  get(p) { return U.getPath(App.s, p); },
  set(p, v) { U.setPath(App.s, p, v); App.changed(); },
  changed() { App.requestRender(); },
  serialize(s) { return JSON.stringify(s, (k, v) => (k === '_done' ? undefined : v)); },
  commit() {
    const j = App.serialize(App.s);
    const prev = App.hist[App.hi];
    if (prev && j === prev.j) { App._nextLabel = null; return; }
    const lab = App._nextLabel ? { label: App._nextLabel } : prev ? App.diffLabel(JSON.parse(prev.j), JSON.parse(j)) : { label: 'Mở ảnh' };
    App._nextLabel = null;
    App.hist = App.hist.slice(0, App.hi + 1);
    const last = App.hist[App.hist.length - 1];
    if (last && last.path && lab.path === last.path && App.hist.length > 1 && Date.now() - last.t < 1500) App.hist.pop();
    App.hist.push({ j, label: lab.label, val: lab.val, path: lab.path, t: Date.now() });
    if (App.hist.length > 200) App.hist.shift();
    App.hi = App.hist.length - 1;
    App.updateButtons();
    Panels.fillHistory();
    clearTimeout(App._saveT);
    App._saveT = setTimeout(App.persist, 600);
  },
  resetHistory(label = 'Mở ảnh') { App.hist = [{ j: App.serialize(App.s), label }]; App.hi = 0; App.updateButtons(); Panels.fillHistory(); },
  undo() { if (App.hi > 0) { App.hi--; App.restore(); } },
  redo() { if (App.hi < App.hist.length - 1) { App.hi++; App.restore(); } },
  gotoHistory(i) { App.previewSettings(null); App.hi = i; App.restore(); },
  clearHistory() { if (!App.img) return; App.resetHistory('Xóa lịch sử'); },
  restore() {
    App.s = normalizeSettings(JSON.parse(App.hist[App.hi].j));
    if (App.cur >= 0) App.items[App.cur].settings = App.s;
    if (App.maskSel >= App.s.masks.length) App.maskSel = App.s.masks.length - 1;
    Brush.syncAll(App.s, App.renderer);
    Panels.rebuild();
    App.updateButtons();
    App.requestRender();
    clearTimeout(App._saveT); App._saveT = setTimeout(App.persist, 600);
    Panels.fillHistory();
  },
  updateButtons() {
    const $ = id => document.getElementById(id);
    const dpr = window.devicePixelRatio || 1;
    $('btnUndo').disabled = App.hi <= 0;
    $('btnRedo').disabled = App.hi >= App.hist.length - 1;
    document.querySelectorAll('#viewMode button').forEach(b => b.classList.toggle('on', b.dataset.v === App.viewMode));
    $('btnGrid').classList.toggle('on', App.grid);
    $('btnClip').classList.toggle('on', App.clip);
    $('clipL').classList.toggle('on', App.clip); $('clipR').classList.toggle('on', App.clip);
    const zs = $('zoomSel');
    const z = App.view.fit ? null : App.view.zoom / dpr;
    let c = zs.querySelector('option[data-custom]');
    if (z == null) zs.value = 'fit';
    else {
      const opt = [...zs.options].find(o => !o.dataset.custom && o.value !== 'fit' && Math.abs(+o.value - z) < 0.005);
      if (opt) zs.value = opt.value;
      else { if (!c) { c = U.h('option'); c.dataset.custom = 1; zs.appendChild(c); } c.value = String(z); c.textContent = Math.round(z * 100) + '%'; zs.value = c.value; }
    }
    const zk = z == null ? 'fit' : Math.abs(z - 1) < 0.005 ? '1' : Math.abs(z - 2) < 0.005 ? '2' : '';
    document.querySelectorAll('.nav-zoom button[data-z]').forEach(b => b.classList.toggle('on', b.dataset.z === zk));
  },
  itemKey(it) { return 'dr:img:' + it.name + ':' + it.file.size; },
  persist() {
    if (App.cur < 0) return;
    const it = App.items[App.cur];
    try { localStorage.setItem(App.itemKey(it), App.serialize(App.s)); } catch (e) { console.warn('Không lưu được', e); }
    App.updateThumb();
  },

  setTab(id) {
    if (id === App.tab) return;
    App.tab = id; App.tool = null;
    App.view.fit = true;
    Panels.build();
    App.updateButtons();
    App.requestRender();
    Tools.cursor();
  },
  /* ---------------- hiển thị ---------------- */
  requestRender() { if (!App._raf) App._raf = requestAnimationFrame(App.render); },
  render() {
    App._raf = 0;
    const gl = document.getElementById('gl'), ov = document.getElementById('overlay');
    const viewer = document.getElementById('viewer'), dpr = window.devicePixelRatio || 1;
    const cw = Math.max(1, Math.round(viewer.clientWidth * dpr)), ch = Math.max(1, Math.round(viewer.clientHeight * dpr));
    if (gl.width !== cw || gl.height !== ch) { gl.width = cw; gl.height = ch; ov.width = cw; ov.height = ch; }
    if (!App.img) { Tools.draw(); return; }
    App.before = App.viewMode === 'before';
    const S = effectiveSettings(App.preview || App.s);
    const mode = App.tab === 'crop' && !App.before ? 'crop' : 'normal';
    const L = App.L = Geo.layout(S, App.img.W, App.img.H, mode);
    const pad = 20 * dpr;
    const fitS = Math.max(1e-4, Math.min((cw - 2 * pad) / L.outW, (ch - 2 * pad) / L.outH));
    const v = App.v;
    v.fitScale = fitS;
    if (App.view.fit) { v.scale = fitS; v.offX = (cw - L.outW * fitS) / 2; v.offY = (ch - L.outH * fitS) / 2; }
    else { v.scale = App.view.zoom; v.offX = cw / 2 - App.view.cx * L.outW * v.scale; v.offY = ch / 2 - App.view.cy * L.outH * v.scale; }
    const pk = App.renderer.pack(S, App.img.W, App.img.H);
    const showMask = App.tab === 'masks' && App.overlay && App.maskSel >= 0 && !App.before && !App.preview ? App.maskSel : -1;
    const split = App.viewMode === 'split' && mode !== 'crop' ? App.splitX * cw : -1;
    App.renderer.render({ L, pk, mode: App.before ? 2 : mode === 'crop' ? 1 : 0, showMask, view: v, split, clip: App.clip });
    Tools.draw();
    const badge = document.getElementById('badge');
    badge.hidden = !App.before && !App.preview;
    badge.textContent = App.preview ? 'Xem trước: ' + (App.previewName || '') : 'Trước (ảnh gốc)';
    App.drawNav();
    App.scheduleHist();
  },
  scheduleHist() {
    clearTimeout(App._histT);
    App._histT = setTimeout(() => {
      if (!App.img) return;
      const S = effectiveSettings(App.preview || App.s);
      const L = Geo.layout(S, App.img.W, App.img.H, 'normal');
      const pk = App.renderer.pack(S, App.img.W, App.img.H);
      App.histData = App.renderer.histogram(L, pk);
      App.drawHist();
      if (!App.preview) App.updateNavImage();
      if (App.tab === 'edit' && UI.curveDraw) UI.curveDraw();
    }, 100);
  },
  HZONES: [[0, 0.12, 'blacks', 'Vùng đen'], [0.12, 0.35, 'shadows', 'Vùng tối'], [0.35, 0.65, 'exposure', 'Phơi sáng'], [0.65, 0.88, 'highlights', 'Vùng sáng'], [0.88, 1.001, 'whites', 'Vùng trắng']],
  drawHist() {
    const cv = document.getElementById('hist'), ctx = cv.getContext('2d'), H = App.histData;
    ctx.clearRect(0, 0, cv.width, cv.height);
    const z = App.histZone;
    if (z) { ctx.fillStyle = '#ffffff14'; ctx.fillRect(z[0] * cv.width, 0, (Math.min(1, z[1]) - z[0]) * cv.width, cv.height); }
    ctx.strokeStyle = '#262626'; ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo(Math.round(i * cv.width / 4) + 0.5, 0); ctx.lineTo(Math.round(i * cv.width / 4) + 0.5, cv.height); ctx.stroke(); }
    if (!H) return;
    let mx = 1, tot = 0;
    for (const c of ['r', 'g', 'b']) for (let i = 1; i < 255; i++) mx = Math.max(mx, H[c][i]);
    for (let i = 0; i < 256; i++) tot += H.l[i];
    ctx.globalCompositeOperation = 'lighter';
    const cols = { r: '#b83030', g: '#2f9a2f', b: '#2f4fc8' };
    for (const c of ['r', 'g', 'b']) {
      ctx.fillStyle = cols[c]; ctx.beginPath(); ctx.moveTo(0, cv.height);
      for (let i = 0; i < 256; i++) ctx.lineTo(i / 255 * cv.width, cv.height - Math.min(1, Math.sqrt(H[c][i] / mx)) * cv.height * 0.92);
      ctx.lineTo(cv.width, cv.height); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    const lim = tot * 0.002;
    document.getElementById('clipL').classList.toggle('hot', H.r[0] + H.g[0] + H.b[0] > lim);
    document.getElementById('clipR').classList.toggle('hot', H.r[255] + H.g[255] + H.b[255] > lim);
  },
  unfit() {
    if (!App.view.fit || !App.L) return;
    const v = App.v, cw = document.getElementById('gl').width, ch = document.getElementById('gl').height;
    App.view = { fit: false, zoom: v.scale, cx: (cw / 2 - v.offX) / (App.L.outW * v.scale), cy: (ch / 2 - v.offY) / (App.L.outH * v.scale) };
  },
  zoomAt(p, ns) {
    if (!App.L) return;
    const fitS = App.v.fitScale;
    ns = U.clamp(ns, fitS * 0.5, 16);
    if (ns <= fitS * 1.001 && ns >= fitS * 0.999) { App.view.fit = true; App.updateButtons(); App.requestRender(); return; }
    const o = Tools.screenToOut(p);
    App.unfit();
    const cw = document.getElementById('gl').width, ch = document.getElementById('gl').height;
    const offX = p.x - o.x * ns, offY = p.y - o.y * ns;
    App.view = { fit: false, zoom: ns, cx: (cw / 2 - offX) / (App.L.outW * ns), cy: (ch / 2 - offY) / (App.L.outH * ns) };
    App.updateButtons(); App.requestRender();
  },
  toggleZoom(p) {
    if (!App.img) return;
    const gl = document.getElementById('gl');
    if (App.view.fit) App.zoomAt(p || { x: gl.width / 2, y: gl.height / 2 }, 1);
    else { App.view.fit = true; App.updateButtons(); App.requestRender(); }
  },

  /* ---------------- tệp ---------------- */
  async openFiles(fileList) {
    const files = [...fileList];
    const imgs = files.filter(f => RawDec.isImageName(f.name));
    const xmps = files.filter(f => /\.(xmp|lrtemplate)$/i.test(f.name));
    const startLen = App.items.length;
    for (const f of imgs) {
      if (App.items.some(it => it.name === f.name && it.file.size === f.size)) continue;
      let saved = null;
      try { const j = localStorage.getItem('dr:img:' + f.name + ':' + f.size); if (j) saved = normalizeSettings(JSON.parse(j)); } catch (e) { /* bỏ qua */ }
      App.items.push({ file: f, name: f.name, settings: saved || newSettings(), thumb: null, isRaw: RawDec.RAW_EXT.includes(U.ext(f.name)) });
    }
    if (xmps.length) await App.importXmpFiles(xmps);
    App.renderStrip();
    if (App.items.length > startLen) {
      await App.select(startLen);
      App.makeThumbs();
    } else if (!imgs.length && !xmps.length) U.toast('Định dạng không được hỗ trợ');
  },
  async select(i) {
    if (i < 0 || i >= App.items.length) return;
    if (App.cur >= 0 && App.items[App.cur]) { App.items[App.cur].settings = App.s; App.prevSettings = extractPreset(App.s); App.persist(); }
    const it = App.items[i];
    App.loading(true, 'Đang mở ' + it.name + '…');
    try {
      await App.prepare(i);
      App.cur = i;
      App.s = it.settings = normalizeSettings(it.settings);
      Brush.syncAll(App.s, App.renderer);
      App.maskSel = App.s.masks.length ? 0 : -1;
      App.view = { fit: true, zoom: 1, cx: 0.5, cy: 0.5 };
      App.resetHistory();
      document.getElementById('empty').hidden = true;
      document.getElementById('imgInfo').textContent = `${it.name} — ${App.img.W}×${App.img.H}${App.img.note ? ' — ' + App.img.note : ''}`;
      App.preview = null;
      Panels.build();
      App.renderStrip();
      App.requestRender();
      setTimeout(App.updateNavImage, 50);
    } catch (err) {
      console.error(err);
      U.toast('Không mở được ' + it.name + ': ' + err.message, 6000);
    } finally { App.loading(false); }
  },
  /* giải mã ảnh của item và nạp vào GPU */
  async prepare(i) {
    const it = App.items[i];
    const dec = await RawDec.decode(it.file, { preview: !App.rawFullOn() });
    if (dec.raw) {
      App.renderer.setRaw(dec.raw, dec.gain, dec.orientation);
      dec.raw = null;
      const small = App.renderer.snapshot(1024);
      Brush.setSource(small);
      for (const id of [...App.renderer.brushTex.keys()]) App.renderer.removeBrush(id);
      App.img = { W: App.renderer.W, H: App.renderer.H, name: it.name, note: dec.note, isRaw: true };
      if (!it.thumb) it.thumb = App.thumbFromBitmap(small);
      return;
    }
    let bmp = dec.bitmap;
    const lim = Math.min(App.renderer.maxTex, 10000);
    if (Math.max(bmp.width, bmp.height) > lim) {
      const k = lim / Math.max(bmp.width, bmp.height);
      const nb = await createImageBitmap(bmp, { resizeWidth: Math.round(bmp.width * k), resizeHeight: Math.round(bmp.height * k), resizeQuality: 'high' });
      bmp.close(); bmp = nb;
    }
    App.renderer.setImage(bmp);
    Brush.setSource(bmp);
    for (const id of [...App.renderer.brushTex.keys()]) App.renderer.removeBrush(id);
    App.img = { W: bmp.width, H: bmp.height, name: it.name, note: dec.note, isRaw: dec.isRaw };
    if (!it.thumb) it.thumb = App.thumbFromBitmap(bmp);
    bmp.close();
  },
  thumbFromBitmap(bmp) {
    const h = 144, w = Math.round(bmp.width / bmp.height * h);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
    return cv.toDataURL('image/jpeg', 0.8);
  },
  updateThumb() {
    if (App.cur < 0 || !App.img) return;
    try {
      const S = effectiveSettings(App.s);
      const L = Geo.layout(S, App.img.W, App.img.H, 'normal');
      const pk = App.renderer.pack(S, App.img.W, App.img.H);
      const cv = App.renderer.exportCanvas(L, pk, 144 / L.outH);
      App.items[App.cur].thumb = cv.toDataURL('image/jpeg', 0.8);
      App.renderStrip();
      App.updateNavImage();
    } catch (e) { console.warn(e); }
  },
  async makeThumbs() {
    for (const it of App.items) {
      if (it.thumb) continue;
      try {
        const dec = await RawDec.decode(it.file, { preview: true });
        it.thumb = App.thumbFromBitmap(dec.bitmap);
        dec.bitmap.close();
        App.renderStrip();
      } catch (e) { it.thumb = ''; }
    }
  },
  renderStrip() {
    const fs = document.getElementById('filmstrip');
    fs.innerHTML = '';
    App.items.forEach((it, i) => {
      const t = U.h('div', 'thumb' + (i === App.cur ? ' on' : ''),
        `${it.thumb ? `<img src="${it.thumb}" alt="">` : '<span class="hint">…</span>'}<span class="tn">${U.esc(it.name)}</span>${it.isRaw ? '<span class="tr">RAW</span>' : ''}${App.isEdited(it.settings) ? '<span class="te" title="Đã chỉnh sửa">±</span>' : ''}<span class="tx" title="Bỏ khỏi dải phim">✕</span>`);
      t.onclick = e => {
        if (e.target.classList.contains('tx')) { App.removeItem(i); return; }
        if (i !== App.cur) App.select(i);
      };
      fs.appendChild(t);
    });
    requestAnimationFrame(() => App.requestRender());
  },
  removeItem(i) {
    App.items.splice(i, 1);
    if (i === App.cur) {
      App.cur = -1;
      if (App.items.length) App.select(Math.min(i, App.items.length - 1));
      else { App.img = null; App.s = newSettings(); document.getElementById('empty').hidden = false; document.getElementById('imgInfo').textContent = ''; App.histData = null; App.drawHist(); Panels.build(); }
    } else if (i < App.cur) App.cur--;
    App.renderStrip();
  },
  loading(on, text) {
    document.getElementById('loading').hidden = !on;
    if (text) document.getElementById('loadingText').textContent = text;
  },

  /* ---------------- XMP / preset ---------------- */
  async importXmpFiles(files) {
    let presets = 0, sidecars = 0, last = null;
    const list = App.loadPresets();
    for (const f of files) {
      try {
        const { props, name } = Xmp.parse(await f.text());
        const { patch } = Xmp.toPatch(props);
        if (!Object.keys(patch).length) { U.toast(f.name + ': không có thông số nào nhận dạng được'); continue; }
        const base = U.baseName(f.name).toLowerCase();
        const target = App.items.find(it => U.baseName(it.name).toLowerCase() === base);
        if (target && /\.xmp$/i.test(f.name)) {
          const st = normalizeSettings(target.settings);
          Xmp.applyPatch(st, patch);
          target.settings = st;
          if (App.items[App.cur] === target) { App.s = st; Brush.syncAll(App.s, App.renderer); App.commit(); Panels.rebuild(); App.requestRender(); }
          sidecars++;
        } else {
          // preset: bỏ vùng cắt
          const pp = {}; for (const k in patch) if (!k.startsWith('crop.')) pp[k] = patch[k];
          last = { name: name || U.baseName(f.name), src: /\.lrtemplate$/i.test(f.name) ? 'LR' : 'XMP', patch: pp };
          list.push(last); presets++;
        }
      } catch (err) { console.error(err); U.toast('Lỗi đọc ' + f.name + ': ' + err.message, 5000); }
    }
    App.storePresets(list);
    if (presets === 1 && last && App.img) { App.applyPreset(last); U.toast(`Đã nhập & áp dụng preset "${last.name}"`); }
    else if (presets || sidecars) U.toast(`Đã nhập ${presets} preset${sidecars ? `, ${sidecars} sidecar` : ''}`);
    if (App.tab === 'presets') Panels.rebuild();
  },
  loadPresets() { try { return JSON.parse(localStorage.getItem('dr:presets') || '[]'); } catch (e) { return []; } },
  storePresets(l) { try { localStorage.setItem('dr:presets', JSON.stringify(l)); } catch (e) { U.toast('Bộ nhớ trình duyệt đầy, không lưu được preset'); } },
  presetToSettings(pr, base) {
    const s = normalizeSettings(U.clone(base || newSettings()));
    if (pr.patch) Xmp.applyPatch(s, pr.patch);
    if (pr.data) U.deepMerge(s, pr.data);
    return normalizeSettings(s);
  },
  applyPreset(pr) {
    if (!App.img) { U.toast('Hãy mở ảnh trước'); return; }
    const keep = { crop: App.s.crop, frame: App.s.frame, masks: App.s.masks, geometry: App.s.geometry };
    const s = App.presetToSettings(pr, App.s);
    if (!pr.patch || !Object.keys(pr.patch).some(k => k.startsWith('geometry.'))) s.geometry = keep.geometry;
    s.crop = keep.crop; s.frame = keep.frame; s.masks = keep.masks;
    App.s = App.items[App.cur].settings = s;
    App._nextLabel = 'Preset: ' + pr.name;
    App.commit(); UI.refreshAll(); Panels.rebuild(); App.requestRender();
    U.toast('Đã áp dụng: ' + pr.name);
  },
  savePreset() {
    const name = prompt('Tên preset:', 'Preset ' + (App.loadPresets().length + 1));
    if (!name) return;
    const l = App.loadPresets();
    l.push({ name, src: '', data: extractPreset(App.s) });
    App.storePresets(l);
    Panels.rebuild();
    U.toast('Đã lưu preset ' + name);
  },
  exportPresetXmp(pr) {
    const s = App.presetToSettings(pr);
    U.download(new Blob([Xmp.build(s, { preset: true, name: pr.name })], { type: 'application/rdf+xml' }), pr.name.replace(/[\\/:*?"<>|]/g, '_') + '.xmp');
  },
  exportXmp() {
    if (!App.img) return;
    U.download(new Blob([Xmp.build(App.s, { withCrop: true })], { type: 'application/rdf+xml' }), U.baseName(App.img.name) + '.xmp');
    U.toast('Đã xuất .xmp (đặt cạnh file ảnh gốc để Lightroom đọc, hoặc nhập như preset)');
  },
  copySettings() { if (!App.img) return; App.clipboard = extractPreset(App.s); U.toast('Đã sao chép thông số'); },
  pasteSettings() {
    if (!App.clipboard || !App.img) { U.toast('Chưa có thông số để dán'); return; }
    U.deepMerge(App.s, U.clone(App.clipboard)); App.s = normalizeSettings(App.s); App.items[App.cur].settings = App.s;
    App._nextLabel = 'Dán thông số';
    App.commit(); Panels.rebuild(); App.requestRender(); U.toast('Đã dán thông số');
  },
  syncAll() {
    if (!App.img) return;
    if (!confirm('Áp thông số hiện tại (không gồm cắt và mặt nạ) cho tất cả ' + App.items.length + ' ảnh?')) return;
    const p = extractPreset(App.s);
    App.items.forEach((it, i) => {
      if (i === App.cur) return;
      it.settings = normalizeSettings(U.deepMerge(normalizeSettings(it.settings), U.clone(p)));
      try { localStorage.setItem(App.itemKey(it), App.serialize(it.settings)); } catch (e) { /* */ }
    });
    U.toast('Đã đồng bộ cho tất cả ảnh');
  },
  resetAll() {
    if (!App.img) return;
    App.s = App.items[App.cur].settings = newSettings();
    App.maskSel = -1;
    App._nextLabel = 'Đặt lại';
    Brush.syncAll(App.s, App.renderer);
    App.commit(); Panels.rebuild(); App.requestRender();
  },

  /* ---------------- cắt ---------------- */
  geo() { return Geo.build(App.s, App.img.W, App.img.H); },
  setAspect(v) {
    if (!App.img) return;
    const c = App.s.crop; c.aspect = v;
    if (v !== 'free') {
      const G = App.geo(), eff = Geo.cropRect(App.s, G);
      const ratio = v === 'original' ? G.Wo / G.Ho : U.parseRatio(v);
      let w = eff.w, h = eff.h;
      if (w / h > ratio) w = h * ratio; else h = w / ratio;
      Geo.setCropRect(App.s, G, { cx: eff.cx, cy: eff.cy, w, h });
    }
    App.changed(); App.commit(); UI.refreshAll();
  },
  swapAspect() {
    if (!App.img) return;
    const c = App.s.crop;
    if (c.aspect !== 'free' && c.aspect !== 'original') { const [a, b] = c.aspect.split(':'); App.setAspect(b + ':' + a); return; }
    const G = App.geo(), eff = Geo.cropRect(App.s, G);
    if (c.aspect === 'original') c.aspect = 'free';
    let r = { cx: eff.cx, cy: eff.cy, w: eff.h, h: eff.w };
    if (c.constrain && !c.expand) {
      // thu nhỏ giữ tỷ lệ để nằm trong ảnh
      const full = Geo.fit(G, { cx: eff.cx, cy: eff.cy, w: r.w * 4, h: r.h * 4 });
      r = full;
    }
    Geo.setCropRect(App.s, G, r);
    App.changed(); App.commit(); UI.refreshAll();
  },
  resetCrop() {
    Object.assign(App.s.crop, { cx: 0, cy: 0, w: 1, h: 1, angle: 0, aspect: 'free' });
    App.changed(); App.commit(); UI.refreshAll();
  },
  rotate90(dir) {
    const c = App.s.crop;
    c.rot90 = (((c.rot90 + dir) % 4) + 4) % 4;
    Object.assign(c, { cx: 0, cy: 0, w: 1, h: 1 });
    if (c.aspect !== 'free') App.setAspect(c.aspect);
    else { App.changed(); App.commit(); }
  },

  /* ---------------- mặt nạ ---------------- */
  addMask(type) {
    if (!App.img || App.s.masks.length >= MAX_MASKS) return;
    const names = { brush: 'Cọ', linear: 'Tuyến tính', radial: 'Xuyên tâm', sky: 'Bầu trời', color: 'Phạm vi màu', luminance: 'Phạm vi sáng', all: 'Toàn ảnh' };
    const m = {
      id: U.uid(), name: `${names[type]} ${App.s.masks.length + 1}`, type, invert: false, amount: 100, visible: true,
      strokes: [], adj: newMaskAdj(), geo: {},
      range: { type: 'none', lo: 0, hi: 100, smooth: 15, color: [0.5, 0.5, 0.5], tol: 30 },
    };
    const L = Geo.layout(App.s, App.img.W, App.img.H, 'normal'), G = L.G, r = L.cropRect;
    const toSrc = (fx, fy) => Geo.inv(G, r.cx + (fx - 0.5) * r.w, r.cy + (fy - 0.5) * r.h) || { u: fx, v: fy };
    if (type === 'linear') {
      const a = toSrc(0.5, 0.2), b = toSrc(0.5, 0.55);
      m.geo = { ax: a.u, ay: a.v, bx: b.u, by: b.v };
    } else if (type === 'radial') {
      const c = toSrc(0.5, 0.5), Lg = Math.max(App.img.W, App.img.H);
      m.geo = { cx: c.u, cy: c.v, rx: r.w * 0.22 / Lg, ry: r.h * 0.3 / Lg, angle: 0, feather: 50 };
    } else if (type === 'color') {
      const c = toSrc(0.5, 0.5); m.range.color = Brush.sample(c.u, c.v);
      App.tool = 'eyedrop';
    } else if (type === 'luminance') {
      m.range.lo = 60; m.range.hi = 100;
    }
    App.s.masks.push(m);
    App.maskSel = App.s.masks.length - 1;
    if (type !== 'color') App.tool = null;
    App.overlay = true;
    App.commit(); Panels.rebuild(); App.requestRender();
    if (type === 'color') U.toast('Nhấp lên ảnh để chọn màu cần tách');
    if (type === 'brush') U.toast('Tô lên vùng cần chọn. Bật "Tự động bám màu" để tô gọn theo viền.');
  },
  dupMask(i) {
    if (App.s.masks.length >= MAX_MASKS) return;
    const m = U.clone(App.s.masks[i]); m.id = U.uid(); m.name += ' (bản sao)';
    App.s.masks.splice(i + 1, 0, m); App.maskSel = i + 1;
    Brush.syncAll(App.s, App.renderer);
    App.commit(); Panels.rebuild(); App.requestRender();
  },
  deleteMask(i) {
    App.s.masks.splice(i, 1);
    App.maskSel = Math.min(App.maskSel, App.s.masks.length - 1);
    Brush.syncAll(App.s, App.renderer);
    App.commit(); Panels.rebuild(); App.requestRender();
  },

  whiteBalanceFrom(c) {
    const lr = Math.log(Math.max(1e-4, Math.pow(c[0], 2.2))), lg = Math.log(Math.max(1e-4, Math.pow(c[1], 2.2))), lb = Math.log(Math.max(1e-4, Math.pow(c[2], 2.2)));
    const T = (lb - lr) / 0.76, I = (lg - lr - 0.34 * T) / 0.42;
    App.s.color.temp = Math.round(U.clamp(T * 100, -100, 100));
    App.s.color.tint = Math.round(U.clamp(I * 100, -100, 100));
    App.changed(); App.commit(); UI.refreshAll();
  },

  /* ---------------- xuất ảnh ---------------- */
  openExport() {
    if (!App.img) { U.toast('Chưa có ảnh'); return; }
    const L = Geo.layout(App.s, App.img.W, App.img.H, 'normal');
    document.getElementById('exInfo').textContent = `Kích thước gốc sau khi cắt: ${Math.round(L.outW)} × ${Math.round(L.outH)} px`;
    document.getElementById('exportDlg').showModal();
  },
  async doExport() {
    const fmt = document.getElementById('exFormat').value;
    const q = +document.getElementById('exQuality').value / 100;
    const sz = document.getElementById('exSize').value;
    const target = sz === 'custom' ? +document.getElementById('exCustom').value : +sz;
    const all = document.getElementById('exAll').checked, withXmp = document.getElementById('exXmp').checked;
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[fmt];
    const list = all ? App.items.map((_, i) => i) : [App.cur];
    const cur = App.cur;
    App.items[cur].settings = App.s;
    let switched = false;
    try {
      for (const i of list) {
        const it = App.items[i];
        App.loading(true, `Đang xuất ${it.name} (${list.indexOf(i) + 1}/${list.length})…`);
        await new Promise(r => setTimeout(r, 30));
        if (i !== App.cur || switched) { await App.prepare(i); switched = true; }
        const s = normalizeSettings(it.settings);
        Brush.syncAll(s, App.renderer);
        const S = effectiveSettings(s);
        const L = Geo.layout(S, App.img.W, App.img.H, 'normal');
        const pk = App.renderer.pack(S, App.img.W, App.img.H);
        const long = Math.max(L.outW, L.outH);
        let scale = target ? Math.min(1, target / long) : 1;
        if (long * scale > 16000) scale = 16000 / long;
        if (L.outW * L.outH * scale * scale > 200e6) scale = Math.sqrt(200e6 / (L.outW * L.outH));
        const cv = App.renderer.exportCanvas(L, pk, scale);
        const blob = await new Promise(r => cv.toBlob(r, fmt, q));
        if (!blob) throw new Error('Trình duyệt không tạo được file');
        U.download(blob, U.baseName(it.name) + '_edit.' + ext);
        if (withXmp) U.download(new Blob([Xmp.build(s, { withCrop: true })], { type: 'application/rdf+xml' }), U.baseName(it.name) + '.xmp');
      }
      U.toast(`Đã xuất ${list.length} ảnh`);
    } catch (err) {
      console.error(err); U.toast('Lỗi xuất ảnh: ' + err.message, 6000);
    } finally {
      if (switched) { await App.prepare(cur); App.cur = cur; App.s = App.items[cur].settings; Brush.syncAll(App.s, App.renderer); }
      App.loading(false); App.requestRender();
    }
  },

  /* ---------------- sự kiện ---------------- */
};


