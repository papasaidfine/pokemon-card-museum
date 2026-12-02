<!-- Accounts: who may enter. Each account has its own collection; deleting one deletes that too. -->
<script>
  import { api } from '../lib/api.js';
  import { session } from '../lib/session.js';
  import { L, settings, some } from '../lib/settings.svelte.js';

  const MIN = 8;
  const NAME = /^[\p{L}\p{N}._-]{1,32}$/u;
  const ROLE_LABELS = { admin: ['Administrator', '管理员'], member: ['Member', '成员'] };
  const roleName = (role) => L(...ROLE_LABELS[role]);

  let users = $state.raw(null);
  let error = $state('');
  let message = $state('');

  let username = $state('');
  let password = $state('');
  let role = $state('member');
  let busy = $state(false);

  // The row whose password is being reset, and the new password typed for it.
  let resetting = $state(null);
  let resetPassword = $state('');

  const problem = $derived(
    username && !NAME.test(username.trim())
      ? L('A user name may use letters, digits, dots, hyphens and underscores, 32 characters at most.', '用户名只能用字母、数字、点、短横线和下划线，最多 32 个字符。')
      : password && password.length < MIN
        ? L(`The password needs at least ${MIN} characters.`, `密码至少 ${MIN} 位。`)
        : '',
  );

  async function refresh() {
    try {
      users = await api.get('/admin/users');
    } catch (failure) {
      error = L(`Could not load the accounts: ${failure.message}`, `读取用户列表失败：${failure.message}`);
    }
  }
  refresh();

  /** Run one change, then show the list as it is now. */
  async function change(work, done) {
    error = '';
    message = '';
    try {
      await work();
      message = done;
    } catch (failure) {
      error = failure.status === 409
        ? L('That user name is already taken.', '这个用户名已经有人用了。')
        : L(`That did not work: ${failure.message}`, `没有成功：${failure.message}`);
    }
    await refresh();
  }

  async function create(event) {
    event.preventDefault();
    busy = true;
    const name = username.trim();
    await change(async () => {
      await api.post('/admin/users', { username: name, password, role });
      username = password = '';
      role = 'member';
    }, L(`Account ${name} created. Give them the user name and password and they can sign in.`, `已创建账号 ${name}。把用户名和密码告诉对方即可登录。`));
    busy = false;
  }

  async function saveReset(event, user) {
    event.preventDefault();
    await change(async () => {
      await api.put(`/admin/users/${user.id}`, { password: resetPassword });
      resetting = null;
      resetPassword = '';
    }, L(`Password reset for ${user.username}. All their devices need to sign in again.`, `${user.username} 的密码已重设，对方的所有设备都需要重新登录。`));
  }

  function setRole(user, next) {
    change(() => api.put(`/admin/users/${user.id}`, { role: next }), L(`${user.username} is now ${next === 'admin' ? 'an administrator' : 'a member'}.`, `${user.username} 现在是${ROLE_LABELS[next][1]}。`));
  }

  function remove(user) {
    const hasCollection = user.cards || user.binders;
    const question = L(
      `Delete the account “${user.username}”?\n\n${hasCollection ? `Their collection (${some(user.cards, 'card record')}, ${some(user.binders, 'binder')}) is deleted with it. ` : ''}This cannot be undone.`,
      `删除账号「${user.username}」？\n\n${hasCollection ? `对方的收藏（${user.cards} 条卡牌记录、${user.binders} 本收藏册）也会一起删除，` : ''}无法恢复。`,
    );
    if (!confirm(question)) return;
    change(() => api.delete(`/admin/users/${user.id}`), L(`Account ${user.username} deleted.`, `已删除账号 ${user.username}。`));
  }

  const date = (iso) => new Date(iso).toLocaleDateString(L('en-US', 'zh-CN'));
</script>

