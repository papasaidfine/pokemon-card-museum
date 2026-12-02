<!--
  Card inspection: the card is picked up off the table and held in front of the visitor.
  Opened by `?card=<id>` on any page: the page stays where it is, dimmed, and "back"
  puts the card down again. Everything there is to read about the card waits in the
  details sheet until it is asked for.
-->
<script>
  import { api, media } from '../lib/api.js';
  import { slide } from 'svelte/transition';
  import { closeCard, href, openCard, route, setQuery, takeCardOrigin } from '../lib/router.svelte.js';
  import { L, nameOf, seriesOf, setNameOf } from '../lib/settings.svelte.js';
  import { neighborInList } from './CardGrid.svelte';
  import CollectionControls from './CollectionControls.svelte';
  import HoloCard from './HoloCard.svelte';

  let { id } = $props();

  const ZOOM_STEPS = [1, 1.7, 2.6];
  // Names and notes are [English, Chinese].
  const VARIANT_NAMES = {
    std: ['Standard', '标准'],
    reverse: ['Reverse holo', '反闪'],
    pokeball: ['Poké Ball foil', '精灵球闪'],
    masterball: ['Master Ball foil', '大师球闪'],
  };
  const FIDELITY = {
    authentic: {
      mark: '✦',
      title: ['Real texture', '真实纹理'],
      note: ['Uses this card’s own foil texture, rendered with the original effect of its era.', '使用这张卡专属的闪卡纹理，并由对应年代的原版效果渲染。'],
    },
    adapted: {
      mark: '✦',
      title: ['Real texture · adapted effect', '真实纹理 · 效果适配'],
      note: ['The foil texture is this card’s own; the shine borrows the rendering of a nearby era.', '闪卡纹理是这张卡专属的；光泽效果借用了相近年代的渲染方式。'],
    },
    simulated: {
      mark: '✧',
      title: ['Simulated effect', '模拟效果'],
      note: ['No texture of its own is available for this card: the shine is simulated from its rarity and is not the real print finish.', '这张卡没有可用的专属纹理，光泽是按稀有度模拟的，并非真实印刷工艺。'],
    },
  };

  let card = $state(null);
  let missing = $state(false);
  let flipped = $state(false);
  let zoom = $state(1);
  let holo = $state();
  let stage = $state();
  let mount = $state();
  let stageSize = $state({ width: 0, height: 0 });
  let detailsOpen = $state(false);
  let leaving = $state(false);
  // Space the stage keeps clear around the card (the mount's padding): the close
  // button above, the toolbar below. Read from CSS so each layout decides its own.
  let reserve = $state({ x: 48, y: 124 });

  $effect(() => {
    const wanted = id;
    missing = false;
    api.card(wanted).then(
      (result) => {
        if (wanted !== id) return;
        card = result;
        flipped = false;
        zoom = 1;
      },
      () => {
        if (wanted === id) missing = true;
      },
    );
  });

  const variant = $derived(
    card?.variants.find((candidate) => candidate.key === route.query.variant) ?? card?.variants[0] ?? null,
  );
  const fidelity = $derived(variant?.fidelity ? FIDELITY[variant.fidelity] : null);

  // Largest card that fits the stage, never upscaled far past the source image.
  const baseWidth = $derived(
    Math.max(120, Math.min(stageSize.width - reserve.x, (stageSize.height - reserve.y) * 0.718, 560)),
  );

  const previous = $derived(card && (neighborInList(card.id, -1) ?? card.previous));
  const next = $derived(card && (neighborInList(card.id, 1) ?? card.next));

  // --- picking the card up, stepping to its neighbors, putting it down -----------

  const stillMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const portrait = matchMedia('(max-width: 860px) and (orientation: portrait)');
  let arrived = false;
  let stepDirection = 0;

  /** The transform that puts the held card exactly over `rect` (a thumbnail's box). */
  function over(rect) {
    const box = mount.querySelector('.holo').getBoundingClientRect();
    const frame = mount.getBoundingClientRect();
    mount.style.transformOrigin = `${box.left + box.width / 2 - frame.left}px ${box.top + box.height / 2 - frame.top}px`;
    const dx = rect.left + rect.width / 2 - (box.left + box.width / 2);
    const dy = rect.top + rect.height / 2 - (box.top + box.height / 2);
    return `translate(${dx}px, ${dy}px) scale(${rect.width / box.width})`;
  }

  // The thumbnail of this card on the page underneath, if it is on screen.
  function slotOnPage() {
    const rect = document.querySelector(`[data-card="${CSS.escape(id)}"] img`)?.getBoundingClientRect();
    return rect && rect.width && rect.bottom > 0 && rect.top < innerHeight ? rect : null;
  }

  $effect(() => {
    if (!card || !mount || !holo) return;
    if (stillMotion.matches) {
      arrived = true;
      takeCardOrigin();
      return;
    }
    if (!arrived) {
      // Lifted from where it lay, turning over on the way up.
      arrived = true;
      const origin = takeCardOrigin();
      holo.enter();
      mount.animate(
        [{ transform: origin ? over(origin) : 'translateY(36px) scale(0.55)', opacity: origin ? 1 : 0 }, { transform: 'none', opacity: 1 }],
        // A slow start: the card turns over while it is still small, then comes up close.
        { duration: 780, easing: 'cubic-bezier(0.6, 0, 0.2, 1)' },
      );
    } else if (stepDirection) {
      mount.animate(
        [{ transform: `translateX(${stepDirection * 56}px) rotate(${stepDirection * 3}deg)`, opacity: 0 }, { transform: 'none', opacity: 1 }],
        { duration: 320, easing: 'cubic-bezier(0.2, 0.8, 0.25, 1)' },
      );
      stepDirection = 0;
    }
  });

  function step(target, direction) {
    if (!target) return;
    stepDirection = direction;
    openCard(target);
  }

  async function close() {
    if (leaving) return;
    if (!mount || stillMotion.matches || zoom > 1) return closeCard();
    leaving = true;
    detailsOpen = false;
    holo?.reset();
    const slot = slotOnPage();
    await mount.animate(
      [{ transform: 'none', opacity: 1 }, { transform: slot ? over(slot) : 'translateY(28px) scale(0.8)', opacity: slot ? 1 : 0 }],
      { duration: 340, easing: 'cubic-bezier(0.5, 0, 0.8, 0.5)', fill: 'forwards' },
    ).finished;
    closeCard();
  }

  // The details sheet opens from the side on a wide screen, from below on a phone.
  function sheetMotion(node) {
    if (stillMotion.matches) return { duration: 0 };
    if (!portrait.matches) return slide(node, { axis: 'x', duration: 320 });
    return { duration: 320, css: (t) => `transform: translateY(${(1 - t) * (1 - t) * 100}%)` };
  }

  // The point of the card that is in the middle of the stage, as fractions of the
  // card's size. It is taken once and held until the resized card is on screen, so
  // the many small steps of a pinch all zoom around the same point.
  let anchor = null;

  function setZoom(value) {
    const clamped = Math.min(3, Math.max(1, value));
    if (clamped === zoom) return;
    anchor ??= {
      x: (stage.scrollLeft + stage.clientWidth / 2) / stage.scrollWidth,
      y: (stage.scrollTop + stage.clientHeight / 2) / stage.scrollHeight,
    };
    zoom = clamped;
  }

  // Runs after the card has its new size: scroll that same point back to the middle.
  $effect(() => {
    zoom;
    baseWidth;
    if (!anchor || !stage) return;
    stage.scrollLeft = anchor.x * stage.scrollWidth - stage.clientWidth / 2;
    stage.scrollTop = anchor.y * stage.scrollHeight - stage.clientHeight / 2;
    anchor = null;
  });

  const zoomIn = () => setZoom(ZOOM_STEPS.find((step) => step > zoom + 0.01) ?? 3);
  const zoomOut = () => setZoom(ZOOM_STEPS.findLast((step) => step < zoom - 0.01) ?? 1);

  function wheel(event) {
    event.preventDefault();
    setZoom(zoom * (event.deltaY < 0 ? 1.12 : 1 / 1.12));
  }

  // Zoomed in, the card stays lit: the light follows whatever part is on screen.
  function lightFromScroll() {
    if (zoom === 1 || !holo) return;
    const x = ((stage.scrollLeft + stage.clientWidth / 2) / stage.scrollWidth) * 100;
    const y = ((stage.scrollTop + stage.clientHeight / 2) / stage.scrollHeight) * 100;
    holo.light(100 - x, 100 - y, { tilt: false });
  }

  // Mouse: drag to pan when zoomed. Touch pans natively.
  let pan = null;
  function panStart(event) {
    if (zoom === 1 || event.pointerType !== 'mouse' || event.button !== 0) return;
    pan = { x: event.clientX, y: event.clientY, left: stage.scrollLeft, top: stage.scrollTop };
    stage.setPointerCapture(event.pointerId);
  }
  function panMove(event) {
    if (!pan) return;
    stage.scrollLeft = pan.left - (event.clientX - pan.x);
    stage.scrollTop = pan.top - (event.clientY - pan.y);
  }
  const panEnd = () => (pan = null);

  // Pinch: two pointers at 1x (any browser), Safari gesture events otherwise.
  const pointers = new Map();
  let pinch = null;
  function pinchDown(event) {
    if (event.pointerType !== 'touch') return;
    pointers.set(event.pointerId, event);
    if (pointers.size === 2) {
      pinch = { distance: spread(), zoom };
      // The first finger had started turning the card; two fingers mean zoom.
      holo?.release();
    }
  }
  function pinchMove(event) {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, event);
    if (pinch && pointers.size === 2) setZoom(pinch.zoom * (spread() / pinch.distance));
  }
  function pinchUp(event) {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinch = null;
  }
  function spread() {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
  }
  let gestureZoom = 1;
  const gestureStart = (event) => {
    event.preventDefault();
    gestureZoom = zoom;
  };
  const gestureChange = (event) => {
    event.preventDefault();
    if (!pinch) setZoom(gestureZoom * event.scale);
  };

  function keydown(event) {
    if (event.target.matches('input, select, textarea') || event.metaKey || event.ctrlKey) return;
    const actions = {
      Escape: () => (detailsOpen && portrait.matches ? (detailsOpen = false) : close()),
      ArrowLeft: () => step(previous, -1),
      ArrowRight: () => step(next, 1),
      i: () => (detailsOpen = !detailsOpen),
      I: () => (detailsOpen = !detailsOpen),
      f: () => holo?.flip(),
      F: () => holo?.flip(),
      '+': zoomIn,
      '=': zoomIn,
      '-': zoomOut,
      0: () => {
        setZoom(1);
        holo?.reset();
      },
    };
    const action = actions[event.key];
    if (action) {
      event.preventDefault();
      action();
    }
  }

  $effect(() => {
    // The page underneath must not scroll while the viewer is open.
    const { overflow } = document.documentElement.style;
    document.documentElement.style.overflow = 'hidden';
    return () => (document.documentElement.style.overflow = overflow);
  });

  function measure() {
    stageSize = { width: stage.clientWidth, height: stage.clientHeight };
    if (!mount) return;
    const style = getComputedStyle(mount);
    reserve = {
      x: parseFloat(style.paddingLeft) + parseFloat(style.paddingRight),
      y: parseFloat(style.paddingTop) + parseFloat(style.paddingBottom),
    };
  }

  $effect(() => {
    if (!stage) return;
    mount; // measure again once the card's mount exists
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  });

  const collectorNumber = $derived(
    card && (/^\d+$/.test(card.number) && card.printedTotal
      ? `${card.number.padStart(3, '0')} / ${String(card.printedTotal).padStart(3, '0')}`
      : card.number),
  );
