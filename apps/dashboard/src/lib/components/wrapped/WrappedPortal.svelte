<!-- Le portail du Wrapped (voir `stores/wrappedPortal`). Décoratif ; il bloque les clics le temps de passer. -->
<script lang="ts" module>
  import { router } from 'tinro';
  import { authStore } from '../../stores/auth.svelte';
  import { wrappedStore } from '../../stores/wrapped.svelte';
  import { throughPortal } from '../../stores/wrappedPortal';
  import '../../wrapped/perf';

  /** Page et disponibilité chargées à couvert : le portail s'ouvre sur les cartes, pas sur un squelette. */
  export const openWrapped = (from: Element | null, go: () => unknown = () => router.goto('/wrapped')) =>
    throughPortal(from, async () => {
      const id = authStore.selectedGuildId;
      await Promise.all([import('../../../pages/Wrapped.svelte'), id && wrappedStore.load(id)]).catch(() => null);
      await go();
    });
</script>

<script lang="ts">
  import { unsavedChanges } from '../../stores/unsavedChanges.svelte';
  import { wrappedPortal } from '../../stores/wrappedPortal';
  import WrappedSticker from './WrappedSticker.svelte';

  const COLORS = ['#ff5ea8', '#a855f7', '#38bdf8', '#fde047', '#4ade80', '#fff'];
  // Éventail régulier, portées et tailles alternées : pas de hasard, le rendu est le même à chaque fois.
  const confetti = Array.from({ length: 36 }, (_, i) => ({
    angle: i * 10 + (i % 3) * 3,
    reach: 26 + ((i * 7) % 11) * 3,
    size: 7 + (i % 4) * 3,
    color: COLORS[i % COLORS.length],
  }));

  // Tous les liens « Wrapped » (menu, rail) passent par le portail sans le savoir.
  function enter(event: MouseEvent) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest('a[href="/wrapped"]') : null;
    // Un formulaire non enregistré : la garde de navigation du lien prend la main.
    if (!link || !unsavedChanges.canNavigate()) return;
    event.preventDefault();
    event.stopPropagation();
    void openWrapped(link);
  }
</script>

<svelte:window onclickcapture={enter} />

{#if $wrappedPortal}
  {@const show = $wrappedPortal}
  {@const rect = show.rect}
  <div
    class="portal t-{show.tone}"
    class:grow={rect !== null}
    class:leaving={show.leaving}
    style={rect ? `--t:${rect.top}px;--l:${rect.left}px;--r:calc(100% - ${rect.left + rect.width}px);--b:calc(100% - ${rect.top + rect.height}px)` : undefined}
    aria-hidden="true"
  >
    <div class="stage">
      <span class="rays"></span>
      <span class="wave"></span><span class="wave"></span><span class="wave"></span>
      {#each confetti as c, i (i)}
        <i class="bit" style="--a:{c.angle}deg;--d:{c.reach}vmax;--s:{c.size}px;background:{c.color}"></i>
      {/each}
      <div class="core">
        <span class="stamp"><WrappedSticker size={260} /></span>
        {#if show.title}<p>{show.title}</p>{/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .portal {
    --go: 0s;
    --out: cubic-bezier(0.23, 1, 0.32, 1);
    position: fixed;
    inset: 0;
    z-index: 9999;
    overflow: hidden;
    color: #fff;
    background: radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--c) 70%, #fff), var(--c) 45%, #0b0813 120%);
  }
  .t-holo { --c: #6d28d9; }
  .t-violet { --c: #6d28d9; }
  .t-blue { --c: #1d4ed8; }
  .t-green { --c: #047857; }
  .t-orange { --c: #c2410c; }
  .t-rose { --c: #be123c; }
  .t-cyan { --c: #0e7490; }
  .grow { --go: 0.3s; animation: grow 0.48s cubic-bezier(0.77, 0, 0.175, 1) both; }
  .leaving { animation: leave 0.42s var(--out) forwards; pointer-events: none; }
  @keyframes grow { from { clip-path: inset(var(--t) var(--r) var(--b) var(--l) round 28px); } to { clip-path: inset(0 round 0); } }
  @keyframes leave { to { opacity: 0; } }

  /* place-content : les rayons débordent, la piste doit rester centrée sur l'écran. */
  .stage { position: absolute; inset: 0; display: grid; place-content: center; place-items: center; }
  .stage > * { grid-area: 1 / 1; }
  .leaving .stage { transition: transform 0.42s var(--out); transform: scale(1.7); }

  .rays {
    width: 220vmax;
    height: 220vmax;
    border-radius: 50%;
    background: repeating-conic-gradient(rgb(255 255 255 / 0.14) 0 7deg, transparent 7deg 18deg);
    mask-image: radial-gradient(closest-side, #000 10%, transparent 75%);
    animation: spin 14s linear infinite, appear 0.6s var(--out) var(--go) backwards;
  }
  @keyframes spin { to { rotate: 360deg; } }
  @keyframes appear { from { opacity: 0; scale: 0.4; } }

  .wave {
    width: 260px;
    height: 260px;
    border-radius: 50%;
    border: 3px solid #fff;
    opacity: 0;
    animation: wave 0.9s var(--out) calc(var(--go) + 0.12s) forwards;
  }
  .wave:nth-of-type(3) { animation-delay: calc(var(--go) + 0.24s); }
  .wave:nth-of-type(4) { animation-delay: calc(var(--go) + 0.36s); }
  @keyframes wave { from { opacity: 0.9; transform: scale(0.6); } to { opacity: 0; transform: scale(4.2); } }

  .bit {
    width: var(--s);
    height: calc(var(--s) * 1.8);
    border-radius: 3px;
    opacity: 0;
    animation: burst 1.1s var(--out) calc(var(--go) + 0.1s) forwards;
  }
  @keyframes burst {
    from { opacity: 1; transform: rotate(var(--a)) translateY(-40px) rotate(0); }
    70% { opacity: 1; }
    to { opacity: 0; transform: rotate(var(--a)) translateY(calc(var(--d) * -1)) rotate(260deg); }
  }

  .core { display: grid; justify-items: center; gap: 24px; z-index: 1; }
  .stamp { animation: stamp 0.7s cubic-bezier(0.34, 1.56, 0.64, 1) var(--go) backwards; }
  @keyframes stamp { from { opacity: 0; transform: scale(2.2) rotate(-70deg); } }
  p {
    margin: 0;
    padding: 0 16px;
    text-align: center;
    font-size: clamp(26px, 5vw, 44px);
    font-weight: 900;
    letter-spacing: -0.02em;
    animation: rise 0.5s var(--out) calc(var(--go) + 0.15s) backwards;
  }
  @keyframes rise { from { opacity: 0; transform: translateY(24px); } }

  :global(.wr-lite) :is(.rays, .wave, .bit:nth-of-type(even)) { display: none; }
</style>
