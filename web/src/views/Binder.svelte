<!--
  A nine-pocket binder. Two facing pages on wide screens, one page on phones;
  pages turn like paper. In "arrange" mode cards can be dragged between pockets
  (hold a card at the page edge to turn the page while carrying it).
-->
<script>
  import CardGrid from '../components/CardGrid.svelte';
  import { api, media } from '../lib/api.js';
  import { coverColor, SLOTS_PER_PAGE } from '../lib/binders.js';
  import { href, openCard, route } from '../lib/router.svelte.js';
  import { L, nameOf, some } from '../lib/settings.svelte.js';

  let { id } = $props();

  const FLIP_MS = 620;

  let binder = $state.raw(null);
  let missing = $state(false);
  let error = $state('');
  let page = $state(0);
  let flip = $state(null); // { direction: 1 | -1 } while a page is turning
  let editing = $state(false);
  let wide = $state(matchMedia('(min-width: 900px)').matches);
  let picker = $state(null); // { position: number | null } while choosing cards
  let search = $state('');
  let added = $state(0);
  let drag = $state(null); // { from, card, x, y, over }

  $effect(() => {
    const query = matchMedia('(min-width: 900px)');
    const update = () => (wide = query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  });

  async function load() {
    try {
      binder = await api.get(`/binders/${id}`);
      error = '';
    } catch (failure) {
      if (binder) error = failure.message;
      else missing = true;
    }
  }
  load();

  // Another device (or the card viewer) may have changed this binder.
  $effect(() => {
    if (!route.query.card && binder) load();
  });

  const slots = $derived(new Map((binder?.slots ?? []).map((slot) => [slot.position, slot])));
  const step = $derived(wide ? 2 : 1);
  const pageCount = $derived.by(() => {
    const last = Math.max(-1, ...slots.keys());
    // Always leave room to grow while arranging.
    const needed = Math.max(2, Math.floor(last / SLOTS_PER_PAGE) + 1 + (editing || picker ? 2 : 0));
    return needed + (needed % 2);
  });
  const first = $derived(Math.min(wide ? page - (page % 2) : page, pageCount - step));
  const canGoBack = $derived(first > 0);
  const canGoForward = $derived(first + step < pageCount);

  function turn(direction) {
    if (flip || (direction > 0 ? !canGoForward : !canGoBack)) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      page = first + direction * step;
      return;
    }
    flip = { direction };
    setTimeout(() => {
      page = first + direction * step;
      flip = null;
    }, FLIP_MS);
  }

  function keydown(event) {
    if (route.query.card || picker || event.target.matches('input, select, textarea')) return;
    if (event.key === 'ArrowRight') turn(1);
    if (event.key === 'ArrowLeft') turn(-1);
  }

  async function act(work) {
    try {
      await work();
      error = '';
    } catch (failure) {
      error = failure.message;
    }
    await load();
  }

  const remove = (position) => act(() => api.delete(`/binders/${id}/slots/${position}`));

  async function pick(card) {
    const position = picker.position;
    await act(() => api.post(`/binders/${id}/cards`, { cardId: card.id, ...(position === null ? {} : { position }) }));
    added++;
    // A specific pocket was being filled: done. Otherwise keep adding.
    if (position !== null) picker = null;
  }

  function openPicker(position = null) {
    picker = { position };
    added = 0;
  }

  async function rename() {
    const name = prompt(L('Binder name', '收藏册名称'), binder.name);
    if (name?.trim()) await act(() => api.put(`/binders/${id}`, { name }));
  }

  async function destroy() {
    const question = L(
      `Delete the binder “${binder.name}”?\nIts arrangement of pockets is lost; the cards themselves, favorites and owned counts are not affected.`,
      `删除收藏册《${binder.name}》？\n其中的卡位安排会丢失；卡牌本身、最爱和拥有记录不受影响。`,
    );
    if (!confirm(question)) return;
    try {
      await api.delete(`/binders/${id}`);
      location.hash = href(['binders']);
    } catch (failure) {
      error = failure.message;
    }
  }

  // --- drag to rearrange ------------------------------------------------------

  let edgeTimer = 0;
  let edgeSide = 0;
  let spread = $state();

  function dragStart(event, slot) {
    if (!editing || event.button > 0) return;
    event.preventDefault();
    drag = { from: slot.position, card: slot.card, x: event.clientX, y: event.clientY, over: null, moved: false };
    addEventListener('pointermove', dragMove);
    addEventListener('pointerup', dragEnd);
    addEventListener('pointercancel', dragEnd);
  }

  function dragMove(event) {
    const pocket = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-position]');
    const moved = drag.moved || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 6;
    drag = { ...drag, x: event.clientX, y: event.clientY, moved, over: pocket ? Number(pocket.dataset.position) : null };

    // Holding the card over a page edge turns the page.
    const bounds = spread.getBoundingClientRect();
    const side = event.clientX < bounds.left + 36 ? -1 : event.clientX > bounds.right - 36 ? 1 : 0;
    if (side !== edgeSide) {
      clearTimeout(edgeTimer);
      edgeSide = side;
      if (side) edgeTimer = setTimeout(() => turn(side), 550);
    }
  }

  async function dragEnd() {
    removeEventListener('pointermove', dragMove);
    removeEventListener('pointerup', dragEnd);
    removeEventListener('pointercancel', dragEnd);
    clearTimeout(edgeTimer);
    edgeSide = 0;
    const { from, over, moved } = drag;
    drag = null;
    if (moved && over !== null && over !== from) {
      await act(() => api.put(`/binders/${id}/slots`, { from, to: over }));
    }
  }

  const pickerQuery = $derived(search.trim() ? { q: search.trim() } : { sort: 'newest' });
