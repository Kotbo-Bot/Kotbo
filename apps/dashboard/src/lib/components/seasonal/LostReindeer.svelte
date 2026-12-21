<!--
  Renne perdu en pixel art, pour la page introuvable en hiver : debout sur un
  tas de neige, il regarde à gauche puis à droite sous un point
  d'interrogation qui sautille. Décoratif ; figé quand `animated` est faux.
-->
<script lang="ts">
  import PixelSprite from './PixelSprite.svelte';
  import { LOST_REINDEER, LOST_REINDEER_PALETTE, QUESTION_MARK, SNOW_MOUND } from '../../utils/winterSprites';

  let { animated = true }: { animated?: boolean } = $props();

  const SCALE = 5;
</script>

<div class="scene" class:animated style="--px:{SCALE}px" aria-hidden="true">
  <div class="snow">
    <PixelSprite {...SNOW_MOUND} scale={SCALE} palette={LOST_REINDEER_PALETTE} />
  </div>
  <div class="deer">
    <PixelSprite {...LOST_REINDEER} scale={SCALE} palette={LOST_REINDEER_PALETTE} />
  </div>
  <div class="question">
    <PixelSprite {...QUESTION_MARK} scale={SCALE} palette={LOST_REINDEER_PALETTE} />
  </div>
</div>

<style>
  /* Cadre en pixels du sprite : 30 de large (la neige), 26 de haut (jusqu'au point d'interrogation). */
  .scene {
    position: relative;
    width: calc(30 * var(--px));
    height: calc(26 * var(--px));
  }
  .snow,
  .deer,
  .question {
    position: absolute;
  }
  .snow {
    left: 0;
    bottom: 0;
  }
  .deer {
    left: calc(4 * var(--px));
    bottom: calc(2 * var(--px));
  }
  .question {
    left: calc(17 * var(--px));
    bottom: calc(19 * var(--px));
  }
  .animated .deer {
    animation: look-around 2.4s step-end infinite;
  }
  .animated .question {
    animation: wonder 0.8s step-end infinite;
  }
  @keyframes look-around {
    50% {
      transform: scaleX(-1);
    }
  }
  @keyframes wonder {
    50% {
      transform: translateY(calc(-1 * var(--px)));
    }
  }
</style>
