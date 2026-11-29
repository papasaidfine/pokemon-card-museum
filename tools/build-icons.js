#!/usr/bin/env node
// Regenerates the raster icons in web/public from favicon.svg. Run it after editing the
// drawing; the results are committed.
//
//   favicon.ico            16, 32 and 48 px, for browsers that ignore SVG icons (Safari)
//   apple-touch-icon.png   180 px on the cloth color, for the iOS home screen
//
//   node tools/build-icons.js

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../web/public');
const DRAWN_AT = 64; // the SVG's viewBox size
const CLOTH = '#f3eee2';

const svg = await readFile(path.join(PUBLIC, 'favicon.svg'));
// Rasterize at the target size instead of scaling a 64 px bitmap.
const render = (size) => sharp(svg, { density: (72 * size) / DRAWN_AT }).resize(size, size).png().toBuffer();

/** An .ico file is a small directory followed by the images themselves, here stored as PNG. */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);
  let offset = header.length + 16 * images.length;
  const entries = images.map(({ size, data }) => {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size, 0);
    entry.writeUInt8(size, 1);
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...images.map((image) => image.data)]);
}

const sizes = [16, 32, 48];
await writeFile(
  path.join(PUBLIC, 'favicon.ico'),
  ico(await Promise.all(sizes.map(async (size) => ({ size, data: await render(size) })))),
);

const ball = await render(140);
await sharp({ create: { width: 180, height: 180, channels: 3, background: CLOTH } })
  .composite([{ input: ball, gravity: 'center' }])
  .png()
  .toFile(path.join(PUBLIC, 'apple-touch-icon.png'));

console.log('Wrote favicon.ico and apple-touch-icon.png.');
