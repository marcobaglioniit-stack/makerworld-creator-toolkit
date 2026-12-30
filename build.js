/*!
 * MakerWorld Creator Toolkit
 * Copyright (C) 2026 Marco Baglioni (Molder2k) — https://makerworld.com/en/@Molder2k
 * Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE.
 * https://github.com/marcobaglioniit-stack/makerworld-creator-toolkit
 */
/**
 * MakerWorld Creator Toolkit 2.0 — Build script
 *
 * Genera:
 *   1) PNG delle icone (16/32/48/128) a partire dall'SVG (richiede 'sharp', opzionale).
 *      Se sharp non è disponibile usa PNG placeholder monocromatici.
 *   2) ZIP installabile per Edge (makerworld-creator-toolkit-2.1.2.zip).
 *
 * Uso: node build.js
 *      npm i (solo sharp è opzionale; archiver è richiesto)
 */
'use strict';
const fs   = require('fs');
const path = require('path');

const ROOT = __dirname;
const DIST = path.join(ROOT, 'dist');

// ---- ensure dist dir ----
if (!fs.existsSync(DIST)) fs.mkdirSync(DIST, { recursive: true });

// ---- generate placeholder PNGs if sharp is unavailable ----
const SIZES = [16, 32, 48, 128];
const ICONS_DIR = path.join(ROOT, 'icons');
if (!fs.existsSync(ICONS_DIR)) fs.mkdirSync(ICONS_DIR, { recursive: true });

function minimalPng(size, color) {
  // Minimal 1×1 PNG scaled up via metadata trick; browsers resize it.
  // We produce a valid single-pixel PNG and rely on the browser to scale.
  // For a production extension replace these with real artwork.
  const header = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const t = Buffer.from(type, 'ascii');
    const crc = crc32(Buffer.concat([t, data]));
    const c = Buffer.alloc(4); c.writeInt32BE(crc);
    return Buffer.concat([len, t, data, c]);
  }
  function crc32(buf) {
    let c = 0xFFFFFFFF;
    const table = crc32.t || (crc32.t = (() => {
      const t = [];
      for (let n = 0; n < 256; n++) {
        let v = n;
        for (let k = 0; k < 8; k++) v = (v & 1) ? 0xEDB88320 ^ (v >>> 1) : v >>> 1;
        t.push(v);
      }
      return t;
    })());
    for (const b of buf) c = table[(c ^ b) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) | 0;
  }
  const r = (color >> 16) & 0xFF, g = (color >> 8) & 0xFF, b = color & 0xFF;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  // Build pixel row: filter byte 0 + size pixels.
  const row = Buffer.alloc(1 + size * 3);
  for (let i = 0; i < size; i++) { row[1 + i * 3] = r; row[2 + i * 3] = g; row[3 + i * 3] = b; }
  const rawData = Buffer.alloc((1 + size * 3) * size);
  for (let y = 0; y < size; y++) row.copy(rawData, y * (1 + size * 3));
  const zlib = require('zlib');
  const idat = zlib.deflateRawSync(rawData);
  return Buffer.concat([header, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// Try to use sharp for real PNG rendering from SVG.
let sharpOk = false;
try {
  require.resolve('sharp');
  sharpOk = true;
} catch (_) { /* sharp not installed, use placeholders */ }

async function buildIcons() {
  if (sharpOk) {
    const sharp = require('sharp');
    const svgBuf = fs.readFileSync(path.join(ICONS_DIR, 'icon.svg'));
    for (const sz of SIZES) {
      const out = path.join(ICONS_DIR, `icon${sz}.png`);
      await sharp(svgBuf).resize(sz, sz).png().toFile(out);
      console.log(`  icon${sz}.png  (from SVG via sharp)`);
    }
  } else {
    console.log('  sharp not found — generating placeholder PNGs (replace with real icons for publication).');
    // Gradient simulation: solid #2f6df6
    for (const sz of SIZES) {
      const out = path.join(ICONS_DIR, `icon${sz}.png`);
      if (!fs.existsSync(out)) {
        fs.writeFileSync(out, minimalPng(sz, 0x2f6df6));
        console.log(`  icon${sz}.png  (placeholder)`);
      }
    }
  }
}

// ---- build ZIP ----
async function buildZip() {
  let archiver;
  try {
    archiver = require('archiver');
  } catch (_) {
    console.error('archiver not found. Run: npm install archiver');
    console.error('Alternatively, zip the contents of this folder manually.');
    return;
  }
  const outPath = path.join(DIST, 'makerworld-creator-toolkit-2.1.2.zip');
  const output = fs.createWriteStream(outPath);
  const archive = archiver('zip', { zlib: { level: 9 } });

  await new Promise((resolve, reject) => {
    output.on('close', resolve);
    archive.on('error', reject);
    archive.pipe(output);

    const include = [
      'manifest.json',
      'content/mwct.js',
      'shared/api.js',
      'popup/popup.html', 'popup/popup.css', 'popup/popup.js',
      'icons/icon16.png', 'icons/icon32.png', 'icons/icon48.png', 'icons/icon128.png'
    ];
    for (const f of include) {
      const full = path.join(ROOT, f);
      if (fs.existsSync(full)) {
        archive.file(full, { name: f });
      } else {
        console.warn(`  WARN: missing ${f}`);
      }
    }
    archive.finalize();
  });
  console.log(`\n✅  ZIP creato: ${outPath}  (${(fs.statSync(outPath).size / 1024).toFixed(1)} KB)`);
}

(async () => {
  console.log('MakerWorld Creator Toolkit 2.0 — Build\n');
  console.log('Icone…');
  await buildIcons();
  console.log('ZIP…');
  await buildZip();
})();
