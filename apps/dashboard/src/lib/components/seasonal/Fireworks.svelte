<!--
  Feux d'artifice en pixel art du réveillon (31 décembre 18 h - 1er janvier 2 h,
  heure locale) : une gerbe éclate dans le haut de l'écran toutes les 1,4 s.
  Toujours monté en hiver par SeasonalSkin ; ne fait rien en dehors du réveillon.
-->
<script lang="ts">
  import PixelSprite from './PixelSprite.svelte';
  import { FIREWORK, FIREWORK_PALETTES } from '../../utils/winterSprites';
  import { fireworkBurst, isNewYearsEve, type FireworkBurst } from '../../utils/winterSchedule';

  const EVERY_MS = 1400;

  let bursts = $state<(FireworkBurst & { id: number })[]>([]);
  let nextId = 0;

  $effect(() => {
    const timer = window.setInterval(() => {
      if (isNewYearsEve(new Date())) bursts.push({ ...fireworkBurst(Math.random, FIREWORK_PALETTES.length), id: nextId++ });
    }, EVERY_MS);
    return () => window.clearInterval(timer);
  });

  function remove(id: number) {
    bursts = bursts.filter((burst) => burst.id !== id);
  }
</script>

{#each bursts as burst (burst.id)}
  <div class="burst" style="left:{burst.leftPct}%; top:{burst.topPct}%" onanimationend={() => remove(burst.id)}>
    <PixelSprite {...FIREWORK} scale={6} palette={FIREWORK_PALETTES[burst.color]} />
  </div>
{/each}

<style>
  .burst {
    position: absolute;
    animation: burst 1.4s steps(7) forwards;
  }
  @keyframes burst {
    from {
      transform: scale(0.3);
    }
    60% {
      transform: scale(1);
      opacity: 1;
    }
    to {
      transform: scale(1.2);
      opacity: 0;
    }
  }
</style>
