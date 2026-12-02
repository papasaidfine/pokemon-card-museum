<!-- Per-card collection actions shown on the placard: favorite, wishlist, owned count, add to binder. -->
<script>
  import { api } from '../lib/api.js';
  import { href } from '../lib/router.svelte.js';
  import { L } from '../lib/settings.svelte.js';

  let { cardId } = $props();

  let state = $state(null);
  let binders = $state.raw([]);
  let notice = $state('');
  let failed = $state(false);

  $effect(() => {
    const wanted = cardId;
    state = null;
    notice = '';
    Promise.all([api.get(`/collection/cards/${encodeURIComponent(wanted)}`), api.get('/binders')]).then(
      ([cardState, binderList]) => {
        if (wanted !== cardId) return;
        state = cardState;
        binders = binderList;
        failed = false;
      },
      () => (failed = true),
    );
  });

  async function update(changes) {
    // Show the change at once; the server's answer then confirms (or corrects) it.
    state = { ...state, ...changes };
    try {
      state = await api.put(`/collection/cards/${encodeURIComponent(cardId)}`, changes);
      failed = false;
    } catch {
      failed = true;
    }
  }

  async function addToBinder(event) {
    const id = Number(event.currentTarget.value);
    event.currentTarget.value = '';
    if (!id) return;
    const binder = binders.find((candidate) => candidate.id === id);
    try {
      const { position } = await api.post(`/binders/${id}/cards`, { cardId });
      state = { ...state, binders: [...new Set([...state.binders, id])] };
      const page = Math.floor(position / 9) + 1;
      notice = L(`Added to “${binder.name}”, page ${page}`, `已放入《${binder.name}》第 ${page} 页`);
      failed = false;
    } catch {
      failed = true;
    }
  }
</script>

{#if state}
  <div class="controls">
    <div class="row">
      <button class="btn" aria-pressed={state.favorite} onclick={() => update({ favorite: !state.favorite })}>
        <span aria-hidden="true">{state.favorite ? '♥' : '♡'}</span> {L('Favorite', '最爱')}
      </button>
      <button class="btn" aria-pressed={state.wishlist} onclick={() => update({ wishlist: !state.wishlist })}>
        <span aria-hidden="true">{state.wishlist ? '★' : '☆'}</span> {L('Wishlist', '愿望单')}
      </button>
      <span class="owned" class:has={state.owned > 0}>
        <span class="label">{L('Owned', '拥有')}</span>
        <button class="btn ghost" onclick={() => update({ owned: state.owned - 1 })} disabled={state.owned <= 0} aria-label={L('One fewer owned', '减少拥有数量')}>−</button>
        <output aria-live="polite">{state.owned}</output>
        <button class="btn ghost" onclick={() => update({ owned: state.owned + 1 })} aria-label={L('One more owned', '增加拥有数量')}>+</button>
      </span>
    </div>

    {#if binders.length}
      <select class="field" onchange={addToBinder} aria-label={L('Add to a binder', '放入收藏册')}>
        <option value="">{L('Add to a binder…', '放入收藏册…')}</option>
        {#each binders as binder (binder.id)}
          <option value={binder.id}>{binder.name}{state.binders.includes(binder.id) ? L(' (already in it)', '（已在其中）') : ''}</option>
        {/each}
      </select>
    {:else}
      <a class="hint" href={href(['binders'])}>{L('No binders yet. Make one →', '还没有收藏册，去创建一本 →')}</a>
    {/if}

    {#if notice}<p class="notice" role="status">{notice}</p>{/if}
    {#if failed}<p class="notice error" role="alert">{L('That was not saved. Check the connection to the museum and try again.', '没有保存成功，请检查与收藏馆的连接后重试。')}</p>{/if}
  </div>
{/if}

<style>
  .controls {
    display: grid;
    gap: 10px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .row .btn {
    min-height: 38px;
    padding: 0 14px;
    font-size: 14px;
  }
  .owned {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding-left: 14px;
    border: 1px solid var(--line-strong);
    border-radius: 999px;
  }
  .owned.has {
    border-color: var(--gold);
  }
  .owned .btn {
    width: 34px;
    min-height: 36px;
    padding: 0;
    font-size: 17px;
  }
  output {
    min-width: 22px;
    text-align: center;
    font: 500 14px var(--font-mono);
  }
  .owned.has output {
    color: var(--gold);
  }
  select {
    width: 100%;
    font-size: 14px;
  }
  .hint {
    font-size: 13px;
    color: var(--ink-soft);
  }
  .hint:hover {
    color: var(--gold);
  }
  .notice {
    font-size: 13px;
    color: var(--gold);
  }
  .notice.error {
    color: var(--danger);
  }
</style>