</script>

<svelte:window onkeydown={keydown} />

<div class="viewer" class:leaving role="dialog" aria-modal="true" aria-label={nameOf(card) ?? L('Card', '卡牌')}>
  <!-- The stage and its controls share one box, so the controls are placed against
       the stage itself whatever size the layout gives it. -->
  <div class="exhibit">
    <!-- Clicking the dimmed page around the card puts the card down. -->
    <div
      class="stage"
      class:zoomed={zoom > 1}
      class:panning={pan}
      bind:this={stage}
      onclick={(event) => event.target === stage && zoom === 1 && close()}
      onwheel={wheel}
      onscroll={lightFromScroll}
      onpointerdown={(event) => (panStart(event), pinchDown(event))}
      onpointermove={(event) => (panMove(event), pinchMove(event))}
      onpointerup={(event) => (panEnd(), pinchUp(event))}
      onpointercancel={(event) => (panEnd(), pinchUp(event))}
      ongesturestart={gestureStart}
      ongesturechange={gestureChange}
      role="presentation"
    >
      {#if card}
        <div class="mount" bind:this={mount} style:width="{baseWidth * zoom}px">
          {#key card.id}
            <HoloCard bind:this={holo} {card} {variant} bind:flipped pannable={zoom > 1} />
          {/key}
        </div>
      {:else if missing}
        <div class="empty">
          <h2>{L('This card cannot be found', '找不到这张卡')}</h2>
          <p>{L('It may not have been downloaded, or the link is wrong.', '它可能还没有下载，或者链接有误。')}</p>
        </div>
      {/if}
    </div>

    <header class="top">
      {#if card}
        <div class="title">
          <h1>{nameOf(card)}</h1>
          <p class="label">{setNameOf(card)} · № {collectorNumber}</p>
        </div>
      {/if}
      <button class="icon close" onclick={close} aria-label={L('Close (Esc)', '关闭（Esc）')} title={L('Close (Esc)', '关闭（Esc）')}>
        <svg viewBox="0 0 24 24" width="20" height="20"><path d="M5 5l14 14M19 5L5 19" /></svg>
      </button>
    </header>

    {#if previous}
      <button class="step icon previous" onclick={() => step(previous, -1)} aria-label={L('Previous card (←)', '上一张（←）')} title={L('Previous card (←)', '上一张（←）')}>
        <svg viewBox="0 0 24 24" width="22" height="22"><path d="M15 4l-8 8 8 8" /></svg>
      </button>
    {/if}
    {#if next}
      <button class="step icon next" onclick={() => step(next, 1)} aria-label={L('Next card (→)', '下一张（→）')} title={L('Next card (→)', '下一张（→）')}>
        <svg viewBox="0 0 24 24" width="22" height="22"><path d="M9 4l8 8-8 8" /></svg>
      </button>
    {/if}

    {#if card}
      <div class="tools" role="toolbar" aria-label={L('Card tools', '卡牌操作')}>
        <button class="btn" onclick={() => (detailsOpen = !detailsOpen)} aria-expanded={detailsOpen} aria-controls="card-details" title={L('Details (I)', '详情（I）')}>
          <svg viewBox="0 0 24 24" width="16" height="16"><path d="M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v6M12 7.5v.5" /></svg>
          {L('Details', '详情')}
        </button>
        <button class="btn" onclick={() => holo.flip()} aria-pressed={flipped} title={L('Flip (F, or double-click the card)', '翻面（F 或双击卡牌）')}>
          <svg viewBox="0 0 24 24" width="16" height="16"><path d="M4 9a8 8 0 0114-3l2 2M20 15a8 8 0 01-14 3l-2-2M20 4v4h-4M4 20v-4h4" /></svg>
          {L('Flip', '翻面')}
        </button>
        <span class="zoom">
          <button class="btn ghost" onclick={zoomOut} disabled={zoom <= 1} aria-label={L('Zoom out', '缩小')} title={L('Zoom out (-)', '缩小（-）')}>−</button>
          <span class="label">{Math.round(zoom * 100)}%</span>
          <button class="btn ghost" onclick={zoomIn} disabled={zoom >= 3} aria-label={L('Zoom in', '放大')} title={L('Zoom in (+)', '放大（+）')}>+</button>
        </span>
      </div>
    {/if}
  </div>

  {#if card && detailsOpen}
    <aside class="sheet" id="card-details" aria-label={L('Card details', '卡牌详情')} transition:sheetMotion>
      <div class="slip">
        <button class="icon shut" onclick={() => (detailsOpen = false)} aria-label={L('Close details', '收起详情')} title={L('Close details', '收起详情')}>
          <svg viewBox="0 0 24 24" width="18" height="18"><path d="M5 5l14 14M19 5L5 19" /></svg>
        </button>
        <p class="label">{seriesOf(card)} · {card.year ?? ''}</p>
        <h2>{nameOf(card)}</h2>
        <a class="set" href={href(['set', card.setId])}>
          {#if card.setSymbol}<img src={media(card.setSymbol)} alt="" />{/if}
          <span>{setNameOf(card)}</span>
          <span class="label">№ {collectorNumber}</span>
        </a>

        {#if card.variants.length > 1}
          <div class="variants" role="radiogroup" aria-label={L('Print variant', '印刷版本')}>
            {#each card.variants as option (option.key)}
              <button
                class="btn"
                role="radio"
                aria-checked={option === variant}
                aria-pressed={option === variant}
                onclick={() => setQuery({ variant: option.key === card.variants[0].key ? undefined : option.key }, { replace: true })}
              >
                {VARIANT_NAMES[option.key] ? L(...VARIANT_NAMES[option.key]) : option.key}
              </button>
            {/each}
          </div>
        {/if}

        {#if fidelity}
          <p class="fidelity" class:simulated={variant.fidelity === 'simulated'}>
            <strong><span aria-hidden="true">{fidelity.mark}</span> {L(...fidelity.title)}</strong>
            {L(...fidelity.note)}
          </p>
        {/if}

        <CollectionControls cardId={card.id} />

        <dl>
          {#if nameOf(card) !== card.name}
            <dt class="label">{L('Printed name', '卡面原名')}</dt>
            <dd>{card.name}</dd>
          {/if}
          {#if card.rarity}
            <dt class="label">{L('Rarity', '稀有度')}</dt>
            <dd><a href={href(['search'], { rarity: card.rarity })}>{card.rarity}</a></dd>
          {/if}
          {#if card.supertype}
            <dt class="label">{L('Kind', '类别')}</dt>
            <dd>{[card.supertype, ...card.subtypes].join(' · ')}</dd>
          {/if}
          {#if card.types.length}
            <dt class="label">{L('Type', '属性')}</dt>
            <dd>{card.types.join(' · ')}{card.hp ? ` · HP ${card.hp}` : ''}</dd>
          {/if}
          {#if card.artist}
            <dt class="label">{L('Artist', '画师')}</dt>
            <dd><a href={href(['search'], { artist: card.artist })}>{card.artist}</a></dd>
          {/if}
          {#if card.releaseDate}
            <dt class="label">{L('Released', '发行')}</dt>
            <dd>{card.releaseDate}</dd>
          {/if}
          {#if card.pokemon.length}
            <dt class="label">{L('Pokémon', '宝可梦')}</dt>
            <dd>
              {#each card.pokemon as species, index (species.dex)}
                {index ? ' · ' : ''}<a href={href(['pokemon', String(species.dex)])}>{nameOf(species)}</a>
              {/each}
            </dd>
          {/if}
        </dl>

        {#if card.flavorText}
          <blockquote>{card.flavorText}</blockquote>
        {/if}
      </div>
    </aside>
  {/if}
</div>

<style>
  .viewer {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    /* The page stays where it is, in the shade. */
    background: #0b0a09e0;
    animation: dim 0.4s var(--ease);
    transition: background-color 0.34s ease-in;
  }
  .viewer.leaving {
    background: #0b0a0900;
  }
  .viewer.leaving .top,
  .viewer.leaving .step,
  .viewer.leaving .tools {
    opacity: 0;
    transition: opacity 0.2s;
  }

  @keyframes dim {
    from {
      background: #0b0a0900;
    }
  }

  /* Controls on the shade are light on dark; the details sheet is paper, like the page. */
  .exhibit {
    --ink: #f6f1e6;
    --ink-soft: #cfc7b6;
    --ink-faint: #9d9484;
    --line: #ffffff26;
    --line-strong: #ffffff47;
    --on-ink: #17140f;
    position: relative;
    flex: 1;
    display: grid;
    min-width: 0;
    min-height: 0;
    color: var(--ink);
  }

  .stage {
    display: flex;
    overflow: hidden;
    min-height: 0;
    touch-action: none;
    scrollbar-width: none;
  }
  .stage::-webkit-scrollbar {
    display: none;
  }
  .stage.zoomed {
    overflow: auto;
    overscroll-behavior: contain;
    touch-action: pan-x pan-y;
    cursor: grab;
  }
  .stage.panning {
    cursor: grabbing;
  }

  .mount {
    flex: none;
    margin: auto;
    /* Top: the title, and headroom for the corner that swings toward the viewer when the
       card tilts. Bottom: the toolbar. The card is sized to fit inside (see measure()). */
    padding: 84px 24px 96px;
    box-sizing: content-box;
    will-change: transform;
  }

  .top {
    position: absolute;
    inset: 0 0 auto 0;
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    padding: calc(16px + env(safe-area-inset-top)) 16px 0 clamp(16px, 2.4vw, 30px);
    pointer-events: none;
    animation: settle 0.5s 0.25s var(--ease) both;
  }
  .top > * {
    pointer-events: auto;
  }
  .title {
    display: grid;
    gap: 5px;
    min-width: 0;
  }
  .title h1 {
    font-size: clamp(24px, 2.6vw, 34px);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    /* the italic's overhang must not be clipped */
    padding-right: 0.15em;
  }

  @keyframes settle {
    from {
      opacity: 0;
      transform: translateY(-8px);
    }
  }

  .icon {
    display: grid;
    place-items: center;
    flex: none;
    width: 44px;
    height: 44px;
    border: 2px solid var(--line-strong);
    border-radius: 50%;
    background: #0b0a09b3;
    color: var(--ink);
    transition: border-color 0.2s, background 0.2s, color 0.2s;
  }
  .icon:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .close {
    margin-left: auto;
  }
  .step {
    position: absolute;
    top: 50%;
    margin-top: -22px;
    animation: settle 0.5s 0.3s var(--ease) both;
  }
  .step.previous {
    left: 14px;
  }
  .step.next {
    right: 14px;
  }

  .tools {
    position: absolute;
    left: 50%;
    bottom: calc(18px + env(safe-area-inset-bottom));
    translate: -50% 0;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px;
    border: 2px solid var(--line);
    border-radius: 18px;
    background: #0b0a09cc;
    animation: settle 0.5s 0.3s var(--ease) both;
  }
  .tools .btn {
    min-height: 38px;
    padding: 0 14px;
    border-color: transparent;
    background: #ffffff14;
    box-shadow: none;
    color: var(--ink);
  }
  .tools .btn:hover {
    border-color: var(--line-strong);
  }
  .tools .btn[aria-pressed='true'],
  .tools .btn[aria-expanded='true'] {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-ink);
  }
  .tools .btn.ghost {
    background: transparent;
  }
  .zoom {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .zoom .btn {
    width: 38px;
    padding: 0;
    font-size: 20px;
  }
  .zoom .label {
    width: 46px;
    text-align: center;
    color: var(--ink-soft);
  }

  /* --- the details sheet: a slip of paper beside the card ---------------------- */

  .sheet {
    flex: none;
    width: min(400px, 36vw);
    overflow: hidden;
  }
  .slip {
    position: relative;
    width: min(400px, 36vw);
    height: 100%;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: calc(30px + env(safe-area-inset-top)) clamp(20px, 2.2vw, 30px) 40px;
    display: flex;
    flex-direction: column;
    gap: 18px;
    background:
      repeating-linear-gradient(0deg, var(--thread) 0 1px, transparent 1px 3px),
      repeating-linear-gradient(90deg, var(--thread) 0 1px, transparent 1px 3px),
      var(--wall);
    box-shadow: inset 6px 0 0 var(--accent);
  }

  .shut {
    position: absolute;
    top: calc(14px + env(safe-area-inset-top));
    right: 14px;
    width: 36px;
    height: 36px;
    border-color: var(--line-strong);
    background: var(--wall-raised);
    color: var(--ink);
  }
  .shut:hover {
    border-color: var(--ink);
    color: var(--ink);
  }

  .slip h2 {
    font-size: clamp(30px, 3vw, 42px);
    padding-right: 44px;
  }

  .set {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 10px;
    color: var(--ink-soft);
  }
  .set:hover span:not(.label) {
    color: var(--ink);
    text-decoration: underline;
    text-underline-offset: 4px;
  }
  .set img {
    height: 20px;
    width: auto;
  }

  .variants {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .variants .btn {
    min-height: 36px;
    padding: 0 14px;
    font-size: 14px;
  }

  .fidelity {
    padding: 12px 14px;
    border: 2px dashed var(--gold);
    border-radius: 12px;
    background: #ffcb0524;
    font-size: 14px;
    color: var(--ink-soft);
  }
  .fidelity strong {
    display: block;
    margin-bottom: 2px;
    color: var(--ink);
  }
  .fidelity.simulated {
    border-color: var(--line-strong);
    background: var(--shade-faint);
  }

  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 12px 18px;
    margin: 0;
    padding-top: 18px;
    border-top: 2px dashed var(--line-strong);
    align-items: baseline;
  }
  dd {
    margin: 0;
  }
  dd a {
    border-bottom: 2px solid var(--accent);
  }
  dd a:hover {
    background: var(--accent);
  }

  blockquote {
    margin: 0;
    padding-top: 18px;
    border-top: 2px dashed var(--line-strong);
    font: italic 400 16px/1.55 var(--font-body);
    color: var(--ink-soft);
  }

  /* Short landscape screens (a phone on its side): trade padding for card. */
  @media (max-height: 520px) {
    .mount {
      padding: 56px 20px 72px;
    }
    .tools {
      bottom: 12px;
    }
  }

  /* Portrait phones and tablets: the card takes the screen; the details sheet comes
     up from the bottom edge over it. */
  @media (max-width: 860px) and (orientation: portrait) {
    .mount {
      padding: calc(78px + env(safe-area-inset-top)) 16px 84px;
    }
    /* Previous / next sit beside the toolbar instead of over the card's edges, so the
       toolbar gives up what it can: the button icons and the zoom percentage. */
    .step {
      top: auto;
      bottom: calc(21px + env(safe-area-inset-bottom));
      margin-top: 0;
    }
    .step.previous {
      left: 8px;
    }
    .step.next {
      right: 8px;
    }
    .tools {
      gap: 4px;
      padding: 5px;
    }
    .tools .btn svg {
      display: none;
    }
    .zoom .label {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .sheet {
      position: absolute;
      inset: auto 0 0 0;
      z-index: 2;
      width: auto;
      max-height: 72%;
      display: flex;
      border-radius: 20px 20px 0 0;
      box-shadow: 0 -18px 40px -10px #000c;
    }
    .slip {
      width: 100%;
      height: auto;
      padding: 26px 20px calc(30px + env(safe-area-inset-bottom));
      box-shadow: inset 0 6px 0 var(--accent);
    }
    .shut {
      top: 18px;
    }
  }

  @media (max-width: 380px) {
    .tools .btn {
      padding: 0 11px;
    }
    .zoom .btn {
      width: 34px;
    }
  }
</style>
