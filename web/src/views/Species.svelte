<!-- Every card of one Pokémon, oldest first: its whole career in print. -->
<script>
  import CardGrid from '../components/CardGrid.svelte';
  import { api } from '../lib/api.js';
  import { href } from '../lib/router.svelte.js';
  import { L, nameOf, some } from '../lib/settings.svelte.js';

  let { dex } = $props();

  let all = $state.raw(null);
  let total = $state(null);
  api.pokemon().then((result) => (all = result));

  const index = $derived(all?.findIndex((species) => species.dex === dex) ?? -1);
  const species = $derived(index >= 0 ? all[index] : null);
  const previous = $derived(index > 0 ? all[index - 1] : null);
  const next = $derived(all && index >= 0 && index < all.length - 1 ? all[index + 1] : null);
  const query = $derived({ dex });
</script>

<div class="page">
  <header class="page-head">
    <p class="label"><a href={href(['pokemon'])}>{L('Pokédex', '图鉴')}</a> / #{String(dex).padStart(4, '0')}</p>
    <div class="row">
      <h1>{nameOf(species) ?? (all ? L('A Pokémon not in the museum', '未入馆的宝可梦') : ' ')}</h1>
      <span class="steps">
        {#if previous}<a class="btn" href={href(['pokemon', String(previous.dex)])}>← {nameOf(previous)}</a>{/if}
        {#if next}<a class="btn" href={href(['pokemon', String(next.dex)])}>{nameOf(next)} →</a>{/if}
      </span>
    </div>
    {#if total !== null}<p class="label">{L(`${some(total, 'card')} · in order of release`, `${total} 张 · 按发行时间排列`)}</p>{/if}
  </header>
  <CardGrid {query} caption="year" bind:total />
</div>

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 16px 24px;
  }
  .steps {
    display: flex;
    gap: 8px;
  }
  .label a:hover {
    color: var(--ink);
  }
</style>
