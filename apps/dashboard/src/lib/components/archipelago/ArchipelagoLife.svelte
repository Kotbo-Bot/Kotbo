<!--
  Ce qui vit sur la carte : bateaux, krakens, baleine blanche, ce qui rôde, orages, phares et noms. Tout est placé en fractions
  du calque, qui grandit avec le zoom : rien ne devient flou.
-->
<script lang="ts">
  import type { ArchipelagoFoeKind, ArchipelagoLife } from '@kotbo/shared';
  import { m } from '../../i18n';
  import { BOAT_ANCHOR, KRAKEN_ANCHOR, WHALE_ANCHOR, boatImage, foeAnchor, foeImage, krakenImage, whaleImage } from './spriteImages';

  const { life }: { life: ArchipelagoLife } = $props();

  const at = ({ x, y }: { x: number; y: number }) => `left:${x * 100}%;top:${y * 100}%`;
  /** Décale les animations entre elles : une mer où tout bouge d'un bloc ferait mécanique. */
  const offbeat = (index: number, seconds: number) => `animation-delay:${-((index * 0.618) % 1) * seconds}s`;
  const FOE_NAMES: Record<ArchipelagoFoeKind, () => string> = {
    CORSAIR: m.arcp_foe_corsair,
    GHOST_SHIP: m.arcp_foe_ghost_ship,
    LAVA_SERPENT: m.arcp_foe_lava_serpent,
    ICE_GIANT: m.arcp_foe_ice_giant,
    GIANT_CRAB: m.arcp_foe_giant_crab,
  };
</script>

