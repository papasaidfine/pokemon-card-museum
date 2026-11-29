// Turns raw Malie foil textures into the foil + mask images the card CSS expects.
//
// Two flavors, matching the two upstream rendering engines:
//
// - "swsh" (pokemon-cards-css): raw PTCGO foils are 366x512 RGBA with the
//   pattern in a single color channel plus alpha. Upstream upscales them 2x,
//   then derives a bright grayscale "foil" and an alpha "mask". This is a port
//   of upstream's public/img_scrape.sh (ImageMagick) to sharp; Lanczos stands in
//   for Real-ESRGAN, which needs a GPU.
// - "sv" (pokemon-cards-151): TCGL foils/etches are used as luminance masks
//   essentially as-is, so they are only re-encoded to WebP.

import sharp from 'sharp';

const WEBP = { quality: 60, alphaQuality: 70, effort: 5 };

// ImageMagick `-brightness-contrast 63x73` expressed as out = in * SLOPE + OFFSET
// (see MagickCore BrightnessContrastImage).
const FOIL_SLOPE = Math.tan((Math.PI * (73 / 100 + 1)) / 4);
const FOIL_OFFSET = (63 / 100 + ((100 - 63) / 200) * (1 - FOIL_SLOPE)) * 255;
// ImageMagick `-channel A -evaluate multiply 8`
const MASK_ALPHA_GAIN = 8;

const clampByte = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/**
 * @param {Buffer} raw PNG as downloaded from Malie (PTCGO era)
 * @returns {Promise<{foil: Buffer, mask: Buffer}>} WebP buffers at 2x size
 */
export async function processSwshTexture(raw) {
  const meta = await sharp(raw).metadata();
  const width = meta.width * 2;
  const height = meta.height * 2;
  const { data } = await sharp(raw)
    .ensureAlpha()
    .resize(width, height, { kernel: 'lanczos3' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixels = width * height;
  const foil = Buffer.alloc(pixels);
  const mask = Buffer.alloc(pixels * 4, 255);
  for (let i = 0; i < pixels; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const a = data[i * 4 + 3];
    // `-modulate 100x0` keeps HSL lightness; `-alpha remove` flattens onto black.
    const lightness = (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
    foil[i] = clampByte(((lightness * a) / 255) * FOIL_SLOPE + FOIL_OFFSET);
    mask[i * 4 + 3] = clampByte(a * MASK_ALPHA_GAIN);
  }

  return {
    foil: await sharp(foil, { raw: { width, height, channels: 1 } }).webp(WEBP).toBuffer(),
    mask: await sharp(mask, { raw: { width, height, channels: 4 } }).webp(WEBP).toBuffer(),
  };
}

/**
 * @param {Buffer} raw PNG foil or etch as downloaded from Malie (TCGL era)
 * @returns {Promise<Buffer>} WebP buffer, same dimensions
 */
export async function processSvTexture(raw) {
  return sharp(raw).webp({ ...WEBP, quality: 80 }).toBuffer();
}

/**
 * @param {Buffer} front full-size card front
 * @param {number} width thumbnail width in px
 */
export async function makeThumbnail(front, width = 300) {
  return sharp(front).resize({ width }).webp({ quality: 78, effort: 5 }).toBuffer();
}
