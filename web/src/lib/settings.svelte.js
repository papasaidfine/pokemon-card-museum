// What the visitor chose on this device. Kept in the browser, not on the server:
// a phone and a desktop can look different.

const KEY = 'museum.settings';
const CHOICES = { names: ['en', 'zh'], theme: ['light', 'dark', 'system'] };

function load() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
  } catch {
    // storage unavailable or damaged: start from the defaults
  }
  return Object.fromEntries(
    Object.entries(CHOICES).map(([key, allowed]) => [key, allowed.includes(saved[key]) ? saved[key] : allowed[0]]),
  );
}

/** `names`: Pokémon names as printed ('en') or in Chinese ('zh'). `theme`: 'light', 'dark' or 'system'. */
export const settings = $state(load());

const systemDark = matchMedia('(prefers-color-scheme: dark)');

// index.html applies the saved theme before first paint; this keeps it in step afterwards.
function applyTheme() {
  const dark = settings.theme === 'dark' || (settings.theme === 'system' && systemDark.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
systemDark.addEventListener('change', applyTheme);
applyTheme();

/** @param {'names' | 'theme'} key */
export function choose(key, value) {
  if (!CHOICES[key]?.includes(value)) return;
  settings[key] = value;
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // the choice still holds until the page is closed
  }
  applyTheme();
}

/** The name of a card or a species in the language the visitor chose. */
export const nameOf = (thing) => (settings.names === 'zh' && thing?.nameZh) || thing?.name;
