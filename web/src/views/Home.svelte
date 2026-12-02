<!-- The entrance hall: every series as a wing, in the order they were released. -->
<script>
  import HoloCard from '../components/HoloCard.svelte';
  import { api, loadOverview, media } from '../lib/api.js';
  import { href, openCard, route } from '../lib/router.svelte.js';
  import { L, nameOf, seriesOf, setNameOf, settings, some } from '../lib/settings.svelte.js';

  let overview = $state(null);
  let featured = $state(null);
  let failed = $state(false);

  loadOverview().then(
    (result) => (overview = result),
    () => (failed = true),
  );

  // One showpiece under the entrance spotlight; a different one each visit.
  (async () => {
    try {
      const { total } = await api.cards({ texture: 'real', limit: 1 });
      if (!total) return;
      const { items } = await api.cards({ texture: 'real', limit: 1, offset: Math.floor(Math.random() * total) });
      featured = await api.card(items[0].id);
    } catch {
      // the hall works without a showpiece
    }
  })();

  const wings = $derived.by(() => {
    if (!overview) return [];
    const bySeries = new Map();
    for (const set of overview.sets) {
      const wing = bySeries.get(set.series) ?? { series: set.series, seriesZh: set.seriesZh, sets: [], cards: 0, from: set.year, to: set.year };
      wing.sets.push(set);
      wing.cards += set.cardCount;
      wing.from = Math.min(wing.from ?? set.year, set.year ?? wing.from);
      wing.to = Math.max(wing.to ?? set.year, set.year ?? wing.to);
      bySeries.set(set.series, wing);
    }
    return [...bySeries.values()].sort((a, b) => a.sets[0].releaseDate.localeCompare(b.sets[0].releaseDate));
  });

  const years = $derived(overview?.sets.length ? [overview.sets[0].year, overview.sets.at(-1).year] : null);
  const count = (value) => value.toLocaleString('en-US');
  const month = (date) => (date ? date.slice(0, 7).replace('-', '.') : '');
  const anchor = (series) => `wing-${series.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

  function jump(event, series) {
    event.preventDefault();
    document.getElementById(anchor(series))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
</script>

<div class="page">
  {#if failed}
    <div class="empty">
      <h2>{L('Cannot reach the museum', '无法连接到收藏馆')}</h2>
      <p>{L('Check that the app is still running, then refresh the page.', '请确认应用容器仍在运行，然后刷新页面。')}</p>
    </div>
  {:else if overview && !overview.ready}
    <div class="empty">
      <h2>{L('The museum is still empty', '展厅还是空的')}</h2>
      <p>{L('No cards have been downloaded yet. An administrator can download them under Settings → Back office.', '还没有下载卡牌。管理员可以在「设置 → 管理后台」里下载。')}</p>
    </div>
  {:else if overview}
    <section class="hero">
      <div class="intro">
        <p class="label">{L('Private collection', '私人收藏')} · {years?.[0]} — {years?.[1]}</p>
        {#if settings.language === 'zh'}<h1><em>卡牌</em>博物馆</h1>{:else}<h1>The <em>Card</em> Museum</h1>{/if}
        <p class="lead">{L('A tableful of Pokémon cards, laid out by year. Pick one up and take a look.', '一桌子的宝可梦卡牌，按年代摆开。挑一张，拿起来看。')}</p>
        <dl class="stats">
          <div><dt class="label">{L('Cards', '展品')}</dt><dd>{count(overview.cards)}</dd></div>
          <div><dt class="label">{L('Sets', '系列')}</dt><dd>{overview.sets.length}</dd></div>
          <div><dt class="label">{L('Series', '展区')}</dt><dd>{wings.length}</dd></div>
        </dl>
        <nav class="index" aria-label={L('Series', '展区')}>
          {#each wings as wing (wing.series)}
            <a href="#{anchor(wing.series)}" onclick={(event) => jump(event, wing.series)}>
              <span>{seriesOf(wing)}</span>
              <span class="label">{wing.from}</span>
            </a>
          {/each}
        </nav>
      </div>

      {#if featured}
        <figure class="showpiece">
          <button
            class="frame"
            class:away={route.query.card === featured.id}
            data-card={featured.id}
            onclick={(event) => openCard(featured.id, event.currentTarget)}
            aria-label={L(`View ${nameOf(featured)}`, `查看 ${nameOf(featured)}`)}
          >
            <HoloCard card={featured} variant={featured.variants[0]} mode="ambient" />
          </button>
          <figcaption>
            <span class="label">{L('Today’s showpiece', '今日展品')}</span>
            <span class="title">{nameOf(featured)}</span>
            <span class="label">{setNameOf(featured)} · {featured.year}</span>
          </figcaption>
        </figure>
      {/if}
    </section>

    {#each wings as wing (wing.series)}
      <section class="wing" id={anchor(wing.series)}>
        <header>
          <h2>{seriesOf(wing)}</h2>
          <p class="label">
            {wing.from === wing.to ? wing.from : `${wing.from} — ${wing.to}`} ·
            {L(`${some(wing.sets.length, 'set')} · ${some(wing.cards, 'card')}`, `${wing.sets.length} 个系列 · ${count(wing.cards)} 张`)}
          </p>
        </header>
        <ul>
          {#each wing.sets as set (set.id)}
            <li>
              <a href={href(['set', set.id])}>
                <span class="logo">
                  {#if set.logo}
                    <img src={media(set.logo)} alt="" loading="lazy" decoding="async" />
                  {:else}
                    <span class="fallback">{nameOf(set)}</span>
                  {/if}
                </span>
                <span class="name">{nameOf(set)}</span>
                <span class="label">{month(set.releaseDate)} · {L(some(set.cardCount, 'card'), `${set.cardCount} 张`)}</span>
              </a>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  {/if}
</div>

<style>
  .hero {
    display: grid;
    grid-template-columns: minmax(0, 1.25fr) minmax(220px, 0.75fr);
    gap: clamp(24px, 6vw, 96px);
    align-items: center;
    min-height: min(70vh, 720px);
    padding-bottom: clamp(32px, 6vw, 72px);
  }

  .intro {
    display: grid;
    gap: clamp(16px, 2.2vw, 26px);
    animation: rise 0.9s var(--ease) both;
  }

  h1 {
    font-size: clamp(56px, 10vw, 156px);
    line-height: 0.9;
    letter-spacing: -0.02em;
  }
  /* a yellow strip of tape under one word */
  h1 em {
    position: relative;
    z-index: 0;
    padding: 0 0.08em;
    color: var(--accent-ink);
  }
  h1 em::before {
    content: '';
    position: absolute;
    inset: 0.16em -0.04em 0.02em;
    z-index: -1;
    transform: skewX(-9deg) rotate(-1.2deg);
    border-radius: 0.06em;
    background: var(--accent);
    box-shadow: 0 0.03em 0 #3b2f1433;
  }

  .lead {
    max-width: 30em;
    font-size: clamp(16px, 1.5vw, 20px);
    color: var(--ink-soft);
  }

  .stats {
    display: flex;
    gap: clamp(24px, 4vw, 56px);
    margin: 0;
  }
  .stats dd {
    margin: 4px 0 0;
    font: italic 800 clamp(30px, 3.6vw, 50px) / 1 var(--font-display);
    font-variant-numeric: tabular-nums;
  }

  .index {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    max-width: 780px;
  }
  .index a {
    display: inline-flex;
    align-items: baseline;
    gap: 8px;
    padding: 8px 14px;
    border: 2px solid var(--line-strong);
    border-radius: 12px;
    background: var(--wall-raised);
    box-shadow: 0 2px 0 var(--shade-edge);
    font: 700 15px/1 var(--font-display);
    transition: border-color 0.2s, background 0.2s, color 0.2s, transform 0.25s var(--ease);
  }
  .index a:hover {
    border-color: var(--ink);
    background: var(--ink);
    color: var(--on-ink);
    transform: translateY(-2px);
  }
  .index a:hover .label {
    color: var(--accent);
  }
  .index .label {
    font-size: 11px;
  }

  .showpiece {
    margin: 0;
    display: grid;
    gap: 22px;
    justify-items: center;
    animation: rise 1.1s 0.15s var(--ease) both;
  }
  .frame {
    width: min(100%, 340px);
    padding: 0;
    border: 0;
    background: none;
    rotate: 3deg;
    filter: drop-shadow(0 26px 22px var(--shade-deep));
    transition: rotate 0.5s var(--ease);
  }
  .frame:hover {
    rotate: 0deg;
  }
  /* held up in the viewer: not on the table for now */
  .frame.away {
    visibility: hidden;
  }
  figcaption {
    display: grid;
    gap: 6px;
    justify-items: center;
    text-align: center;
  }
  figcaption .title {
    font: italic 800 26px/1.1 var(--font-display);
  }

  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(24px);
    }
  }

  .wing {
    padding: clamp(28px, 4vw, 52px) 0;
    border-top: 2px dashed var(--line-strong);
    scroll-margin-top: calc(var(--nav-height) + 12px);
    content-visibility: auto;
    contain-intrinsic-size: auto 420px;
  }
  .wing header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px 24px;
    margin-bottom: clamp(18px, 2.6vw, 30px);
  }
  .wing h2 {
    font-size: clamp(34px, 5vw, 66px);
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 210px), 1fr));
    gap: clamp(12px, 1.6vw, 22px);
  }
  /* each set is a paper tag sewn onto the cloth */
  li a {
    display: grid;
    gap: 8px;
    height: 100%;
    padding: 20px 18px 18px;
    border-radius: 14px;
    background: var(--wall-raised);
    box-shadow: var(--shadow-card);
    outline: 2px dashed var(--line-strong);
    outline-offset: -8px;
    transition: transform 0.35s var(--ease), box-shadow 0.35s var(--ease), outline-color 0.25s;
  }
  li a:hover {
    transform: translateY(-5px) rotate(-0.8deg);
    box-shadow: var(--shadow-lift);
    outline-color: var(--gold);
  }
  .logo {
    display: grid;
    place-items: center;
    height: 84px;
    margin-bottom: 6px;
  }
  .logo img {
    max-height: 84px;
    width: auto;
    max-width: 100%;
    object-fit: contain;
    filter: drop-shadow(0 3px 4px var(--shade-soft));
  }
  .fallback {
    font: italic 800 22px/1.1 var(--font-display);
    text-align: center;
    color: var(--ink-soft);
  }
  .name {
    font: 700 17px/1.2 var(--font-display);
  }

  @media (max-width: 720px) {
    .hero {
      grid-template-columns: 1fr;
      min-height: 0;
    }
    .showpiece {
      order: -1;
    }
    .frame {
      width: min(58vw, 250px);
    }
    ul {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    li a {
      padding: 16px 14px 14px;
    }
    .logo {
      height: 60px;
    }
    .logo img {
      max-height: 60px;
    }
  }
</style>
