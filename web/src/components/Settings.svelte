<!--
  Behind one button in the bar: the few choices a visitor can make about how the museum
  looks, and their account (the way to the back office, for administrators).
-->
<script>
  import { isAdmin, session, signOut } from '../lib/session.js';
  import { choose, settings } from '../lib/settings.svelte.js';

  const GROUPS = [
    { key: 'names', label: '宝可梦名称', options: [['en', 'English'], ['zh', '中文']] },
    { key: 'theme', label: '外观', options: [['light', '浅色'], ['dark', '深色'], ['system', '跟随系统']] },
  ];

  let open = $state(false);
  let root = $state();

  function outside(event) {
    if (open && !root.contains(event.target)) open = false;
  }
  function keydown(event) {
    if (open && event.key === 'Escape') {
      open = false;
      event.stopPropagation();
    }
  }
</script>

<svelte:window onpointerdown={outside} onkeydown={keydown} />

<div class="settings" bind:this={root}>
  <button class="toggle" onclick={() => (open = !open)} aria-expanded={open} aria-controls="settings-panel" aria-label="设置" title="设置">
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path d="M4 7h8.5M17.5 7H20M4 17h2.5M11.5 17H20" />
      <circle cx="15" cy="7" r="2.5" />
      <circle cx="9" cy="17" r="2.5" />
    </svg>
  </button>

  {#if open}
    <div class="panel" id="settings-panel" role="group" aria-label="设置">
      {#each GROUPS as group (group.key)}
        <div class="group">
          <p class="label" id="setting-{group.key}">{group.label}</p>
          <div class="options" role="radiogroup" aria-labelledby="setting-{group.key}">
            {#each group.options as [value, label] (value)}
              <button
                class="btn"
                role="radio"
                aria-checked={settings[group.key] === value}
                aria-pressed={settings[group.key] === value}
                onclick={() => choose(group.key, value)}
              >
                {label}
              </button>
            {/each}
          </div>
        </div>
      {/each}
      <p class="note">中文名只替换宝可梦的名字，其余文字保持卡面原样。这些选择只保存在这台设备上。</p>
      <div class="group account">
        <p class="label" id="setting-account">账号 · <span class="who">{session.user.username}</span>{isAdmin() ? ' · 管理员' : ''}</p>
        <div class="options" role="group" aria-labelledby="setting-account">
          {#if isAdmin()}<a class="btn" href="#/admin" onclick={() => (open = false)}>管理后台</a>{/if}
          <a class="btn" href="#/account" onclick={() => (open = false)}>修改密码</a>
          <button class="btn" onclick={signOut}>退出登录</button>
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
  .settings {
    display: flex;
    align-items: center;
  }

  .toggle {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    color: #fff;
    transition: color 0.2s, background 0.2s;
  }
  .toggle[aria-expanded='true'] {
    background: #ffffff1f;
    color: var(--accent);
  }
  @media (hover: hover) {
    .toggle:hover {
      color: var(--accent);
    }
  }
  .toggle:focus-visible {
    outline-color: var(--accent);
  }
  svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
  }

  /* a note pinned under the bar */
  .panel {
    position: absolute;
    top: calc(100% + 12px);
    right: var(--gutter);
    width: min(320px, calc(100vw - 2 * var(--gutter)));
    display: grid;
    gap: 16px;
    padding: 18px;
    border: 2px solid var(--ink);
    border-radius: 16px;
    background: var(--wall-raised);
    color: var(--ink);
    box-shadow: var(--shadow-lift);
    animation: drop 0.22s var(--ease);
  }
  @keyframes drop {
    from {
      opacity: 0;
      transform: translateY(-8px);
    }
  }

  .group {
    display: grid;
    gap: 8px;
  }
  .options {
    display: flex;
    gap: 6px;
  }
  .options .btn {
    flex: 1;
    min-height: 40px;
    padding: 0 10px;
  }
  .note {
    font-size: 13px;
    line-height: 1.45;
    color: var(--ink-faint);
  }
  .account {
    padding-top: 16px;
    border-top: 2px dashed var(--line-strong);
  }
  .account .label {
    overflow-wrap: anywhere;
  }
  /* a name is written the way its owner wrote it */
  .who {
    text-transform: none;
    letter-spacing: 0.02em;
    color: var(--ink);
  }

  @media (max-width: 720px) {
    .settings {
      position: absolute;
      right: 6px;
      bottom: 0;
      height: var(--nav-height);
    }
    .panel {
      right: 10px;
      width: min(320px, calc(100vw - 20px));
    }
  }
</style>
