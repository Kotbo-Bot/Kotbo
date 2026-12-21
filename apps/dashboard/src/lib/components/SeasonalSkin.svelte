<!--
  Habillage saisonnier : quelques décorations qui tombent lentement, très
  discrètes, en décembre, autour de Pâques et à Halloween ; en hiver, un père
  Noël en traîneau (seasonal/SantaSleigh) et, au réveillon, des feux d'artifice
  (seasonal/Fireworks). Purement décoratif (aria-hidden ; seul le traîneau
  prend le clic) ; rien quand le lecteur a coupé
  l'habillage, les animations, ou demande moins de mouvement.
  À la première apparition d'une saison, un liseré propose de les désactiver.
-->
<script lang="ts">
  import { dashboardSeasonFor } from '@kotbo/shared';
  import { userPrefs } from '../stores/userPreferences.svelte';
  import { prefersReducedMotion } from '../stores/media.svelte';
  import { m } from '../i18n';
  import SantaSleigh from './seasonal/SantaSleigh.svelte';
  import Fireworks from './seasonal/Fireworks.svelte';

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

  const NOTICE_KEY = 'kotbo_season_notice';
  let noticeSeen = $state(localStorage.getItem(NOTICE_KEY) === season);

  function closeNotice(disable: boolean) {
    if (season) localStorage.setItem(NOTICE_KEY, season);
    noticeSeen = true;
    if (disable) userPrefs.set('seasonalSkin', false);
  }
</script>

{#if visible && season}
  <div class="seasonal-skin" aria-hidden="true">
    {#each flakes as flake, i (i)}
      <span
        class="flake"
        style="left:{flake.left}%; font-size:{flake.size}px; animation-duration:{flake.duration}s; animation-delay:{flake.delay}s; --drift:{flake.drift}px"
      >{GLYPHS[season][i % GLYPHS[season].length]}</span>
    {/each}
    {#if season === 'winter'}
      <SantaSleigh />
      <Fireworks />
    {/if}
  </div>
  {#if !noticeSeen}
    <div
      role="status"
      class="fixed inset-x-0 bottom-0 z-40 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-outline-variant bg-surface-container px-4 py-1.5 text-xs text-on-surface-variant"
    >
      <span>{m.seasonal_notice_text()}</span>
      <button type="button" class="font-semibold text-primary hover:underline" onclick={() => closeNotice(true)}>
        {m.seasonal_notice_disable()}
      </button>
      <button type="button" class="hover:text-on-surface hover:underline" onclick={() => closeNotice(false)}>
        {m.seasonal_notice_keep()}
      </button>
    </div>
  {/if}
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
