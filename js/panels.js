'use strict';
/* Bảng điều chỉnh kiểu Lightroom Desktop: bảng phải xếp dọc, bảng trái gồm Cài sẵn / Ảnh chụp nhanh / Lịch sử */

const TOOL_ICON = {
  edit: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  crop: '<path d="M6 2v16h16"/><path d="M2 6h16v16"/>',
  masks: '<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6"/>',
};
const TOOLS = [['edit', 'Chỉnh sửa', 'E'], ['crop', 'Cắt', 'R'], ['masks', 'Mặt nạ', 'M']];

const TRACK = {
  temp: 'linear-gradient(to right,#3b7bd9,#9a9a9a,#e6c23a)',
  tint: 'linear-gradient(to right,#3fae4f,#9a9a9a,#c34fc3)',
};

/* Cân bằng trắng có sẵn (giá trị tương đối) */
const WB_PRESETS = [
  ['asshot', 'Như chụp', 0, 0], ['auto', 'Tự động', null, null], ['daylight', 'Ánh sáng ngày', 4, 2],
  ['cloudy', 'Nhiều mây', 14, 4], ['shade', 'Bóng râm', 26, 6], ['tungsten', 'Đèn sợi đốt', -55, 6],
  ['fluor', 'Huỳnh quang', -30, 24], ['flash', 'Đèn flash', 10, 3], ['custom', 'Tùy chỉnh', null, null],
];

const PICKER_SVG = '<svg viewBox="0 0 24 24"><path d="M14 4l6 6-2 2-6-6zM13 7l-8 8-1 5 5-1 8-8"/></svg>';

