<!-- The door: shown instead of the museum until someone signs in. It loads nothing from the library. -->
<script>
  import { session, signIn } from '../lib/session.js';
  import { choose, L, settings } from '../lib/settings.svelte.js';

  let username = $state('');
  let password = $state('');
  let busy = $state(false);
  // What went wrong with the last attempt: an HTTP status, or 'offline'.
  let failure = $state(null);

  const error = $derived(
    failure === null
      ? ''
      : failure === 401
        ? L('Wrong user name or password.', '用户名或密码不对。')
        : failure === 429
          ? L('Too many attempts. Try again in 15 minutes.', '尝试次数太多，请过 15 分钟再试。')
          : failure === 'offline'
            ? L('Cannot reach the museum. Check that the app is still running.', '连接不上展馆，请确认应用仍在运行。')
            : L('Sign-in failed. Try again later.', '登录失败，请稍后再试。'),
  );

  async function submit(event) {
    event.preventDefault();
    busy = true;
    failure = null;
    try {
      const status = await signIn(username, password);
      if (status === 200) return; // the page is reloading into the museum
      failure = status;
    } catch {
      failure = 'offline';
    }
    busy = false;
  }
</script>

<header class="bar"><span class="name">{L('Card Museum', '卡牌博物馆')}</span></header>

<main>
  <form class="ticket" onsubmit={submit}>
    <div class="stub">
      <img src="/favicon.svg" alt="" width="52" height="52" />
      <p class="label">{L('Admit one', '入场券')}</p>
    </div>
    <div class="body">
      <p class="label">{L('Admission by account', '凭账号入场')}</p>
      <h1>{L('Sign in', '登录')}</h1>
      {#if !session.ready}
        <p class="notice error" role="alert">
          {#if settings.language === 'zh'}
            还没有管理员账号。在 <code>.env</code> 里设置 <code>ADMIN_PASSWORD</code>（至少 8 位），然后重新创建容器。
          {:else}
            There is no administrator account yet. Set <code>ADMIN_PASSWORD</code> (at least 8 characters) in <code>.env</code>, then
            re-create the container.
          {/if}
        </p>
      {/if}
      <label>
        <span class="label">{L('User name', '用户名')}</span>
        <input class="field" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" bind:value={username} required />
      </label>
      <label>
        <span class="label">{L('Password', '密码')}</span>
        <input class="field" type="password" name="password" autocomplete="current-password" bind:value={password} required />
      </label>
      {#if error}<p class="notice error" role="alert">{error}</p>{/if}
      <button class="btn primary" disabled={busy}>{L('Enter the museum', '进入展厅')}</button>
      <p class="hint">
        {L('Accounts are created by the administrator.', '账号由管理员创建。')}
        <!-- the settings are behind the door; the language is the one choice needed in front of it -->
        <button class="language" type="button" onclick={() => choose('language', settings.language === 'zh' ? 'en' : 'zh')}>
          {settings.language === 'zh' ? 'English' : '中文'}
        </button>
      </p>
    </div>
  </form>
</main>

<style>
  .bar {
    display: flex;
    align-items: center;
    justify-content: center;
    height: var(--nav-height);
    padding-top: env(safe-area-inset-top);
    background: var(--bar);
    box-shadow: 0 3px 0 var(--accent), 0 10px 18px -10px var(--shade-deep);
  }
  .name {
    font: italic 800 26px/1 var(--font-display);
    font-synthesis: weight;
    letter-spacing: 0.01em;
    text-transform: uppercase;
    color: var(--accent);
  }

  main {
    display: grid;
    place-items: center;
    min-height: calc(100svh - var(--nav-height));
    padding: 24px var(--gutter) 12vh;
  }

  /* an admission ticket: a stub torn along a perforation, and the part you keep */
  .ticket {
    display: grid;
    grid-template-columns: 124px 1fr;
    width: min(560px, 100%);
    border: 2px solid var(--ink);
    border-radius: 18px;
    background: var(--wall-raised);
    box-shadow: var(--shadow-lift);
    overflow: hidden;
  }
  .stub {
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 14px;
    border-right: 2px dashed var(--line-strong);
    background: var(--accent);
  }
  .stub .label {
    writing-mode: vertical-rl;
    letter-spacing: 0.3em;
    color: var(--accent-ink);
  }
  .body {
    display: grid;
    gap: 14px;
    padding: clamp(22px, 5vw, 34px);
  }
  h1 {
    margin-bottom: 4px;
    font-size: clamp(38px, 8vw, 56px);
  }
  label {
    display: grid;
    gap: 6px;
  }
  .field {
    width: 100%;
    font-size: 16px; /* smaller text makes iOS zoom the page on focus */
  }
  .btn {
    min-height: 48px;
    margin-top: 6px;
    font-size: 17px;
  }
  .notice {
    font-size: 14px;
    line-height: 1.5;
  }
  .notice.error {
    color: var(--danger);
  }
  code {
    font-size: 0.95em;
  }
  .hint {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    font-size: 13px;
    color: var(--ink-faint);
  }
  .language {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--ink-soft);
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }

  @media (max-width: 520px) {
    .ticket {
      grid-template-columns: 1fr;
    }
    .stub {
      grid-auto-flow: column;
      align-items: center;
      padding: 14px;
      border-right: 0;
      border-bottom: 2px dashed var(--line-strong);
    }
    .stub .label {
      writing-mode: horizontal-tb;
    }
  }
</style>
