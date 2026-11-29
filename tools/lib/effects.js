// Decides how a card printing should be rendered: which upstream engine, which
// effect (the `data-rarity` value the engine's CSS keys on), and how faithful
// the result is.
//
// fidelity:
//   "authentic" - real card-specific texture, rendered by the engine written for that era
//   "adapted"   - real card-specific texture, rendered by an effect borrowed from another era
//   "simulated" - no texture exists for this card; a generic effect chosen from its rarity
//   null        - the card has no foil treatment at all

import { readFileSync } from 'node:fs';

const upstream = new URL('../../vendor/pokemon-cards-css/src/', import.meta.url);
const ALTERNATE_ARTS = new Set(JSON.parse(readFileSync(new URL('alternate-arts.json', upstream), 'utf8')));

const SWSH_SERIES = 'Sword & Shield';
export const SV_SERIES = new Set(['Scarlet & Violet', 'Mega Evolution']);

// Rarities the pokemon-cards-css stylesheets were written for.
const SWSH_NATIVE = new Set([
  'rare holo', 'rare holo cosmos', 'radiant rare', 'amazing rare', 'rare holo v',
  'rare holo vunion', 'rare holo vmax', 'rare holo vstar', 'rare ultra', 'rare rainbow',
  'rare rainbow alt', 'rare secret', 'rare shiny', 'rare shiny v', 'rare shiny vmax',
]);

const has = (list, value) => Array.isArray(list) && list.includes(value);

/** Pick an effect purely from what the PTCGO foil texture is. */
function swshEffectFromTexture(texture, rarity) {
  if (texture.mask === 'Reverse') return `${rarity || 'common'} reverse holo`;
  if (texture.effect === 'Cosmos') return 'rare holo cosmos';
  if (texture.effect === 'RadiantHolo') return 'radiant rare';
  if (texture.mask === 'Etched') {
    if (rarity === 'rare rainbow') return 'rare rainbow';
    if (rarity === 'rare secret' || texture.effect === 'SwSecret') return 'rare secret';
    return 'rare ultra';
  }
  if (texture.effect === 'SunPillar' || texture.effect === 'Rainbow') return 'rare holo v';
  return 'rare holo';
}

/** Pick a generic effect for a card that has no texture, from its rarity alone. */
function swshEffectSimulated(rarity) {
  if (!rarity) return null;
  if (/^(rare ultra|rare rainbow|rare secret|rare shiny gx|legend)$/.test(rarity)) return 'rare holo v';
  if (/holo|shining|prime|break|ace|prism|amazing|radiant|shiny/.test(rarity)) return 'rare holo';
  return null;
}

/**
 * Sword & Shield engine (pokemon-cards-css). Port of upstream CardProxy.svelte,
 * generalized to use the real Malie texture type instead of hand-kept lists.
 *
 * @param {{id: string, series: string, number: string, rarity?: string, subtypes?: string[]}} card
 * @param {{effect: string, mask: string} | null} texture PTCGO foil descriptor
 * @returns {{effect: string | null, fidelity: string | null}}
 */