const Panels = {
  hslMode: 'hue',
  gradeView: 'all',

  /* ---------------- dải công cụ ---------------- */
  buildTools() {
    const ts = document.getElementById('toolstrip');
    ts.innerHTML = '';
    TOOLS.forEach(([id, label, key]) => {
      const b = U.h('button', 'tool', `<svg viewBox="0 0 24 24">${TOOL_ICON[id]}</svg><span>${label}</span>`);
      b.title = `${label} (${key})`;
      b.dataset.tool = id;
      b.onclick = () => App.setTab(App.tab === id && id !== 'edit' ? 'edit' : id);
      ts.appendChild(b);
    });
  },
  markTools() {
    document.querySelectorAll('#toolstrip .tool').forEach(b => b.classList.toggle('on', b.dataset.tool === App.tab));
  },

  build() {
    const p = document.getElementById('panel');
    const scroll = p.scrollTop;
    p.innerHTML = '';
    UI.clear();
    Panels.markTools();
    if (App.tab === 'crop') Panels.crop(p);
    else if (App.tab === 'masks') Panels.masks(p);
    else Panels.edit(p);
    if (Panels._keepScroll) p.scrollTop = scroll;
    Panels._keepScroll = false;
    Panels.buildLeft();
  },
  rebuild() { Panels._keepScroll = true; Panels.build(); },

  /* ================= BẢNG PHẢI: CHỈNH SỬA ================= */
  edit(p) {
    const s = App.s, d = newSettings();
    const P = PROFILES[s.profile.name] || PROFILES.adobe_color;

    /* ---------- Cơ bản ---------- */
    let b = UI.section(p, 'Cơ bản', { key: 'basic', onReset: () => { s.light = d.light; s.color = d.color; s.effects = d.effects; s.profile = d.profile; } });
    const tr = U.h('div', 'row'); tr.appendChild(U.h('span', null, 'Xử lý'));
    const seg = U.h('div', 'seg small');
    [['color', 'Màu'], ['bw', 'Đen trắng']].forEach(([v, t]) => {
      const bt = U.h('button', (P.mono ? v === 'bw' : v === 'color') ? 'on' : '', t);
      bt.onclick = () => App.setTreatment(v);
      seg.appendChild(bt);
    });
    tr.appendChild(seg); b.appendChild(tr);

    const pr = U.h('div', 'row'); pr.appendChild(U.h('span', null, 'Cấu hình'));
    const sel = U.h('select', 'sel-full'); sel.style.width = '190px';
    [['basic', 'Cơ bản'], ['creative', 'Sáng tạo']].forEach(([g, t]) => {
      const og = document.createElement('optgroup'); og.label = t;
      Object.entries(PROFILES).filter(([, v]) => v.group === g).forEach(([k, v]) => {
        const o = U.h('option', null, `${v.label} — ${v.en}`); o.value = k; og.appendChild(o);
      });
      sel.appendChild(og);
    });
    sel.value = s.profile.name;
    sel.onchange = () => { App.set('profile.name', sel.value); App.commit(); Panels.rebuild(); };
    sel.addEventListener('keydown', e => e.stopPropagation());
    pr.appendChild(sel); b.appendChild(pr);
    UI.slider(b, { path: 'profile.amount', label: 'Lượng cấu hình', min: 0, max: 200, def: 100 });

    UI.sub(b, 'Cân bằng trắng');
    const wr = U.h('div', 'wb-row');
    const pk = U.h('button', 'picker' + (App.tool === 'wbpick' ? ' on' : ''), PICKER_SVG);
    pk.title = 'Chọn điểm trắng: nhấp vào vùng xám/trắng trên ảnh (W)';
    pk.onclick = () => { App.tool = App.tool === 'wbpick' ? null : 'wbpick'; Panels.rebuild(); Tools.cursor(); };
    const wsel = U.h('select', 'sel-full');
    WB_PRESETS.forEach(([v, t]) => { const o = U.h('option', null, t); o.value = v; wsel.appendChild(o); });
    wsel.onchange = () => App.setWB(wsel.value);
    wsel.addEventListener('keydown', e => e.stopPropagation());
    const updWB = () => {
      const m = WB_PRESETS.find(w => w[2] === s.color.temp && w[3] === s.color.tint);
      wsel.value = m ? m[0] : 'custom';
    };
    UI.refreshers.push(updWB); updWB();
    wr.append(U.h('span', null, 'CBT'), wsel, pk);
    b.appendChild(wr);
    UI.slider(b, { path: 'color.temp', label: 'Nhiệt độ', min: -100, max: 100, track: TRACK.temp, onInput: updWB });
    UI.slider(b, { path: 'color.tint', label: 'Sắc thái', min: -100, max: 100, track: TRACK.tint, onInput: updWB });

    const st = U.h('div', 'sub-title', 'Tông màu');
    b.appendChild(st);
    UI.buttons(b, [{ label: 'Tự động', title: 'Tự cân chỉnh phơi sáng, tương phản, vùng sáng/tối/trắng/đen', fn: () => App.autoTone() }]);
    UI.slider(b, { path: 'light.exposure', label: 'Phơi sáng', min: -5, max: 5, step: 0.01 });
    UI.sliders(b, 'light', [['contrast', 'Tương phản', -100, 100], ['highlights', 'Vùng sáng', -100, 100], ['shadows', 'Vùng tối', -100, 100],
      ['whites', 'Vùng trắng', -100, 100], ['blacks', 'Vùng đen', -100, 100]]);
    UI.sub(b, 'Hiện diện');
    UI.sliders(b, 'effects', [['texture', 'Kết cấu', -100, 100], ['clarity', 'Độ rõ nét', -100, 100], ['dehaze', 'Khử mờ', -100, 100]]);
    UI.sliders(b, 'color', [['vibrance', 'Độ rực', -100, 100], ['saturation', 'Độ bão hòa', -100, 100]]);

    /* ---------- Đường cong ---------- */
    b = UI.section(p, 'Đường cong tông màu', { key: 'curve', toggle: 'curve', onReset: () => { s.curve = d.curve; } });
    UI.curveEditor(b);
    UI.sub(b, 'Vùng (đường cong tham số)');
    UI.sliders(b, 'curve.param', [['highlights', 'Vùng sáng', -100, 100], ['lights', 'Sáng vừa', -100, 100], ['darks', 'Tối vừa', -100, 100], ['shadows', 'Vùng tối', -100, 100]]);
    UI.sliders(b, 'curve.param', [['s1', 'Chia tối', 5, 45], ['s2', 'Chia giữa', 30, 70], ['s3', 'Chia sáng', 55, 95]], { s1: 25, s2: 50, s3: 75 });

    /* ---------- HSL / Đen trắng ---------- */
    if (P.mono) {
      b = UI.section(p, 'Trộn đen trắng', { key: 'hsl', toggle: 'hsl', onReset: () => { s.gray = d.gray; } });
      HSL_LABELS.forEach((l, i) => UI.slider(b, { path: 'gray.' + i, label: l, min: -100, max: 100,
        track: `linear-gradient(to right,#000,hsl(${HSL_HUES[i]},70%,50%),#fff)` }));
    } else {
      b = UI.section(p, 'HSL / Màu', { key: 'hsl', toggle: 'hsl', onReset: () => { s.hsl = d.hsl; } });
      UI.seg(b, [['hue', 'Sắc độ'], ['sat', 'Bão hòa'], ['lum', 'Độ chói'], ['all', 'Tất cả']], () => Panels.hslMode, v => { Panels.hslMode = v; Panels.rebuild(); });
      const modes = Panels.hslMode === 'all' ? ['hue', 'sat', 'lum'] : [Panels.hslMode];
      const names = { hue: 'Sắc độ', sat: 'Độ bão hòa', lum: 'Độ chói' };
      modes.forEach(md => {
        if (modes.length > 1) UI.sub(b, names[md]);
        HSL_LABELS.forEach((l, i) => {
          const h = HSL_HUES[i];
          const track = md === 'hue' ? `linear-gradient(to right,hsl(${h - 35},75%,50%),hsl(${h},75%,50%),hsl(${h + 35},75%,50%))`
            : md === 'sat' ? `linear-gradient(to right,hsl(${h},0%,50%),hsl(${h},90%,50%))`
              : `linear-gradient(to right,hsl(${h},60%,14%),hsl(${h},60%,50%),hsl(${h},60%,86%))`;
          UI.slider(b, { path: `hsl.${md}.${i}`, label: l, min: -100, max: 100, track });
        });
      });
    }

    /* ---------- Phân cấp màu ---------- */
    b = UI.section(p, 'Phân cấp màu', { key: 'grade', toggle: 'grade', onReset: () => { s.grade = d.grade; } });
    UI.seg(b, [['all', '3 vùng'], ['shadows', 'Tối'], ['mid', 'Trung'], ['high', 'Sáng'], ['global', 'Toàn cục']], () => Panels.gradeView, v => { Panels.gradeView = v; Panels.rebuild(); });
    const wh = U.h('div', 'wheels' + (Panels.gradeView === 'all' ? '' : ' one'));
    b.appendChild(wh);
    const zl = { shadows: 'Vùng tối', mid: 'Trung tính', high: 'Vùng sáng', global: 'Toàn cục' };
    (Panels.gradeView === 'all' ? ['shadows', 'mid', 'high', 'global'] : [Panels.gradeView]).forEach(z => UI.wheel(wh, zl[z], 'grade.' + z));
    UI.slider(b, { path: 'grade.blending', label: 'Hòa trộn', min: 0, max: 100, def: 50 });
    UI.slider(b, { path: 'grade.balance', label: 'Cân bằng', min: -100, max: 100 });

    /* ---------- Chi tiết ---------- */
    b = UI.section(p, 'Chi tiết', { key: 'detail', toggle: 'detail', onReset: () => { s.detail = d.detail; } });
    UI.sub(b, 'Làm nét');
    UI.slider(b, { path: 'detail.sharpen', label: 'Lượng', min: 0, max: 150 });
    UI.slider(b, { path: 'detail.radius', label: 'Bán kính', min: 0.5, max: 3, step: 0.1, def: 1 });
    UI.slider(b, { path: 'detail.detail', label: 'Chi tiết', min: 0, max: 100, def: 25 });
    UI.slider(b, { path: 'detail.masking', label: 'Che mặt nạ', min: 0, max: 100 });
    UI.sub(b, 'Giảm nhiễu');
    UI.slider(b, { path: 'detail.nrLum', label: 'Độ sáng', min: 0, max: 100 });
    UI.slider(b, { path: 'detail.nrDetail', label: 'Chi tiết', min: 0, max: 100, def: 50 });
    UI.slider(b, { path: 'detail.nrContrast', label: 'Tương phản', min: 0, max: 100 });
    UI.slider(b, { path: 'detail.nrColor', label: 'Màu', min: 0, max: 100 });
    UI.slider(b, { path: 'detail.nrColorDetail', label: 'Chi tiết màu', min: 0, max: 100, def: 50 });
    UI.slider(b, { path: 'detail.nrColorSmooth', label: 'Độ mượt', min: 0, max: 100, def: 50 });

    /* ---------- Hiệu chỉnh ống kính ---------- */
    b = UI.section(p, 'Hiệu chỉnh ống kính', { key: 'optics', toggle: 'optics', onReset: () => { s.optics = d.optics; } });
    UI.check(b, { path: 'optics.ca', label: 'Xóa quang sai màu' });
    UI.slider(b, { path: 'optics.defringePurple', label: 'Viền tím', min: 0, max: 20, track: 'linear-gradient(to right,#4a4a4a,#a040d0)' });
    UI.slider(b, { path: 'optics.defringeGreen', label: 'Viền lục', min: 0, max: 20, track: 'linear-gradient(to right,#4a4a4a,#40b040)' });
    UI.sub(b, 'Thủ công');
    UI.slider(b, { path: 'optics.distortion', label: 'Méo hình', min: -100, max: 100 });
    UI.slider(b, { path: 'optics.vignette', label: 'Tối góc', min: -100, max: 100 });
    UI.slider(b, { path: 'optics.vignetteMid', label: 'Điểm giữa', min: 0, max: 100, def: 50 });

    /* ---------- Biến đổi ---------- */
    b = UI.section(p, 'Biến đổi', { key: 'geometry', toggle: 'geometry', onReset: () => { s.geometry = d.geometry; } });
    UI.slider(b, { path: 'geometry.vertical', label: 'Dọc', min: -100, max: 100 });
    UI.slider(b, { path: 'geometry.horizontal', label: 'Ngang', min: -100, max: 100 });
    UI.slider(b, { path: 'geometry.rotate', label: 'Xoay', min: -10, max: 10, step: 0.1 });
    UI.slider(b, { path: 'geometry.aspect', label: 'Tỷ lệ khung', min: -100, max: 100 });
    UI.slider(b, { path: 'geometry.scale', label: 'Tỷ lệ', min: 50, max: 150, def: 100 });
    UI.slider(b, { path: 'geometry.x', label: 'Lệch X', min: -100, max: 100, step: 0.1 });
    UI.slider(b, { path: 'geometry.y', label: 'Lệch Y', min: -100, max: 100, step: 0.1 });
    UI.check(b, { path: 'crop.constrain', label: 'Giới hạn vùng cắt trong ảnh' });

    /* ---------- Hiệu ứng ---------- */
    b = UI.section(p, 'Hiệu ứng', { key: 'effects', toggle: 'effects', onReset: () => { s.vignette = d.vignette; s.grain = d.grain; } });
    UI.sub(b, 'Họa tiết sau khi cắt');
    UI.slider(b, { path: 'vignette.amount', label: 'Lượng', min: -100, max: 100 });
    UI.slider(b, { path: 'vignette.midpoint', label: 'Điểm giữa', min: 0, max: 100, def: 50 });
    UI.slider(b, { path: 'vignette.roundness', label: 'Độ tròn', min: -100, max: 100 });
    UI.slider(b, { path: 'vignette.feather', label: 'Độ mềm', min: 0, max: 100, def: 50 });
    UI.slider(b, { path: 'vignette.highlights', label: 'Vùng sáng', min: 0, max: 100 });
    UI.sub(b, 'Hạt');
    UI.slider(b, { path: 'grain.amount', label: 'Lượng', min: 0, max: 100 });
    UI.slider(b, { path: 'grain.size', label: 'Kích thước', min: 0, max: 100, def: 25 });
    UI.slider(b, { path: 'grain.roughness', label: 'Độ thô', min: 0, max: 100, def: 50 });
  },

  /* ================= BẢNG TRÁI ================= */
  folderOpen: JSON.parse(localStorage.getItem('dr:folders') || '{}'),
  folder(parent, key, title, items, mk, empty) {
    const f = U.h('div', 'folder' + (Panels.folderOpen[key] === false ? ' closed' : ''), `<span class="chev">▼</span><span>${title}</span>`);
    f.onclick = () => { f.classList.toggle('closed'); Panels.folderOpen[key] = !f.classList.contains('closed'); localStorage.setItem('dr:folders', JSON.stringify(Panels.folderOpen)); };
    const l = U.h('div', 'list');
    if (!items.length && empty) l.appendChild(U.h('div', 'empty-li', empty));
    items.forEach((it, i) => l.appendChild(mk(it, i)));
    parent.append(f, l);
  },
  lsec(parent, title, actions) {
    const sec = U.h('div', 'lsec');
    const h = U.h('div', 'lsec-h', `<span>${title}</span>`);
    if (actions) {
      const a = U.h('span', 'nav-zoom');
      actions.forEach(([t, tip, fn]) => { const b = U.h('button', null, t); b.title = tip; b.onclick = fn; a.appendChild(b); });
      h.appendChild(a);
    }
    sec.appendChild(h);
    const body = U.h('div');
    sec.appendChild(body);
    parent.appendChild(sec);
    return body;
  },
  buildLeft() {
    const lp = document.getElementById('leftPanels');
    const scroll = lp.scrollTop;
    lp.innerHTML = '';
    // --- Cài sẵn
    let b = Panels.lsec(lp, 'Cài sẵn', [['＋', 'Lưu thông số hiện tại thành preset', () => App.savePreset()], ['⤓', 'Nhập .xmp / .lrtemplate', () => document.getElementById('xmpInput').click()]]);
    const user = App.loadPresets();
    const mkPreset = (pr, del) => {
      const it = U.h('div', 'li', `<span class="lname">${U.esc(pr.name)}</span>${del ? '<span class="lx" title="Xóa">✕</span>' : ''}`);
      it.title = 'Rê chuột để xem trước, nhấp để áp dụng' + (del ? ', chuột phải để xuất .xmp' : '');
      it.onmouseenter = () => App.previewPreset(pr);
      it.onmouseleave = () => App.previewPreset(null);
      it.onclick = e => {
        if (e.target.classList.contains('lx')) {
          e.stopPropagation();
          if (confirm(`Xóa preset "${pr.name}"?`)) { const l = App.loadPresets(); l.splice(l.indexOf(l.find(x => x.name === pr.name && x.src === pr.src)), 1); App.storePresets(l); App.previewPreset(null); Panels.buildLeft(); }
          return;
        }
        App.previewPreset(null); App.applyPreset(pr);
      };
      it.oncontextmenu = e => { e.preventDefault(); App.exportPresetXmp(pr); };
      return it;
    };
    Panels.folder(b, 'p-user', 'Preset của bạn', user.filter(p => !p.src), p => mkPreset(p, true), 'Bấm ＋ để lưu preset');
    Panels.folder(b, 'p-xmp', 'Nhập từ Lightroom', user.filter(p => p.src), p => mkPreset(p, true), 'Bấm ⤓ hoặc kéo thả .xmp');
    Panels.folder(b, 'p-built', 'Có sẵn', BUILTIN_PRESETS, p => mkPreset(p, false));
    // --- Ảnh chụp nhanh
    b = Panels.lsec(lp, 'Ảnh chụp nhanh', [['＋', 'Tạo ảnh chụp nhanh của trạng thái hiện tại', () => App.addSnapshot()]]);
    const snaps = App.snapshots();
    const sl = U.h('div', 'list');
    if (!snaps.length) sl.appendChild(U.h('div', 'empty-li', 'Lưu lại các phiên bản chỉnh sửa để so sánh'));
    snaps.forEach((sn, i) => {
      const it = U.h('div', 'li', `<span class="lname">${U.esc(sn.name)}</span><span class="lx" title="Xóa">✕</span>`);
      it.onmouseenter = () => App.previewSettings(JSON.parse(sn.j));
      it.onmouseleave = () => App.previewSettings(null);
      it.onclick = e => {
        if (e.target.classList.contains('lx')) { e.stopPropagation(); snaps.splice(i, 1); App.storeSnapshots(snaps); App.previewSettings(null); Panels.buildLeft(); return; }
        App.previewSettings(null); App.loadSettings(JSON.parse(sn.j), 'Ảnh chụp nhanh: ' + sn.name);
      };
      sl.appendChild(it);
    });
    b.appendChild(sl);
    // --- Lịch sử
    b = Panels.lsec(lp, 'Lịch sử', [['✕', 'Xóa lịch sử (giữ trạng thái hiện tại)', () => App.clearHistory()]]);
    const hl = U.h('div', 'list');
    Panels.historyList = hl;
    b.appendChild(hl);
    Panels.fillHistory();
    lp.scrollTop = scroll;
  },
  fillHistory() {
    const hl = Panels.historyList; if (!hl) return;
    hl.innerHTML = '';
    if (!App.img) { hl.appendChild(U.h('div', 'empty-li', 'Chưa có ảnh')); return; }
    for (let i = App.hist.length - 1; i >= 0; i--) {
      const h = App.hist[i];
      const it = U.h('div', 'li' + (i === App.hi ? ' on' : i > App.hi ? ' future' : ''), `<span class="lname">${U.esc(h.label)}</span>${h.val != null ? `<span class="lval">${U.esc(h.val)}</span>` : ''}`);
      it.onclick = () => App.gotoHistory(i);
      it.onmouseenter = () => { if (i !== App.hi) App.previewSettings(JSON.parse(h.j)); };
      it.onmouseleave = () => App.previewSettings(null);
      hl.appendChild(it);
    }
  },

  /* ------------------ Cắt & Khung ------------------ */
  crop(p) {
    let b = UI.section(p, 'Tỷ lệ cắt');
    const ratios = [['free', 'Tự do'], ['original', 'Gốc'], ['1:1', '1:1'], ['4:5', '4:5'], ['5:4', '5:4'], ['3:2', '3:2'], ['2:3', '2:3'],
      ['16:9', '16:9'], ['9:16', '9:16'], ['4:3', '4:3'], ['3:4', '3:4'], ['21:9', '21:9']];
    UI.buttons(b, ratios.map(([v, t]) => ({ label: t, fn: () => App.setAspect(v), on: () => App.s.crop.aspect === v })), 'grid-btns');
    UI.buttons(b, [{ label: '⇄ Đảo chiều khung', fn: () => App.swapAspect() }, { label: 'Đặt lại cắt', fn: () => App.resetCrop() }]);

    b = UI.section(p, 'Xoay & lật');
    UI.slider(b, { path: 'crop.angle', label: 'Thẳng góc (xoay)', min: -45, max: 45, step: 0.1 });
    UI.buttons(b, [
      { label: '⟲ 90°', fn: () => App.rotate90(-1) }, { label: '⟳ 90°', fn: () => App.rotate90(1) },
      { label: '⇋ Lật ngang', fn: () => { App.s.crop.flipH = !App.s.crop.flipH; App.changed(); App.commit(); } },
      { label: '⇵ Lật dọc', fn: () => { App.s.crop.flipV = !App.s.crop.flipV; App.changed(); App.commit(); } },
    ], 'grid-btns c2');
    b.appendChild(U.h('div', 'hint', 'Kéo các góc/cạnh để cắt, kéo bên trong để di chuyển, kéo bên ngoài khung để xoay. Enter hoặc chọn tab khác để áp dụng.'));

    b = UI.section(p, 'Mở rộng ảnh');
    UI.check(b, { path: 'crop.constrain', label: 'Giới hạn trong ảnh' });
    UI.check(b, { path: 'crop.expand', label: 'Cho phép cắt rộng ra ngoài ảnh', onChange: () => Panels.rebuild() });
    if (App.s.crop.expand) {
      UI.select(b, { path: 'crop.fillMode', label: 'Lấp vùng trống', options: [['blur', 'Kéo giãn mép (mờ)'], ['color', 'Màu đơn']], onChange: () => Panels.rebuild() });
      if (App.s.crop.fillMode === 'color') UI.color(b, { path: 'crop.fill', label: 'Màu lấp' });
    }
    b.appendChild(U.h('div', 'hint', 'Mở rộng = kéo khung cắt ra ngoài biên ảnh để tạo thêm nền (không dùng AI).'));

    b = UI.section(p, 'Khung viền (frame)');
    UI.check(b, { path: 'frame.on', label: 'Thêm khung viền', onChange: () => Panels.rebuild() });
    if (App.s.frame.on) {
      UI.select(b, { path: 'frame.ratio', label: 'Tỷ lệ khung', options: [['keep', 'Theo ảnh'], ['1:1', '1:1 (vuông)'], ['4:5', '4:5 (Instagram)'], ['9:16', '9:16 (Story)'],
        ['16:9', '16:9'], ['3:2', '3:2'], ['2:3', '2:3'], ['5:4', '5:4'], ['A4', 'A4 dọc']].map(o => o[0] === 'A4' ? ['210:297', o[1]] : o) });
      UI.slider(b, { path: 'frame.size', label: 'Độ dày viền (%)', min: 0, max: 30, step: 0.5, def: 4 });
      UI.select(b, { path: 'frame.mode', label: 'Kiểu nền', options: [['color', 'Màu đơn'], ['blur', 'Ảnh mờ (blur)']], onChange: () => Panels.rebuild() });
      if (App.s.frame.mode === 'color') {
        UI.color(b, { path: 'frame.color', label: 'Màu viền' });
        UI.buttons(b, [['#ffffff', 'Trắng'], ['#000000', 'Đen'], ['#f3ede2', 'Kem'], ['#2b2b2b', 'Xám']].map(([c, t]) =>
          ({ label: t, fn: () => { App.set('frame.color', c); App.commit(); UI.refreshAll(); } })), 'grid-btns');
      }
    }
  },

  /* ------------------ Mặt nạ ------------------ */
  masks(p) {
    const s = App.s;
    let b = UI.section(p, 'Tạo mặt nạ mới');
    const add = U.h('div', 'mask-add');
    const types = [
      ['brush', 'Cọ', '<path d="M4 20c3 0 5-2 5-5l9-9-3-3-9 9c-3 0-5 2-5 5"/>'],
      ['linear', 'Tuyến tính', '<rect x="4" y="4" width="16" height="16"/><path d="M4 9h16M4 15h16" stroke-dasharray="2 2"/>'],
      ['radial', 'Xuyên tâm', '<ellipse cx="12" cy="12" rx="8" ry="6"/><ellipse cx="12" cy="12" rx="4" ry="3"/>'],
      ['sky', 'Bầu trời', '<path d="M6 16a4 4 0 0 1 1-8 5 5 0 0 1 9 1 3.5 3.5 0 0 1 1 7z"/>'],
      ['color', 'Phạm vi màu', '<path d="M12 3l6 9a6 6 0 1 1-12 0z"/>'],
      ['luminance', 'Độ sáng', '<circle cx="12" cy="12" r="8"/><path d="M12 4v16" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>'],
      ['all', 'Toàn ảnh', '<rect x="4" y="4" width="16" height="16" rx="2"/>'],
    ];
    types.forEach(([t, l, ic]) => {
      const btn = U.h('button', 'btn', `<svg viewBox="0 0 24 24">${ic}</svg>${l}`);
      btn.onclick = () => App.addMask(t);
      btn.disabled = s.masks.length >= MAX_MASKS;
      add.appendChild(btn);
    });
    b.appendChild(add);
    b.appendChild(U.h('div', 'hint', 'Không dùng AI: tách chủ thể, tóc, mặt, quần áo bằng <b>Cọ + Tự động</b> (chỉ tô vùng cùng màu) hoặc <b>Phạm vi màu</b>; bầu trời được chọn tự động theo màu và vị trí rồi chỉnh thêm bằng cọ.'));

    if (s.masks.length) {
      b = UI.section(p, `Mặt nạ (${s.masks.length}/${MAX_MASKS})`, { key: 'mask-list' });
      const list = U.h('div', 'mask-list');
      const tname = Object.fromEntries(types.map(t => [t[0], t[1]]));
      s.masks.forEach((m, i) => {
        const it = U.h('div', 'mask-item' + (i === App.maskSel ? ' on' : ''),
          `<span class="mi-name">${U.esc(m.name)}</span><span class="mi-type">${tname[m.type] || ''}</span>
           <span class="ib ${m.visible ? '' : 'off'}" data-a="vis" title="Bật/tắt">◉</span>
           <span class="ib" data-a="inv" title="Đảo ngược">${m.invert ? '◑' : '◐'}</span>
           <span class="ib" data-a="dup" title="Nhân bản">⧉</span>
           <span class="ib" data-a="del" title="Xóa">✕</span>`);
        it.onclick = e => {
          const a = e.target.dataset.a;
          if (a === 'vis') { m.visible = !m.visible; App.changed(); App.commit(); }
          else if (a === 'inv') { m.invert = !m.invert; App.changed(); App.commit(); }
          else if (a === 'dup') { App.dupMask(i); return; }
          else if (a === 'del') { App.deleteMask(i); return; }
          else { App.maskSel = i; App.tool = null; }
          Panels.rebuild(); App.requestRender();
        };
        it.ondblclick = e => { if (e.target.dataset.a) return; const n = prompt('Tên mặt nạ', m.name); if (n) { m.name = n; App.commit(); Panels.rebuild(); } };
        list.appendChild(it);
      });
      b.appendChild(list);
      UI.check(b, { get: () => App.overlay, set: v => { App.overlay = v; App.requestRender(); }, label: 'Hiện lớp phủ đỏ (phím O)' });
    }

    const m = s.masks[App.maskSel];
    if (!m) return;
    const mp = 'masks.' + App.maskSel;

    // ----- phần riêng theo loại
    b = UI.section(p, 'Vùng chọn: ' + m.name, { key: 'mask-shape' });
    if (m.type === 'radial') {
      UI.slider(b, { path: mp + '.geo.feather', label: 'Độ mềm', min: 0, max: 100, def: 50 });
      b.appendChild(U.h('div', 'hint', 'Kéo tâm để di chuyển, kéo các chấm trên viền để đổi kích thước, chấm phía trên để xoay.'));
    } else if (m.type === 'linear') {
      b.appendChild(U.h('div', 'hint', 'Kéo hai chấm tròn: chấm đặc = 100% hiệu ứng, chấm rỗng = 0%. Kéo chấm giữa để di chuyển.'));
    } else if (m.type === 'sky') {
      b.appendChild(U.h('div', 'hint', 'Bầu trời được nhận dạng tự động theo màu xanh/trắng ở nửa trên ảnh. Dùng cọ Xóa để loại bớt vùng chọn nhầm.'));
    } else if (m.type === 'color' || m.type === 'luminance') {
      // phạm vi chính
    }
    // phạm vi (chính hoặc tinh chỉnh)
    const isRange = m.type === 'color' || m.type === 'luminance';
    if (!isRange && m.type !== 'brush') {
      UI.select(b, { path: mp + '.range.type', label: 'Giao với phạm vi', options: [['none', 'Không'], ['lum', 'Độ sáng'], ['color', 'Màu']], onChange: () => Panels.rebuild() });
    }
    const rt = m.type === 'color' ? 'color' : m.type === 'luminance' ? 'lum' : m.range.type;
    if (rt === 'color') {
      const row = U.h('div', 'row');
      const sw = U.h('span', 'swatch'); sw.style.background = U.rgbToHex(...m.range.color);
      const pick = U.h('button', 'btn small' + (App.tool === 'eyedrop' ? ' on' : ''), '⌖ Chọn màu trên ảnh');
      pick.onclick = () => { App.tool = App.tool === 'eyedrop' ? null : 'eyedrop'; Panels.rebuild(); };
      row.append(U.h('span', null, 'Màu mục tiêu'), sw, pick);
      b.appendChild(row);
      UI.slider(b, { path: mp + '.range.tol', label: 'Độ rộng phạm vi', min: 1, max: 100, def: 30 });
    } else if (rt === 'lum') {
      UI.slider(b, { path: mp + '.range.lo', label: 'Từ độ sáng', min: 0, max: 100 });
      UI.slider(b, { path: mp + '.range.hi', label: 'Đến độ sáng', min: 0, max: 100, def: 100 });
      UI.slider(b, { path: mp + '.range.smooth', label: 'Độ mượt', min: 0, max: 50, def: 15 });
    }
    UI.slider(b, { path: mp + '.amount', label: 'Cường độ mặt nạ', min: 0, max: 100, def: 100 });

    // ----- cọ (thêm/bớt)
    b = UI.section(p, m.type === 'brush' ? 'Cọ' : 'Thêm / bớt bằng cọ', { key: 'mask-brush' });
    if (m.type !== 'brush') {
      UI.buttons(b, [{ label: '🖌 Bật cọ chỉnh vùng', fn: () => { App.tool = App.tool === 'brush' ? null : 'brush'; Panels.rebuild(); App.requestRender(); }, on: () => App.tool === 'brush' }]);
    }
    UI.seg(b, [[false, '+ Vẽ thêm'], [true, '− Xóa bớt']], () => App.brush.erase, v => { App.brush.erase = v; });
    UI.slider(b, { get: () => App.brush.size, set: v => { App.brush.size = v; App.requestRender(); }, label: 'Kích thước', min: 1, max: 100, def: 12 });
    UI.slider(b, { get: () => App.brush.feather, set: v => App.brush.feather = v, label: 'Độ mềm', min: 0, max: 100, def: 60 });
    UI.slider(b, { get: () => App.brush.flow, set: v => App.brush.flow = v, label: 'Lưu lượng', min: 1, max: 100, def: 70 });
    UI.check(b, { get: () => App.brush.auto, set: v => App.brush.auto = v, label: 'Tự động bám màu (auto mask)' });
    UI.buttons(b, [{ label: 'Xóa toàn bộ nét cọ', fn: () => { m.strokes = []; App.changed(); App.commit(); } }]);
    b.appendChild(U.h('div', 'hint', 'Giữ Alt khi vẽ để xóa tạm. Phím [ ] đổi kích thước cọ. Giữ Space để kéo ảnh.'));

    // ----- điều chỉnh cục bộ
    b = UI.section(p, 'Điều chỉnh cục bộ', { key: 'mask-adj', onReset: () => { m.adj = newMaskAdj(); } });
    MASK_ADJ.forEach(([k, l, mn, mx, st, tr]) => UI.slider(b, { path: mp + '.adj.' + k, label: l, min: mn, max: mx, step: st, track: tr }));
    b.appendChild(U.h('div', 'sub-title', 'Phủ màu'));
    UI.slider(b, { path: mp + '.adj.colorHue', label: 'Màu', min: 0, max: 360, def: 30, track: 'linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)' });
    UI.slider(b, { path: mp + '.adj.colorSat', label: 'Độ đậm màu', min: 0, max: 100 });
  },
};
