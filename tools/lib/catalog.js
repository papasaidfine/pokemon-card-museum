// Assembles the unified card list from the local metadata mirror:
// pokemon-tcg-data is the canonical list of cards, followed by the project's supplement for
// the sets it lacks; Malie exports are joined on (PTCGO set code, collector number) to attach
// card-specific foil textures.

import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { SV_ETCH_EFFECTS, SV_SERIES, svEffect, swshEffect } from './effects.js';
import { readJson, TCGL_LANGS } from './metadata.js';

export const CARD_BACK = {
  url: 'https://tcg.pokemon.com/assets/img/global/tcg-card-back-2x.jpg',
  path: 'backs/pokemon.jpg',
};

// Card scans moved from images.pokemontcg.io to images.scrydex.com, and the metadata still
// points at the old host for most cards. A few sets (mcd14, mcd15, mcd17, mcd18) were never
// on the old host and exist only on the new one, as smaller scans.
const FRONT_FALLBACK = 'https://images.scrydex.com/pokemon';

// What the image hosts send for a picture they do not have. The old host sends the blank
// placeholder card with status 404, the new one sends it, and its placeholders for a set's
// logo and symbol, with status 200, so they are recognized by their SHA-256.
export const STAND_IN_IMAGES = new Set([
  'fd7c3800f9b8ebadf4b31a735f569a180e66201741b00fafa17879967884ad2c', // card
  '97bd74b939562df8df81ca5adb37db55632fea64eca631208e02152344c6ee3b', // set logo
  'd876c485d7f17fd72f7009b756c5411449f9274c4fc4fd0e07e126c22d4f8142', // set symbol
]);

/** Second address to try for a card image that is gone from `url`; null when there is none. */
export function frontFallback(cardId, url) {
  const fallback = `${FRONT_FALLBACK}/${encodeURIComponent(cardId)}/large`;
  return url && url !== fallback ? fallback : null;
}

/** "001" -> "1", "TG01" -> "TG1", "SWSH020" -> "SWSH20"; anything else upper-cased as is. */
export function normalizeNumber(number) {
  const text = String(number).trim().toUpperCase();
  const match = text.match(/^([A-Z]*)0*(\d+)([A-Z]\w*)?$/);
  return match ? `${match[1]}${match[2]}${match[3] ?? ''}` : text;
}

// Malie writes energy types as symbols: "Basic {G} Energy".
const ENERGY_SYMBOLS = {
  G: 'grass', R: 'fire', W: 'water', L: 'lightning', P: 'psychic', F: 'fighting',
  D: 'darkness', M: 'metal', Y: 'fairy', N: 'dragon', C: 'colorless',
};

/** Loose name comparison key: case, accents, punctuation, spacing and bracketed notes ignored. */
export function normalizeName(name) {
  return String(name ?? '')
    .replace(/\{([A-Z])\}/g, (symbol, letter) => ENERGY_SYMBOLS[letter] ?? symbol)
    .replace(/\{[^}]*\}|\([^)]*\)/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Sources disagree on suffixes ("Ho-Oh LEGEND (#111)", "Unit Energy {G}{R}{W}"), so
 * two names match when one normalized name is a prefix of the other.
 */
export function namesMatch(a, b) {
  const left = normalizeName(a);
  const right = normalizeName(b);
  return Boolean(left && right) && (left.startsWith(right) || right.startsWith(left));
}

/** Card id suffixes are almost always filename-safe; escape the rare ones ("?", "!"). */
export function fileNumber(number) {
  return String(number).replace(/[^A-Za-z0-9_-]/g, (char) => `~${char.charCodeAt(0).toString(16)}`);
}

const TCGL_VARIANTS = { ph: 'reverse', sph: 'pokeball', mph: 'masterball' };

async function loadTcglIndex(dir, lang) {
  const index = (await readJson(path.join(dir, 'index.json'), {}))[TCGL_LANGS[lang]] ?? {};
  const byKey = new Map(); // "ABBR|number" -> { name, std, reverse, pokeball, masterball }
  for (const [key, info] of Object.entries(index)) {
    if (!info.abbr) continue;
    const entries = await readJson(path.join(dir, lang, `${key}.json`), []);
    for (const entry of entries) {
      const number = entry.collector_number?.numerator;
      if (!number) continue;
      const suffix = entry.ext?.tcgl?.cardID?.match(/_(ph|sph|mph)$/)?.[1];
      const variant = TCGL_VARIANTS[suffix] ?? 'std';
      const slot = `${info.abbr}|${normalizeNumber(number)}`;
      const record = byKey.get(slot) ?? { name: entry.name };
      // First entry wins; alternate printings that reuse a number are not distinguishable here.
      record[variant] ??= entry;
      byKey.set(slot, record);
    }
  }
  return byKey;
}

