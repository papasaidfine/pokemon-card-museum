<!-- One set, in collector-number order. -->
<script>
  import CardGrid from '../components/CardGrid.svelte';
  import { loadOverview, media } from '../lib/api.js';
  import { L, nameOf, seriesOf, some } from '../lib/settings.svelte.js';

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
      <h2>{L('This set is not in the museum yet', '这个系列还没有入馆')}</h2>
      <p>{L('It may not have been downloaded.', '它可能尚未下载。')} <a class="btn" href="#/">{L('Back to the gallery', '回到展厅')}</a></p>
    </div>
  {:else if set}
    <header class="page-head">
      <div class="title">
        <div>
          <p class="label"><a href="#/">{L('Gallery', '展厅')}</a> / {seriesOf(set)}</p>
          <h1>{nameOf(set)}</h1>
        </div>
        {#if set.logo}<img class="logo" src={media(set.logo)} alt="" />{/if}
      </div>
      <p class="label">
        <!-- under a translated name, the name printed on the cards -->
        {nameOf(set) === set.name ? '' : `${set.name} · `}{set.releaseDate} ·
        {#if set.total && set.total !== set.cardCount}
          {L(`${some(set.cardCount, 'card')} on show (${set.total} in the full set)`, `${set.cardCount} 张已入馆（全套 ${set.total} 张）`)}
        {:else}
          {L(`${some(set.cardCount, 'card')} on show`, `${set.cardCount} 张已入馆`)}
        {/if}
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