<div class="life" style="--cell:{life.cell * 100}cqw" aria-hidden="true">
  {#each life.beacons as beacon, index (`${beacon.x}:${beacon.y}`)}
    <span class="spot beacon" style="{at(beacon)};{offbeat(index, 4)}"></span>
  {/each}
  {#each life.storms as storm, index (`${storm.x}:${storm.y}`)}
    <span class="spot flash" style="{at(storm)};{offbeat(index, 7)}"></span>
  {/each}
  {#each life.krakens as kraken, index (`${kraken.x}:${kraken.y}`)}
    <span class="spot" style={at(kraken)}>
      <span class="anchor" style:transform={KRAKEN_ANCHOR}><img class="kraken" src={krakenImage()} alt="" draggable="false" style={offbeat(index, 3.6)} /></span>
      <span class="label label--kraken">Kraken {kraken.left}/{kraken.total}</span>
    </span>
  {/each}
  {#if life.whale}
    <span class="spot" style={at(life.whale)}>
      <span class="anchor" style:transform={WHALE_ANCHOR}><img class="whale" src={whaleImage()} alt="" draggable="false" /></span>
      <span class="label label--whale">{m.arcp_whale()}</span>
    </span>
  {/if}
  {#each life.foes ?? [] as foe, index (`${foe.kind}:${foe.x}:${foe.y}`)}
    <span class="spot" style={at(foe)}>
      <span class="anchor" style:transform={foeAnchor(foe.kind)}><img class="foe" src={foeImage(foe.kind)} alt="" draggable="false" style={offbeat(index, 4.2)} /></span>
      <span class="label label--foe">{FOE_NAMES[foe.kind]()}</span>
    </span>
  {/each}
  {#each life.islands as island (`${island.x}:${island.y}`)}
    <span class="spot" style={at(island)}><span class="label label--island">{island.name}</span></span>
  {/each}
  {#each life.boats as boat, index (boat.userId)}
    <span class="spot sailing" style={at(boat)}>
      <span class="anchor" style:transform={BOAT_ANCHOR}><img class="boat" src={boatImage(boat.colors, boat.pet, boat.decor ?? {})} alt="" draggable="false" style={offbeat(index, 3)} /></span>
      {#if boat.more !== null}
        <span class="label label--boat"><i style:background={boat.colors[0]}></i>{boat.name}{boat.more > 0 ? ` +${boat.more}` : ''}</span>
      {/if}
    </span>
  {/each}
</div>

<style>
  .life {
    position: absolute;
    inset: 0;
    pointer-events: none;
    container-type: inline-size;
  }
  .spot {
    position: absolute;
    width: 0;
    height: 0;
  }
  /* Seul un vrai départ déplace un bateau : zoomer ne change pas ses fractions. */
  .sailing {
    transition: left 1.8s ease-in-out, top 1.8s ease-in-out;
  }
  .anchor {
    position: absolute;
    display: block;
    width: max-content;
  }
  .anchor img {
    display: block;
    max-width: none;
  }
  .boat {
    width: max(2.5rem, calc(var(--cell) * 0.95));
    transform-origin: 49% 85%;
    animation: bob 3s ease-in-out infinite;
  }
  .kraken {
    width: max(2.75rem, calc(var(--cell) * 2));
    transform-origin: 50% 80%;
    animation: sway 3.6s ease-in-out infinite;
  }
  .whale {
    width: max(2.6rem, calc(var(--cell) * 1.55));
    transform-origin: 55% 80%;
    animation: bob 4.8s ease-in-out infinite;
  }
  .foe {
    width: max(2.4rem, calc(var(--cell) * 1.4));
    transform-origin: 50% 80%;
    animation: bob 4.2s ease-in-out infinite;
  }
  .label {
    position: absolute;
    transform: translateX(-50%);
    padding: 0.1em 0.65em;
    border-radius: 999px;
    background: #fff;
    color: #17435c;
    font-weight: 600;
    line-height: 1.5;
    white-space: nowrap;
    box-shadow: 0 1px 2px rgb(10 60 90 / 0.25);
  }
  .label--island {
    font-size: clamp(0.5rem, calc(var(--cell) * 0.2), 0.95rem);
    transform: translate(-50%, -50%);
  }
  .label--boat {
    top: max(0.4rem, calc(var(--cell) * 0.14));
    font-size: clamp(0.56rem, calc(var(--cell) * 0.17), 0.8rem);
  }
  .label--boat i {
    display: inline-block;
    width: 0.55em;
    height: 0.55em;
    margin-right: 0.35em;
    border-radius: 50%;
  }
  .label--whale {
    top: max(0.5rem, calc(var(--cell) * 0.16));
    font-size: clamp(0.56rem, calc(var(--cell) * 0.17), 0.8rem);
  }
  .label--foe {
    top: max(0.5rem, calc(var(--cell) * 0.16));
    font-size: clamp(0.56rem, calc(var(--cell) * 0.17), 0.8rem);
    background: #4d3a35;
    color: #fff;
  }
  .label--kraken {
    top: max(0.5rem, calc(var(--cell) * 0.2));
    font-size: clamp(0.56rem, calc(var(--cell) * 0.2), 0.95rem);
    background: #5b4391;
    color: #fff;
  }
  .beacon,
  .flash {
    border-radius: 50%;
    width: calc(var(--cell) * var(--size));
    height: calc(var(--cell) * var(--size));
    margin: calc(var(--cell) * var(--size) / -2) 0 0 calc(var(--cell) * var(--size) / -2);
    opacity: 0;
  }
  .beacon {
    --size: 1.6;
    background: radial-gradient(circle, rgb(255 236 150 / 0.95), rgb(255 236 150 / 0) 70%);
    animation: glow 4s ease-in-out infinite;
  }
  .flash {
    --size: 1.1;
    background: radial-gradient(circle, rgb(255 255 255 / 0.95), rgb(255 246 200 / 0) 70%);
    animation: flash 7s linear infinite;
  }
  @keyframes bob {
    0%, 100% { transform: translateY(0) rotate(-2.5deg); }
    50% { transform: translateY(-4%) rotate(2.5deg); }
  }
  @keyframes sway {
    0%, 100% { transform: scale(1, 1) rotate(-1.5deg); }
    50% { transform: scale(1.03, 0.95) rotate(1.5deg); }
  }
  @keyframes glow {
    0%, 100% { opacity: 0.15; }
    50% { opacity: 0.9; }
  }
  /* Un éclair bref, jamais répété vite : pas de clignotement gênant. */
  @keyframes flash {
    0%, 94%, 100% { opacity: 0; }
    96% { opacity: 0.75; }
  }
  @media (prefers-reduced-motion: reduce) {
    .boat, .kraken, .whale, .foe, .beacon, .flash { animation: none; }
    .beacon { opacity: 0.5; }
    .sailing { transition: none; }
  }
</style>
