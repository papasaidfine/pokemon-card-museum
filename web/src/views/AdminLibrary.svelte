<!--
  The card library, managed from the browser: sync the card list, choose sets, estimate,
  download, check. Jobs run on the server one at a time and keep going when this page is
  closed; the page just watches.
-->
<script>
  import { SvelteSet } from 'svelte/reactivity';
  import { api, forgetOverview } from '../lib/api.js';
  import { L, nameOf, seriesOf, some } from '../lib/settings.svelte.js';

  // [English, Chinese]
  const JOBS = {
    sync: ['Syncing the card list', '正在同步卡牌目录'],
    survey: ['Counting what is on disk', '正在清点卡库'],
    plan: ['Estimating the download', '正在估算下载量'],
    fetch: ['Downloading', '正在下载'],
    verify: ['Checking files', '正在检查文件'],
    index: ['Rebuilding the card database', '正在重建卡牌数据库'],
  };

  let status = $state.raw(null);
  let error = $state('');
  const selected = new SvelteSet();
  let timer;

  async function refresh() {
    clearTimeout(timer);
    const wasRunning = status?.job?.kind;
    try {
      status = await api.get('/admin/library');
      error = '';
    } catch (failure) {
      error = L(`Could not load the library status: ${failure.message}`, `读取卡库状态失败：${failure.message}`);
    }
    // New cards may be on show now; the rest of the app should ask for the set list again.
    if (wasRunning && !status?.job) forgetOverview();
    if (status?.job) timer = setTimeout(refresh, 1000);
  }

  async function start(kind, options = {}) {
    error = '';
    try {
      status = await api.post('/admin/library/jobs', { kind, ...options });
    } catch (failure) {
      error = failure.status === 409
        ? L('A job is already running. Wait for it to finish, or stop it first.', '已经有任务在运行，等它结束或先停止它。')
        : L(`That did not work: ${failure.message}`, `没有成功：${failure.message}`);
    }
    refresh();
  }

  async function stop() {
    status = await api.delete('/admin/library/jobs/current');
    refresh();
  }

  $effect(() => {
    // The first visit after a restart has nothing to show yet: count what is on disk.
    refresh().then(() => {
      if (status && !status.job && !status.results.survey) start('survey');
    });
    return () => clearTimeout(timer);
  });

  const job = $derived(status?.job ?? null);
  const results = $derived(status?.results ?? {});
  const sets = $derived(results.survey?.sets ?? null);
  // Surveyed, and there is no card list on disk at all: a brand-new library.
  const unsynced = $derived(Boolean(results.survey) && !sets);

  const groups = $derived.by(() => {
    const bySeries = new Map();
    for (const set of sets ?? []) {
      if (!bySeries.has(set.series)) bySeries.set(set.series, []);
      bySeries.get(set.series).push(set);
    }
    return [...bySeries].map(([series, members]) => ({
      series,
      seriesZh: members[0].seriesZh,
      sets: members,
      cards: members.reduce((sum, set) => sum + set.cards, 0),
    }));
  });

  const percent = (set) => (set.expected ? Math.floor((set.present / set.expected) * 100) : 0);
  const complete = (set) => set.expected > 0 && set.present === set.expected;

  const totals = $derived({
    sets: sets?.length ?? 0,
    cards: (sets ?? []).reduce((sum, set) => sum + set.cards, 0),
    complete: (sets ?? []).filter(complete).length,
  });
  const chosen = $derived((sets ?? []).filter((set) => selected.has(set.id)));
  const chosenIds = $derived(chosen.map((set) => set.id));
  const chosenCards = $derived(chosen.reduce((sum, set) => sum + set.cards, 0));

  // An estimate is only shown while it is about exactly what is selected now.
  const plan = $derived.by(() => {
    const result = results.plan;
    if (!result || result.error || result.stopped || !chosen.length) return null;
    const same = result.selection.length === chosen.length && result.selection.every((id) => selected.has(id));
    if (!same) return null;
    const files = Object.values(result.kinds).reduce((sum, kind) => sum + kind.files, 0);
    return { ...result, files, total: result.downloadBytes + result.derivedBytes };
  });

  function toggle(ids, on) {
    for (const id of ids) {
      if (on) selected.add(id);
      else selected.delete(id);
    }
  }
  function choose(ids) {
    selected.clear();
    toggle(ids, true);
  }

  function download() {
    const estimate = plan
      ? L(`About ${size(plan.total)} (${size(status.freeBytes)} free on the disk).`, `约 ${size(plan.total)}（磁盘剩余 ${size(status.freeBytes)}）。`)
      : L('No estimate yet; “Estimate download” gives one first.', '还没有估算大小，可以先点“估算下载量”。');
    const text = L(
      `Download the ${some(chosen.length, 'selected set')} (${some(chosenCards, 'card')})?\n\n${estimate}\n\nThe download runs on the server, so this page can be closed. It can be stopped at any time; downloading again picks up where it left off.`,
      `下载选中的 ${chosen.length} 个系列（${chosenCards} 张卡）？\n\n${estimate}\n\n下载在服务器上进行，可以关掉这个页面。随时可以停止，再点下载会从断点继续。`,
    );
    if (confirm(text)) start('fetch', { sets: chosenIds });
  }

  const size = (bytes) =>
    bytes == null ? L('unknown', '未知') : bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
  const time = (iso) => new Date(iso).toLocaleString(L('en-US', 'zh-CN'), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const count = (value) => (value ?? 0).toLocaleString('en-US');
</script>

<section class="library">
  {#if error}<p class="notice error" role="alert">{error}</p>{/if}

  <dl class="facts">
    <div>
      <dt class="label">{L('On show', '展出中')}</dt>
      <dd>
        <strong>{count(status?.overview.cards)}</strong>
        {L(`cards · ${some(status?.overview.sets?.length ?? 0, 'set')}`, `张卡 · ${status?.overview.sets?.length ?? 0} 个系列`)}
      </dd>
    </div>
    <div>
      <dt class="label">{L('Card list', '卡牌目录')}</dt>
      <dd>
        {#if sets}
          <strong>{count(totals.cards)}</strong>
          {L(`cards · ${some(totals.sets, 'set')}, ${totals.complete} fully downloaded`, `张卡 · ${totals.sets} 个系列，其中 ${totals.complete} 个已下载完整`)}
        {:else if unsynced}
          {L('Not synced yet', '还没有同步')}
        {:else}
          …
        {/if}
      </dd>
    </div>
    <div>
      <dt class="label">{L('Free on disk', '磁盘剩余')}</dt>
      <dd><strong>{size(status?.freeBytes)}</strong></dd>
    </div>
  </dl>

  <div class="tools">
    <button class="btn" disabled={Boolean(job)} onclick={() => start('sync')} title={L('Updates the list of sets and cards from upstream; only a few MB', '从上游更新系列和卡牌清单，只有几 MB')}>{L('Sync card list', '同步卡牌目录')}</button>
    <button class="btn" disabled={Boolean(job) || !sets} onclick={() => start('survey')} title={L('Counts again how much of each set is on disk', '重新统计每个系列已下载了多少')}>{L('Count again', '重新清点')}</button>
    <button class="btn" disabled={Boolean(job) || !sets} onclick={() => start('index')} title={L('Rebuilds the card database from the files on disk', '用磁盘上已有的文件重建卡牌数据库')}>{L('Rebuild database', '重建数据库')}</button>
  </div>

  {#if job}
    <div class="job" role="status">
      <div class="job-head">
        <h2>{L(...JOBS[job.kind])}{job.stopping ? L(' (stopping…)', '（正在停止…）') : ''}</h2>
        <button class="btn danger" disabled={job.stopping} onclick={stop}>{L('Stop', '停止')}</button>
      </div>
      {#if job.kind === 'fetch' && job.progress}
        {@const progress = job.progress}
        <progress max={progress.cards} value={progress.done} aria-label={L('Download progress', '下载进度')}></progress>
        <p class="about">
          {L(
            `${count(progress.done)} / ${some(progress.cards, 'card')} · now on ${progress.set} · ${some(progress.downloaded, 'file')} downloaded (${size(progress.bytes)}) · ${count(progress.skipped)} already there · ${count(progress.failed)} failed`,
            `${count(progress.done)} / ${count(progress.cards)} 张卡 · 当前系列 ${progress.set} · 已下载 ${count(progress.downloaded)} 个文件（${size(progress.bytes)}）· ${count(progress.skipped)} 个已存在 · ${count(progress.failed)} 个失败`,
          )}
        </p>
      {:else}
        <progress aria-label={L('In progress', '进行中')}></progress>
      {/if}
      {#if job.log.length}<pre>{job.log.slice(-6).join('\n')}</pre>{/if}
      <p class="about">{L('The job runs on the server and carries on when this page is closed.', '任务在服务器上运行，关掉这个页面也会继续。')}</p>
    </div>
  {/if}

  <!-- What the last jobs found. -->
  {#if results.sync?.error}<p class="notice error">{L('The sync failed: ', '同步失败：')}{results.sync.error}</p>{/if}
  {#if results.index?.error}<p class="notice error">{L('Rebuilding the database failed: ', '重建数据库失败：')}{results.index.error}</p>{/if}
  {#if results.plan?.error}<p class="notice error">{L('The estimate failed: ', '估算失败：')}{results.plan.error}</p>{/if}
  {#if results.fetch}
    {@const fetched = results.fetch}
    <p class="notice" class:error={Boolean(fetched.error)}>
      <span class="label">{L('Last download', '上次下载')} · {time(fetched.at)}</span>
      {#if fetched.error}
        {L('It failed: ', '出错了：')}{fetched.error}
      {:else}
        {L(
          `Downloaded ${some(fetched.downloaded, 'file')} (${size(fetched.bytes ?? 0)}); ${count(fetched.skipped)} already there, ${count(fetched.failed)} failed.`,
          `下载了 ${count(fetched.downloaded)} 个文件（${size(fetched.bytes ?? 0)}），${count(fetched.skipped)} 个已存在，${count(fetched.failed)} 个失败。`,
        )}
        {#if fetched.stopped}
          {L('Stopped by hand; downloading again picks up where it left off.', '已手动停止，再点下载会从断点继续。')}
        {:else if fetched.failed}
          {L('Download the same sets again to retry the files that failed.', '再下载一次同样的系列即可重试失败的文件。')}
        {/if}
      {/if}
    </p>
  {/if}
  {#if results.verify}
    {@const checked = results.verify}
    <div class="notice" class:error={Boolean(checked.error)}>
      <span class="label">{L('Last check', '上次检查')} · {time(checked.at)}</span>
      {#if checked.error}
        {L('It failed: ', '出错了：')}{checked.error}
      {:else if checked.stopped}
        {L('Stopped by hand.', '已手动停止。')}
      {:else}
        {L(
          `Checked ${some(checked.expected, 'file')}: ${count(checked.missing)} missing, ${count(checked.corrupt)} damaged.`,
          `检查了 ${count(checked.expected)} 个文件：${count(checked.missing)} 个缺失，${count(checked.corrupt)} 个损坏。`,
        )}
        {#if checked.missing}
          {L(`The missing files are in ${checked.missingSets.join(', ')}.`, `缺失的文件在 ${checked.missingSets.join('、')}。`)}
          <button class="link" onclick={() => choose(checked.missingSets)}>{L('Select these sets', '选中这些系列')}</button>{L(
            ', then download once more to fill them in.',
            '，再下载一次即可补齐。',
          )}
        {/if}
        {#if checked.corrupt}
          <span class="files">
            {L('Damaged files (delete them from the card folder, then download again):', '损坏的文件（在卡牌目录里删除它们后重新下载）：')}<br />{checked.corruptFiles.join('\n')}
          </span>
        {/if}
      {/if}
    </div>
  {/if}

  {#if unsynced}
    <div class="empty">
      <h2>{L('The library is still empty', '卡库还是空的')}</h2>
      <p>{L('Sync the card list first (only a few MB); then you can choose the sets to download.', '先同步卡牌目录（只有几 MB），然后就能挑选要下载的系列。')}</p>
      <p><button class="btn primary" disabled={Boolean(job)} onclick={() => start('sync')}>{L('Sync card list', '同步卡牌目录')}</button></p>
    </div>
  {:else if sets}
    <div class="choose">
      <div class="picks">
        <button class="btn" onclick={() => choose(sets.map((set) => set.id))}>{L('Select all', '全选')}</button>
        <button class="btn" onclick={() => choose(sets.filter((set) => !complete(set)).map((set) => set.id))}>{L('Select the incomplete ones', '选中未下载完的')}</button>
        <button class="btn ghost" disabled={!selected.size} onclick={() => selected.clear()}>{L('Clear selection', '清除选择')}</button>
      </div>
      <p class="summary">
        {#if chosen.length}
          {L('Selected:', '已选')} <strong>{chosen.length}</strong>
          {L(`${chosen.length === 1 ? 'set' : 'sets'} · ${some(chosenCards, 'card')}`, `个系列 · ${count(chosenCards)} 张卡`)}
        {:else}
          {L('Tick the sets to work on', '勾选要处理的系列')}
        {/if}
      </p>
      <div class="picks">
        <button class="btn" disabled={Boolean(job) || !chosen.length} onclick={() => start('plan', { sets: chosenIds })}>{L('Estimate download', '估算下载量')}</button>
        <button class="btn primary" disabled={Boolean(job) || !chosen.length} onclick={download}>{L('Download', '下载')}</button>
        <button class="btn" disabled={Boolean(job)} onclick={() => start('verify', { sets: chosen.length ? chosenIds : 'all' })}>
          {chosen.length ? L('Check selected', '检查选中的') : L('Check all', '检查全部')}
        </button>
      </div>
      {#if plan}
        <p class="estimate" class:error={status.freeBytes != null && plan.total > status.freeBytes}>
          <span class="label">{L('Estimate', '估算')}</span>
          {#if plan.files}
            {@const short = status.freeBytes != null && plan.total > status.freeBytes}
            {L(`${some(plan.files, 'file')} to download, about`, `需要下载 ${count(plan.files)} 个文件，约`)}
            <strong>{size(plan.downloadBytes)}</strong>{L(
              `; thumbnails and textures made from them add about ${size(plan.derivedBytes)}. In all about`,
              `；另外会生成约 ${size(plan.derivedBytes)} 的缩略图和纹理。共约`,
            )}
            <strong>{size(plan.total)}</strong>{L(
              `, with ${size(status.freeBytes)} free on the disk${short ? ': not enough room.' : '.'}`,
              `，磁盘剩余 ${size(status.freeBytes)}${short ? '，空间不够。' : '。'}`,
            )}
          {:else}
            {L('The selected sets are already complete; there is nothing to download.', '选中的系列已经下载完整，没有要下载的文件。')}
          {/if}
        </p>
      {/if}
    </div>

    {#each groups as group (group.series)}
      {@const ids = group.sets.map((set) => set.id)}
      {@const picked = ids.filter((id) => selected.has(id)).length}
      <section class="series">
        <label class="series-head">
          <input
            type="checkbox"
            checked={picked === ids.length}
            indeterminate={picked > 0 && picked < ids.length}
            onchange={(event) => toggle(ids, event.currentTarget.checked)}
            aria-label={L(`Select every set in ${group.series}`, `选中 ${seriesOf(group)} 的全部系列`)}
          />
          <h3>{seriesOf(group)}</h3>
          <span class="label">{L(`${some(group.sets.length, 'set')} · ${some(group.cards, 'card')}`, `${group.sets.length} 个系列 · ${count(group.cards)} 张卡`)}</span>
        </label>
        <ul>
          {#each group.sets as set (set.id)}
            <li>
              <label>
                <input type="checkbox" checked={selected.has(set.id)} onchange={(event) => toggle([set.id], event.currentTarget.checked)} />
                <span class="name">{nameOf(set)}</span>
                <span class="label meta">
                  <!-- beside a translated name, the name printed on the cards -->
                  {nameOf(set) === set.name ? '' : `${set.name} · `}{set.id} · {set.releaseDate} · {L(some(set.cards, 'card'), `${set.cards} 张`)}
                </span>
                <span class="meter" class:full={complete(set)} style:--fill="{percent(set)}%"></span>
                <span class="label percent">{percent(set)}%</span>
              </label>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  {/if}
</section>

<style>
  .library {
    display: grid;
    gap: 18px;
  }
  .facts {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 40px;
    margin: 0;
  }
  .facts dd {
    margin: 4px 0 0;
    color: var(--ink-soft);
  }
  .facts strong {
    font: 800 22px/1 var(--font-display);
    font-synthesis: weight;
    color: var(--ink);
  }
  .tools,
  .picks {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .notice {
    font-size: 14px;
    line-height: 1.6;
    color: var(--ink-soft);
  }
  .notice .label {
    display: block;
  }
  .notice.error {
    color: var(--danger);
  }
  .files {
    display: block;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: 13px;
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--ink);
    font-weight: 700;
    text-decoration: underline;
  }

  .job {
    display: grid;
    gap: 10px;
    padding: 18px 20px;
    border: 2px solid var(--ink);
    border-radius: 16px;
    background: var(--wall-raised);
    box-shadow: var(--shadow-card);
  }
  .job-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .job h2 {
    font-size: 24px;
  }
  progress {
    width: 100%;
    height: 12px;
    accent-color: var(--ink);
  }
  .about {
    font-size: 14px;
    color: var(--ink-soft);
  }
  pre {
    margin: 0;
    padding: 10px 12px;
    border-radius: 10px;
    background: var(--wall-high);
    font: 12px/1.6 ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: var(--ink-soft);
  }

  /* stays in reach while the long list scrolls underneath */
  .choose {
    position: sticky;
    top: calc(var(--nav-height) + env(safe-area-inset-top) + 10px);
    z-index: 5;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 18px;
    padding: 14px 16px;
    border: 2px solid var(--line-strong);
    border-radius: 16px;
    background: var(--wall-raised);
    box-shadow: var(--shadow-card);
  }
  .summary {
    margin-right: auto;
    color: var(--ink-soft);
  }
  .summary strong {
    color: var(--ink);
  }
  .estimate {
    flex: 1 1 100%;
    font-size: 14px;
    line-height: 1.6;
    color: var(--ink-soft);
  }
  .estimate strong {
    color: var(--ink);
  }
  .estimate.error {
    color: var(--danger);
  }

  input[type='checkbox'] {
    width: 20px;
    height: 20px;
    margin: 0;
    accent-color: var(--ink);
  }
  .series {
    display: grid;
    gap: 6px;
  }
  .series-head {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 0 8px;
    border-bottom: 2px dashed var(--line-strong);
  }
  .series-head h3 {
    font-size: 24px;
  }
  .series ul {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 430px), 1fr));
    gap: 0 28px;
  }
  .series li label {
    display: grid;
    grid-template-columns: 20px minmax(0, 1fr) 90px 44px;
    grid-template-areas: 'box name meter percent' 'box meta meter percent';
    align-items: center;
    gap: 2px 12px;
    padding: 9px 0;
    border-bottom: 1px solid var(--line);
    cursor: pointer;
  }
  .series li input {
    grid-area: box;
  }
  .name {
    grid-area: name;
    font-weight: 700;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    grid-area: meta;
  }
  .meter {
    grid-area: meter;
    height: 8px;
    border-radius: 4px;
    background: linear-gradient(90deg, var(--gold) var(--fill), var(--wall-high) var(--fill));
  }
  .meter.full {
    background: var(--ink);
  }
  .percent {
    grid-area: percent;
    text-align: right;
    color: var(--ink-soft);
  }

  .empty {
    padding: 8vh 0;
  }
  .empty p {
    margin-top: 12px;
  }

  @media (max-width: 720px) {
    /* too tall to pin on a phone: it would cover half the list */
    .choose {
      position: static;
      padding: 12px;
    }
    .series li label {
      grid-template-columns: 20px minmax(0, 1fr) 56px 40px;
    }
  }
</style>
