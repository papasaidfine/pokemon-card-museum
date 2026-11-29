// Minimal hash router: `#/set/base1?card=base1-4`.
// The path picks the page; the query carries page state (filters, open card),
// so the browser back button closes the card viewer and restores filters.

function parse() {
  const [rawPath, rawQuery = ''] = location.hash.replace(/^#/, '').split('?');
  const segments = rawPath.split('/').filter(Boolean).map(decodeURIComponent);
  return { segments, query: Object.fromEntries(new URLSearchParams(rawQuery)) };
}

export const route = $state(parse());

window.addEventListener('hashchange', () => Object.assign(route, parse()));

/** Build a hash URL from path segments and query values (empty values are dropped). */
export function href(segments, query = {}) {
  const path = segments.map(encodeURIComponent).join('/');
  const params = new URLSearchParams(
    Object.entries(query).filter(([, value]) => value !== undefined && value !== null && value !== ''),
  );
  const search = params.toString();
  return `#/${path}${search ? `?${search}` : ''}`;
}

/** Same page, different query. `replace` avoids piling up history entries (e.g. while typing). */
export function setQuery(changes, { replace = false } = {}) {
  const target = href(route.segments, { ...route.query, ...changes });
  if (replace) {
    history.replaceState(history.state, '', target);
    Object.assign(route, parse());
  } else {
    location.hash = target;
  }
}

// How many card-viewer history entries this page load has pushed. Closing the
// viewer goes "back" over them so the list underneath keeps its scroll position;
// a viewer opened from a pasted link has nothing to go back to and is closed in place.
let viewerDepth = 0;

// Where on screen the card being opened was picked up from, so the viewer can lift it
// out of that spot instead of appearing from nowhere.
let origin = null;

/** @returns {DOMRect | null} the pick-up spot of the card just opened; it can be taken once */
export function takeCardOrigin() {
  const rect = origin;
  origin = null;
  return rect;
}

/**
 * @param {string} id
 * @param {Element} [from] the thumbnail the visitor clicked, if any
 */
export function openCard(id, from) {
  origin = from?.getBoundingClientRect() ?? null;
  if (route.query.card) {
    // Stepping between cards inside the viewer should not grow history.
    setQuery({ card: id, variant: undefined }, { replace: true });
  } else {
    viewerDepth++;
    setQuery({ card: id, variant: undefined });
  }
}

export function closeCard() {
  if (viewerDepth > 0) {
    viewerDepth--;
    history.back();
  } else {
    setQuery({ card: undefined, variant: undefined }, { replace: true });
  }
}

window.addEventListener('popstate', () => {
  if (!parse().query.card) viewerDepth = 0;
});
