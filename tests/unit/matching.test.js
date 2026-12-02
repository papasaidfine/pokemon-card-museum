import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ftsQuery } from '../../server/catalog.js';
import { chineseCardName, chineseSetNames, splitQuery } from '../../server/names.js';
import { fileNumber, namesMatch, normalizeNumber } from '../../tools/lib/catalog.js';
import { svEffect, swshEffect } from '../../tools/lib/effects.js';

test('collector numbers are compared without zero padding', () => {
  assert.equal(normalizeNumber('001'), '1');
  assert.equal(normalizeNumber('TG01'), 'TG1');
  assert.equal(normalizeNumber('SWSH020'), 'SWSH20');
  assert.equal(normalizeNumber('sv120'), 'SV120');
  assert.equal(normalizeNumber('15A1'), '15A1');
  assert.equal(normalizeNumber('One'), 'ONE');
});

test('card names match across sources despite notation differences', () => {
  assert.ok(namesMatch('Ho-Oh LEGEND', 'Ho-Oh LEGEND (#111)'));
  assert.ok(namesMatch('Basic Grass Energy', 'Basic {G} Energy'));
  assert.ok(namesMatch('Flabébé', 'Flabebe'));
  assert.ok(namesMatch("Professor's Research (Professor Magnolia)", "Professor's Research"));
});

test('different cards that share a set code and number are not matched', () => {
  // Celebrations Classic Collection reuses the main set's code and numbers.
  assert.ok(!namesMatch('Blastoise', 'Reshiram'));
  assert.ok(!namesMatch('', 'Pikachu'));
});

test('card ids become safe, distinct file names', () => {
  assert.equal(fileNumber('TG01'), 'TG01');
  assert.equal(fileNumber('15_A1'), '15_A1');
  assert.equal(fileNumber('?'), '~3f');
  assert.equal(fileNumber('!'), '~21');
  assert.notEqual(fileNumber('?'), fileNumber('!'));
});

test('Sword & Shield cards with a real texture use the native effect', () => {
  const card = { id: 'swsh9-13', series: 'Sword & Shield', number: '13', rarity: 'Rare Holo V', subtypes: ['Basic', 'V'] };
  assert.deepEqual(swshEffect(card, { effect: 'SunPillar', mask: 'Holo' }), { effect: 'rare holo v', fidelity: 'authentic' });
});

test('a cosmos texture turns a holo rare into the cosmos effect', () => {
  const card = { id: 'swsh1-1', series: 'Sword & Shield', number: '1', rarity: 'Rare Holo', subtypes: [] };
  assert.equal(swshEffect(card, { effect: 'Cosmos', mask: 'Holo' }).effect, 'rare holo cosmos');
});

test('shiny vault and trainer gallery numbers pick their own effects', () => {
  const shiny = { id: 'swsh45sv-SV107', series: 'Sword & Shield', number: 'SV107', rarity: 'Rare Shiny', subtypes: ['VMAX'] };
  assert.equal(swshEffect(shiny, { effect: 'SwSecret', mask: 'Etched' }).effect, 'rare shiny vmax');
  const gallery = { id: 'swsh9tg-TG05', series: 'Sword & Shield', number: 'TG05', rarity: 'Trainer Gallery Rare Holo', subtypes: [] };
  assert.equal(swshEffect(gallery, { effect: 'Rainbow', mask: 'Holo' }).effect, 'rare holo');
});

test('older cards with a real texture are marked as adapted', () => {
  const card = { id: 'xy1-1', series: 'XY', number: '1', rarity: 'Rare Holo EX', subtypes: ['EX'] };
  assert.deepEqual(swshEffect(card, { effect: 'Rainbow', mask: 'Holo' }), { effect: 'rare holo v', fidelity: 'adapted' });
});

test('cards without any texture get a simulated effect only when they are foil cards', () => {
  const holo = { id: 'base1-4', series: 'Base', number: '4', rarity: 'Rare Holo', subtypes: [] };
  assert.deepEqual(swshEffect(holo, null), { effect: 'rare holo', fidelity: 'simulated' });
  const common = { id: 'base1-58', series: 'Base', number: '58', rarity: 'Common', subtypes: [] };
  assert.deepEqual(swshEffect(common, null), { effect: null, fidelity: null });
});

test('Scarlet & Violet printings map to the 151 engine effects', () => {
  const card = { rarity: 'Common' };
  assert.deepEqual(svEffect(card, 'std', null), { effect: null, fidelity: null });
  assert.deepEqual(svEffect(card, 'reverse', { type: 'FLAT_SILVER', mask: 'REVERSE' }), { effect: 'common reverse holo', fidelity: 'authentic' });
  assert.equal(svEffect(card, 'pokeball', { type: 'X', mask: 'HOLO' }).effect, 'pokeball holo');
  assert.deepEqual(
    svEffect({ rarity: 'Special Illustration Rare' }, 'std', { type: 'SV_ULTRA', mask: 'ETCHED', designation: 'SPECIAL_ILLUSTRATION_RARE' }),
    { effect: 'special illustration rare', fidelity: 'authentic' },
  );
  assert.equal(svEffect({ rarity: 'ACE SPEC Rare' }, 'std', { type: 'ACE_FOIL', mask: 'ETCHED', designation: 'ACE_SPEC_RARE' }).fidelity, 'adapted');
});

test('search text becomes a safe prefix query', () => {
  assert.equal(ftsQuery('char'), '"char"*');
  assert.equal(ftsQuery('  dark   charizard '), '"dark"* "charizard"*');
  assert.equal(ftsQuery('4/102'), '"4"* "102"*');
  assert.equal(ftsQuery('"); DROP TABLE cards; --'), '"DROP"* "TABLE"* "cards"*');
  assert.equal(ftsQuery(''), '');
});

test('Chinese words in a search name Pokémon; the rest is left for the text search', () => {
  assert.deepEqual(splitQuery('快龙ex 149'), { text: 'ex 149', species: [[149]] });
  assert.deepEqual(splitQuery('喷火 dark').species, [[6, 323]]); // 喷火龙, 喷火驼
  assert.deepEqual(splitQuery('不存在的 x'), { text: '不存在的 x', species: [] });
  assert.deepEqual(splitQuery(undefined), { text: '', species: [] });
});

test('a card name is shown with its Pokémon in Chinese and everything else as printed', () => {
  assert.equal(chineseCardName('Dragonite ex', [149]), '快龙 ex');
  assert.equal(chineseCardName('Dark Dragonite', [149]), 'Dark 快龙');
  assert.equal(chineseCardName('Mewtwo & Mew-GX', [150, 151]), '超梦 & 梦幻-GX');
  assert.equal(chineseCardName('Nidoran ♀', [29]), '尼多兰');
  assert.equal(chineseCardName("Farfetch'd", [83]), '大葱鸭');
  assert.equal(chineseCardName('Alolan Raichu', [26]), '阿罗拉 雷丘');
  assert.equal(chineseCardName('Professor Oak', []), null);
});

test('sets and series have Chinese names; a set the table does not know keeps its printed name', () => {
  assert.deepEqual(chineseSetNames('base2', 'Base'), { nameZh: '森林', seriesZh: '最初系列' });
  assert.deepEqual(chineseSetNames('swsh9tg', 'Sword & Shield'), { nameZh: '璀璨之星 训练家画廊', seriesZh: '剑&盾' });
  assert.deepEqual(chineseSetNames('a-set-from-next-year', 'A Future Series'), { nameZh: null, seriesZh: null });
});
