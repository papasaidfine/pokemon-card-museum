<script>
  import CardViewer from './components/CardViewer.svelte';
  import Settings from './components/Settings.svelte';
  import { href, route } from './lib/router.svelte.js';
  import { L } from './lib/settings.svelte.js';
  import Account from './views/Account.svelte';
  import Admin from './views/Admin.svelte';
  import Binder from './views/Binder.svelte';
  import Binders from './views/Binders.svelte';
  import Home from './views/Home.svelte';
  import PokemonIndex from './views/PokemonIndex.svelte';
  import Search from './views/Search.svelte';
  import SetView from './views/SetView.svelte';
  import Species from './views/Species.svelte';

  const NAV = [
    { key: '', label: ['Gallery', '展厅'], icon: 'M4 20V9l8-5 8 5v11M9 20v-6h6v6' },
    { key: 'pokemon', label: ['Pokédex', '图鉴'], icon: 'M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h6m6 0h6M12 9a3 3 0 100 6 3 3 0 000-6z' },
    { key: 'search', label: ['Search', '搜索'], icon: 'M11 4a7 7 0 105 12l4 4M11 4a7 7 0 017 7' },
    { key: 'binders', label: ['Collection', '收藏'], icon: 'M6 3h11a2 2 0 012 2v16H6a2 2 0 01-2-2V5a2 2 0 012-2zM8 3v18M11 8h5M11 12h5' },
  ];

  // The owner may put the game's logo in the asset directory (brand/logo.png). Until the
  // image has loaded, and if it never does, the bar shows the museum's own name.
  let logoLoaded = $state(false);

  const section = $derived(route.segments[0] ?? '');
  const current = $derived(section === 'set' ? '' : section === 'binder' ? 'binders' : section);

  // A fresh page starts at the top; opening or closing the card viewer does not move the list.
  let lastPath = route.segments.join('/');
  $effect(() => {
    const path = route.segments.join('/');
    if (path !== lastPath) {
      lastPath = path;
      scrollTo(0, 0);
    }
  });
</script>

<header class="bar">
  <a class="brand" href="#/" aria-label={L('Card Museum home', '卡牌博物馆首页')}>
    <img
      class="logo"
      class:loaded={logoLoaded}
      src="/media/brand/logo.png"
      alt=""
      onload={() => (logoLoaded = true)}
      onerror={() => (logoLoaded = false)}
    />
    <span class="name" class:beside-logo={logoLoaded}>{L('Card Museum', '卡牌博物馆')}</span>
  </a>
  <nav aria-label={L('Main', '主导航')}>
    {#each NAV as item (item.key)}
      <a href={href(item.key ? [item.key] : [])} aria-current={current === item.key ? 'page' : undefined}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d={item.icon} /></svg>
        <span>{L(...item.label)}</span>
      </a>
    {/each}
  </nav>
  <Settings />
</header>

<main>
  {#if section === ''}
    <Home />
  {:else if section === 'set' && route.segments[1]}
    {#key route.segments[1]}<SetView id={route.segments[1]} />{/key}
  {:else if section === 'pokemon' && route.segments[1]}
    {#key route.segments[1]}<Species dex={Number(route.segments[1])} />{/key}
  {:else if section === 'pokemon'}
    <PokemonIndex />
  {:else if section === 'search'}
    <Search />
  {:else if section === 'binders'}
    <Binders />
  {:else if section === 'binder' && route.segments[1]}
    {#key route.segments[1]}<Binder id={Number(route.segments[1])} />{/key}
  {:else if section === 'account'}
    <Account />
  {:else if section === 'admin'}
    <Admin tab={route.segments[1] === 'users' ? 'users' : 'library'} />
  {:else}
    <div class="page empty">
      <h2>{L('This room does not exist', '这个展厅不存在')}</h2>
      <p><a class="btn" href="#/">{L('Back to the entrance', '回到入口')}</a></p>
    </div>
  {/if}
</main>

{#if route.query.card}
  <CardViewer id={route.query.card} />
{/if}

<style>
  .bar {
    position: sticky;
    top: 0;
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: clamp(8px, 1.6vw, 22px);
    height: var(--nav-height);
    padding: 0 var(--gutter);
    padding-top: env(safe-area-inset-top);
    box-sizing: content-box;
    background: var(--bar);
    color: #fff;
    box-shadow: 0 3px 0 var(--accent), 0 10px 18px -10px var(--shade-deep);
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 14px;
    height: 100%;
  }
  .logo {
    display: none;
    height: calc(var(--nav-height) - 14px);
    width: auto;
  }
  .logo.loaded {
    display: block;
  }
  .name {
    font: italic 800 26px/1 var(--font-display);
    font-synthesis: weight; /* the Chinese name comes from a system font: bold, never a faked slant */
    letter-spacing: 0.01em;
    text-transform: uppercase;
    color: var(--accent);
  }
  .name.beside-logo {
    padding-left: 14px;
    border-left: 2px solid #ffffff2e;
    font-size: 17px;
    line-height: 1.9;
    color: #fff;
  }

  nav {
    display: flex;
    gap: clamp(4px, 1.6vw, 22px);
    height: 100%;
    margin-left: auto;
  }
  nav a {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 10px;
    font: 800 17px/1 var(--font-display);
    font-synthesis: weight;
    letter-spacing: 0.12em;
    color: #fff;
    transition: color 0.2s;
  }
  @media (hover: hover) {
    nav a:hover {
      color: var(--accent);
    }
  }
  nav a[aria-current] {
    color: var(--accent);
  }
  nav a[aria-current]::after {
    content: '';
    position: absolute;
    inset: auto 10px 12px;
    height: 3px;
    border-radius: 2px;
    background: var(--accent);
  }
  nav svg {
    display: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.7;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  @media (max-width: 720px) {
    .bar {
      justify-content: center;
    }
    .name.beside-logo {
      display: none;
    }
    nav {
      position: fixed;
      inset: auto 0 0 0;
      z-index: 20;
      height: var(--tab-height);
      padding: 0 8px env(safe-area-inset-bottom);
      gap: 0;
      justify-content: space-around;
      background: var(--bar);
      box-shadow: 0 -3px 0 var(--accent);
    }
    nav a {
      flex: 1;
      flex-direction: column;
      justify-content: center;
      gap: 4px;
      padding: 0;
      font-size: 12px;
      letter-spacing: 0.08em;
      color: #ffffffb8;
    }
    nav a[aria-current]::after {
      display: none;
    }
    nav svg {
      display: block;
    }
  }
</style>