async function loadPtcgoIndex(dir) {
  const byKey = new Map(); // "CODE|number" -> { name, effect, mask, foilUrl }
  let files = [];
  try {
    files = (await readdir(path.join(dir, 'en_US'))).filter((name) => name.endsWith('.json'));
  } catch {
    return byKey;
  }
  for (const file of files) {
    for (const entry of await readJson(path.join(dir, 'en_US', file), [])) {
      if (!entry._cropped_url || !entry._foil_url || !entry._foil_effect || entry._foil_effect === 'None') continue;
      // ".../SWSH/SWSH9-BRS/en_US-SWSH9-013-shaymin_v.png" -> "BRS"; "Promo_SWSH-PR_SW" -> "PR-SW"
      const folder = entry._cropped_url.split('/').at(-2);
      const code = folder.slice(folder.indexOf('-') + 1).replaceAll('_', '-');
      const slot = `${code}|${normalizeNumber(entry.card_number)}`;
      if (!byKey.has(slot)) {
        byKey.set(slot, {
          name: entry.card_name,
          effect: entry._foil_effect,
          mask: entry._foil_mask,
          foilUrl: entry._foil_url,
        });
      }
    }
  }
  return byKey;
}

function buildVariants(card, set, base, tcgl, ptcgo) {
  const variants = [];
  const add = (key, engine, { effect, fidelity }, textures = {}, useEtch = false) => {
    const hasTexture = Boolean(textures.foil);
    variants.push({
      key,
      engine,
      effect,
      fidelity,
      // raw downloads, kept untouched so they can be reprocessed later
      textures: Object.fromEntries(
        Object.entries(textures)
          .filter(([, url]) => url)
          .map(([kind, url]) => [kind, { url, path: `textures/${base}.${key}.${kind}.png` }]),
      ),
      useEtch: useEtch && Boolean(textures.etch),
      foil: hasTexture ? `foils/${base}.${key}.webp` : null,
      mask: hasTexture ? `masks/${base}.${key}.webp` : null,
    });
  };

  if (tcgl) {
    for (const key of ['std', 'reverse', 'pokeball', 'masterball']) {
      const entry = tcgl[key];
      if (!entry) continue;
      const images = entry.images?.tcgl?.png ?? {};
      const texture = entry.foil && images.foil
        ? { type: entry.foil.type, mask: entry.foil.mask, designation: entry.rarity?.designation }
        : null;
      if (key !== 'std' && !texture) continue;
      const result = svEffect(card, key, texture);
      add(key, 'sv', result, texture ? { foil: images.foil, etch: images.etch } : {}, SV_ETCH_EFFECTS.has(result.effect));
    }
    if (!variants.some((variant) => variant.key === 'std')) add('std', 'sv', svEffect(card, 'std', null));
  } else if (ptcgo) {
    add('std', 'swsh', swshEffect(card, ptcgo), { foil: ptcgo.foilUrl });
  } else if (SV_SERIES.has(set.series)) {
    add('std', 'sv', svEffect(card, 'std', null));
  } else {
    add('std', 'swsh', swshEffect(card, null));
  }
  return variants;
}

/**
 * @param {string} assetsDir
 * @param {{lang?: string}} [options]
 * @returns {Promise<{sets: object[], cards: object[], report: object}>}
 */
