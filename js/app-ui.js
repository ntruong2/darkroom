'use strict';
/* Phần giao diện kiểu Lightroom Desktop: lịch sử, ảnh chụp nhanh, xem trước preset, điều hướng, histogram kéo được, so sánh */

const GROUP_NAMES = {
  profile: 'Cấu hình', light: 'Tông màu', curve: 'Đường cong', color: 'Màu', hsl: 'HSL', gray: 'Trộn đen trắng',
  grade: 'Phân cấp màu', effects: 'Hiện diện', vignette: 'Họa tiết', grain: 'Hạt', detail: 'Chi tiết', optics: 'Ống kính',
  geometry: 'Biến đổi', crop: 'Cắt', frame: 'Khung viền', masks: 'Mặt nạ', off: 'Bật/tắt bảng',
};

Object.assign(App, {
  /* ---------- nhãn lịch sử ---------- */
  flat(o, pre, out) {
    for (const k in o) {
      const v = o[k], p = pre ? pre + '.' + k : k;
      const isLeafArr = Array.isArray(v) && (v.length === 0 || typeof v[0] !== 'object' || k === 'strokes' || Array.isArray(v[0]));
      if (v && typeof v === 'object' && !isLeafArr) App.flat(v, p, out);
      else out[p] = v;
    }
    return out;
  },
  diffLabel(a, b) {
    if ((a.masks || []).length !== (b.masks || []).length) return { label: b.masks.length > a.masks.length ? 'Thêm mặt nạ' : 'Xóa mặt nạ' };
    const fa = App.flat(a, '', {}), fb = App.flat(b, '', {});
    const keys = new Set([...Object.keys(fa), ...Object.keys(fb)]);
    const ch = [...keys].filter(k => JSON.stringify(fa[k]) !== JSON.stringify(fb[k]));
    if (!ch.length) return { label: 'Thay đổi' };
    const fmtV = (v, p) => {
      if (typeof v === 'boolean') return v ? 'Bật' : 'Tắt';
      if (typeof v !== 'number') return null;
      const r = /exposure$/.test(p) ? v.toFixed(2) : Math.abs(v) < 10 && v % 1 ? v.toFixed(1) : String(Math.round(v));
      return (v > 0 ? '+' : '') + r;
    };
    const top = ch[0].split('.')[0];
    if (ch.length === 1 || ch.every(k => k === ch[0])) {
      const p = ch[0];
      if (/^masks\.\d+\.strokes$/.test(p)) return { label: 'Vẽ cọ mặt nạ' };
      if (/^masks\.\d+\.geo/.test(p)) return { label: 'Chỉnh vùng mặt nạ' };
      if (/^curve\.(rgb|r|g|b)$/.test(p)) return { label: 'Đường cong điểm', path: p };
      if (/^off\./.test(p)) return { label: (fb[p] ? 'Tắt ' : 'Bật ') + (GROUP_NAMES[p.split('.')[1]] || p.split('.')[1]) };
      let name = UI.labels[p];
      if (!name) {
        const hm = p.match(/^hsl\.(hue|sat|lum)\.(\d)$/);
        if (hm) name = ({ hue: 'Sắc độ ', sat: 'Bão hòa ', lum: 'Độ chói ' })[hm[1]] + HSL_LABELS[+hm[2]].toLowerCase();
        else if (/^gray\.(\d)$/.test(p)) name = 'Trắng đen ' + HSL_LABELS[+p.split('.')[1]].toLowerCase();
        else if (p === 'profile.name') return { label: 'Cấu hình: ' + ((PROFILES[fb[p]] || {}).label || fb[p]) };
        else if (p.startsWith('grade.')) name = 'Phân cấp màu';
        else name = GROUP_NAMES[top] || p;
      }
      if (p.startsWith('masks.')) name = 'Mặt nạ: ' + name;
      return { label: name, val: fmtV(fb[p], p), path: p };
    }
    if (ch.every(k => k.split('.')[0] === top)) {
      if (top === 'crop') return { label: ch.some(k => /angle/.test(k)) ? 'Xoay thẳng' : 'Cắt ảnh' };
      if (top === 'grade' && ch.every(k => /\.(h|s)$/.test(k))) return { label: 'Bánh xe màu', path: ch.join() };
      return { label: GROUP_NAMES[top] || top };
    }
    return { label: 'Nhiều thay đổi' };
  },
  isEdited(s) {
    if (!s) return false;
    if (!App._defJ) App._defJ = App.serialize(newSettings());
    return App.serialize(normalizeSettings(s)) !== App._defJ;
  },

  /* ---------- xem trước (preset / lịch sử / ảnh chụp nhanh) ---------- */
  previewSettings(s, name) {
    if (!App.img) return;
    App.preview = s ? normalizeSettings(s) : null;
    App.previewName = name || '';
    if (App.preview) Brush.syncAll(App.preview, App.renderer); else Brush.syncAll(App.s, App.renderer);
    App.requestRender();
  },
  previewPreset(pr) {
    if (!App.img) return;
    if (!pr) { App.previewSettings(null); return; }
    const s = App.presetToSettings(pr, App.s);
    s.crop = App.s.crop; s.frame = App.s.frame; s.masks = App.s.masks;
    App.previewSettings(s, pr.name);
  },
  loadSettings(s, label) {
    App.s = App.items[App.cur].settings = normalizeSettings(s);
    Brush.syncAll(App.s, App.renderer);
    App._nextLabel = label;
    App.commit(); Panels.rebuild(); App.requestRender();
  },
  applyPrevious() {
    if (!App.img) return;
    if (!App.prevSettings) { U.toast('Chưa có ảnh nào được xem trước đó'); return; }
    U.deepMerge(App.s, U.clone(App.prevSettings)); App.s = App.items[App.cur].settings = normalizeSettings(App.s);
    App._nextLabel = 'Thông số ảnh trước';
    App.commit(); Panels.rebuild(); App.requestRender();
  },

  /* ---------- ảnh chụp nhanh ---------- */
  snapKey() { return App.cur >= 0 ? 'dr:snap:' + App.itemKey(App.items[App.cur]) : null; },
  snapshots() { const k = App.snapKey(); if (!k) return []; try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch (e) { return []; } },
  storeSnapshots(l) { const k = App.snapKey(); if (!k) return; try { localStorage.setItem(k, JSON.stringify(l)); } catch (e) { U.toast('Bộ nhớ trình duyệt đầy'); } },
  addSnapshot() {
    if (!App.img) return;
    const now = new Date();
    const name = prompt('Tên ảnh chụp nhanh:', `Bản ${now.toLocaleDateString('vi-VN')} ${now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`);
    if (!name) return;
    const l = App.snapshots(); l.push({ name, j: App.serialize(App.s) }); App.storeSnapshots(l);
    Panels.buildLeft();
  },

  /* ---------- cơ bản ---------- */
  setTreatment(v) {
    const P = PROFILES[App.s.profile.name] || {};
    if (v === 'bw' && !P.mono) { App._lastColorProfile = App.s.profile.name; App.s.profile.name = 'adobe_mono'; }
    else if (v === 'color' && P.mono) App.s.profile.name = App._lastColorProfile || 'adobe_color';
    else return;
    App._nextLabel = v === 'bw' ? 'Xử lý: Đen trắng' : 'Xử lý: Màu';
    App.changed(); App.commit(); Panels.rebuild();
  },
  setWB(v) {
    if (!App.img) return;
    if (v === 'auto') {
      const d = Brush.small; let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 16) {
        const mx = Math.max(d[i], d[i + 1], d[i + 2]);
        if (mx > 245 || mx < 12) continue;
        r += Math.pow(d[i] / 255, 2.2); g += Math.pow(d[i + 1] / 255, 2.2); b += Math.pow(d[i + 2] / 255, 2.2); n++;
      }
      if (!n) return;
      App._nextLabel = 'Cân bằng trắng: Tự động';
      App.whiteBalanceFrom([Math.pow(r / n, 1 / 2.2), Math.pow(g / n, 1 / 2.2), Math.pow(b / n, 1 / 2.2)]);
      return;
    }
    const w = WB_PRESETS.find(x => x[0] === v);
    if (!w || w[2] == null) return;
    App.s.color.temp = w[2]; App.s.color.tint = w[3];
    App._nextLabel = 'Cân bằng trắng: ' + w[1];
    App.changed(); App.commit(); UI.refreshAll();
  },
  autoTone() {
    if (!App.img) return;
    const s = normalizeSettings(U.clone(App.s));
    s.light = newSettings().light; s.curve = newSettings().curve;
    const S = effectiveSettings(s);
    const L = Geo.layout(S, App.img.W, App.img.H, 'normal');
    const H = App.renderer.histogram(L, App.renderer.pack(S, App.img.W, App.img.H)).l;
    let tot = 0; for (let i = 0; i < 256; i++) tot += H[i];
    const pct = q => { let a = 0; for (let i = 0; i < 256; i++) { a += H[i]; if (a >= q * tot) return i / 255; } return 1; };
    const lo = pct(0.005), med = pct(0.5), hi = pct(0.995);
    let dark = 0, bright = 0; for (let i = 0; i < 256; i++) { if (i < 50) dark += H[i]; if (i > 205) bright += H[i]; }
    const ev = U.clamp(Math.log2(0.18 / Math.max(0.005, Math.pow(med, 2.2))) * 0.75, -2.5, 2.5);
    const g = Math.pow(2, ev / 2.2);
    const l = App.s.light;
    l.exposure = Math.round(ev * 100) / 100;
    l.highlights = -Math.round(U.clamp(bright / tot * 300, 0, 65));
    l.shadows = Math.round(U.clamp(dark / tot * 260, 0, 55));
    l.whites = Math.round(U.clamp((0.97 - Math.min(1, hi * g)) * 160, -35, 35));
    l.blacks = Math.round(U.clamp(-(lo * g - 0.02) * 220, -35, 15));
    l.contrast = Math.round(U.clamp((0.75 - (hi - lo)) * 40, -10, 20));
    App._nextLabel = 'Tông màu tự động';
    App.changed(); App.commit(); UI.refreshAll();
  },

  /* ---------- chế độ xem ---------- */
  setViewMode(v) {
    App.viewMode = App.viewMode === v && v !== 'after' ? 'after' : v;
    App.updateButtons(); App.requestRender();
  },

  /* ---------- histogram kéo được ---------- */
  bindHist() {
    const cv = document.getElementById('hist'), lab = document.getElementById('histLabel');
    const zoneAt = e => { const r = cv.getBoundingClientRect(), x = (e.clientX - r.left) / r.width; return App.HZONES.find(z => x >= z[0] && x < z[1]); };
    const path = k => k === 'exposure' ? 'light.exposure' : 'light.' + k;
    const showVal = z => { const v = App.get(path(z[2])); lab.textContent = `${z[3]}  ${v > 0 ? '+' : ''}${z[2] === 'exposure' ? v.toFixed(2) : Math.round(v)}`; };
    let drag = null;
    cv.addEventListener('pointermove', e => {
      if (!App.img) return;
      if (drag) {
        const r = cv.getBoundingClientRect(), dx = (e.clientX - drag.x) / r.width;
        const isE = drag.z[2] === 'exposure';
        const v = isE ? U.clamp(Math.round((drag.v0 + dx * 4) * 100) / 100, -5, 5) : U.clamp(Math.round(drag.v0 + dx * 200), -100, 100);
        App.set(path(drag.z[2]), v); UI.refreshAll(); showVal(drag.z);
        return;
      }
      const z = zoneAt(e);
      if (z !== App.histZone) { App.histZone = z; App.drawHist(); }
      if (z) showVal(z);
    });
    cv.addEventListener('pointerdown', e => {
      if (!App.img) return;
      const z = zoneAt(e); if (!z) return;
      cv.setPointerCapture(e.pointerId);
      drag = { z, x: e.clientX, v0: App.get(path(z[2])) };
    });
    const end = () => { if (drag) { drag = null; App.commit(); } };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('pointerleave', () => { if (!drag) { App.histZone = null; lab.textContent = ''; App.drawHist(); } });
    cv.addEventListener('dblclick', e => { const z = zoneAt(e); if (z) { App.set(path(z[2]), 0); App.commit(); UI.refreshAll(); showVal(z); } });
    const tog = () => { App.clip = !App.clip; App.updateButtons(); App.requestRender(); };
    document.getElementById('clipL').onclick = tog;
    document.getElementById('clipR').onclick = tog;
  },

  /* ---------- điều hướng ---------- */
  updateNavImage() {
    if (!App.img) return;
    try {
      const S = effectiveSettings(App.s);
      const L = Geo.layout(S, App.img.W, App.img.H, 'normal');
      const box = document.querySelector('.nav-box'), dpr = window.devicePixelRatio || 1;
      const bw = (box.clientWidth - 16) * dpr, bh = (box.clientHeight - 16) * dpr;
      const sc = Math.min(bw / L.outW, bh / L.outH);
      App.navImg = App.renderer.exportCanvas(L, App.renderer.pack(S, App.img.W, App.img.H), sc);
      App.drawNav();
    } catch (e) { console.warn(e); }
  },
  drawNav() {
    const cv = document.getElementById('nav'), im = App.navImg;
    if (!im || !App.img) { cv.width = 1; cv.height = 1; return; }
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== im.width || cv.height !== im.height) { cv.width = im.width; cv.height = im.height; cv.style.width = im.width / dpr + 'px'; cv.style.height = im.height / dpr + 'px'; }
    const ctx = cv.getContext('2d');
    ctx.drawImage(im, 0, 0);
    if (!App.view.fit && App.L && App.tab !== 'crop') {
      const gl = document.getElementById('gl'), v = App.v, L = App.L;
      const x0 = (-v.offX) / v.scale / L.outW, y0 = (-v.offY) / v.scale / L.outH;
      const x1 = (gl.width - v.offX) / v.scale / L.outW, y1 = (gl.height - v.offY) / v.scale / L.outH;
      ctx.fillStyle = '#0008';
      ctx.beginPath(); ctx.rect(0, 0, cv.width, cv.height);
      ctx.rect(x0 * cv.width, y0 * cv.height, (x1 - x0) * cv.width, (y1 - y0) * cv.height); ctx.fill('evenodd');
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * dpr;
      ctx.strokeRect(x0 * cv.width, y0 * cv.height, (x1 - x0) * cv.width, (y1 - y0) * cv.height);
    }
  },
  bindNav() {
    const cv = document.getElementById('nav');
    let down = false;
    const go = e => {
      if (!App.img || !App.L) return;
      const r = cv.getBoundingClientRect();
      const fx = U.clamp((e.clientX - r.left) / r.width, 0, 1), fy = U.clamp((e.clientY - r.top) / r.height, 0, 1);
      if (App.view.fit) App.view = { fit: false, zoom: window.devicePixelRatio || 1, cx: fx, cy: fy };
      else { App.view.cx = fx; App.view.cy = fy; }
      App.updateButtons(); App.requestRender();
    };
    cv.addEventListener('pointerdown', e => { down = true; cv.setPointerCapture(e.pointerId); go(e); });
    cv.addEventListener('pointermove', e => { if (down) go(e); });
    cv.addEventListener('pointerup', () => { down = false; });
    document.querySelectorAll('.nav-zoom button[data-z]').forEach(b => b.onclick = () => App.setZoom(b.dataset.z));
  },
  setZoom(z) {
    if (!App.img) return;
    const gl = document.getElementById('gl');
    if (z === 'fit') { App.view.fit = true; App.updateButtons(); App.requestRender(); return; }
    App.zoomAt({ x: gl.width / 2, y: gl.height / 2 }, (+z) * (window.devicePixelRatio || 1));
  },

  /* ---------- giá trị điểm ảnh dưới con trỏ ---------- */
  pixelInfo(p) {
    const el = document.getElementById('pixInfo');
    if (!p || !App.img) { el.textContent = ''; return; }
    const gl = App.renderer.gl, cv = document.getElementById('gl');
    const o = Tools.screenToOut(p);
    if (o.x < 0 || o.y < 0 || o.x > App.L.outW || o.y > App.L.outH) { el.textContent = ''; return; }
    const px = new Uint8Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(Math.round(p.x), Math.round(cv.height - p.y), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const f = v => (v / 255 * 100).toFixed(1).padStart(5, ' ');
    el.textContent = `R ${f(px[0])}  G ${f(px[1])}  B ${f(px[2])} %`;
  },

  /* ---------- công tắc giải mã RAW gốc ---------- */
  // Lý do thiết bị yếu (điện thoại/máy bảng, ít RAM, GPU hạn chế); null nếu đủ mạnh
  rawWeakReason() {
    const mm = q => window.matchMedia && window.matchMedia(q).matches;
    if (mm('(pointer: coarse)') && !mm('(any-pointer: fine)')) return 'thiết bị cảm ứng (điện thoại/máy tính bảng)';
    if (navigator.deviceMemory && navigator.deviceMemory < 4) return `máy chỉ có khoảng ${navigator.deviceMemory} GB RAM`;
    const r = App.renderer;
    if (r) {
      if (!r.gl.getExtension('EXT_color_buffer_float')) return 'GPU không hỗ trợ xử lý ảnh 16-bit';
      if (r.maxTex < 8192) return 'GPU giới hạn kích thước ảnh nhỏ';
    }
    return null;
  },
  rawFullOn() {
    const v = localStorage.getItem('dr:rawFull');
    if (v === 'on') return true;
    if (v === 'off') return false;
    return !App.rawWeakReason();
  },
  updateRawToggle() {
    const b = document.getElementById('btnRawFull');
    if (!b) return;
    const on = App.rawFullOn(), manual = localStorage.getItem('dr:rawFull'), weak = App.rawWeakReason();
    b.querySelector('.switch').classList.toggle('on', on);
    b.title = on
      ? 'Đang giải mã RAW gốc: chất lượng cao, cứu được vùng cháy sáng, mở ảnh chậm hơn và tốn bộ nhớ hơn.\nBấm để tắt (dùng ảnh xem trước nhúng: nhanh, nhẹ).'
      : (!manual && weak ? `Đã tự tắt vì ${weak}.\n` : '') + 'Đang dùng ảnh xem trước nhúng trong file RAW: nhanh, nhẹ.\nBấm để bật giải mã RAW gốc (chất lượng cao, chậm hơn).';
  },
  bindRawToggle() {
    const b = document.getElementById('btnRawFull');
    if (!b) return;
    App.updateRawToggle();
    b.onclick = async () => {
      const on = !App.rawFullOn();
      localStorage.setItem('dr:rawFull', on ? 'on' : 'off');
      App.updateRawToggle();
      U.toast(on ? 'Đã bật giải mã RAW gốc' : 'Đã tắt giải mã RAW gốc — dùng ảnh xem trước nhúng');
      await App.reloadCurrent();
    };
  },
  // Giải mã lại ảnh đang chỉnh (giữ nguyên thông số và lịch sử)
  async reloadCurrent() {
    const it = App.items[App.cur];
    if (!it || !it.isRaw) return;
    App.loading(true, 'Đang mở lại ' + it.name + '…');
    try {
      await App.prepare(App.cur);
      Brush.syncAll(App.s, App.renderer);
      document.getElementById('imgInfo').textContent = `${it.name} — ${App.img.W}×${App.img.H}${App.img.note ? ' — ' + App.img.note : ''}`;
      App.requestRender();
      setTimeout(App.updateNavImage, 50);
    } catch (err) {
      console.error(err);
      U.toast('Không mở lại được ' + it.name + ': ' + err.message, 6000);
    } finally { App.loading(false); }
  },

  /* ---------- sự kiện ---------- */
  bindUI() {
    const $ = id => document.getElementById(id);
    const fi = $('fileInput'), xi = $('xmpInput');
    $('btnOpen').onclick = $('btnOpen2').onclick = () => fi.click();
    fi.onchange = () => { App.openFiles(fi.files); fi.value = ''; };
    $('btnImportXmp').onclick = () => xi.click();
    xi.onchange = async () => { await App.importXmpFiles([...xi.files]); xi.value = ''; Panels.buildLeft(); };
    $('btnUndo').onclick = App.undo; $('btnRedo').onclick = App.redo;
    $('btnExport').onclick = App.openExport;
    $('btnExportXmp').onclick = App.exportXmp;
    $('btnHelp').onclick = () => $('helpDlg').showModal();
    $('btnCopy').onclick = App.copySettings;
    $('btnPaste').onclick = App.pasteSettings;
    $('btnPrev').onclick = App.applyPrevious;
    $('btnReset').onclick = App.resetAll;
    $('btnGrid').onclick = () => { App.grid = !App.grid; App.updateButtons(); App.requestRender(); };
    $('btnClip').onclick = () => { App.clip = !App.clip; App.updateButtons(); App.requestRender(); };
    $('btnPanels').onclick = () => { $('app').classList.toggle('nopanels'); App.requestRender(); };
    document.querySelectorAll('#viewMode button').forEach(b => b.onclick = () => App.setViewMode(b.dataset.v));
    $('zoomSel').onchange = () => App.setZoom($('zoomSel').value);
    $('zoomSel').addEventListener('keydown', e => e.stopPropagation());
    $('exQuality').oninput = () => $('exQualityVal').textContent = $('exQuality').value;
    $('exSize').onchange = () => $('exCustomRow').hidden = $('exSize').value !== 'custom';
    $('exportDlg').addEventListener('close', () => { if ($('exportDlg').returnValue === 'ok') App.doExport(); });

    // kéo thả
    const empty = $('empty');
    let dragDepth = 0;
    window.addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; empty.classList.add('drag'); });
    window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; empty.classList.remove('drag'); } });
    window.addEventListener('dragover', e => e.preventDefault());
    window.addEventListener('drop', async e => {
      e.preventDefault(); dragDepth = 0; empty.classList.remove('drag');
      if (e.dataTransfer.files.length) { await App.openFiles(e.dataTransfer.files); Panels.buildLeft(); }
    });

    // phím tắt
    window.addEventListener('keydown', e => {
      const t = e.target;
      if (/INPUT|SELECT|TEXTAREA/.test(t.tagName) && t.type !== 'range' && t.type !== 'checkbox') return;
      if ($('exportDlg').open || $('helpDlg').open) return;
      const k = e.key, kl = k.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && kl === 'z') { e.preventDefault(); e.shiftKey ? App.redo() : App.undo(); return; }
      if (ctrl && kl === 'y') { e.preventDefault(); App.redo(); return; }
      if (ctrl && kl === 'o') { e.preventDefault(); fi.click(); return; }
      if (ctrl && kl === 'e') { e.preventDefault(); App.openExport(); return; }
      if (ctrl && e.shiftKey && kl === 'r') { e.preventDefault(); App.resetAll(); return; }
      if (ctrl && kl === 'c') { App.copySettings(); return; }
      if (ctrl && kl === 'v') { App.pasteSettings(); return; }
      if (ctrl) return;
      if (k === 'Tab') { e.preventDefault(); $('app').classList.toggle('nopanels'); App.requestRender(); return; }
      if (k === '\\') App.setViewMode('before');
      else if (kl === 'y') App.setViewMode('split');
      else if (kl === 'j') { App.clip = !App.clip; App.updateButtons(); App.requestRender(); }
      else if (kl === 'z') App.toggleZoom();
      else if (kl === 'r') App.setTab(App.tab === 'crop' ? 'edit' : 'crop');
      else if (kl === 'm') App.setTab(App.tab === 'masks' ? 'edit' : 'masks');
      else if (kl === 'e') App.setTab('edit');
      else if (kl === 'w') { if (App.tab !== 'edit') App.setTab('edit'); App.tool = App.tool === 'wbpick' ? null : 'wbpick'; Panels.rebuild(); Tools.cursor(); }
      else if (kl === 'g') { App.grid = !App.grid; App.updateButtons(); App.requestRender(); }
      else if (kl === 'o') { App.overlay = !App.overlay; UI.refreshAll(); App.requestRender(); }
      else if (k === '?') $('helpDlg').showModal();
      else if (k === 'Enter' && App.tab === 'crop') App.setTab('edit');
      else if (k === 'Escape') { if (App.tool) { App.tool = null; Panels.rebuild(); Tools.cursor(); } else if (App.tab !== 'edit') App.setTab('edit'); }
      else if (k === '[' || k === ']') { App.brush.size = U.clamp(App.brush.size * (k === ']' ? 1.15 : 0.87), 1, 100); UI.refreshAll(); Tools.draw(); }
      else if ((k === 'Delete' || k === 'Backspace') && App.tab === 'masks' && App.maskSel >= 0) App.deleteMask(App.maskSel);
      else if (k === 'ArrowRight' && t.type !== 'range') { if (App.cur < App.items.length - 1) App.select(App.cur + 1); }
      else if (k === 'ArrowLeft' && t.type !== 'range') { if (App.cur > 0) App.select(App.cur - 1); }
    });
    window.addEventListener('keyup', e => { if (e.key === '\\' && App.viewMode === 'before' && App._holdBefore) { App.setViewMode('after'); } });
    window.addEventListener('beforeunload', () => App.persist());
  },
});

window.addEventListener('DOMContentLoaded', App.init);
