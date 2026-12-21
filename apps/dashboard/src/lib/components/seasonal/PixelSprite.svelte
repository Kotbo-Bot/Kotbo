<!--
  Affiche un sprite en pixel art (voir utils/pixelArt.ts) : les calques fixes,
  puis, s'il y en a, deux images qui alternent (galop, scintillement).
-->
<script lang="ts">
  import { pixelRuns, type PixelLayer } from '../../utils/pixelArt';

  interface Props {
    width: number;
    height: number;
    scale: number;
    layers: readonly PixelLayer[];
    /** Deux images au plus : elles alternent toutes les FRAME_SECONDS. */
    frames?: readonly (readonly PixelLayer[])[];
    palette: Readonly<Record<string, string>>;
  }

  let { width, height, scale, layers, frames = [], palette }: Props = $props();

  // Garder 2 x FRAME_SECONDS = durée de l'animation pixel-frame ci-dessous.
  const FRAME_SECONDS = 0.18;

  const staticRuns = $derived(pixelRuns(layers, palette));
  const frameRuns = $derived(frames.map((frame) => pixelRuns(frame, palette)));
</script>

<svg viewBox="0 0 {width} {height}" width={width * scale} height={height * scale} shape-rendering="crispEdges" aria-hidden="true">
  {#each staticRuns as run, i (i)}
    <rect x={run.x} y={run.y} width={run.width} height="1" fill={run.fill} />
  {/each}
  {#each frameRuns as frame, f (f)}
    <g class="pixel-frame" style="animation-delay:{-f * FRAME_SECONDS}s">
      {#each frame as run, i (i)}
        <rect x={run.x} y={run.y} width={run.width} height="1" fill={run.fill} />
      {/each}
    </g>
  {/each}
</svg>

<style>
  svg {
    display: block;
  }
  .pixel-frame {
    animation: pixel-frame 0.36s step-end infinite;
  }
  @keyframes pixel-frame {
    0% {
      opacity: 1;
    }
    50% {
      opacity: 0;
    }
  }
</style>
