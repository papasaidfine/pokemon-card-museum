// What the visitor chose on this device. Kept in the browser, not on the server:
// a phone and a desktop can look different.

const KEY = 'museum.settings';
const CHOICES = { language: ['en', 'zh'], theme: ['light', 'dark', 'system'] };

function load() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
  } catch {
    // storage unavailable or damaged: start from the defaults
  }
  // Before the whole interface could change language, the same choice was saved as `names`.
  saved.language ??= saved.names;
  const defaults = { language: navigator.language?.toLowerCase().startsWith('zh') ? 'zh' : 'en', theme: 'light' };
  return Object.fromEntries(
    Object.entries(CHOICES).map(([key, allowed]) => [key, allowed.includes(saved[key]) ? saved[key] : defaults[key]]),
  );
}

/** `language`: the interface and the names in it, 'en' or 'zh'. `theme`: 'light', 'dark' or 'system'. */
export const settings = $state(load());

const systemDark = matchMedia('(prefers-color-scheme: dark)');

// index.html applies the saved choices before first paint; this keeps them in step afterwards.
function apply() {
  const dark = settings.theme === 'dark' || (settings.theme === 'system' && systemDark.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.lang = settings.language === 'zh' ? 'zh-CN' : 'en';
  document.title = L('Card Museum', '卡牌博物馆');
}
systemDark.addEventListener('change', apply);
apply();

/** @param {'language' | 'theme'} key */
export function choose(key, value) {
  if (!CHOICES[key]?.includes(value)) return;
  settings[key] = value;
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // the choice still holds until the page is closed
  }
  apply();
}

/**
 * A piece of interface text in the language the visitor chose. Both wordings sit where
 * the text is used; called from markup or a `$derived`, it follows the setting.
 */
export function L(en, zh) {
  return settings.language === 'zh' ? zh : en;
}

/**
 * The name of a card, a species or a set in the language the visitor chose. Cards keep
 * everything but the Pokémon's name as printed; a thing with no Chinese name keeps its own.
 */
export const nameOf = (thing) => (settings.language === 'zh' && thing?.nameZh) || thing?.name;

/** The series (a wing of the museum) a set or a card belongs to. */
export const seriesOf = (thing) => (settings.language === 'zh' && thing?.seriesZh) || thing?.series;

/** The name of the set a card belongs to. */
export const setNameOf = (card) => (settings.language === 'zh' && card?.setNameZh) || card?.setName;

/** A count with its English noun: "1 card", "2,045 cards". */
export const some = (count, noun, plural = `${noun}s`) => `${(count ?? 0).toLocaleString('en-US')} ${count === 1 ? noun : plural}`;