export function swshEffect(card, texture) {
  const number = card.number.toLowerCase();
  let rarity = (card.rarity ?? '').toLowerCase();

  if (!texture) {
    const effect = swshEffectSimulated(rarity);
    return { effect, fidelity: effect ? 'simulated' : null };
  }
  if (card.series !== SWSH_SERIES) {
    return { effect: swshEffectFromTexture(texture, rarity), fidelity: 'adapted' };
  }

  const isShiny = number.startsWith('sv');
  const isGallery = /^[tg]g/.test(number);
  const isAlternate = ALTERNATE_ARTS.has(card.id) && !isShiny && !isGallery;

  if (texture.mask === 'Reverse') {
    return { effect: `${rarity} reverse holo`, fidelity: 'authentic' };
  }
  if (isGallery) {
    rarity = rarity.replace(/^trainer gallery\s*/, '');
    if (rarity.includes('rare holo v') && has(card.subtypes, 'VMAX')) rarity = 'rare holo vmax';
    if (rarity.includes('rare holo v') && has(card.subtypes, 'VSTAR')) rarity = 'rare holo vstar';
  }
  if (rarity === 'promo') {
    if (has(card.subtypes, 'V')) rarity = 'rare holo v';
    else if (has(card.subtypes, 'V-UNION')) rarity = 'rare holo vunion';
    else if (has(card.subtypes, 'VMAX')) rarity = 'rare holo vmax';
    else if (has(card.subtypes, 'VSTAR')) rarity = 'rare holo vstar';
    else if (has(card.subtypes, 'Radiant')) rarity = 'radiant rare';
    if (texture.effect === 'SwHolo') rarity = 'rare holo';
  }
  if (isShiny) {
    if (has(card.subtypes, 'VMAX')) rarity = 'rare shiny vmax';
    else if (has(card.subtypes, 'V')) rarity = 'rare shiny v';
    else rarity = 'rare shiny';
  }
  if (isAlternate && has(card.subtypes, 'VMAX')) rarity = 'rare rainbow alt';
  if (texture.effect === 'Cosmos' && (rarity === 'rare holo' || rarity === 'promo')) {
    rarity = 'rare holo cosmos';
  }

  if (SWSH_NATIVE.has(rarity)) return { effect: rarity, fidelity: 'authentic' };
  return { effect: swshEffectFromTexture(texture, rarity), fidelity: 'adapted' };
}

// Malie TCGL rarity designations the pokemon-cards-151 stylesheets were written for.
const SV_NATIVE = {
  RARE: 'rare holo',
  DOUBLE_RARE: 'double rare',
  ULTRA_RARE: 'ultra rare',
  ILLUSTRATION_RARE: 'illustration rare',
  SPECIAL_ILLUSTRATION_RARE: 'special illustration rare',
  HYPER_RARE: 'hyper rare',
};
// Effects whose shine is driven by the etch texture rather than the foil texture.
export const SV_ETCH_EFFECTS = new Set(['ultra rare', 'special illustration rare', 'hyper rare']);

const SV_SIMULATED = {
  'rare holo': 'rare holo',
  'double rare': 'double rare',
  'ultra rare': 'ultra rare',
  'illustration rare': 'illustration rare',
  'special illustration rare': 'special illustration rare',
  'hyper rare': 'hyper rare',
  'mega hyper rare': 'hyper rare',
  'shiny rare': 'illustration rare',
  'shiny ultra rare': 'ultra rare',
  'ace spec rare': 'ultra rare',
};

/**
 * Scarlet & Violet engine (pokemon-cards-151).
 *
 * @param {{rarity?: string}} card
 * @param {'std' | 'reverse' | 'pokeball' | 'masterball'} variant
 * @param {{type: string, mask: string, designation?: string} | null} texture TCGL foil descriptor
 * @returns {{effect: string | null, fidelity: string | null}}
 */
export function svEffect(card, variant, texture) {
  const rarity = (card.rarity ?? '').toLowerCase();
  if (!texture) {
    const effect = variant === 'std' ? (SV_SIMULATED[rarity] ?? null) : null;
    return { effect, fidelity: effect ? 'simulated' : null };
  }
  if (variant === 'pokeball') return { effect: 'pokeball holo', fidelity: 'authentic' };
  if (variant === 'masterball') return { effect: 'masterball holo', fidelity: 'authentic' };
  if (variant === 'reverse' || texture.mask === 'REVERSE') {
    return { effect: `${rarity || 'common'} reverse holo`, fidelity: 'authentic' };
  }

  const native = SV_NATIVE[texture.designation];
  if (native) return { effect: native, fidelity: 'authentic' };

  if (texture.designation === 'MEGA_HYPER_RARE') return { effect: 'hyper rare', fidelity: 'adapted' };
  if (texture.mask === 'ETCHED' || texture.mask === 'COLD_FOIL_ETCHED') {
    return { effect: 'ultra rare', fidelity: 'adapted' };
  }
  if (texture.type === 'SUN_PILLAR') return { effect: 'double rare', fidelity: 'adapted' };
  return { effect: 'rare holo', fidelity: 'adapted' };
}
