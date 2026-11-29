<!-- The collection room: the shelf of binders, plus favorites / owned / wishlist. -->
<script>
  import CardGrid from '../components/CardGrid.svelte';
  import { api, media } from '../lib/api.js';
  import { href, route, setQuery } from '../lib/router.svelte.js';
  import { BINDER_COLORS, coverColor } from '../lib/binders.js';

  const LISTS = [
    { key: 'favorites', label: '最爱', count: 'favorites', empty: '在任意卡牌的展品说明里点“最爱”，它就会出现在这里。' },
    { key: 'owned', label: '已拥有', count: 'owned', empty: '在卡牌的展品说明里记录拥有数量，它就会出现在这里。' },
    { key: 'wishlist', label: '愿望单', count: 'wishlist', empty: '把想要的卡牌加入愿望单，它就会出现在这里。' },
  ];

  let binders = $state.raw(null);
  let summary = $state(null);
  let cards = $state.raw(null);
  let creating = $state(false);
  let name = $state('');
  let color = $state(BINDER_COLORS[0].key);
  let message = $state('');
  let error = $state('');
  let fileInput = $state();

  const list = $derived(LISTS.find((candidate) => candidate.key === route.query.list) ?? LISTS[0]);

  async function refresh() {
    try {
      [binders, summary] = await Promise.all([api.get('/binders'), api.get('/collection/summary')]);
    } catch {
      error = '无法读取收藏数据，请确认应用仍在运行。';
    }
  }

  $effect(() => {
    const key = list.key;
    // Re-read the list whenever the card viewer closes, since it may have changed things.
    route.query.card;
    api.get(`/collection/lists/${key}`).then((slots) => {
      if (key === list.key) cards = slots.filter((slot) => slot.card).map((slot) => ({ ...slot.card, owned: slot.owned }));
    });
    if (!route.query.card) refresh();
  });

  async function create(event) {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      const binder = await api.post('/binders', { name, color });
      location.hash = href(['binder', String(binder.id)]);
    } catch (failure) {
      error = failure.message;
    }
  }

  async function importFile(event) {
    const [file] = event.currentTarget.files;
    event.currentTarget.value = '';
    if (!file) return;
    message = '';
    error = '';
    try {
      const data = JSON.parse(await file.text());
      const replace = confirm(
        '要用这个文件“替换”当前的全部收藏数据吗？\n\n确定 = 替换（现有的收藏册、最爱、拥有记录会被清除）\n取消 = 合并（保留现有数据，文件里的收藏册作为新的收藏册加入）',
      );
      const result = await api.post('/collection/import', { data, mode: replace ? 'replace' : 'merge' });
      message = `已导入 ${result.cards} 条卡牌记录和 ${result.binders} 本收藏册。`;
      await refresh();
      setQuery({ list: list.key }, { replace: true });
    } catch (failure) {
      error = failure instanceof SyntaxError ? '这个文件不是有效的收藏数据文件。' : `导入失败：${failure.message}`;
    }
  }
</script>

