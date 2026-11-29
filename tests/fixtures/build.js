// Builds a tiny, fully synthetic card library for tests: metadata in the three
// upstream formats, generated images, and the derived files + index produced by
// the real asset pipeline. Nothing is downloaded: every "remote" file is already
// on disk, so the fetcher skips it (which is also how resuming works).
//
//   node tests/fixtures/build.js <assets-dir>

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { CARD_BACK, cardDownloads, loadCatalog } from '../../tools/lib/catalog.js';
import { buildIndex } from '../../tools/lib/db.js';
import { fetchAssets } from '../../tools/lib/fetch.js';

// Unroutable on purpose: a test that tries to download fails loudly.
const NOWHERE = 'http://fixture.invalid';

const SPECIES = [
  ['Pikachu', 25, 'Lightning'], ['Charizard', 6, 'Fire'], ['Bulbasaur', 1, 'Grass'], ['Squirtle', 7, 'Water'],
  ['Mewtwo', 150, 'Psychic'], ['Eevee', 133, 'Colorless'], ['Gengar', 94, 'Psychic'], ['Snorlax', 143, 'Colorless'],
];

const SETS = [
  { id: 'fx1', name: 'Fixture Alpha', series: 'Sword & Shield', ptcgoCode: 'FXA', releaseDate: '2022/01/15', count: 20 },
  { id: 'fx2', name: 'Fixture Beta', series: 'Scarlet & Violet', ptcgoCode: 'FXB', releaseDate: '2023/06/01', count: 12 },
  { id: 'fx0', name: 'Fixture Classic', series: 'Base', ptcgoCode: 'FXC', releaseDate: '1999/01/09', count: 4 },
];

const SWSH_RARITIES = ['Common', 'Uncommon', 'Rare', 'Rare Holo', 'Rare Holo V', 'Rare Ultra'];
const SV_RARITIES = ['Common', 'Uncommon', 'Rare', 'Double Rare', 'Illustration Rare', 'Ultra Rare'];
const SV_DESIGNATIONS = { Rare: 'RARE', 'Double Rare': 'DOUBLE_RARE', 'Illustration Rare': 'ILLUSTRATION_RARE', 'Ultra Rare': 'ULTRA_RARE' };

function cardsOf(set) {
  return Array.from({ length: set.count }, (_, index) => {
    const [name, dex, type] = SPECIES[index % SPECIES.length];
    const rarities = set.series === 'Scarlet & Violet' ? SV_RARITIES : set.series === 'Base' ? ['Rare Holo', 'Common'] : SWSH_RARITIES;
    const rarity = rarities[index % rarities.length];
    // Upstream data has reprints that share a collector number and differ only in id
    // (e.g. cel25c-15_A1 .. 15_A4 are all number 15). The last Classic card mimics that.
    const reprint = set.id === 'fx0' && index === 3;
    const number = reprint ? '2' : String(index + 1);
    return {
      id: reprint ? 'fx0-2_A' : `${set.id}-${number}`,
      name: rarity === 'Rare Holo V' ? `${name} V` : rarity === 'Double Rare' ? `${name} ex` : name,
      supertype: 'Pokémon',
      subtypes: rarity === 'Rare Holo V' ? ['Basic', 'V'] : ['Basic'],
      hp: String(60 + index * 10),
      types: [type],
      number,
      artist: index % 2 ? 'Mitsuhiro Arita' : 'Ken Sugimori',
      rarity,
      flavorText: `Test specimen ${number}.`,
      nationalPokedexNumbers: [dex],
      images: { small: `${NOWHERE}/${set.id}/${index}.png`, large: `${NOWHERE}/${set.id}/${index}_hires.png` },
    };
  });
}

const hue = (text) => [...text].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 360, 7);

function frontImage(card, set) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="367" height="512">
    <rect width="100%" height="100%" rx="16" fill="hsl(${hue(card.id)} 55% 45%)"/>
    <rect x="28" y="60" width="311" height="200" fill="hsl(${hue(card.name)} 60% 70%)"/>
    <text x="28" y="42" font-family="sans-serif" font-size="26" fill="#fff">${card.name}</text>
    <text x="28" y="300" font-family="sans-serif" font-size="18" fill="#fff">${card.rarity}</text>
    <text x="28" y="480" font-family="monospace" font-size="16" fill="#fff">${set.id} ${card.number}/${set.count}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

// PTCGO-style foil: pattern in one channel, coverage in alpha.
function ptcgoFoil() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="366" height="512">
    <rect x="28" y="60" width="310" height="200" fill="#00ff00" fill-opacity="0.12"/>
    <path d="M28 60 L338 260 M28 160 L338 60" stroke="#00ff00" stroke-opacity="0.2" stroke-width="18"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

// TCGL-style foil: an opaque grayscale luminance map.
function tcglFoil(width = 367, height = 512) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="#222"/>
    <circle cx="${width / 2}" cy="${height / 3}" r="${width / 3}" fill="#ddd"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

const write = async (file, data) => {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
};