export async function loadCatalog(assetsDir, { lang = 'en' } = {}) {
  const metadata = path.join(assetsDir, 'metadata');
  const ptcgSets = await readJson(path.join(metadata, 'ptcg/sets.json'), null);
  if (!ptcgSets) throw new Error(`No metadata in ${metadata}. Run "assets sync" first.`);

  const tcglIndex = await loadTcglIndex(path.join(metadata, 'malie-tcgl'), lang);
  const ptcgoIndex = await loadPtcgoIndex(path.join(metadata, 'malie-ptcgo'));

  const sets = [];
  const cards = [];
  const nameMismatches = [];
  const used = new Set();
  const basesInUse = new Map(); // asset path stem -> card id, to guarantee one file per card

  // A supplement set steps aside as soon as upstream carries a set with its id.
  const upstreamIds = new Set(ptcgSets.map((raw) => raw.id));
  const sources = [
    ...ptcgSets.map((raw) => ({ raw, cards: `ptcg/cards/${raw.id}.json` })),
    ...(await readJson(path.join(metadata, 'supplement/sets.json'), []))
      .filter((raw) => !upstreamIds.has(raw.id))
      .map((raw) => ({ raw, cards: `supplement/cards/${raw.id}.json` })),
  ];

  for (const { raw, cards: cardsFile } of sources) {
    const set = {
      id: raw.id,
      lang,
      name: raw.name,
      series: raw.series,
      releaseDate: raw.releaseDate?.replaceAll('/', '-') ?? null,
      printedTotal: raw.printedTotal ?? null,
      total: raw.total ?? null,
      ptcgoCode: raw.ptcgoCode ?? null,
      images: ['logo', 'symbol']
        .filter((kind) => raw.images?.[kind])
        .map((kind) => ({ kind, url: raw.images[kind], path: `sets/${raw.id}/${kind}.png` })),
      cardCount: 0,
      textured: 0,
    };
    const rawCards = await readJson(path.join(metadata, cardsFile), []);

    rawCards.forEach((rawCard, order) => {
      // Files are named after the card id, not the collector number: several reprints can
      // share one number (cel25c-15_A1 .. 15_A4 are all "15"), but ids are unique.
      const idSuffix = rawCard.id.startsWith(`${set.id}-`) ? rawCard.id.slice(set.id.length + 1) : rawCard.id;
      const base = `${lang}/${set.id}/${fileNumber(idSuffix)}`;
      if (basesInUse.has(base)) {
        // Two cards writing to one file would silently show the wrong image for one of them.
        throw new Error(`Cards ${basesInUse.get(base)} and ${rawCard.id} would share the asset path ${base}`);
      }
      basesInUse.set(base, rawCard.id);
      const card = {
        id: rawCard.id,
        setId: set.id,
        lang,
        name: rawCard.name,
        number: rawCard.number,
        order,
        supertype: rawCard.supertype ?? null,
        subtypes: rawCard.subtypes ?? [],
        types: rawCard.types ?? [],
        rarity: rawCard.rarity ?? null,
        artist: rawCard.artist ?? null,
        hp: rawCard.hp ?? null,
        flavorText: rawCard.flavorText ?? null,
        dex: rawCard.nationalPokedexNumbers ?? [],
        series: set.series,
        front: {
          url: rawCard.images?.large ?? null,
          fallbackUrl: frontFallback(rawCard.id, rawCard.images?.large),
          path: `fronts/${base}.png`,
        },
        thumb: `thumbnails/${base}.webp`,
      };

      const slot = set.ptcgoCode ? `${set.ptcgoCode}|${normalizeNumber(card.number)}` : null;
      let tcgl = slot ? tcglIndex.get(slot) : undefined;
      let ptcgo = !tcgl && slot ? ptcgoIndex.get(slot) : undefined;
      const match = tcgl ?? ptcgo;
      // Guard against cross-matching sets that share a code: the names must agree.
      if (match && !namesMatch(match.name, card.name)) {
        nameMismatches.push({ id: card.id, name: card.name, malie: match.name });
        tcgl = undefined;
        ptcgo = undefined;
      } else if (match) {
        used.add(slot);
      }

      card.variants = buildVariants(card, set, base, tcgl, ptcgo);
      if (card.variants.some((variant) => variant.foil)) set.textured++;
      set.cardCount++;
      cards.push(card);
    });
    sets.push(set);
  }

  const unusedTextures = [...tcglIndex.keys(), ...ptcgoIndex.keys()].filter((slot) => !used.has(slot));
  return { sets, cards, report: { nameMismatches, unusedTextures } };
}

/** Every remote file a card needs, as { kind, url, path }. */
export function cardDownloads(card) {
  const files = [];
  if (card.front.url) files.push({ kind: 'front', ...card.front });
  for (const variant of card.variants) {
    for (const [kind, texture] of Object.entries(variant.textures)) {
      files.push({ kind: `texture-${kind}`, ...texture });
    }
  }
  return files;
}

/** Narrow a catalog to the sets a command line selected. */
export function selectSets(catalog, { set, series, all } = {}) {
  let chosen;
  if (all) {
    chosen = catalog.sets;
  } else if (set) {
    const ids = new Set(String(set).split(',').map((id) => id.trim()).filter(Boolean));
    chosen = catalog.sets.filter((candidate) => ids.delete(candidate.id));
    if (ids.size) throw new Error(`Unknown set id(s): ${[...ids].join(', ')}. Run "assets sets" to list them.`);
  } else if (series) {
    const wanted = String(series).toLowerCase();
    chosen = catalog.sets.filter((candidate) => candidate.series.toLowerCase() === wanted);
    if (!chosen.length) throw new Error(`No sets in series "${series}". Run "assets sets" to list them.`);
  } else {
    throw new Error('Choose what to work on: --set <id,id>, --series "<name>" or --all');
  }
  const ids = new Set(chosen.map((candidate) => candidate.id));
  return { sets: chosen, cards: catalog.cards.filter((card) => ids.has(card.setId)) };
}