</script>

<svelte:window onkeydown={keydown} />

{#snippet sheet(index)}
  <div class="sheet" class:verso={index % 2 === 0}>
    {#if index >= 0 && index < pageCount}
      <ol>
        {#each { length: SLOTS_PER_PAGE } as _, offset (offset)}
          {@const position = index * SLOTS_PER_PAGE + offset}
          {@const slot = slots.get(position)}
          <li
            class="pocket"
            class:target={drag?.moved && drag.over === position && drag.from !== position}
            class:lifted={drag?.moved && drag.from === position}
            data-position={position}
          >
            {#if slot?.card}
              <button
                class="card"
                title={nameOf(slot.card)}
                onpointerdown={(event) => dragStart(event, slot)}
                onclick={(event) => !editing && openCard(slot.card.id, event.currentTarget)}
                data-card={slot.card.id}
                class:away={route.query.card === slot.card.id}
                style:touch-action={editing ? 'none' : 'auto'}
              >
                <img src={media(slot.card.thumb)} alt={nameOf(slot.card)} loading="lazy" decoding="async" draggable="false" />
              </button>
              {#if editing}
                <button class="remove" onclick={() => remove(position)} aria-label={L(`Remove ${nameOf(slot.card)} from the binder`, `从收藏册移除 ${nameOf(slot.card)}`)}>×</button>
              {/if}
            {:else if slot}
              <span class="ghost" title={L(`This card (${slot.cardId}) has not been downloaded`, `这张卡（${slot.cardId}）尚未下载`)}>
                {slot.cardId}
                {#if editing}<button class="remove" onclick={() => remove(position)} aria-label={L('Remove', '移除')}>×</button>{/if}
              </span>
            {:else if editing}
              <button class="add" onclick={() => openPicker(position)} aria-label={L('Put a card in this pocket', '在此卡位放入卡牌')}>+</button>
            {/if}
          </li>
        {/each}
      </ol>
      <span class="folio label">{index + 1}</span>
    {/if}
  </div>
{/snippet}

<div class="page" style:--cover={coverColor(binder?.color)}>
  {#if missing}
    <div class="empty">
      <h2>{L('This binder cannot be found', '找不到这本收藏册')}</h2>
      <p><a class="btn" href={href(['binders'])}>{L('Back to the collection', '回到收藏')}</a></p>
    </div>
  {:else if binder}
    <header class="page-head">
      <p class="label"><a href={href(['binders'])}>{L('Collection', '收藏')}</a> / {L('Binder', '收藏册')}</p>
      <div class="row">
        <h1>{binder.name}</h1>
        <span class="actions">
          {#if editing}
            <button class="btn" onclick={rename}>{L('Rename', '重命名')}</button>
            <button class="btn danger" onclick={destroy}>{L('Delete', '删除')}</button>
          {/if}
          <button class="btn" onclick={() => openPicker()}>{L('Add cards', '添加卡牌')}</button>
          <button class="btn" aria-pressed={editing} onclick={() => (editing = !editing)}>{editing ? L('Done', '完成') : L('Arrange', '整理')}</button>
        </span>
      </div>
      <p class="label">
        {L(
          `${some(binder.slots.length, 'card')} · page ${first + 1}${wide ? `–${first + 2}` : ''} of ${pageCount}`,
          `${binder.slots.length} 张 · 第 ${first + 1}${wide ? `–${first + 2}` : ''} / ${pageCount} 页`,
        )}
        {#if editing} · {L('drag a card to swap pockets; hold it at the edge of the page to turn', '拖动卡牌可调换卡位，按住卡牌停在页边可翻页')}{/if}
      </p>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
    </header>

    <div class="book" class:wide class:editing>
      <button class="turn" onclick={() => turn(-1)} disabled={!canGoBack} aria-label={L('Previous page (←)', '上一页（←）')}>
        <svg viewBox="0 0 24 24" width="22" height="22"><path d="M15 4l-8 8 8 8" /></svg>
      </button>

      <div class="spread" bind:this={spread}>
        {#if wide}
          <!-- What lies underneath while a leaf is in the air. -->
          {@render sheet(flip?.direction === -1 ? first - 2 : first)}
          {@render sheet(flip?.direction === 1 ? first + 3 : first + 1)}
          {#if flip}
            <div class="leaf" class:forward={flip.direction === 1} class:backward={flip.direction === -1}>
              <div class="face">{@render sheet(flip.direction === 1 ? first + 1 : first)}</div>
              <div class="face back">{@render sheet(flip.direction === 1 ? first + 2 : first - 1)}</div>
            </div>
          {/if}
          <span class="rings" aria-hidden="true"></span>
        {:else}
          {@render sheet(flip ? first + flip.direction : first)}
          {#if flip}
            <div class="leaf single" class:forward={flip.direction === 1} class:backward={flip.direction === -1}>
              <div class="face">{@render sheet(first)}</div>
              <div class="face back"><div class="sheet blank"></div></div>
            </div>
          {/if}
        {/if}
      </div>

      <button class="turn" onclick={() => turn(1)} disabled={!canGoForward} aria-label={L('Next page (→)', '下一页（→）')}>
        <svg viewBox="0 0 24 24" width="22" height="22"><path d="M9 4l8 8-8 8" /></svg>
      </button>
    </div>

    {#if !binder.slots.length && !editing}
      <p class="hint">{L('This binder is still empty. Tap “Add cards” to start, or choose “Add to a binder” in any card’s details.', '这本收藏册还是空的。点“添加卡牌”开始放入，或在任意卡牌的展品说明里选择“放入收藏册”。')}</p>
    {/if}
  {/if}
</div>

{#if drag?.moved}
  <img class="carried" src={media(drag.card.thumb)} alt="" style:left="{drag.x}px" style:top="{drag.y}px" />
{/if}

{#if picker}
  <div class="picker" role="dialog" aria-modal="true" aria-label={L('Choose cards', '选择卡牌')}>
    <header>
      <input
        class="field"
        type="search"
        placeholder={L('Search by name, number, set or artist…', '搜索卡名、编号、系列或画师…')}
        bind:value={search}
        aria-label={L('Search cards', '搜索卡牌')}
        autocomplete="off"
      />
      <span class="label" role="status">
        {#if picker.position !== null}
          {@const page = Math.floor(picker.position / SLOTS_PER_PAGE) + 1}
          {L(`For the pocket on page ${page}`, `放入第 ${page} 页的卡位`)}
        {:else if added}
          {L(`${added} added`, `已放入 ${added} 张`)}
        {:else}
          {L('Tap cards to add them to the binder', '点选卡牌放入收藏册')}
        {/if}
      </span>
      <button class="btn primary" onclick={() => (picker = null)}>{L('Done', '完成')}</button>
    </header>
    <div class="results">
      <CardGrid query={pickerQuery} caption="name" onpick={pick} />
    </div>
  </div>
{/if}

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 12px 24px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .label a:hover {
    color: var(--ink);
  }
  .error {
    color: var(--danger);
    font-size: 14px;
  }
  .hint {
    max-width: 520px;
    margin: 28px auto 0;
    text-align: center;
    color: var(--ink-soft);
  }

  .book {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: clamp(4px, 1.5vw, 20px);
    /* As large as fits: both pages must stay fully on screen below the heading. */
    max-width: min(1180px, calc((100dvh - 330px) * 1.514 + 150px));
    margin: 0 auto;
  }
  .book:not(.wide) {
    max-width: min(560px, calc((100dvh - 300px - var(--tab-height)) * 0.757 + 130px));
  }

  .turn {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border: 2px solid var(--line-strong);
    border-radius: 50%;
    background: var(--wall-raised);
    box-shadow: 0 2px 0 var(--shade-edge);
    transition: border-color 0.2s, opacity 0.2s;
  }
  .turn:hover:not(:disabled) {
    border-color: var(--ink);
  }
  .turn:disabled {
    opacity: 0.25;
    cursor: default;
  }
  .turn svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* The open binder: a cover peeking out behind the pages. */
  .spread {
    /* The binder is a dark object lying on the cloth: what is written on it is light. */
    --ink: #f6f1e6;
    --ink-soft: #cfc7b6;
    --ink-faint: #9d9484;
    --line-strong: #ffffff47;
    --gold: var(--accent);
    --on-ink: #17140f;
    color: var(--ink);
    position: relative;
    display: grid;
    grid-template-columns: 1fr;
    padding: clamp(8px, 1.4vw, 16px);
    border-radius: 14px;
    background:
      radial-gradient(120% 80% at 50% 0%, #fff2, transparent 60%),
      var(--cover);
    box-shadow: inset 0 0 0 1px #fff1, 0 30px 40px -24px var(--shade-heavy);
    perspective: 2400px;
  }
  .wide .spread {
    grid-template-columns: 1fr 1fr;
  }

  .sheet {
    position: relative;
    padding: clamp(8px, 1.6vw, 22px);
    /* black pocket page with a faint plastic sheen */
    background:
      linear-gradient(115deg, transparent 40%, #ffffff0a 50%, transparent 60%),
      #0c0c0d;
    border-radius: 4px 8px 8px 4px;
    box-shadow: inset 12px 0 18px -12px #000;
    aspect-ratio: 0.757;
  }
  .sheet.verso {
    border-radius: 8px 4px 4px 8px;
    box-shadow: inset -12px 0 18px -12px #000;
  }
  .book:not(.wide) .sheet {
    border-radius: 6px;
    box-shadow: none;
  }
  .sheet.blank {
    height: 100%;
    background: #101011;
  }

  ol {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: clamp(5px, 1vw, 12px);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .pocket {
    position: relative;
    aspect-ratio: 0.718;
    border-radius: 5% / 3.6%;
    /* an empty pocket: a welded seam and a little glare */
    background: linear-gradient(160deg, #ffffff0d, #ffffff03 40%);
    box-shadow: inset 0 0 0 1px #ffffff14, inset 0 2px 0 #ffffff12;
    transition: box-shadow 0.2s, transform 0.25s var(--ease);
  }
  .pocket.target {
    box-shadow: inset 0 0 0 2px var(--accent), 0 0 24px -4px var(--accent);
    transform: scale(1.03);
  }
  .pocket.lifted .card {
    opacity: 0.25;
  }

  .card {
    display: block;
    width: 100%;
    height: 100%;
    padding: 0;
    border: 0;
    background: none;
    border-radius: inherit;
    -webkit-touch-callout: none;
  }
  .card img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    border-radius: 4.55% / 3.5%;
    user-select: none;
    transition: transform 0.3s var(--ease), box-shadow 0.3s var(--ease);
  }
  @media (hover: hover) {
    .book:not(.editing) .card:hover img {
      transform: translateY(-4px) scale(1.03);
      box-shadow: 0 16px 24px -12px #000;
    }
  }
  /* held up in the viewer: the pocket is empty for now */
  .card.away img {
    visibility: hidden;
  }
  .editing .card {
    cursor: grab;
  }

  .remove {
    position: absolute;
    top: -8px;
    right: -8px;
    z-index: 2;
    width: 28px;
    height: 28px;
    border: 1px solid var(--line-strong);
    border-radius: 50%;
    background: #0d0c0bf2;
    color: var(--ink);
    font-size: 16px;
    line-height: 1;
  }
  .remove:hover {
    border-color: var(--danger);
    color: var(--danger);
  }

  .add {
    width: 100%;
    height: 100%;
    border: 1px dashed #ffffff26;
    border-radius: inherit;
    background: none;
    color: var(--ink-faint);
    font: 200 32px/1 var(--font-display);
    transition: color 0.2s, border-color 0.2s;
  }
  .add:hover {
    color: var(--gold);
    border-color: var(--gold);
  }

  .ghost {
    display: grid;
    place-items: center;
    height: 100%;
    padding: 6px;
    text-align: center;
    font: 400 10px/1.3 var(--font-mono);
    color: var(--ink-faint);
    overflow-wrap: anywhere;
  }

  .folio {
    position: absolute;
    bottom: 4px;
    right: 10px;
    font-size: 9px;
    opacity: 0.6;
  }
  .verso .folio {
    right: auto;
    left: 10px;
  }

  .rings {
    position: absolute;
    top: 6%;
    bottom: 6%;
    left: 50%;
    width: 14px;
    margin-left: -7px;
    pointer-events: none;
    /* three binder rings */
    background:
      radial-gradient(closest-side, #d8d2c4, #6d675c 70%, transparent 72%) center 12% / 14px 26px no-repeat,
      radial-gradient(closest-side, #d8d2c4, #6d675c 70%, transparent 72%) center 50% / 14px 26px no-repeat,
      radial-gradient(closest-side, #d8d2c4, #6d675c 70%, transparent 72%) center 88% / 14px 26px no-repeat;
    filter: drop-shadow(0 2px 3px #000);
    z-index: 5;
  }

  /* A page in the air: two faces back to back, hinged on the spine. */
  .leaf {
    position: absolute;
    top: clamp(8px, 1.4vw, 16px);
    bottom: clamp(8px, 1.4vw, 16px);
    width: calc(50% - clamp(8px, 1.4vw, 16px));
    transform-style: preserve-3d;
    z-index: 4;
    animation-duration: 620ms;
    animation-timing-function: cubic-bezier(0.45, 0.05, 0.3, 1);
    animation-fill-mode: both;
  }
  .leaf.forward {
    left: 50%;
    transform-origin: left center;
    animation-name: turn-forward;
  }
  .leaf.backward {
    right: 50%;
    transform-origin: right center;
    animation-name: turn-backward;
  }
  .leaf.single {
    left: clamp(8px, 1.4vw, 16px);
    right: auto;
    width: calc(100% - 2 * clamp(8px, 1.4vw, 16px));
    transform-origin: left center;
  }
  .leaf.single.backward {
    animation-name: turn-forward;
    animation-direction: reverse;
  }
  .face {
    position: absolute;
    inset: 0;
    backface-visibility: hidden;
    -webkit-backface-visibility: hidden;
  }
  .face :global(.sheet) {
    height: 100%;
    aspect-ratio: auto;
  }
  .face.back {
    transform: rotateY(180deg);
  }
  .face::after {
    /* the shadow that sweeps across a turning page */
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(90deg, #0008, transparent 60%);
    opacity: 0;
    animation: shade 620ms ease-in-out;
    pointer-events: none;
  }

  @keyframes turn-forward {
    to {
      transform: rotateY(-180deg);
    }
  }
  @keyframes turn-backward {
    to {
      transform: rotateY(180deg);
    }
  }
  @keyframes shade {
    50% {
      opacity: 1;
    }
  }

  .carried {
    position: fixed;
    z-index: 200;
    width: clamp(84px, 11vw, 150px);
    border-radius: 4.55% / 3.5%;
    transform: translate(-50%, -50%) rotate(4deg) scale(1.06);
    box-shadow: var(--shadow-lift);
    pointer-events: none;
  }

  .picker {
    position: fixed;
    inset: 0;
    z-index: 90;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    background:
      repeating-linear-gradient(0deg, var(--thread) 0 1px, transparent 1px 3px),
      repeating-linear-gradient(90deg, var(--thread) 0 1px, transparent 1px 3px),
      var(--wall);
    animation: appear 0.25s var(--ease);
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
  .picker header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 16px;
    padding: calc(14px + env(safe-area-inset-top)) var(--gutter) 14px;
    border-bottom: 1px solid var(--line);
  }
  .picker .field {
    flex: 1 1 260px;
    min-width: 0;
  }
  .results {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 20px var(--gutter) 60px;
  }
</style>
