'use strict';
/* Nhập / xuất thông số Lightroom (Camera Raw Settings – namespace crs) từ .xmp và .lrtemplate */

const XMP_MAP = (() => {
  const m = [
    // cũ trước, mới sau (mới ghi đè)
    ['Exposure', 'light.exposure'], ['Contrast', 'light.contrast'], ['Clarity', 'effects.clarity'],
    ['Exposure2012', 'light.exposure'], ['Contrast2012', 'light.contrast'], ['Highlights2012', 'light.highlights'],
    ['Shadows2012', 'light.shadows'], ['Whites2012', 'light.whites'], ['Blacks2012', 'light.blacks'],
    ['Texture', 'effects.texture'], ['Clarity2012', 'effects.clarity'], ['Dehaze', 'effects.dehaze'],
    ['Vibrance', 'color.vibrance'], ['Saturation', 'color.saturation'],
    ['IncrementalTemperature', 'color.temp'], ['IncrementalTint', 'color.tint'],
    ['ParametricShadows', 'curve.param.shadows'], ['ParametricDarks', 'curve.param.darks'],
    ['ParametricLights', 'curve.param.lights'], ['ParametricHighlights', 'curve.param.highlights'],
    ['ParametricShadowSplit', 'curve.param.s1'], ['ParametricMidtoneSplit', 'curve.param.s2'], ['ParametricHighlightSplit', 'curve.param.s3'],
    ['SplitToningShadowHue', 'grade.shadows.h'], ['SplitToningShadowSaturation', 'grade.shadows.s'],
    ['SplitToningHighlightHue', 'grade.high.h'], ['SplitToningHighlightSaturation', 'grade.high.s'],
    ['SplitToningBalance', 'grade.balance'],
    ['ColorGradeShadowLum', 'grade.shadows.l'], ['ColorGradeMidtoneHue', 'grade.mid.h'], ['ColorGradeMidtoneSat', 'grade.mid.s'],
    ['ColorGradeMidtoneLum', 'grade.mid.l'], ['ColorGradeHighlightLum', 'grade.high.l'],
    ['ColorGradeGlobalHue', 'grade.global.h'], ['ColorGradeGlobalSat', 'grade.global.s'], ['ColorGradeGlobalLum', 'grade.global.l'],
    ['ColorGradeBlending', 'grade.blending'],
    ['Sharpness', 'detail.sharpen'], ['SharpenRadius', 'detail.radius'], ['SharpenDetail', 'detail.detail'], ['SharpenEdgeMasking', 'detail.masking'],
    ['LuminanceSmoothing', 'detail.nrLum'], ['LuminanceNoiseReductionDetail', 'detail.nrDetail'], ['LuminanceNoiseReductionContrast', 'detail.nrContrast'],
    ['ColorNoiseReduction', 'detail.nrColor'], ['ColorNoiseReductionDetail', 'detail.nrColorDetail'], ['ColorNoiseReductionSmoothness', 'detail.nrColorSmooth'],
    ['PostCropVignetteAmount', 'vignette.amount'], ['PostCropVignetteMidpoint', 'vignette.midpoint'], ['PostCropVignetteFeather', 'vignette.feather'],
    ['PostCropVignetteRoundness', 'vignette.roundness'], ['PostCropVignetteHighlightContrast', 'vignette.highlights'],
    ['GrainAmount', 'grain.amount'], ['GrainSize', 'grain.size'], ['GrainFrequency', 'grain.roughness'],
    ['LensManualDistortionAmount', 'optics.distortion'], ['VignetteAmount', 'optics.vignette'], ['VignetteMidpoint', 'optics.vignetteMid'],
    ['DefringePurpleAmount', 'optics.defringePurple'], ['DefringeGreenAmount', 'optics.defringeGreen'],
    ['PerspectiveVertical', 'geometry.vertical'], ['PerspectiveHorizontal', 'geometry.horizontal'], ['PerspectiveRotate', 'geometry.rotate'],
    ['PerspectiveAspect', 'geometry.aspect'], ['PerspectiveScale', 'geometry.scale'], ['PerspectiveX', 'geometry.x'], ['PerspectiveY', 'geometry.y'],
  ];
  // ColorGrade Shadow/Highlight Hue/Sat: trong XMP mới chính là SplitToning*, nhưng có thể chỉ có 1 trong 2
  m.push(['ColorGradeShadowHue', 'grade.shadows.h'], ['ColorGradeShadowSat', 'grade.shadows.s'],
    ['ColorGradeHighlightHue', 'grade.high.h'], ['ColorGradeHighlightSat', 'grade.high.s']);
  HSL_KEYS.forEach((k, i) => {
    m.push(['HueAdjustment' + k, 'hsl.hue.' + i], ['SaturationAdjustment' + k, 'hsl.sat.' + i],
      ['LuminanceAdjustment' + k, 'hsl.lum.' + i], ['GrayMixer' + k, 'gray.' + i]);
  });
  return m;
})();

