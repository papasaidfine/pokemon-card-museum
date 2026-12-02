<!--
  A windowed grid of card thumbnails for lists of any length.

  Only the rows near the viewport exist in the DOM and only the pages they need
  are kept in memory, so a 20,000-card result scrolls like a 20-card one.
  Thumbnails are plain images: no holo effects run in a grid.
-->
<script module>
  // The grid currently on screen, so the card viewer can step to the
  // previous / next card of whatever list the visitor was browsing.
  let active = null;

  /** @returns {string | null} id of the neighboring card in the current list, if it is loaded */
  export function neighborInList(id, direction) {
    return active?.neighbor(id, direction) ?? null;
  }
</script>

<script>
  import { onMount, untrack } from 'svelte';
  import { api, media } from '../lib/api.js';
  import { href, openCard, route } from '../lib/router.svelte.js';
  import { L, nameOf } from '../lib/settings.svelte.js';

  let {
    /** Filters for GET /api/cards. A new object identity with the same content does not refetch. */
    query = null,
    /** Alternatively, a fixed list of cards (already loaded). */
    items = null,
    /** What the small caption under each card shows. */
    caption = 'number',
    /** Called with a card instead of opening the viewer (e.g. when picking a card for a binder). */
    onpick = null,
    total = $bindable(null),
  } = $props();

  const PAGE = 120;
  const KEEP_PAGES = 8;
  const OVERSCAN_ROWS = 3;
  const ASPECT = 0.718;
  const CAPTION_HEIGHT = 32;

  let container = $state();
  let width = $state(0);
  let range = $state({ first: 0, last: 0 });
  let pages = $state.raw(new Map());
  let failed = $state(false);
  const inFlight = new Set();
  let generation = 0;

  const key = $derived(items ? null : JSON.stringify(query));
  const count = $derived(items ? items.length : total ?? 0);
  const gap = $derived(width < 560 ? 10 : width < 1100 ? 18 : 28);
  const columns = $derived(Math.max(3, Math.floor((width + gap) / ((width < 560 ? 100 : width < 1100 ? 150 : 176) + gap))));
  const cardWidth = $derived(width ? (width - gap * (columns - 1)) / columns : 0);
  const rowHeight = $derived(cardWidth / ASPECT + CAPTION_HEIGHT + gap);
  const rows = $derived(Math.ceil(count / columns));

  const itemAt = (index) => (items ? items[index] : pages.get(Math.floor(index / PAGE))?.[index % PAGE]);

  const visible = $derived.by(() => {
    const start = range.first * columns;
    const end = Math.min(count, (range.last + 1) * columns);
    const cells = [];
    for (let index = start; index < end; index++) cells.push({ index, card: itemAt(index) });
    return cells;
  });

  function measure() {
    if (!container || !rowHeight) return;
    const top = -container.getBoundingClientRect().top;
    const first = Math.max(0, Math.floor(top / rowHeight) - OVERSCAN_ROWS);
    const last = Math.max(first, Math.min(rows - 1, Math.ceil((top + innerHeight) / rowHeight) + OVERSCAN_ROWS));
    if (first !== range.first || last !== range.last) range = { first, last };
  }

  async function loadPage(page) {
    if (items || pages.has(page) || inFlight.has(page)) return;
    const mine = generation;
    inFlight.add(page);
    try {
      const result = await api.cards({ ...query, offset: page * PAGE, limit: PAGE });
      if (mine !== generation) return;
      total = result.total;
      const next = new Map(pages).set(page, result.items);
      // Forget the pages farthest from where the visitor is now.
      while (next.size > KEEP_PAGES) {
        const here = Math.floor((range.first * columns) / PAGE);
        const farthest = [...next.keys()].sort((a, b) => Math.abs(b - here) - Math.abs(a - here))[0];
        next.delete(farthest);
      }
      pages = next;
      failed = false;
    } catch {
      if (mine === generation) failed = true;
    } finally {
      inFlight.delete(page);
    }
  }

  // New filters: start over.
  $effect(() => {
    key;
    if (items) return;
    untrack(() => {
      generation++;
      inFlight.clear();
      pages = new Map();
      total = null;
      failed = false;
      loadPage(0);
    });
  });

  // Fetch whatever pages the visible rows need.
  $effect(() => {
    if (items || total === null) return;
    const firstPage = Math.floor((range.first * columns) / PAGE);
    const lastPage = Math.floor(Math.max(0, Math.min(count, (range.last + 1) * columns) - 1) / PAGE);
    for (let page = firstPage; page <= lastPage; page++) loadPage(page);
  });

  $effect(() => {
    rowHeight;
    rows;
    measure();
  });

  onMount(() => {
    let frame = 0;
    const schedule = () => {
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          measure();
        });
      }
    };
    const observer = new ResizeObserver(([entry]) => {
      width = entry.contentRect.width;
    });
    observer.observe(container);
    // Capture phase: the grid may live inside a scrolling panel, not just the page.
    document.addEventListener('scroll', schedule, { passive: true, capture: true });
    addEventListener('resize', schedule, { passive: true });

    const self = {
      neighbor(id, direction) {
        for (let index = range.first * columns; index < Math.min(count, (range.last + 1) * columns); index++) {
          if (itemAt(index)?.id === id) return itemAt(index + direction)?.id ?? null;
        }
        // Not in the rendered window: search every loaded page.
        const loaded = items ?? [...pages.entries()].sort((a, b) => a[0] - b[0]).flatMap(([page, list]) =>
          list.map((card, offset) => ({ card, index: page * PAGE + offset })));
        const found = items ? items.findIndex((card) => card.id === id) : loaded.find((entry) => entry.card.id === id)?.index;
        return found === undefined || found < 0 ? null : itemAt(found + direction)?.id ?? null;
      },
    };
    active = self;
    return () => {
      observer.disconnect();
      document.removeEventListener('scroll', schedule, { capture: true });
      removeEventListener('resize', schedule);
      cancelAnimationFrame(frame);
      if (active === self) active = null;
    };
  });

  const captionOf = (card) =>
    caption === 'year' ? `${card.year ?? '—'} · ${card.setId}` : caption === 'name' ? nameOf(card) : `№ ${card.number}`;

  function choose(event, card) {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    if (onpick) onpick(card);
    else openCard(card.id, event.currentTarget.querySelector('img'));
  }
