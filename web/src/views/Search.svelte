<!-- Search and filter the whole library. Filters live in the URL, so results can be bookmarked. -->
<script>
  import { untrack } from 'svelte';
  import CardGrid from '../components/CardGrid.svelte';
  import { api, loadOverview } from '../lib/api.js';
  import { route, setQuery } from '../lib/router.svelte.js';
  import { L, nameOf, seriesOf, some } from '../lib/settings.svelte.js';

  const FILTERS = ['q', 'series', 'set', 'rarity', 'year', 'supertype', 'artist', 'texture', 'sort'];

  let facets = $state({ rarities: [], years: [], supertypes: [] });
  let sets = $state.raw([]);
  let total = $state(null);
  let text = $state(route.query.q ?? '');
  let artist = $state(route.query.artist ?? '');

  api.facets().then((result) => (facets = result));
  loadOverview().then((overview) => (sets = overview.sets));

  // One entry per series, in the order the sets were released.
  const series = $derived([...new Map(sets.map((set) => [set.series, set])).values()]);
  const setsInSeries = $derived(route.query.series ? sets.filter((set) => set.series === route.query.series) : sets);
  const query = $derived(Object.fromEntries(FILTERS.filter((key) => route.query[key]).map((key) => [key, route.query[key]])));
  const active = $derived(Object.keys(query).filter((key) => key !== 'sort').length);
  // Conditions set in the filter panel (the search text and the order sit outside it).
  const narrowed = $derived(Object.keys(query).filter((key) => key !== 'sort' && key !== 'q').length);
  let filtersOpen = $state(false);

  // Typing updates the URL after a short pause, without filling the history.
  let timer;
  function debounce(changes) {
    clearTimeout(timer);
    timer = setTimeout(() => setQuery(changes, { replace: true }), 220);
  }

  const choose = (key) => (event) => {
    const changes = { [key]: event.currentTarget.value };
    if (key === 'series') changes.set = undefined;
    setQuery(changes, { replace: true });
  };

  function clear() {
    text = '';
    artist = '';
    setQuery(Object.fromEntries(FILTERS.map((key) => [key, undefined])), { replace: true });
  }

  // Following a link into this page (e.g. an artist's name) should fill the boxes too.
  // Only the URL changing triggers this; typing must never be overwritten.
  $effect(() => {
    const q = route.query.q ?? '';
    const by = route.query.artist ?? '';
    untrack(() => {
      if (q !== text.trim()) text = q;
      if (by !== artist.trim()) artist = by;
    });
  });

  // A link that arrives with conditions (an artist, a rarity) shows what it is filtering by.
  $effect(() => {
    if (narrowed) filtersOpen = true;
  });
</script>

