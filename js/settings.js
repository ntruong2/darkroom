'use strict';
/* Mô hình thông số chỉnh ảnh (đơn vị giống Lightroom để nhập/xuất XMP 1:1) */

const HSL_KEYS = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];
const HSL_LABELS = ['Đỏ', 'Cam', 'Vàng', 'Lục', 'Lam ngọc', 'Lam', 'Tím', 'Hồng tím'];
const HSL_HUES = [0, 30, 60, 120, 180, 240, 270, 300];

/* Cấu hình (profile): mô phỏng gần đúng tính chất các profile phổ biến */
const PROFILES = {
  adobe_color:     { label: 'Màu chuẩn',        en: 'Adobe Color',      sat: 0.06, con: 0.08, warm: 0, mono: 0, fade: 0, group: 'basic' },
  adobe_standard:  { label: 'Tiêu chuẩn',       en: 'Adobe Standard',   sat: 0, con: 0, warm: 0, mono: 0, fade: 0, group: 'basic' },
  adobe_vivid:     { label: 'Rực rỡ',           en: 'Adobe Vivid',      sat: 0.28, con: 0.2, warm: 0.01, mono: 0, fade: 0, group: 'basic' },
  adobe_portrait:  { label: 'Chân dung',        en: 'Adobe Portrait',   sat: -0.04, con: -0.04, warm: 0.025, mono: 0, fade: 0, group: 'basic' },
  adobe_landscape: { label: 'Phong cảnh',       en: 'Adobe Landscape',  sat: 0.16, con: 0.12, warm: -0.01, mono: 0, fade: 0, group: 'basic' },
  adobe_neutral:   { label: 'Trung tính',       en: 'Adobe Neutral',    sat: -0.1, con: -0.22, warm: 0, mono: 0, fade: 0, group: 'basic' },
  adobe_mono:      { label: 'Đơn sắc',          en: 'Adobe Monochrome', sat: 0, con: 0.1, warm: 0, mono: 1, fade: 0, group: 'basic' },
  vintage:         { label: 'Cổ điển',          en: 'Vintage',          sat: -0.28, con: -0.08, warm: 0.06, mono: 0, fade: 0.07, group: 'creative' },
  film:            { label: 'Phim',             en: 'Film',             sat: -0.12, con: 0.16, warm: 0.035, mono: 0, fade: 0.04, group: 'creative' },
  matte:           { label: 'Mờ lì',            en: 'Matte',            sat: -0.06, con: -0.15, warm: 0, mono: 0, fade: 0.1, group: 'creative' },
  cool:            { label: 'Lạnh',             en: 'Cool',             sat: 0, con: 0.05, warm: -0.06, mono: 0, fade: 0, group: 'creative' },
  warm:            { label: 'Ấm',               en: 'Warm',             sat: 0.05, con: 0.05, warm: 0.07, mono: 0, fade: 0, group: 'creative' },
  bw_contrast:     { label: 'Trắng đen gắt',    en: 'B&W High Contrast',sat: 0, con: 0.42, warm: 0, mono: 1, fade: 0, group: 'creative' },
  bw_soft:         { label: 'Trắng đen mềm',    en: 'B&W Soft',         sat: 0, con: -0.12, warm: 0, mono: 1, fade: 0.06, group: 'creative' },
};