</script>

<div
  bind:this={container}
  class="grid"
  style:height="{rows * rowHeight}px"
  style:--columns={columns}
  style:--gap="{gap}px"
  style:--row="{rowHeight - gap}px"
  aria-busy={total === null && !items}
>
  {#if count > 0}
    <ol style:transform="translateY({range.first * rowHeight}px)">
      {#each visible as cell (cell.index)}
        <li>
          {#if cell.card}
            <!-- "away": this card is the one held up in the viewer, so its place is empty -->
            <a
              href={href(route.segments, { ...route.query, card: cell.card.id })}
              title="{nameOf(cell.card)} · {cell.card.rarity ?? ''}"
              data-card={cell.card.id}
              class:away={!onpick && route.query.card === cell.card.id}
              onclick={(event) => choose(event, cell.card)}
            >
              <img src={media(cell.card.thumb)} alt={nameOf(cell.card)} loading="lazy" decoding="async" draggable="false" />
              <span class="caption label">
                <span class="text">{captionOf(cell.card)}</span>
                {#if cell.card.fidelity === 'authentic' || cell.card.fidelity === 'adapted'}
                  <span class="foil" title={L('Has its own real foil texture', '有真实专属闪卡纹理')}>✦</span>
                {:else if cell.card.fidelity === 'simulated'}
                  <span class="foil simulated" title={L('Simulated foil', '模拟闪卡效果')}>✧</span>
                {/if}
              </span>
            </a>
          {:else}
            <div class="skeleton"></div>
          {/if}
        </li>
      {/each}
    </ol>
  {/if}
</div>

{#if failed}
  <p class="empty">{L('Could not load the cards. Check that the app is still running.', '读取卡牌列表失败，请检查应用是否仍在运行。')}</p>
{:else if !items && total === 0}
  <div class="empty">
    <h2>{L('Nothing on show here yet', '这里还没有展品')}</h2>
    <p>{L('No cards match.', '没有符合条件的卡牌。')}</p>
  </div>
{/if}

<style>
  .grid {
    position: relative;
    width: 100%;
    contain: layout style;
  }

  ol {
    position: absolute;
    inset: 0 0 auto 0;
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
    gap: var(--gap);
    will-change: transform;
  }

  li {
    height: var(--row);
    min-width: 0;
  }

  a {
    position: relative;
    display: grid;
    grid-template-rows: 1fr auto;
    height: 100%;
    -webkit-touch-callout: none;
  }

  img,
  .skeleton {
    width: 100%;
    aspect-ratio: 0.718;
    border-radius: 4.55% / 3.5%;
    background: var(--wall-high);
  }

  img {
    object-fit: cover;
    box-shadow: var(--shadow-card);
    transition: transform 0.35s var(--ease), box-shadow 0.35s var(--ease);
  }

  .skeleton {
    border: 2px dashed var(--line);
  }

  /* The place a card was lifted from: its outline stitched on the cloth. */
  a.away img {
    visibility: hidden;
  }
  a.away::before {
    content: '';
    position: absolute;
    inset: 0 0 auto 0;
    aspect-ratio: 0.718;
    border: 2px dashed var(--line-strong);
    border-radius: 4.55% / 3.5%;
    background: var(--shade-faint);
  }

  @media (hover: hover) {
    a:hover img {
      transform: translateY(-7px) rotate(-1.2deg) scale(1.03);
      box-shadow: var(--shadow-lift);
    }
    a:hover .text {
      color: var(--ink);
    }
  }

  a:focus-visible {
    outline: none;
  }
  a:focus-visible img {
    outline: 3px solid var(--ink);
    outline-offset: 3px;
  }

  .caption {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    height: 32px;
    padding: 0 3px;
  }

  .text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    transition: color 0.2s;
  }

  .foil {
    color: var(--gold);
    font-size: 12px;
    letter-spacing: 0;
  }
  .foil.simulated {
    color: var(--ink-faint);
  }
</style>
