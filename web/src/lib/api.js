// Thin client for the local JSON API. All data comes from this app's own server.

async function request(path, options) {
  const response = await fetch(`/api${path}`, options);
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.error ?? `Request failed (${response.status})`);
  }
  return response.status === 204 ? null : response.json();
}

const search = (params) => {
  const entries = Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== '');
  return entries.length ? `?${new URLSearchParams(entries)}` : '';
};

const json = (method, body) => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export const api = {
  overview: () => request('/overview'),
  facets: () => request('/facets'),
  pokemon: () => request('/pokemon'),
  artists: (q) => request(`/artists${search({ q })}`),
  cards: (params) => request(`/cards${search(params)}`),
  card: (id) => request(`/cards/${encodeURIComponent(id)}`),
  get: (path) => request(path),
  post: (path, body) => request(path, json('POST', body)),
  put: (path, body) => request(path, json('PUT', body)),
  delete: (path) => request(path, { method: 'DELETE' }),
};

/** URL of a file in the asset directory (paths in API responses are relative to it). */
export const media = (path) => (path ? `/media/${path.split('/').map(encodeURIComponent).join('/')}` : '');

export const CARD_BACK = media('backs/pokemon.jpg');

let overviewPromise;
/** The set list changes only when the library is re-indexed; share one request per page load. */
export const loadOverview = () => (overviewPromise ??= api.overview());
