<!-- One set, in collector-number order. -->
<script>
  import CardGrid from '../components/CardGrid.svelte';
  import { loadOverview, media } from '../lib/api.js';

  let { id } = $props();

  let set = $state(null);
  let missing = $state(false);
  let total = $state(null);

  loadOverview().then((overview) => {
    set = overview.sets.find((candidate) => candidate.id === id) ?? null;
    missing = !set;
  });

  const query = $derived({ set: id });
</script>

<div class="page">
  {#if missing}
    <div class="empty">
      <h2>这个系列还没有入馆</h2>
      <p>它可能尚未下载。<a class="btn" href="#/">回到展厅</a></p>
    </div>
  {:else if set}
    <header class="page-head">
      <div class="title">
        <div>
          <p class="label"><a href="#/">展厅</a> / {set.series}</p>
          <h1>{set.name}</h1>
        </div>
        {#if set.logo}<img class="logo" src={media(set.logo)} alt="" />{/if}
      </div>
      <p class="label">
        {set.releaseDate} · {set.cardCount} 张已入馆{set.total && set.total !== set.cardCount ? `（全套 ${set.total} 张）` : ''}
      </p>
    </header>
    <CardGrid {query} bind:total />
  {/if}
</div>

<style>
  .title {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 24px;
  }
  .title > div {
    display: grid;
    gap: 12px;
  }
  .label a:hover {
    color: var(--ink);
  }
  .logo {
    max-height: clamp(56px, 9vw, 110px);
    max-width: 38%;
    width: auto;
    object-fit: contain;
    filter: drop-shadow(0 4px 6px var(--shade-deep));
  }
</style>
