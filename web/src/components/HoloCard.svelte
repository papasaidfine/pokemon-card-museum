<!--
  An interactive, holographic card.

  The markup and the CSS custom properties it drives are the contract of the two
  upstream projects by Simon Goellner (pokemon-cards-css and pokemon-cards-151,
  GPL-3.0); their stylesheets (see tools/scope-card-css.js) do all the rendering.
  The interaction model here is new: hover to tilt, drag to turn the card
  around freely, release to settle on the nearest face, and a slow idle sway so
  the foil is alive even when nobody touches it.
-->
<script>
  import { onMount } from 'svelte';
  import { Spring } from 'svelte/motion';
  import { CARD_BACK, media } from '../lib/api.js';
  import { L, nameOf } from '../lib/settings.svelte.js';

  let {
    card,
    variant = null,
    /** 'inspect': full interaction. 'ambient': idle sway only. */
    mode = 'inspect',
    /** When true a one-finger drag is left to the browser (panning a zoomed card). */
    pannable = false,
    flipped = $bindable(false),
  } = $props();

  const clamp = (value, min = 0, max = 100) => Math.min(Math.max(value, min), max);
  const remap = (value, fromMin, fromMax, toMin, toMax) =>
    toMin + ((toMax - toMin) * (value - fromMin)) / (fromMax - fromMin);

  const FOLLOW = { stiffness: 0.066, damping: 0.25 };
  const SETTLE = { stiffness: 0.02, damping: 0.14 };
  const DRIFT = { stiffness: 0.012, damping: 0.6 };

  // rotate.x turns the card around its vertical axis, rotate.y around the horizontal one
  // (upstream's naming: --rotate-x feeds rotateY()).
  const rotate = new Spring({ x: 0, y: 0 }, FOLLOW);
  const glare = new Spring({ x: 50, y: 50, o: 0 }, FOLLOW);
  const background = new Spring({ x: 50, y: 50 }, FOLLOW);
  // Whole-card rotation in degrees; multiples of 180 are the two faces.
  const spin = new Spring(0, { stiffness: 0.045, damping: 0.42 });

  let element = $state();
  let interacting = $state(false);
  // Which front image has finished loading. Until then the card shows its thumbnail (the
  // list it was opened from has already loaded that), or its back if it has none.
  let loadedFront = $state(null);
  const loading = $derived(loadedFront !== card.front && !card.thumb);
  const textureReady = $derived(!loading);

  const seed = { x: Math.random(), y: Math.random() };
  const staticStyle = [
    `--seedx:${seed.x}`,
    `--seedy:${seed.y}`,
    `--cosmosbg:${Math.floor(seed.x * 734)}px ${Math.floor(seed.y * 1280)}px`,
    `--birthdaybg:${Math.floor(Math.random() * 734)}px ${Math.floor(Math.random() * 1280)}px`,
  ].join(';');

  // Safari (seen on 27.2) blends a filter's result without clamping it to the displayable
  // range. The Scarlet & Violet holo rare runs its foil through 3x contrast, and there it
  // comes out as black and neon bands, like the underside of a DVD. The reverse-holo effect
  // has no such step and looks right in Safari (a matte sheen), so on Apple's engine (Safari,
  // and every browser on iOS and iPadOS) the holo rare borrows it, still on its own foil mask.
  // No other effect is swapped.
  const APPLE_ENGINE = navigator.vendor === 'Apple Computer, Inc.';

  const engine = $derived(variant?.engine ?? 'swsh');
  const effect = $derived.by(() => {
    const name = variant?.effect ?? 'common';
    return APPLE_ENGINE && engine === 'sv' && name === 'rare holo' ? 'rare reverse holo' : name;
  });
  const foil = $derived(variant?.foil ? media(variant.foil) : '');
  const mask = $derived(variant?.mask ? media(variant.mask) : '');
  // Card layout generation, used to place simulated foil on pre-2011 frames.
  const FRAMES = {
    Base: 'wotc', Gym: 'wotc', Neo: 'wotc', 'E-Card': 'ecard', EX: 'ex', NP: 'ex', POP: 'ex',
    'Diamond & Pearl': 'dp', Platinum: 'dp', 'HeartGold & SoulSilver': 'hgss',
  };
  const layout = $derived(['base6', 'si1'].includes(card.setId) ? 'wotc' : (FRAMES[card.series] ?? ''));
  const types = $derived((card.types ?? []).join(' ').toLowerCase());
  const subtypes = $derived((card.subtypes ?? []).join(' ').toLowerCase());

  // Angle away from the nearest face, in (-90, 90]: what the light "sees".
  const faceAngle = $derived(((((spin.current + 90) % 180) + 180) % 180) - 90);

  const dynamicStyle = $derived.by(() => {
    const g = glare.current;
    const fromCenter = clamp(Math.hypot(g.y - 50, g.x - 50) / 50, 0, 1);
    return [
      `--pointer-x:${clamp(g.x)}%`,
      `--pointer-y:${clamp(g.y)}%`,
      `--pointer-from-center:${fromCenter}`,
      `--pointer-from-top:${g.y / 100}`,
      `--pointer-from-left:${g.x / 100}`,
      `--card-opacity:${g.o}`,
      `--rotate-x:${rotate.current.x + spin.current}deg`,
      `--rotate-y:${rotate.current.y}deg`,
      `--rotate-delta:${spin.current - faceAngle}deg`,
      `--background-x:${clamp(background.current.x)}%`,
      `--background-y:${clamp(background.current.y)}%`,
      '--card-scale:1',
      '--translate-x:0px',
      '--translate-y:0px',
    ].join(';');
  });

  const textureStyle = $derived(
    textureReady && (foil || mask) ? `--mask:url("${mask}");--foil:url("${foil}")` : '',
  );

  function setSprings(settings) {
    for (const spring of [rotate, glare, background]) Object.assign(spring, settings);
  }

  /** Point the light at a spot on the card (percent of its width / height). */
  export function light(x, y, { tilt = true, settings = FOLLOW } = {}) {
    setSprings(settings);
    glare.target = { x, y, o: 1 };
    background.target = { x: remap(x, 0, 100, 37, 63), y: remap(y, 0, 100, 33, 67) };
    if (tilt) rotate.target = { x: -(x - 50) / 3.5, y: (y - 50) / 3.5 };
  }

  // Counts arrivals, so that a turn in progress knows when it has been overruled.
  let arrival = 0;

  export function flip() {
    arrival++;
    spin.target = Math.round(spin.target / 180) * 180 + 180;
    flipped = (spin.target / 180) % 2 !== 0;
    touch();
  }

  /**
   * Arrive showing the back, then turn over to the front. Timed, not sprung: whoever is
   * moving the card into place needs the turn to be half done at a known moment.
   */
  export function enter(duration = 520) {
    const mine = ++arrival;
    const start = performance.now();
    flipped = false;
    spin.set(-180, { instant: true });
    const turn = (now) => {
      if (drag || mine !== arrival) return; // the visitor has taken hold of it, or asked for a flip
      const t = Math.min(1, (now - start) / duration);
      spin.set(-90 * (1 + Math.cos(Math.PI * t)), { instant: true });
      if (t < 1) requestAnimationFrame(turn);
      else touch();
    };
    requestAnimationFrame(turn);
  }

  export function reset() {
    arrival++;
    spin.target = Math.round(spin.target / 360) * 360;
    flipped = false;
    rest();
  }

  // --- idle sway -----------------------------------------------------------

  let lastTouch = 0;
  let frame = 0;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  function touch() {
    lastTouch = performance.now();
  }

  function rest() {
    interacting = false;
    setSprings(SETTLE);
    rotate.target = { x: 0, y: 0 };
    glare.target = { x: 50, y: 50, o: 0 };
    background.target = { x: 50, y: 50 };
  }

  function sway(now) {
    frame = requestAnimationFrame(sway);
    if (drag || document.hidden || now - lastTouch < 1800) return;
    if (reducedMotion.matches) {
      light(34, 28, { tilt: false, settings: DRIFT });
      return;
    }
    const t = now / 1000;
    setSprings(DRIFT);
    const x = 50 + Math.sin(t * 0.55) * 36;
    const y = 50 + Math.cos(t * 0.4) * 30;
    rotate.target = { x: Math.sin(t * 0.55) * -7, y: Math.cos(t * 0.4) * 5 };
    glare.target = { x, y, o: 0.9 };
    background.target = { x: remap(x, 0, 100, 37, 63), y: remap(y, 0, 100, 33, 67) };
  }

  onMount(() => {
    frame = requestAnimationFrame(sway);
    return () => cancelAnimationFrame(frame);
  });

  // --- pointer interaction ---------------------------------------------------

  let drag = null;

  function pointerdown(event) {
    if (mode !== 'inspect' || !event.isPrimary) return;
    if (pannable) return; // zoomed in: dragging pans the stage instead
    event.currentTarget.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, y: event.clientY, spin: spin.current, moved: 0 };
    interacting = true;
    touch();
  }

  function pointermove(event) {
    if (mode !== 'inspect') return;
    touch();
    if (drag) {
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
      const turned = drag.spin + dx * 0.45;
      spin.set(turned, { instant: true });
      const tilt = clamp(dy * 0.18, -24, 24);
      const angle = ((((turned + 90) % 180) + 180) % 180) - 90;
      setSprings(FOLLOW);
      rotate.target = { x: 0, y: tilt };
      // The light stays put while the card turns under it.
      const x = clamp(50 - angle * 1.4);
      const y = clamp(50 + tilt * 2);
      glare.target = { x, y, o: 1 };
      background.target = { x: remap(x, 0, 100, 37, 63), y: remap(y, 0, 100, 33, 67) };
      return;
    }
    if (event.pointerType === 'mouse') {
      const rect = element.getBoundingClientRect();
      interacting = true;
      light(
        clamp((100 / rect.width) * (event.clientX - rect.left)),
        clamp((100 / rect.height) * (event.clientY - rect.top)),
      );
    }
  }

  /** Abandon a drag in progress (a second finger arrived: this is a pinch, not a turn). */
  export function release() {
    if (!drag) return;
    // Back to the face the drag started from, so an aborted drag never flips the card.
    spin.target = Math.round(drag.spin / 180) * 180;
    drag = null;
    setSprings(SETTLE);
    rotate.target = { x: 0, y: 0 };
    touch();
  }

  function pointerup() {
    if (!drag) return;
    drag = null;
    // Settle on whichever face is closer.
    spin.target = Math.round(spin.current / 180) * 180;
    flipped = (spin.target / 180) % 2 !== 0;
    setSprings(SETTLE);
    rotate.target = { x: 0, y: 0 };
    touch();
  }

  function pointerleave(event) {
    if (!drag && event.pointerType === 'mouse') rest();
  }

  $effect(() => {
    // Keep the bound `flipped` and the card in sync when a parent toggles it.
    const showingBack = (Math.round(spin.target / 180) % 2 + 2) % 2 === 1;
    if (flipped !== showingBack) spin.target = Math.round(spin.target / 180) * 180 + 180;
  });

  function frontLoaded() {
    loadedFront = card.front;
  }
