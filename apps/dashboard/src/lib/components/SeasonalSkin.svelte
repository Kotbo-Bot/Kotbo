<!--
  Habillage saisonnier : quelques décorations qui tombent lentement, très
  discrètes, en décembre, autour de Pâques et à Halloween ; en hiver, un père
  Noël en traîneau traverse aussi le haut de l'écran de temps en temps. Purement décoratif
  (aria-hidden, aucun clic intercepté) ; rien quand le lecteur a coupé
  l'habillage, les animations, ou demande moins de mouvement.
  À la première apparition d'une saison, un liseré propose de les désactiver.
-->
<script lang="ts">
  import { dashboardSeasonFor } from '@kotbo/shared';
  import { userPrefs } from '../stores/userPreferences.svelte';
  import { prefersReducedMotion } from '../stores/media.svelte';
  import { m } from '../i18n';
  import { pixelRuns } from '../utils/pixelArt';
  import { SANTA_SLEIGH, SANTA_SLEIGH_FRAMES, SANTA_SLEIGH_PALETTE, SANTA_SLEIGH_SIZE } from '../utils/santaSleighSprite';

  const GLYPHS = { winter: ['❄', '❅', '❆'], easter: ['🥚', '🌷', '🐣'], halloween: ['🎃', '🦇', '🍂'] } as const;
  const COUNT = 14;

  const season = dashboardSeasonFor(new Date());
  const SLEIGH_SCALE = 4;
  // Durée d'une image du galop ; les deux images alternent.
  const SLEIGH_FRAME_SECONDS = 0.18;
  const sleighPixels = pixelRuns(SANTA_SLEIGH, SANTA_SLEIGH_PALETTE);
  const sleighFrames = SANTA_SLEIGH_FRAMES.map((layers) => pixelRuns(layers, SANTA_SLEIGH_PALETTE));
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
      <div class="sleigh">
        <svg
          class="sleigh-bob"
          viewBox="0 0 {SANTA_SLEIGH_SIZE.width} {SANTA_SLEIGH_SIZE.height}"
          width={SANTA_SLEIGH_SIZE.width * SLEIGH_SCALE}
          height={SANTA_SLEIGH_SIZE.height * SLEIGH_SCALE}
          shape-rendering="crispEdges"
        >
          {#each sleighPixels as run, i (i)}
            <rect x={run.x} y={run.y} width={run.width} height="1" fill={run.fill} />
          {/each}
          {#each sleighFrames as frame, f (f)}
            <g class="sleigh-frame" style="animation-delay:{-f * SLEIGH_FRAME_SECONDS}s">
              {#each frame as run, i (i)}
                <rect x={run.x} y={run.y} width={run.width} height="1" fill={run.fill} />
              {/each}
            </g>
          {/each}
        </svg>
      </div>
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
  /* Le traîneau traverse le haut de l'écran en ~14 s, une fois toutes les 3 min,
     la première fois 15 s après l'ouverture. */
  .sleigh {
    position: absolute;
    top: 9vh;
    left: 0;
    opacity: 0.9;
    transform: translate3d(-220px, 0, 0);
    animation: sleigh-pass 180s linear 15s infinite both;
    will-change: transform;
  }
  .sleigh-bob {
    display: block;
    animation: sleigh-bob 0.72s step-end infinite;
  }
  @keyframes sleigh-pass {
    0% {
      transform: translate3d(-220px, 2vh, 0);
    }
    8%,
    100% {
      transform: translate3d(calc(100vw + 20px), -3vh, 0);
    }
  }
  /* Deux images qui alternent : chaque groupe est visible la moitié du temps,
     le second décalé d'une demi-période. Garder 0.36s = 2 x SLEIGH_FRAME_SECONDS. */
  .sleigh-frame {
    animation: sleigh-frame 0.36s step-end infinite;
  }
  @keyframes sleigh-frame {
    0% {
      opacity: 1;
    }
    50% {
      opacity: 0;
    }
  }
  @keyframes sleigh-bob {
    50% {
      transform: translateY(-4px);
    }
  }
</style>
