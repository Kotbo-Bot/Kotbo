<!--
  Père Noël en traîneau : traverse le haut de l'écran en 2,5 s, toutes les
  3 minutes (toutes les minutes les 24 et 25 décembre, avec une longue traînée
  d'étoiles), à une hauteur et dans un sens tirés à chaque passage. Il lâche
  trois cadeaux en route ; un clic dessus lui fait dire « Ho ho ho » et lâcher
  un cadeau de plus, et débloque une fois pour toutes le succès secret
  « Lutin du traîneau » (bonnet, fond, motif et barre d'XP de Noël de la carte de rang).
  Monté par SeasonalSkin, qui décide s'il est visible.
-->
<script lang="ts">
  import { m } from '../../i18n';
  import { unlockSecretAchievement } from '../../api/rankCard';
  import { authStore } from '../../stores/auth.svelte';
  import { toast } from '../../stores/toast.svelte';
  import PixelSprite from './PixelSprite.svelte';
  import { SANTA_SLEIGH, SANTA_SLEIGH_FRAMES, SANTA_SLEIGH_PALETTE, SANTA_SLEIGH_SIZE } from '../../utils/santaSleighSprite';
  import { GIFT, GIFT_PALETTES, STAR_TRAIL } from '../../utils/winterSprites';
  import { giftDrops, isChristmas, nextSleighPass, sleighIntervalMs, type SleighPass } from '../../utils/winterSchedule';

  const SCALE = 4;
  // Garder égal à la durée de l'animation sleigh-pass ci-dessous.
  const CROSSING_MS = 2500;
  const FIRST_PASS_MS = 15_000;
  // Milieu du traîneau dans le sprite, en pixels affichés : d'où tombent les cadeaux.
  const SLEIGH_MIDDLE_PX = 16 * SCALE;
  const SECRET_ACHIEVEMENT_ID = 'sleigh_catcher';

  interface Pass extends SleighPass {
    id: number;
    christmas: boolean;
  }
  interface FallingGift {
    id: number;
    leftPx: number;
    topPx: number;
    palette: number;
    driftPx: number;
  }

  let pass = $state<Pass | null>(null);
  let gifts = $state<FallingGift[]>([]);
  let hohoho = $state(false);
  let sleighEl = $state<HTMLElement>();
  let nextId = 0;
  // Un seul appel par chargement de page : les clics suivants ne changent rien.
  let secretRequested = false;
  const giftTimers = new Set<number>();

  function dropGift() {
    if (!sleighEl || !pass) return;
    const rect = sleighEl.getBoundingClientRect();
    gifts.push({
      id: nextId++,
      leftPx: pass.reverse ? rect.right - SLEIGH_MIDDLE_PX : rect.left + SLEIGH_MIDDLE_PX,
      topPx: rect.top + rect.height * 0.6,
      palette: Math.floor(Math.random() * GIFT_PALETTES.length),
      driftPx: pass.reverse ? -40 : 40,
    });
  }

  function startPass() {
    const next = nextSleighPass(Math.random);
    pass = { ...next, id: nextId++, christmas: isChristmas(new Date()) };
    hohoho = false;
    for (const { at } of giftDrops(next.reverse)) {
      const timer = window.setTimeout(() => {
        giftTimers.delete(timer);
        dropGift();
      }, at * CROSSING_MS);
      giftTimers.add(timer);
    }
  }

  function endPass(event: AnimationEvent) {
    if (event.target === event.currentTarget) pass = null;
  }

  function removeGift(id: number) {
    gifts = gifts.filter((gift) => gift.id !== id);
  }

  async function catchSleigh() {
    if (secretRequested || !authStore.isAuthenticated) return;
    secretRequested = true;
    // Un échec réseau laisse le geste sans effet : c'est un clin d'œil, pas un parcours.
    const unlocked = await unlockSecretAchievement(SECRET_ACHIEVEMENT_ID).catch(() => false);
    if (unlocked) toast.success(m.seasonal_sleigh_caught());
  }

  function greet() {
    hohoho = true;
    dropGift();
    void catchSleigh();
  }

  $effect(() => {
    let timer = window.setTimeout(function tick() {
      startPass();
      timer = window.setTimeout(tick, sleighIntervalMs(new Date()));
    }, FIRST_PASS_MS);
    return () => {
      window.clearTimeout(timer);
      for (const giftTimer of giftTimers) window.clearTimeout(giftTimer);
      giftTimers.clear();
    };
  });
</script>

{#if pass}
  {#key pass.id}
    <div class="sleigh" class:reverse={pass.reverse} style="top:{pass.topVh}vh" onanimationend={endPass}>
      <div class="sleigh-flip">
        {#if pass.christmas}
          <PixelSprite {...STAR_TRAIL} scale={SCALE} palette={SANTA_SLEIGH_PALETTE} />
        {/if}
        <button type="button" tabindex="-1" class="sleigh-body" bind:this={sleighEl} onclick={greet}>
          <span class="sleigh-bob">
            <PixelSprite
              {...SANTA_SLEIGH_SIZE}
              scale={SCALE}
              layers={SANTA_SLEIGH}
              frames={SANTA_SLEIGH_FRAMES}
              palette={SANTA_SLEIGH_PALETTE}
            />
          </span>
        </button>
      </div>
      {#if hohoho}
        <span class="hohoho">{m.seasonal_santa_hohoho()}</span>
      {/if}
    </div>
  {/key}
{/if}

{#each gifts as gift (gift.id)}
  <div
    class="gift"
    style="left:{gift.leftPx}px; top:{gift.topPx}px; --drift:{gift.driftPx}px"
    onanimationend={() => removeGift(gift.id)}
  >
    <PixelSprite {...GIFT} scale={3} palette={GIFT_PALETTES[gift.palette]} />
  </div>
{/each}

<style>
  .sleigh {
    position: absolute;
    left: 0;
    opacity: 0.9;
    animation: sleigh-pass 2.5s linear both;
    will-change: transform;
  }
  .sleigh.reverse {
    animation-name: sleigh-pass-reverse;
  }
  .sleigh-flip {
    display: flex;
    align-items: flex-start;
  }
  .reverse .sleigh-flip {
    transform: scaleX(-1);
  }
  .sleigh-body {
    display: block;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
    pointer-events: auto;
  }
  .sleigh-bob {
    display: block;
    animation: sleigh-bob 0.72s step-end infinite;
  }
  .hohoho {
    position: absolute;
    top: -1.5rem;
    left: 50%;
    transform: translateX(-50%);
    padding: 0.125rem 0.5rem;
    border: 2px solid #212121;
    background: #fafafa;
    color: #c62828;
    font: 700 0.75rem/1.2 ui-monospace, monospace;
    white-space: nowrap;
  }
  .gift {
    position: absolute;
    animation: gift-fall 2.2s ease-in forwards;
  }
  @keyframes sleigh-pass {
    from {
      transform: translate3d(-320px, 2vh, 0);
    }
    to {
      transform: translate3d(calc(100vw + 20px), -3vh, 0);
    }
  }
  @keyframes sleigh-pass-reverse {
    from {
      transform: translate3d(calc(100vw + 20px), 2vh, 0);
    }
    to {
      transform: translate3d(-320px, -3vh, 0);
    }
  }
  @keyframes sleigh-bob {
    50% {
      transform: translateY(-4px);
    }
  }
  @keyframes gift-fall {
    to {
      transform: translate3d(var(--drift), 100vh, 0);
    }
  }
</style>