</script>

<div class="holo engine-{engine}" data-fidelity={variant?.fidelity ?? 'none'}>
  <div
    class="card {types} interactive active"
    class:interacting
    class:loading
    class:masked={Boolean(mask) && textureReady}
    data-number={String(card.number).toLowerCase()}
    data-set={card.setId}
    data-subtypes={subtypes}
    data-supertype={(card.supertype ?? '').toLowerCase()}
    data-rarity={effect}
    data-trainer-gallery={/^[tg]g/i.test(card.number)}
    data-frame={layout}
    style="{staticStyle};{dynamicStyle};{textureStyle}"
  >
    <!-- Upstream sets touch-action: none on this wrapper as well as on the button; both
         must allow panning, or a zoomed card cannot be moved with a finger. -->
    <div class="card__translater" style:touch-action={pannable ? 'pan-x pan-y' : null}>
      <button
        bind:this={element}
        class="card__rotator"
        style:touch-action={pannable ? 'pan-x pan-y' : 'none'}
        style:cursor={mode !== 'inspect' ? 'default' : pannable ? 'inherit' : 'grab'}
        aria-label={L(`${nameOf(card)}, ${flipped ? 'back' : 'front'}. Drag to turn the card.`, `${nameOf(card)}，${flipped ? '背面' : '正面'}。拖动可旋转卡牌。`)}
        onpointerdown={pointerdown}
        onpointermove={pointermove}
        onpointerup={pointerup}
        onpointercancel={pointerup}
        onpointerleave={pointerleave}
        ondblclick={() => mode === 'inspect' && flip()}
        tabindex={mode === 'inspect' ? 0 : -1}
      >
        <img class="card__back" src={CARD_BACK} alt="" width="660" height="921" draggable="false" />
        <div class="card__front">
          {#key card.front}
            <img
              src={media(card.front)}
              alt={L(`Front of ${nameOf(card)}`, `${nameOf(card)} 卡牌正面`)}
              width="660"
              height="921"
              draggable="false"
              style:background-image={card.thumb ? `url("${media(card.thumb)}")` : null}
              onload={frontLoaded}
            />
          {/key}
          <div class="card__shine"></div>
          <div class="card__glitter"></div>
          <div class="card__glare"></div>
          <div class="card__glare2"></div>
        </div>
      </button>
    </div>
  </div>
</div>

<style>
  .holo {
    width: 100%;
    /* upstream defines these on :root */
    --pointer-x: 50%;
    --pointer-y: 50%;
    --background-x: 50%;
    --background-y: 50%;
    --pointer-from-center: 0;
    --pointer-from-top: 0.5;
    --pointer-from-left: 0.5;
  }

  /* Layers that only the Scarlet & Violet engine styles. */
  .holo.engine-swsh :global(.card__glitter),
  .holo.engine-swsh :global(.card__glare2) {
    display: none;
  }

  /* A printing with no foil is plain cardstock: it should catch a soft sheen, not a
     spotlight. Upstream paints its full-strength glare on every card, but only for the
     moment the pointer is over it; here the light never leaves the card, and at full
     strength it washes out the artwork of a card that is not shiny at all. */
  .holo[data-fidelity='none'] :global(.card__glare) {
    opacity: calc(var(--card-opacity) * 0.3);
  }

  /* Simulated foil has no mask, so the shine is clipped to the art window. Upstream's
     window is the Sword & Shield layout; older layouts put the art elsewhere. */
  .holo[data-fidelity='simulated'] :global(.card[data-frame='wotc']) {
    --clip: inset(12.5% 10.5% 47.5% 10.5%);
  }
  .holo[data-fidelity='simulated'] :global(.card[data-frame='ecard']) {
    --clip: inset(13% 10% 49% 14%);
  }
  .holo[data-fidelity='simulated'] :global(.card[data-frame='ex']) {
    --clip: inset(11% 10% 53% 10%);
  }
  .holo[data-fidelity='simulated'] :global(.card[data-frame='dp']) {
    --clip: inset(11% 7.5% 49% 7.5%);
  }
  .holo[data-fidelity='simulated'] :global(.card[data-frame='hgss']) {
    --clip: inset(11% 7% 48% 7%);
  }
  .holo[data-fidelity='simulated'] :global(.card[data-frame]:not([data-frame=''])) {
    --clip-stage: var(--clip);
    --clip-trainer: var(--clip);
  }

  /* A real mask from another era already says exactly where the foil is; upstream's
     Sword & Shield art-window clip would cut it short. */
  .holo[data-fidelity='adapted'] :global(.card.masked .card__shine),
  .holo[data-fidelity='adapted'] :global(.card.masked .card__glare::after) {
    clip-path: none !important;
  }

  .holo :global(.card__rotator:active) {
    cursor: grabbing;
  }
  .holo :global(.card__rotator:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 6px;
  }
  .holo :global(.card__front > img) {
    background-size: 100% 100%;
  }
  .holo :global(.card__rotator img) {
    user-select: none;
    -webkit-user-drag: none;
    -webkit-touch-callout: none;
  }
</style>