/* Các thông số điều chỉnh cục bộ của mặt nạ */
const MASK_ADJ = [
  ['temp', 'Nhiệt độ', -100, 100, 1, 'linear-gradient(to right,#3b7bd9,#9a9a9a,#e6c23a)'],
  ['tint', 'Sắc thái', -100, 100, 1, 'linear-gradient(to right,#3fae4f,#9a9a9a,#c34fc3)'],
  ['exposure', 'Phơi sáng', -4, 4, 0.01],
  ['contrast', 'Tương phản', -100, 100, 1],
  ['highlights', 'Vùng sáng', -100, 100, 1],
  ['shadows', 'Vùng tối', -100, 100, 1],
  ['whites', 'Vùng trắng', -100, 100, 1],
  ['blacks', 'Vùng đen', -100, 100, 1],
  ['texture', 'Kết cấu', -100, 100, 1],
  ['clarity', 'Độ rõ nét', -100, 100, 1],
  ['dehaze', 'Khử mờ', -100, 100, 1],
  ['hue', 'Sắc độ', -100, 100, 1, 'linear-gradient(to right,#f0f,#f00,#ff0,#0f0,#0ff,#00f,#f0f)'],
  ['saturation', 'Độ bão hòa', -100, 100, 1],
  ['sharpness', 'Độ sắc nét', -100, 100, 1],
  ['noise', 'Giảm nhiễu', 0, 100, 1],
];

function newMaskAdj() {
  const a = {}; MASK_ADJ.forEach(k => a[k[0]] = 0);
  a.colorHue = 30; a.colorSat = 0;
  return a;
}

function newSettings() {
  const z8 = () => [0, 0, 0, 0, 0, 0, 0, 0];
  return {
    v: 1,
    profile: { name: 'adobe_color', amount: 100 },
    light: { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0 },
    curve: {
      rgb: [[0, 0], [255, 255]], r: [[0, 0], [255, 255]], g: [[0, 0], [255, 255]], b: [[0, 0], [255, 255]],
      param: { shadows: 0, darks: 0, lights: 0, highlights: 0, s1: 25, s2: 50, s3: 75 },
    },
    color: { temp: 0, tint: 0, vibrance: 0, saturation: 0 },
    hsl: { hue: z8(), sat: z8(), lum: z8() },
    gray: z8(),
    grade: {
      shadows: { h: 0, s: 0, l: 0 }, mid: { h: 0, s: 0, l: 0 }, high: { h: 0, s: 0, l: 0 }, global: { h: 0, s: 0, l: 0 },
      blending: 50, balance: 0,
    },
    effects: { texture: 0, clarity: 0, dehaze: 0 },
    vignette: { amount: 0, midpoint: 50, feather: 50, roundness: 0, highlights: 0 },
    grain: { amount: 0, size: 25, roughness: 50 },
    detail: { sharpen: 0, radius: 1, detail: 25, masking: 0, nrLum: 0, nrDetail: 50, nrContrast: 0, nrColor: 0, nrColorDetail: 50, nrColorSmooth: 50 },
    optics: { ca: false, defringePurple: 0, defringeGreen: 0, distortion: 0, vignette: 0, vignetteMid: 50 },
    geometry: { vertical: 0, horizontal: 0, rotate: 0, aspect: 0, scale: 100, x: 0, y: 0 },
    crop: { cx: 0, cy: 0, w: 1, h: 1, angle: 0, rot90: 0, flipH: false, flipV: false, aspect: 'free', constrain: true, expand: false, fillMode: 'blur', fill: '#ffffff' },
    frame: { on: false, ratio: '4:5', size: 4, color: '#ffffff', mode: 'color' },
    masks: [],
    off: {},
  };
}

/* Bảo đảm settings cũ/thiếu trường vẫn dùng được */
function normalizeSettings(s) {
  const d = newSettings();
  const out = U.deepMerge(d, s || {});
  out.masks = (out.masks || []).map(m => {
    m.adj = Object.assign(newMaskAdj(), m.adj || {});
    m.range = Object.assign({ type: 'none', lo: 0, hi: 100, smooth: 15, color: [0.5, 0.5, 0.5], tol: 30 }, m.range || {});
    m.strokes = m.strokes || [];
    if (m.amount == null) m.amount = 100;
    if (m.visible == null) m.visible = true;
    return m;
  });
  return out;
}

/* Các nhóm thông số (dùng cho copy/paste, preset) */
const PRESET_GROUPS = ['profile', 'light', 'curve', 'color', 'hsl', 'gray', 'grade', 'effects', 'vignette', 'grain', 'detail', 'optics'];

