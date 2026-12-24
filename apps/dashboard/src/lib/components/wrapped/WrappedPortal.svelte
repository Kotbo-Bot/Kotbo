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
  import { m } from '../../i18n';
  import WrappedSticker from './WrappedSticker.svelte';

  // Étincelles fixes autour du sticker : pas de hasard, le rendu est le même à chaque fois.
  const sparks = [
    { x: -150, y: -120, s: 26, d: 0.35 }, { x: 160, y: -90, s: 18, d: 0.5 }, { x: -190, y: 40, s: 14, d: 0.6 },
    { x: 190, y: 70, s: 28, d: 0.42 }, { x: -90, y: 150, s: 18, d: 0.7 }, { x: 110, y: 160, s: 14, d: 0.55 },
    { x: 20, y: -170, s: 16, d: 0.65 },
  ];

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
    class:leaving={show.leaving}
    style={rect ? `--t:${rect.top}px;--l:${rect.left}px;--r:calc(100% - ${rect.left + rect.width}px);--b:calc(100% - ${rect.top + rect.height}px)` : undefined}
    aria-hidden="true"
  >
    <!-- Rideau : trois bandes qui se relèvent l'une après l'autre sur ce qui est dessous. -->
    <i class="band b2"></i><i class="band b1"></i>
    <div class="sheet" class:grow={rect !== null}>
      <span class="holo"></span>
      <div class="stage">
        <span class="ring"></span>
        {#each sparks as s, i (i)}
          <i class="spark" style="--x:{s.x}px;--y:{s.y}px;--s:{s.s}px;--w:{s.d}s"></i>
        {/each}
        <div class="core">
          <span class="stamp"><WrappedSticker size={260} /></span>
          {#if show.title}<p>{show.title}</p>{/if}
          <p class="wait">{m.wr_wait()}</p>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .portal {
    --go: 0s;
    --out: cubic-bezier(0.23, 1, 0.32, 1);
    --lift: cubic-bezier(0.77, 0, 0.175, 1);
    position: fixed;
    inset: 0;
    z-index: 9999;
    overflow: hidden;
    color: #fff;
    pointer-events: auto;
  }
  .t-holo, .t-violet { --c: #6d28d9; --c2: #1d4ed8; --c3: #0e7490; }
  .t-blue { --c: #1d4ed8; --c2: #0e7490; --c3: #047857; }
  .t-green { --c: #047857; --c2: #0e7490; --c3: #1d4ed8; }
  .t-orange { --c: #c2410c; --c2: #be123c; --c3: #6d28d9; }
  .t-rose { --c: #be123c; --c2: #6d28d9; --c3: #1d4ed8; }
  .t-cyan { --c: #0e7490; --c2: #1d4ed8; --c3: #6d28d9; }

  .sheet {
    position: absolute;
    inset: 0;
    z-index: 2;
    overflow: hidden;
    background:
      radial-gradient(80% 60% at 85% 0%, color-mix(in srgb, var(--c) 40%, #fff), transparent 70%),
      linear-gradient(165deg, color-mix(in srgb, var(--c) 86%, #fff), var(--c) 45%, color-mix(in srgb, var(--c) 60%, #000));
    transition: transform 0.62s var(--lift);
  }
  .grow { animation: grow 0.48s cubic-bezier(0.77, 0, 0.175, 1) both; --go: 0.3s; }
  @keyframes grow { from { clip-path: inset(var(--t) var(--r) var(--b) var(--l) round 28px); } to { clip-path: inset(0 round 0); } }

  .band { position: absolute; inset: 0; visibility: hidden; transition: transform 0.62s var(--lift); }
  .b1 { z-index: 1; background: var(--c2); }
  .b2 { z-index: 0; background: var(--c3); }
  .leaving { pointer-events: none; }
  .leaving .band { visibility: visible; }
  .leaving .sheet { transform: translateY(-101%); }
  .leaving .b1 { transform: translateY(-101%); transition-delay: 0.09s; }
  .leaving .b2 { transform: translateY(-101%); transition-delay: 0.18s; }
  .leaving .stage { transition: opacity 0.3s ease, transform 0.5s var(--out); opacity: 0; transform: translateY(-40px) scale(1.06); }

  /* Reflet holographique : la même bande irisée que la carte nacrée, qui traverse l'écran. */
  .holo {
    position: absolute;
    inset: 0;
    background:
      linear-gradient(115deg, transparent 28%, rgb(255 255 255 / 0.22) 42%, rgb(255 190 235 / 0.2) 49%, rgb(170 225 255 / 0.22) 56%, transparent 70%) 0 0 / 280% 100%,
      repeating-linear-gradient(55deg, rgb(255 255 255 / 0.05) 0 1px, transparent 1px 5px);
    animation: sweep 1.6s ease-in-out var(--go) both;
  }
  @keyframes sweep { from { background-position: 100% 0, 0 0; } to { background-position: 0 0, 0 0; } }

  /* place-content : le décor déborde, la piste doit rester centrée sur l'écran. */
  .stage { position: absolute; inset: 0; display: grid; place-content: center; place-items: center; }
  .stage > * { grid-area: 1 / 1; }

  .ring {
    width: 320px;
    height: 320px;
    border-radius: 50%;
    border: 2px solid rgb(255 255 255 / 0.7);
    box-shadow: 0 0 60px rgb(255 255 255 / 0.25), inset 0 0 40px rgb(255 255 255 / 0.15);
    opacity: 0;
    animation: ring 1.3s var(--out) calc(var(--go) + 0.1s) forwards;
  }
  @keyframes ring { from { opacity: 0.9; transform: scale(0.5); } to { opacity: 0; transform: scale(3.4); } }

  .spark {
    width: var(--s);
    height: var(--s);
    background: #fff;
    clip-path: polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%);
    translate: var(--x) var(--y);
    opacity: 0;
    animation: twinkle 1.1s ease-in-out calc(var(--go) + var(--w)) infinite;
  }
  @keyframes twinkle { 0%, 100% { opacity: 0; scale: 0.3; rotate: 0deg; } 45% { opacity: 1; scale: 1; rotate: 45deg; } }

  .core { display: grid; justify-items: center; gap: 24px; z-index: 1; }
  .stamp { animation: pop 0.75s cubic-bezier(0.34, 1.56, 0.64, 1) calc(var(--go) + 0.05s) backwards, bob 2.6s ease-in-out calc(var(--go) + 0.8s) infinite alternate; filter: drop-shadow(0 18px 30px rgb(0 0 0 / 0.35)); }
  @keyframes pop { from { opacity: 0; transform: translateY(70px) scale(0.55); } }
  @keyframes bob { to { transform: translateY(-8px); } }
  p {
    margin: 0;
    padding: 0 16px;
    text-align: center;
    font-size: clamp(26px, 5vw, 44px);
    font-weight: 900;
    letter-spacing: -0.02em;
    animation: rise 0.5s var(--out) calc(var(--go) + 0.25s) backwards;
  }
  @keyframes rise { from { opacity: 0; transform: translateY(24px); } }
  p.wait {
    font-size: 17px;
    font-weight: 700;
    letter-spacing: 0.01em;
    background: linear-gradient(100deg, #fff 35%, #ffbeeb 45%, #aae1ff 55%, #fff 65%) 100% 0 / 280% 100%;
    background-clip: text;
    color: transparent;
    animation: rise 0.6s var(--out) 3s backwards, shine 2.4s ease-in-out 3s infinite;
  }
  @keyframes shine { to { background-position: 0 0; } }
  :global(.wr-lite) p.wait { background: none; color: #fff; }

  :global(.wr-lite) :is(.ring, .spark, .holo) { display: none; }
</style>
