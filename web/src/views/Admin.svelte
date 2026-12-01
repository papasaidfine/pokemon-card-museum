<!-- The back office, for administrators: the card library and the accounts. -->
<script>
  import { href } from '../lib/router.svelte.js';
  import { isAdmin } from '../lib/session.js';
  import AdminLibrary from './AdminLibrary.svelte';
  import AdminUsers from './AdminUsers.svelte';

  /** @type {{tab?: string}} */
  let { tab = 'library' } = $props();

  const TABS = [
    { key: 'library', label: '卡库', path: ['admin'] },
    { key: 'users', label: '用户', path: ['admin', 'users'] },
  ];
</script>

{#if !isAdmin()}
  <div class="page empty">
    <h2>这里只对管理员开放</h2>
    <p><a class="btn" href="#/">回到展厅</a></p>
  </div>
{:else}
  <div class="page">
    <header class="page-head">
      <p class="label">管理后台</p>
      <div class="row">
        <h1>{TABS.find((candidate) => candidate.key === tab)?.label ?? '卡库'}</h1>
        <nav class="tabs" aria-label="管理后台">
          {#each TABS as option (option.key)}
            <a class="btn" href={href(option.path)} aria-current={option.key === tab ? 'page' : undefined} aria-pressed={option.key === tab}>
              {option.label}
            </a>
          {/each}
        </nav>
      </div>
    </header>

    {#if tab === 'users'}
      <AdminUsers />
    {:else}
      <AdminLibrary />
    {/if}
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
  .tabs {
    display: flex;
    gap: 8px;
  }
</style>