<div class="page">
  <header class="page-head">
    <p class="label">我的收藏</p>
    <div class="row">
      <h1>收藏册</h1>
      <span class="actions">
        <a class="btn" href="/api/collection/export" download>导出备份</a>
        <button class="btn" onclick={() => fileInput.click()}>导入</button>
        <input bind:this={fileInput} type="file" accept="application/json,.json" hidden onchange={importFile} />
      </span>
    </div>
    {#if message}<p class="notice" role="status">{message}</p>{/if}
    {#if error}<p class="notice error" role="alert">{error}</p>{/if}
  </header>

  <ul class="shelf">
    {#each binders ?? [] as binder (binder.id)}
      <li>
        <a class="book" href={href(['binder', String(binder.id)])} style:--cover={coverColor(binder.color)}>
          <span class="cover">
            {#if binder.cover}<img src={media(binder.cover)} alt="" loading="lazy" />{/if}
          </span>
          <span class="name">{binder.name}</span>
          <span class="label">{binder.cardCount} 张</span>
        </a>
      </li>
    {/each}
    <li>
      {#if creating}
        <form class="new" onsubmit={create}>
          <!-- svelte-ignore a11y_autofocus -->
          <input class="field" bind:value={name} placeholder="收藏册名称" maxlength="80" aria-label="收藏册名称" autofocus />
          <div class="swatches" role="radiogroup" aria-label="封面颜色">
            {#each BINDER_COLORS as option (option.key)}
              <button
                type="button"
                role="radio"
                aria-checked={color === option.key}
                aria-label={option.label}
                title={option.label}
                style:--cover={option.value}
                onclick={() => (color = option.key)}
              ></button>
            {/each}
          </div>
          <div class="row">
            <button class="btn primary" disabled={!name.trim()}>创建</button>
            <button class="btn ghost" type="button" onclick={() => (creating = false)}>取消</button>
          </div>
        </form>
      {:else}
        <button class="book add" onclick={() => (creating = true)}>
          <span class="cover"><span class="plus">+</span></span>
          <span class="name">新建收藏册</span>
          <span class="label">3 × 3 卡位</span>
        </button>
      {/if}
    </li>
  </ul>

  <section>
    <div class="tabs" role="tablist">
      {#each LISTS as option (option.key)}
        <button
          class="btn"
          role="tab"
          aria-selected={option === list}
          aria-pressed={option === list}
          onclick={() => {
            cards = null;
            setQuery({ list: option.key }, { replace: true });
          }}
        >
          {option.label}
          {#if summary}<span class="label">{summary[option.count]}</span>{/if}
        </button>
      {/each}
      {#if summary && list.key === 'owned' && summary.copies > summary.owned}
        <span class="label">共 {summary.copies} 张实体卡</span>
      {/if}
    </div>

    {#if cards && !cards.length}
      <p class="empty">{list.empty}</p>
    {:else if cards}
      {#key list.key}<CardGrid items={cards} caption="name" />{/key}
    {/if}
  </section>
</div>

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
    gap: 8px;
  }
  .notice {
    color: var(--gold);
    font-size: 14px;
  }
  .notice.error {
    color: var(--danger);
  }

  .shelf {
    margin: 0 0 clamp(36px, 6vw, 72px);
    padding: 0;
    list-style: none;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(46%, 190px), 1fr));
    gap: clamp(18px, 3vw, 36px) clamp(14px, 2vw, 28px);
  }

  .book {
    display: grid;
    gap: 4px;
    width: 100%;
    padding: 0;
    border: 0;
    background: none;
    text-align: left;
  }
  .cover {
    position: relative;
    display: grid;
    place-items: center;
    aspect-ratio: 0.78;
    margin-bottom: 10px;
    border-radius: 6px 12px 12px 6px;
    /* leather cover with a stitched spine */
    background:
      linear-gradient(90deg, #0006 0 7%, #fff1 7.5% 8%, transparent 9%),
      radial-gradient(120% 90% at 30% 10%, #fff2, transparent 60%),
      var(--cover, #5a1f24);
    box-shadow: inset 0 0 0 1px #fff1, inset -8px 0 18px -8px #0008, 0 14px 20px -14px var(--shade-heavy);
    transition: transform 0.4s var(--ease), box-shadow 0.4s var(--ease);
  }
  .cover img {
    width: 52%;
    border-radius: 4.55% / 3.5%;
    transform: rotate(-4deg);
    box-shadow: 0 10px 18px -8px #000;
  }
  @media (hover: hover) {
    .book:hover .cover {
      transform: translateY(-6px) rotate(-1deg);
      box-shadow: inset 0 0 0 1px #fff2, inset -8px 0 18px -8px #0008, 0 26px 30px -18px var(--shade-heavy);
    }
  }
  .name {
    font: 700 19px/1.15 var(--font-display);
  }
  .add .cover {
    background: none;
    border: 1px dashed var(--line-strong);
    box-shadow: none;
  }
  .plus {
    font: 200 48px/1 var(--font-display);
    color: var(--ink-faint);
  }
  .add:hover .plus {
    color: var(--gold);
  }

  .new {
    display: grid;
    gap: 12px;
    align-content: start;
  }
  .new .field {
    width: 100%;
  }
  .new .row {
    justify-content: flex-start;
    gap: 6px;
  }
  .swatches {
    display: flex;
    gap: 8px;
  }
  .swatches button {
    width: 28px;
    height: 28px;
    border-radius: 50%;
    border: 2px solid transparent;
    background: var(--cover);
    box-shadow: 0 0 0 1px var(--line-strong);
  }
  .swatches button[aria-checked='true'] {
    border-color: var(--wall);
    box-shadow: 0 0 0 2px var(--accent);
  }

  .tabs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 0 0 clamp(18px, 3vw, 28px);
    margin-bottom: clamp(18px, 3vw, 28px);
    border-bottom: 1px solid var(--line);
  }
  .tabs .btn .label {
    color: inherit;
    opacity: 0.7;
  }
  .empty {
    padding: 8vh 0;
  }
</style>