<div class="page">
  <header class="page-head">
    <div class="bar">
      <label class="query">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M11 4a7 7 0 105 12l4 4M11 4a7 7 0 017 7" /></svg>
        <input
          type="search"
          placeholder={L('Card name, Pokémon (English or Chinese), number, artist…', '卡名、宝可梦（中文或英文）、编号、画师…')}
          bind:value={text}
          oninput={() => debounce({ q: text.trim() })}
          aria-label={L('Search cards', '搜索卡牌')}
          autocomplete="off"
          spellcheck="false"
        />
      </label>
      <button class="btn" onclick={() => (filtersOpen = !filtersOpen)} aria-expanded={filtersOpen} aria-controls="search-filters">
        {L('Filters', '筛选')}{#if narrowed}<span class="badge">{narrowed}</span>{/if}
      </button>
      <select class="field" value={route.query.sort ?? ''} onchange={choose('sort')} aria-label={L('Order', '排序')}>
        <option value="">{L('Oldest first', '最早发行在前')}</option>
        <option value="newest">{L('Newest first', '最新发行在前')}</option>
        <option value="name">{L('By name', '按名称')}</option>
      </select>
    </div>

    {#if filtersOpen}
      <div class="filters" id="search-filters">
        <select class="field" value={route.query.series ?? ''} onchange={choose('series')} aria-label={L('Series', '展区')}>
          <option value="">{L('All series', '全部展区')}</option>
          {#each series as entry (entry.series)}<option value={entry.series}>{seriesOf(entry)}</option>{/each}
        </select>
        <select class="field" value={route.query.set ?? ''} onchange={choose('set')} aria-label={L('Set', '系列')}>
          <option value="">{L('All sets', '全部系列')}</option>
          {#each setsInSeries as set (set.id)}<option value={set.id}>{nameOf(set)}</option>{/each}
        </select>
        <select class="field" value={route.query.year ?? ''} onchange={choose('year')} aria-label={L('Year of release', '发行年份')}>
          <option value="">{L('All years', '全部年份')}</option>
          {#each facets.years as year (year.value)}<option value={year.value}>{year.value} ({year.count})</option>{/each}
        </select>
        <select class="field" value={route.query.rarity ?? ''} onchange={choose('rarity')} aria-label={L('Rarity', '稀有度')}>
          <option value="">{L('All rarities', '全部稀有度')}</option>
          {#each facets.rarities as rarity (rarity.value)}<option value={rarity.value}>{rarity.value} ({rarity.count})</option>{/each}
        </select>
        <select class="field" value={route.query.supertype ?? ''} onchange={choose('supertype')} aria-label={L('Kind of card', '卡牌类别')}>
          <option value="">{L('All kinds', '全部类别')}</option>
          {#each facets.supertypes as supertype (supertype.value)}<option value={supertype.value}>{supertype.value}</option>{/each}
        </select>
        <select class="field" value={route.query.texture ?? ''} onchange={choose('texture')} aria-label={L('Foil', '闪卡效果')}>
          <option value="">{L('Any finish', '全部工艺')}</option>
          <option value="real">{L('✦ With a real foil texture', '✦ 有真实闪卡纹理')}</option>
          <option value="foil">{L('All foils (simulated ones too)', '所有闪卡（含模拟效果）')}</option>
        </select>
        <input
          class="field"
          type="search"
          placeholder={L('Artist', '画师')}
          bind:value={artist}
          oninput={() => debounce({ artist: artist.trim() })}
          list="artists"
          aria-label={L('Artist (full name)', '画师（需完整姓名）')}
        />
      </div>
    {/if}

    <p class="status">
      <span class="label" aria-live="polite">{total === null ? L('Searching…', '检索中…') : L(some(total, 'card'), `${total.toLocaleString('en-US')} 张卡牌`)}</span>
      {#if active}<button class="clear" onclick={clear}>{L('Clear filters', '清除条件')}</button>{/if}
    </p>
  </header>

  <CardGrid {query} caption="name" bind:total />
</div>

<style>
  .page-head {
    gap: 10px;
    padding-bottom: 14px;
    margin-bottom: clamp(16px, 2.4vw, 26px);
  }

  .bar {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .bar .btn,
  .bar .field {
    flex: none;
    font-size: 14px;
  }

  /* one line, the size of the buttons next to it */
  .query {
    flex: 1 1 240px;
    max-width: 520px;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 42px;
    padding: 0 14px;
    border: 2px solid var(--line-strong);
    border-radius: 21px;
    background: var(--wall-raised);
    color: var(--ink-faint);
    cursor: text;
    transition: border-color 0.2s;
  }
  .query:focus-within {
    border-color: var(--ink);
    color: var(--ink);
  }
  .query svg {
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
  }
  .query input {
    flex: 1;
    min-width: 0;
    padding: 0;
    border: 0;
    background: none;
    outline: none;
    color: var(--ink);
  }
  .query input::placeholder {
    color: var(--ink-faint);
  }

  .badge {
    display: grid;
    place-items: center;
    min-width: 20px;
    height: 20px;
    padding: 0 5px;
    border-radius: 10px;
    background: var(--accent);
    color: var(--accent-ink);
    font-size: 12px;
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .filters .field {
    flex: 1 1 150px;
    max-width: 230px;
    min-width: 0;
    min-height: 38px;
    font-size: 14px;
  }

  .status {
    display: flex;
    align-items: baseline;
    gap: 14px;
    margin-top: 2px;
  }
  .clear {
    padding: 0;
    border: 0;
    background: none;
    font-size: 13px;
    color: var(--ink-soft);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .clear:hover {
    color: var(--ink);
  }

  @media (max-width: 560px) {
    .query {
      flex-basis: 100%;
      max-width: none;
    }
    .bar .btn,
    .bar .field {
      flex: 1;
    }
    .filters .field {
      flex-basis: calc(50% - 4px);
      max-width: none;
    }
    /* iOS zooms the page when a control with smaller text takes focus */
    .bar .field,
    .filters .field {
      font-size: 16px;
    }
  }
</style>
