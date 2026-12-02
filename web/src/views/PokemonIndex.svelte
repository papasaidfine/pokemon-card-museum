<!-- The Pokédex wing: every species that appears on a card in the library. -->
<script>
  import { api, media } from '../lib/api.js';
  import { href } from '../lib/router.svelte.js';
  import { L, nameOf, some } from '../lib/settings.svelte.js';

  let all = $state.raw(null);
  let filter = $state('');
  let shown = $state(120);
  let sentinel = $state();

  api.pokemon().then((result) => (all = result));

  const matches = $derived.by(() => {
    if (!all) return [];
    const needle = filter.trim().toLowerCase();
    if (!needle) return all;
    // Either language finds a species, whichever one is on display.
    return all.filter(
      (species) =>
        species.name.toLowerCase().includes(needle)
        || species.nameZh?.includes(needle)
        || String(species.dex) === needle.replace(/^#?0*/, ''),
    );
  });

  $effect(() => {
    filter;
    shown = 120;
  });

  // Reveal more as the visitor nears the end instead of rendering a thousand tiles at once.
  $effect(() => {
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) shown += 120;
      },
      { rootMargin: '800px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  });
</script>

<div class="page">
  <header class="page-head">
    <p class="label">{L('Browse by character', '按角色浏览')}</p>
    <div class="row">
      <h1>{L('Pokédex', '图鉴')}</h1>
      <input class="field" type="search" placeholder="皮卡丘 / Pikachu / 25" bind:value={filter} aria-label={L('Filter Pokémon', '筛选宝可梦')} />
    </div>
    {#if all}<p class="label">{L(`${matches.length} Pokémon`, `${matches.length} 只宝可梦`)}</p>{/if}
  </header>

  {#if all && !matches.length}
    <div class="empty">
      <h2>{L('Nothing found', '没有找到')}</h2>
      <p>{L(`No Pokémon in the museum has a name containing “${filter}”.`, `已入馆的卡牌里没有名字包含“${filter}”的宝可梦。`)}</p>
    </div>
  {/if}

  <ul>
    {#each matches.slice(0, shown) as species (species.dex)}
      <li>
        <a href={href(['pokemon', String(species.dex)])}>
          <img src={media(species.thumb)} alt="" loading="lazy" decoding="async" />
          <span class="label">#{String(species.dex).padStart(4, '0')}</span>
          <span class="name">{nameOf(species)}</span>
          <span class="label count">{L(some(species.cardCount, 'card'), `${species.cardCount} 张`)}</span>
        </a>
      </li>
    {/each}
  </ul>
  {#if shown < matches.length}<div bind:this={sentinel} class="sentinel"></div>{/if}
</div>

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 16px 24px;
  }
  .row .field {
    flex: 0 1 340px;
    min-width: 0;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(46%, 150px), 1fr));
    gap: clamp(14px, 2vw, 26px) clamp(10px, 1.6vw, 20px);
  }

  a {
    display: grid;
    gap: 3px;
  }
  img {
    width: 100%;
    aspect-ratio: 0.718;
    object-fit: cover;
    border-radius: 4.55% / 3.5%;
    margin-bottom: 8px;
    background: var(--wall-raised);
    box-shadow: var(--shadow-card);
    transition: transform 0.35s var(--ease);
  }
  @media (hover: hover) {
    a:hover img {
      transform: translateY(-6px) rotate(-1.5deg);
    }
    a:hover .name {
      color: var(--gold);
    }
  }
  .name {
    font: 700 19px/1.15 var(--font-display);
    transition: color 0.2s;
  }
  .count {
    margin-top: 2px;
  }
  .sentinel {
    height: 1px;
  }
</style>