const XMP_EXPORT_SKIP = new Set(['Exposure', 'Contrast', 'Clarity', 'ColorGradeShadowHue', 'ColorGradeShadowSat', 'ColorGradeHighlightHue', 'ColorGradeHighlightSat']);

const Xmp = {
  /* -> {props: {Name: value|array}, name} */
  parse(text) {
    text = text.replace(/^﻿/, '');
    if (/^\s*s\s*=\s*\{/.test(text) || /\bvalue\s*=\s*\{/.test(text) && !/<x:xmpmeta|<rdf:RDF/.test(text)) return Xmp.parseLrTemplate(text);
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('File XMP không hợp lệ');
    const props = {};
    let name = '', lookName = '', lookAmount = null;
    const all = doc.getElementsByTagName('*');
    const LOCAL = /^crs:(MaskGroupBasedCorrections|GradientBasedCorrections|CircularGradientBasedCorrections|PaintBasedCorrections|RetouchAreas|Parameters)$/;
    const inLocal = el => { for (let p = el.parentNode; p && p.nodeType === 1; p = p.parentNode) if (LOCAL.test(p.nodeName)) return true; return false; };
    for (const el of all) {
      for (const a of el.attributes) {
        if (a.name.startsWith('crs:')) {
          const k = a.name.slice(4);
          // thuộc tính trong <crs:Look><rdf:Description crs:Name=..>
          if (el.parentNode && el.parentNode.nodeName === 'crs:Look') {
            if (k === 'Name') lookName = a.value; else if (k === 'Amount') lookAmount = parseFloat(a.value);
            continue;
          }
          if (inLocal(el)) continue;
          props[k] = a.value;
        }
      }
      if (el.nodeName.startsWith('crs:')) {
        const k = el.nodeName.slice(4);
        if (inLocal(el)) continue;
        const lis = el.getElementsByTagName('rdf:li');
        if (k === 'Name' && lis.length) { if (!el.parentNode || el.parentNode.nodeName !== 'crs:Look') name = lis[0].textContent.trim(); continue; }
        if (k === 'Look') {
          const d = el.getElementsByTagName('rdf:Description')[0];
          if (d) { lookName = d.getAttribute('crs:Name') || lookName; const am = d.getAttribute('crs:Amount'); if (am != null) lookAmount = parseFloat(am); }
          if (!lookName) { const n = el.getElementsByTagName('crs:Name')[0]; if (n) lookName = n.textContent.trim(); }
          continue;
        }
        if (/^ToneCurve/.test(k) && lis.length) { props[k] = [...lis].map(li => li.textContent.trim()); continue; }
        if (!el.children.length && el.textContent.trim() !== '') props[k] = el.textContent.trim();
      }
    }
    if (lookName) props.__Look = lookName;
    if (lookAmount != null) props.__LookAmount = lookAmount;
    return { props, name };
  },

  parseLrTemplate(text) {
    const props = {};
    let name = '';
    const t = text.match(/title\s*=\s*"([^"]*)"/); if (t) name = t[1];
    const set = text.match(/settings\s*=\s*\{([\s\S]*)\}\s*,?\s*\}\s*,?\s*(internalName|type|version|uuid)?/);
    const body = set ? set[1] : text;
    const reNum = /\b([A-Za-z0-9]+)\s*=\s*(-?[\d.]+|true|false|"[^"]*")\s*,/g;
    let m;
    while ((m = reNum.exec(body))) props[m[1]] = m[2].replace(/^"|"$/g, '');
    const reArr = /\b(ToneCurvePV2012(?:Red|Green|Blue)?|ToneCurve)\s*=\s*\{([^}]*)\}/g;
    while ((m = reArr.exec(body))) {
      const nums = m[2].split(',').map(x => parseFloat(x)).filter(x => !isNaN(x));
      const arr = []; for (let i = 0; i + 1 < nums.length; i += 2) arr.push(nums[i] + ', ' + nums[i + 1]);
      props[m[1]] = arr;
    }
    return { props, name };
  },

  /* props -> bản vá settings {path: value}; kèm cờ hasCrop */
  toPatch(props) {
    const patch = {};
    const num = v => parseFloat(String(v).replace('+', ''));
    for (const [k, path] of XMP_MAP) if (props[k] != null && !isNaN(num(props[k]))) patch[path] = num(props[k]);
    // nhiệt độ RAW tuyệt đối (Kelvin) -> tương đối, giả định gốc ~5500K
    if (props.Temperature != null && props.IncrementalTemperature == null) {
      const K = num(props.Temperature);
      if (K > 1000) patch['color.temp'] = U.clamp((1e6 / 5500 - 1e6 / K) * 0.75, -100, 100);
    }
    if (props.Tint != null && props.IncrementalTint == null) patch['color.tint'] = U.clamp(num(props.Tint) / 1.5, -100, 100);
    if (props.AutoLateralCA != null) patch['optics.ca'] = num(props.AutoLateralCA) > 0;
    // đường cong
    const curve = arr => {
      if (!Array.isArray(arr) || arr.length < 2) return null;
      const pts = arr.map(s => s.split(',').map(x => parseFloat(x))).filter(p => p.length >= 2 && !isNaN(p[0]) && !isNaN(p[1]));
      return pts.length >= 2 ? pts.map(p => [U.clamp(p[0], 0, 255), U.clamp(p[1], 0, 255)]) : null;
    };
    const cm = { ToneCurvePV2012: 'curve.rgb', ToneCurvePV2012Red: 'curve.r', ToneCurvePV2012Green: 'curve.g', ToneCurvePV2012Blue: 'curve.b' };
    for (const k in cm) { const c = curve(props[k]); if (c) patch[cm[k]] = c; }
    // profile
    const gray = String(props.ConvertToGrayscale || '').toLowerCase() === 'true';
    const look = (props.__Look || props.CameraProfile || '').toLowerCase();
    let prof = null;
    if (look) {
      if (/mono|b&w|b & w|black|gray|grey/.test(look)) prof = 'adobe_mono';
      else if (/vivid/.test(look)) prof = 'adobe_vivid';
      else if (/portrait/.test(look)) prof = 'adobe_portrait';
      else if (/landscape/.test(look)) prof = 'adobe_landscape';
      else if (/neutral|flat/.test(look)) prof = 'adobe_neutral';
      else if (/standard/.test(look)) prof = 'adobe_standard';
      else if (/vintage/.test(look)) prof = 'vintage';
      else if (/color|colour/.test(look)) prof = 'adobe_color';
    }
    if (gray && (!prof || PROFILES[prof].mono === 0)) prof = 'adobe_mono';
    if (!gray && props.ConvertToGrayscale != null && prof && PROFILES[prof].mono) prof = 'adobe_color';
    if (prof) patch['profile.name'] = prof;
    if (props.__LookAmount != null) patch['profile.amount'] = U.clamp(props.__LookAmount * 100, 0, 200);
    // vùng cắt (chỉ có trong sidecar)
    let hasCrop = false;
    if (String(props.HasCrop).toLowerCase() === 'true' && props.CropLeft != null) {
      const L = num(props.CropLeft), T = num(props.CropTop), R = num(props.CropRight), B = num(props.CropBottom);
      patch['crop.cx'] = (L + R) / 2 - 0.5; patch['crop.cy'] = (T + B) / 2 - 0.5;
      patch['crop.w'] = R - L; patch['crop.h'] = B - T;
      if (props.CropAngle != null) patch['crop.angle'] = num(props.CropAngle);
      hasCrop = true;
    }
    return { patch, hasCrop };
  },

  /* patch -> đối tượng preset lồng nhau */
  patchToObject(patch) {
    const o = {};
    for (const p in patch) U.setPath(o, p, patch[p]);
    // mảng (hsl, gray) cần đủ 8 phần tử khi merge: đổi thành object chỉ-mục -> xử lý khi apply
    return o;
  },

  applyPatch(s, patch) {
    for (const p in patch) U.setPath(s, p, U.clone(patch[p]));
  },

  /* settings -> chuỗi XMP (dùng được như sidecar hoặc preset Lightroom) */
  build(s, opts = {}) {
    const attrs = [];
    const fmt = (v, dec) => {
      if (typeof v === 'boolean') return v ? 'True' : 'False';
      const n = dec ? v.toFixed(dec) : String(Math.round(v));
      return v > 0 && dec !== -1 ? '+' + n : n;
    };
    const noSign = new Set(['SharpenRadius', 'Sharpness', 'SharpenDetail', 'SharpenEdgeMasking', 'LuminanceSmoothing', 'LuminanceNoiseReductionDetail',
      'LuminanceNoiseReductionContrast', 'ColorNoiseReduction', 'ColorNoiseReductionDetail', 'ColorNoiseReductionSmoothness', 'GrainAmount', 'GrainSize',
      'GrainFrequency', 'PostCropVignetteMidpoint', 'PostCropVignetteFeather', 'PostCropVignetteHighlightContrast', 'VignetteMidpoint', 'PerspectiveScale',
      'ParametricShadowSplit', 'ParametricMidtoneSplit', 'ParametricHighlightSplit', 'ColorGradeBlending', 'DefringePurpleAmount', 'DefringeGreenAmount',
      'SplitToningShadowHue', 'SplitToningHighlightHue', 'SplitToningShadowSaturation', 'SplitToningHighlightSaturation', 'ColorGradeMidtoneHue',
      'ColorGradeMidtoneSat', 'ColorGradeGlobalHue', 'ColorGradeGlobalSat']);
    const seen = new Set();
    for (const [k, path] of XMP_MAP) {
      if (XMP_EXPORT_SKIP.has(k) || seen.has(k)) continue;
      seen.add(k);
      const v = U.getPath(s, path);
      if (v == null) continue;
      const dec = k === 'Exposure2012' ? 2 : k === 'SharpenRadius' ? 1 : 0;
      let str = noSign.has(k) ? (dec ? v.toFixed(dec) : String(Math.round(v))) : fmt(v, dec);
      attrs.push(`crs:${k}="${str}"`);
    }
    attrs.push(`crs:AutoLateralCA="${s.optics.ca ? 1 : 0}"`);
    const P = PROFILES[s.profile.name] || PROFILES.adobe_color;
    attrs.push(`crs:ConvertToGrayscale="${P.mono ? 'True' : 'False'}"`);
    if (opts.withCrop) {
      const c = s.crop;
      const has = Math.abs(c.w - 1) > 1e-4 || Math.abs(c.h - 1) > 1e-4 || Math.abs(c.cx) > 1e-4 || Math.abs(c.cy) > 1e-4 || c.angle !== 0;
      attrs.push(`crs:HasCrop="${has ? 'True' : 'False'}"`);
      if (has) {
        attrs.push(`crs:CropLeft="${(c.cx + 0.5 - c.w / 2).toFixed(6)}"`, `crs:CropTop="${(c.cy + 0.5 - c.h / 2).toFixed(6)}"`,
          `crs:CropRight="${(c.cx + 0.5 + c.w / 2).toFixed(6)}"`, `crs:CropBottom="${(c.cy + 0.5 + c.h / 2).toFixed(6)}"`,
          `crs:CropAngle="${c.angle.toFixed(2)}"`);
      }
    }
    const curve = (n, pts) => `   <crs:${n}>\n    <rdf:Seq>\n${pts.map(p => `     <rdf:li>${Math.round(p[0])}, ${Math.round(p[1])}</rdf:li>`).join('\n')}\n    </rdf:Seq>\n   </crs:${n}>`;
    const name = opts.name || 'Darkroom Preset';
    const uuid = (crypto.randomUUID ? crypto.randomUUID() : U.uid() + U.uid()).replace(/-/g, '').toUpperCase();
    const presetAttrs = opts.preset ? [
      'crs:PresetType="Normal"', `crs:UUID="${uuid}"`, 'crs:SupportsAmount="False"', 'crs:SupportsColor="True"', 'crs:SupportsMonochrome="True"',
      'crs:SupportsHighDynamicRange="True"', 'crs:SupportsNormalDynamicRange="True"', 'crs:SupportsSceneReferred="True"',
      'crs:SupportsOutputReferred="True"', 'crs:CameraModelRestriction=""', 'crs:Copyright=""', 'crs:ContactInfo=""', 'crs:HasSettings="True"'] : [];
    return `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Darkroom Offline">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
    crs:Version="15.0" crs:ProcessVersion="11.0"
    ${presetAttrs.concat(attrs).join('\n    ')}>
   <crs:Look>
    <rdf:Description crs:Name="${U.esc(P.en)}" crs:Amount="${(s.profile.amount / 100).toFixed(6)}"/>
   </crs:Look>
${opts.preset ? `   <crs:Name>\n    <rdf:Alt>\n     <rdf:li xml:lang="x-default">${U.esc(name)}</rdf:li>\n    </rdf:Alt>\n   </crs:Name>\n   <crs:Group>\n    <rdf:Alt>\n     <rdf:li xml:lang="x-default">Darkroom</rdf:li>\n    </rdf:Alt>\n   </crs:Group>\n` : ''}${curve('ToneCurvePV2012', s.curve.rgb)}
${curve('ToneCurvePV2012Red', s.curve.r)}
${curve('ToneCurvePV2012Green', s.curve.g)}
${curve('ToneCurvePV2012Blue', s.curve.b)}
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
`;
  },
};
