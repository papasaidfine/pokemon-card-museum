<!-- One's own account: change the password. -->
<script>
  import { api } from '../lib/api.js';
  import { session } from '../lib/session.js';

  const MIN = 8;
  const user = session.user;

  let current = $state('');
  let next = $state('');
  let again = $state('');
  let busy = $state(false);
  let message = $state('');
  let error = $state('');

  const problem = $derived(
    next && next.length < MIN ? `新密码至少 ${MIN} 位。` : again && next !== again ? '两次输入的新密码不一样。' : '',
  );

  async function save(event) {
    event.preventDefault();
    message = '';
    error = '';
    busy = true;
    try {
      await api.put('/account/password', { current, next });
      current = next = again = '';
      message = '密码已修改。其他设备需要用新密码重新登录。';
    } catch (failure) {
      error = failure.status === 400 ? '当前密码不对。' : `修改失败：${failure.message}`;
    }
    busy = false;
  }
</script>

<div class="page">
  <header class="page-head">
    <p class="label">账号</p>
    <h1>{user.username}</h1>
  </header>

  {#if user.managed}
    <p class="managed">
      这个管理员账号的用户名和密码由服务器的 <code>.env</code> 设置（<code>ADMIN_USERNAME</code> / <code>ADMIN_PASSWORD</code>）。要修改密码，请编辑 <code>.env</code> 后重新创建容器。
    </p>
  {:else}
    <form onsubmit={save}>
      <h2>修改密码</h2>
      <label>
        <span class="label">当前密码</span>
        <input class="field" type="password" autocomplete="current-password" bind:value={current} required />
      </label>
      <label>
        <span class="label">新密码（至少 {MIN} 位）</span>
        <input class="field" type="password" autocomplete="new-password" bind:value={next} required />
      </label>
      <label>
        <span class="label">再输一次新密码</span>
        <input class="field" type="password" autocomplete="new-password" bind:value={again} required />
      </label>
      {#if problem || error}<p class="notice error" role="alert">{problem || error}</p>{/if}
      {#if message}<p class="notice" role="status">{message}</p>{/if}
      <button class="btn primary" disabled={busy || !current || !next || !again || Boolean(problem)}>保存新密码</button>
    </form>
  {/if}
</div>

<style>
  form {
    display: grid;
    gap: 14px;
    max-width: 420px;
  }
  h2 {
    font-size: 26px;
  }
  label {
    display: grid;
    gap: 6px;
  }
  .field {
    width: 100%;
    font-size: 16px;
  }
  .btn {
    justify-self: start;
  }
  .notice {
    font-size: 14px;
    color: var(--gold);
  }
  .notice.error {
    color: var(--danger);
  }
  .managed {
    max-width: 60ch;
    line-height: 1.7;
    color: var(--ink-soft);
  }
</style>