function extractPreset(s) {
  const p = {};
  PRESET_GROUPS.forEach(k => p[k] = U.clone(s[k]));
  return p;
}

/* Preset có sẵn */
const BUILTIN_PRESETS = [
  { name: 'Điện ảnh (teal & orange)', data: {
    light: { contrast: 18, highlights: -35, shadows: 22, blacks: -8 },
    color: { saturation: -8, vibrance: 10 },
    grade: { shadows: { h: 195, s: 28, l: 0 }, high: { h: 35, s: 22, l: 0 }, blending: 60, balance: 0 },
    curve: { rgb: [[0, 18], [64, 58], [192, 200], [255, 245]] },
    vignette: { amount: -15 } } },
  { name: 'Trong trẻo (bright & airy)', data: {
    light: { exposure: 0.35, contrast: -15, highlights: -45, shadows: 40, whites: 15, blacks: 10 },
    color: { temp: -4, vibrance: 15, saturation: -5 },
    hsl: { lum: [0, 10, 0, 0, 0, 0, 0, 0], sat: [0, -10, 0, -15, 0, 0, 0, 0] } } },
  { name: 'Moody tối', data: {
    light: { exposure: -0.3, contrast: 20, highlights: -55, shadows: 10, blacks: -20 },
    color: { saturation: -22, vibrance: 5 },
    effects: { clarity: 15, dehaze: 8 },
    grade: { shadows: { h: 210, s: 15, l: -5 }, mid: { h: 0, s: 0, l: 0 }, high: { h: 40, s: 10, l: 0 } },
    vignette: { amount: -25 } } },
  { name: 'Phim cổ điển', data: {
    profile: { name: 'film', amount: 100 },
    light: { contrast: 10, highlights: -20 },
    curve: { rgb: [[0, 30], [128, 125], [255, 238]] },
    grain: { amount: 25, size: 30, roughness: 55 },
    vignette: { amount: -12 } } },
  { name: 'Hoàng hôn ấm', data: {
    color: { temp: 22, tint: 6, vibrance: 25 },
    light: { highlights: -30, shadows: 15 },
    effects: { dehaze: 10, clarity: 5 },
    grade: { high: { h: 35, s: 18, l: 0 } } } },
  { name: 'Phong cảnh rực rỡ', data: {
    profile: { name: 'adobe_landscape', amount: 100 },
    light: { highlights: -45, shadows: 30, whites: 10, blacks: -10 },
    color: { vibrance: 30 },
    effects: { clarity: 15, dehaze: 15, texture: 10 } } },
  { name: 'Chân dung mềm', data: {
    profile: { name: 'adobe_portrait', amount: 100 },
    light: { highlights: -15, shadows: 15 },
    color: { temp: 5 },
    effects: { texture: -20, clarity: -10 } } },
  { name: 'Đen trắng tương phản', data: {
    profile: { name: 'bw_contrast', amount: 100 },
    light: { contrast: 15, highlights: -20, shadows: 10 },
    effects: { clarity: 20 },
    grain: { amount: 15, size: 25, roughness: 50 } } },
];

/* Bảng bị tắt (công tắc trên tiêu đề bảng) -> dùng giá trị mặc định khi xử lý */
const PANEL_GROUPS = {
  curve: ['curve'], hsl: ['hsl', 'gray'], grade: ['grade'], detail: ['detail'],
  optics: ['optics'], geometry: ['geometry'], effects: ['vignette', 'grain'],
};
function effectiveSettings(s) {
  const off = s.off || {};
  if (!Object.keys(off).some(k => off[k])) return s;
  const d = newSettings(), e = Object.assign({}, s);
  for (const k in off) if (off[k] && PANEL_GROUPS[k]) PANEL_GROUPS[k].forEach(g => { e[g] = d[g]; });
  return e;
}