/**
 * @param {string} assetsDir empty directory to fill
 * @returns {Promise<{cards: number, sets: number}>}
 */
export async function buildFixture(assetsDir) {
  const metadata = path.join(assetsDir, 'metadata');
  const ptcgo = [];
  const tcgl = [];

  await write(path.join(metadata, 'ptcg/sets.json'), SETS.map((set) => ({
    id: set.id, name: set.name, series: set.series, ptcgoCode: set.ptcgoCode, releaseDate: set.releaseDate,
    printedTotal: set.count, total: set.count,
    images: { logo: `${NOWHERE}/${set.id}/logo.png`, symbol: `${NOWHERE}/${set.id}/symbol.png` },
  })));

  for (const set of SETS) {
    const cards = cardsOf(set);
    await write(path.join(metadata, `ptcg/cards/${set.id}.json`), cards);
    for (const card of cards) {
      // The first "Rare Holo" of the Sword & Shield set deliberately has no texture (simulated effect).
      if (set.series === 'Sword & Shield' && ['Rare Holo', 'Rare Holo V', 'Rare Ultra'].includes(card.rarity) && card.number !== '4') {
        ptcgo.push({
          _cropped_url: `${NOWHERE}/art/SWSH/FX1-${set.ptcgoCode}/${card.number}.png`,
          _foil_url: `${NOWHERE}/foils/${set.id}/${card.number}.png`,
          _foil_effect: card.rarity === 'Rare Holo' ? 'SwHolo' : 'SunPillar',
          _foil_mask: card.rarity === 'Rare Ultra' ? 'Etched' : 'Holo',
          card_name: card.name,
          card_number: card.number.padStart(3, '0'),
        });
      }
      if (set.series === 'Scarlet & Violet') {
        const padded = card.number.padStart(3, '0');
        const entry = (suffix, foil, extra = {}) => ({
          name: card.name,
          collector_number: { numerator: padded },
          rarity: { designation: SV_DESIGNATIONS[card.rarity] ?? card.rarity.toUpperCase() },
          foil,
          ext: { tcgl: { cardID: `fx2_${card.number}${suffix}` } },
          images: { tcgl: { png: { front: `${NOWHERE}/tcgl/${padded}.png`, ...extra } } },
        });
        const holo = SV_DESIGNATIONS[card.rarity];
        tcgl.push(entry('', holo ? { type: 'SV_HOLO', mask: card.rarity === 'Ultra Rare' ? 'ETCHED' : 'HOLO' } : null, holo ? {
          foil: `${NOWHERE}/tcgl/${padded}_std.foil.png`,
          ...(card.rarity === 'Ultra Rare' ? { etch: `${NOWHERE}/tcgl/${padded}_std.etch.png` } : {}),
        } : {}));
        if (!holo) tcgl.push(entry('_ph', { type: 'FLAT_SILVER', mask: 'REVERSE' }, { foil: `${NOWHERE}/tcgl/${padded}_ph.foil.png` }));
      }
    }
  }
  await write(path.join(metadata, 'malie-ptcgo/en_US/FX1.json'), ptcgo);
  await write(path.join(metadata, 'malie-tcgl/index.json'), { 'en-US': { fx2: { path: 'fx2.en-US.json', abbr: 'FXB', hash: 'fixture' } } });
  await write(path.join(metadata, 'malie-tcgl/en/fx2.json'), tcgl);

  // Put every "remote" file in place, as if it had already been downloaded.
  const catalog = await loadCatalog(assetsDir);
  await write(path.join(assetsDir, CARD_BACK.path), await sharp({ create: { width: 367, height: 512, channels: 3, background: '#1d3f8a' } }).jpeg().toBuffer());
  for (const set of catalog.sets) {
    for (const image of set.images) {
      await write(path.join(assetsDir, image.path), await sharp({ create: { width: 200, height: 80, channels: 4, background: '#e3c16f' } }).png().toBuffer());
    }
  }
  const setById = new Map(SETS.map((set) => [set.id, set]));
  for (const card of catalog.cards) {
    for (const file of cardDownloads(card)) {
      const data = file.kind === 'front'
        ? await frontImage(card, setById.get(card.setId))
        : file.kind === 'texture-etch' ? await tcglFoil(733, 1024)
        : card.variants[0].engine === 'swsh' ? await ptcgoFoil() : await tcglFoil();
      await write(path.join(assetsDir, file.path), data);
    }
  }

  // The real pipeline: nothing to download, everything to derive and index.
  const totals = await fetchAssets(assetsDir, catalog, { log: () => {} });
  if (totals.downloaded || totals.failed) {
    throw new Error(`Fixture build touched the network: ${JSON.stringify(totals)}`);
  }
  const indexed = await buildIndex(assetsDir, catalog);
  return { cards: indexed.cards, sets: indexed.sets };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const target = process.argv[2];
  if (!target) throw new Error('usage: node tests/fixtures/build.js <assets-dir>');
  console.log(await buildFixture(path.resolve(target)));
}
