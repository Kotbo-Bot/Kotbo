<!--
  Habillage saisonnier : quelques décorations qui tombent lentement, très
  discrètes, en décembre, autour de Pâques et à Halloween. Purement décoratif
  (aria-hidden, aucun clic intercepté) ; rien quand le lecteur a coupé
  l'habillage, les animations, ou demande moins de mouvement.
-->
<script lang="ts">
  import { dashboardSeasonFor } from '@kotbo/shared';
  import { userPrefs } from '../stores/userPreferences.svelte';
  import { prefersReducedMotion } from '../stores/media.svelte';

  const GLYPHS = { winter: ['❄', '❅', '❆'], easter: ['🥚', '🌷', '🐣'], halloween: ['🎃', '🦇', '🍂'] } as const;
  const COUNT = 14;

  const season = dashboardSeasonFor(new Date());
  // Positions figées par indice : pas de saut d'une page à l'autre.
  const flakes = Array.from({ length: COUNT }, (_, i) => ({
    left: (i * 37 + 11) % 100,
    delay: -((i * 7.3) % 24),
    duration: 18 + ((i * 5) % 14),
    size: 10 + ((i * 3) % 8),
    drift: ((i % 5) - 2) * 12,
  }));

  const visible = $derived(!!season && userPrefs.prefs.seasonalSkin && userPrefs.prefs.animationsEnabled && !$prefersReducedMotion);
</script>

{#if visible && season}
  <div class="seasonal-skin" aria-hidden="true">
    {#each flakes as flake, i (i)}
      <span
        class="flake"
        style="left:{flake.left}%; font-size:{flake.size}px; animation-duration:{flake.duration}s; animation-delay:{flake.delay}s; --drift:{flake.drift}px"
      >{GLYPHS[season][i % GLYPHS[season].length]}</span>
    {/each}
  </div>
{/if}

<style>
  .seasonal-skin {
    position: fixed;
    inset: 0;
    pointer-events: none;
    overflow: hidden;
    z-index: 1;
  }
  .flake {
    position: absolute;
    top: -2rem;
    opacity: 0.22;
    animation-name: fall;
    animation-timing-function: linear;
    animation-iteration-count: infinite;
    will-change: transform;
  }
  @keyframes fall {
    to {
      transform: translate3d(var(--drift), 110vh, 0) rotate(160deg);
    }
  }
</style>