<section>
  <form class="new" onsubmit={create}>
    <h2>{L('New account', '新建账号')}</h2>
    <div class="fields">
      <label>
        <span class="label">{L('User name', '用户名')}</span>
        <input class="field" bind:value={username} autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="32" required />
      </label>
      <label>
        <span class="label">{L(`Password (at least ${MIN} characters)`, `密码（至少 ${MIN} 位）`)}</span>
        <input class="field" type="text" bind:value={password} autocomplete="off" autocapitalize="none" spellcheck="false" required />
      </label>
      <label>
        <span class="label">{L('Role', '角色')}</span>
        <select class="field" bind:value={role}>
          <option value="member">{L('Member: browses, keeps their own collection', '成员：浏览，管理自己的收藏')}</option>
          <option value="admin">{L('Administrator: also manages the library and the accounts', '管理员：另外可以管理卡库和账号')}</option>
        </select>
      </label>
      <button class="btn primary" disabled={busy || !username.trim() || !password || Boolean(problem)}>{L('Create', '创建')}</button>
    </div>
    {#if problem}<p class="notice error" role="alert">{problem}</p>{/if}
  </form>

  {#if error}<p class="notice error" role="alert">{error}</p>{/if}
  {#if message}<p class="notice" role="status">{message}</p>{/if}

  <ul class="users">
    {#each users ?? [] as user (user.id)}
      {@const self = user.id === session.user.id}
      <li>
        <div class="who">
          <strong>{user.username}</strong>
          <span class="label">{roleName(user.role)}{self ? L(' · you', ' · 你自己') : ''}</span>
        </div>
        <p class="about">
          {L(
            `Created ${date(user.createdAt)} · ${some(user.cards, 'card record')} · ${some(user.binders, 'binder')}`,
            `${date(user.createdAt)} 创建 · ${user.cards} 条卡牌记录 · ${user.binders} 本收藏册`,
          )}
        </p>
        {#if user.managed}
          <p class="about">
            {#if settings.language === 'zh'}由服务器的 <code>.env</code> 设置，在那里修改。{:else}Set in the server’s <code>.env</code>; change it there.{/if}
          </p>
        {:else if self}
          <p class="about">{L('Change your own password under Settings → Change password.', '自己的密码在「设置 → 修改密码」里改。')}</p>
        {:else if resetting === user.id}
          <form class="reset" onsubmit={(event) => saveReset(event, user)}>
            <!-- svelte-ignore a11y_autofocus -->
            <input
              class="field"
              type="text"
              bind:value={resetPassword}
              placeholder={L(`New password (at least ${MIN} characters)`, `新密码（至少 ${MIN} 位）`)}
              aria-label={L(`New password for ${user.username}`, `${user.username} 的新密码`)}
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
              autofocus
            />
            <button class="btn primary" disabled={resetPassword.length < MIN}>{L('Save', '保存')}</button>
            <button class="btn ghost" type="button" onclick={() => (resetting = null)}>{L('Cancel', '取消')}</button>
          </form>
        {:else}
          <div class="actions">
            <button class="btn" onclick={() => ((resetting = user.id), (resetPassword = ''))}>{L('Reset password', '重设密码')}</button>
            {#if user.role === 'admin'}
              <button class="btn" onclick={() => setRole(user, 'member')}>{L('Make a member', '改为成员')}</button>
            {:else}
              <button class="btn" onclick={() => setRole(user, 'admin')}>{L('Make an administrator', '设为管理员')}</button>
            {/if}
            <button class="btn danger" onclick={() => remove(user)}>{L('Delete', '删除')}</button>
          </div>
        {/if}
      </li>
    {/each}
  </ul>
</section>

<style>
  section {
    display: grid;
    gap: 22px;
    max-width: 980px;
  }
  h2 {
    font-size: 26px;
  }
  .new {
    display: grid;
    gap: 12px;
    padding: 20px;
    border: 2px solid var(--line-strong);
    border-radius: 16px;
    background: var(--wall-raised);
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    align-items: end;
    gap: 12px;
  }
  label {
    display: grid;
    gap: 6px;
    min-width: 0;
  }
  .field {
    width: 100%;
    font-size: 16px;
  }
  .notice {
    font-size: 14px;
    color: var(--gold);
  }
  .notice.error {
    color: var(--danger);
  }

  .users {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: 10px;
  }
  .users li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 6px 18px;
    padding: 14px 18px;
    border-bottom: 2px dashed var(--line);
  }
  .who {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 12px;
  }
  .who strong {
    font: 800 22px/1.2 var(--font-display);
    font-synthesis: weight;
    overflow-wrap: anywhere;
  }
  .about {
    grid-column: 1;
    font-size: 14px;
    color: var(--ink-soft);
  }
  .actions,
  .reset {
    grid-column: 2;
    grid-row: 1 / span 2;
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }
  .reset .field {
    width: 220px;
  }

  @media (max-width: 720px) {
    .users li {
      grid-template-columns: 1fr;
      padding: 14px 0;
    }
    .actions,
    .reset {
      grid-column: 1;
      grid-row: auto;
      justify-content: flex-start;
      margin-top: 6px;
    }
    .reset .field {
      flex: 1 1 100%;
    }
  }
</style>
