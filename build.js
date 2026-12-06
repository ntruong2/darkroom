'use strict';
/*
 * Đóng gói bản đăng web vào thư mục dist/:
 *  - mã của app được gộp + nén + đổi tên biến (terser) thành js/a.js (giao diện) và js/d.js (giải mã RAW)
 *  - các file chuyển từ LibRaw (LGPL 2.1 / CDDL 1.0) giữ nguyên dạng đọc được trong js/lib/ kèm giấy phép
 *  - không kèm samples/
 * Chạy:  node build.js            (cần terser: npm i terser, hoặc đặt biến môi trường TERSER=đường_dẫn_tới_terser)
 */
const fs = require('fs');
const path = require('path');
const { minify } = require(process.env.TERSER || 'terser');

const SRC = __dirname, OUT = path.join(__dirname, 'dist');
const YEAR = new Date().getFullYear();
const COPY = `/*! © ${YEAR} Darkroom. Mọi quyền được bảo lưu. Không được sao chép, sửa đổi hay phân phối lại khi chưa được phép. */`;

const APP = ['util', 'settings', 'geometry', 'raw', 'xmp', 'renderer', 'brush', 'controls', 'panels', 'tools', 'app', 'app-ui'];
const DEC = ['rawfull', 'raw-dng'];
const LIB = ['camdata', 'raw-cr3', 'raw-fujicomp', 'raw-sonyll']; // chuyển từ LibRaw: giữ nguyên mã nguồn

const read = f => fs.readFileSync(path.join(SRC, f), 'utf8');
const write = (f, s) => { const p = path.join(OUT, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); return Buffer.byteLength(s); };
const kb = n => (n / 1024).toFixed(0) + ' KB';

async function pack(files, extra = s => s) {
  const src = files.map(f => extra(read(`js/${f}.js`))).join('\n;\n');
  const r = await minify(src, {
    ecma: 2020,
    compress: { passes: 2, drop_debugger: true },
    mangle: true, // chỉ đổi tên biến cục bộ; tên toàn cục (App, RawFull…) giữ nguyên vì các file dùng chung
    format: { comments: false, preamble: COPY },
  });
  return r.code;
}

function css(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ')
    .replace(/\s*([{}:;,>])\s*/g, '$1').replace(/;}/g, '}').trim();
}

(async () => {
  fs.rmSync(OUT, { recursive: true, force: true });
  let total = 0;
  total += write('js/a.js', await pack(APP, s => s.replace("'js/raw-worker.js'", "'js/w.js'")));
  total += write('js/d.js', await pack(DEC));
  total += write('js/w.js', (await minify(read('js/raw-worker.js')
    .replace(/importScripts\([^)]*\)/, `importScripts('d.js', ${LIB.map(f => `'lib/${f}.js'`).join(', ')})`),
  { format: { comments: false, preamble: COPY } })).code);
  for (const f of LIB) total += write(`js/lib/${f}.js`, read(`js/${f}.js`));
  total += write('js/lib/LICENSE.txt', [
    'Các file trong thư mục này được chuyển (port) sang JavaScript từ LibRaw — https://www.libraw.org',
    'và được phân phối theo giấy phép của LibRaw: GNU LGPL 2.1 hoặc CDDL 1.0 (tuỳ chọn).',
    '',
    '  raw-cr3.js       — src/decoders/crx.cpp, src/metadata/cr3_parser.cpp, src/metadata/canon.cpp',
    '                     © 2018-2019 Alexey Danilchenko, © 2019-2026 Alex Tutubalin, LibRaw LLC',
    '  raw-fujicomp.js  — src/decoders/fuji_compressed.cpp © 2016-2019 Alexey Danilchenko, © 2016-2026 LibRaw LLC',
    '  raw-sonyll.js    — sony_ljpeg_load_raw (LibRaw / dcraw © Dave Coffin)',
    '  camdata.js       — src/tables/colordata.cpp (ma trận màu, gốc từ Adobe DNG Converter)',
    '',
    'Toàn văn giấy phép:',
    '  LGPL 2.1: https://www.gnu.org/licenses/old-licenses/lgpl-2.1.txt',
    '  CDDL 1.0: https://opensource.org/license/cddl-1-0',
    '',
    'Bạn có quyền sửa đổi và thay thế các file này; chúng được nạp riêng bởi index.html và js/w.js.',
    '',
  ].join('\n'));
  total += write('css/style.css', css(read('css/style.css')));

  let html = read('index.html');
  html = html.replace(/(<script src="js\/[^"]+"><\/script>\s*)+/, [
    '<script src="js/d.js"></script>',
    ...LIB.map(f => `<script src="js/lib/${f}.js"></script>`),
    '<script src="js/a.js"></script>', '',
  ].join('\n'));
  html = html.replace('<head>', `<head>\n<!-- © ${YEAR} Darkroom. Mọi quyền được bảo lưu. -->`);
  if (!html.includes('js/a.js')) throw new Error('không thay được thẻ script trong index.html');
  total += write('index.html', html);
  console.log('Đã đóng gói vào dist/, tổng', kb(total));
  for (const f of ['js/a.js', 'js/d.js', 'js/w.js', 'css/style.css', 'index.html']) console.log('  ', f, kb(fs.statSync(path.join(OUT, f)).size));
})().catch(e => { console.error(e); process.exit(1); });
