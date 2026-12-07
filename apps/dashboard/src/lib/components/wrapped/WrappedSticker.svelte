<!-- Sticker festonné nacré du Wrapped. Décoratif : le texte utile est porté par le bandeau. -->
<script lang="ts">
  let { size = 92 }: { size?: number } = $props();

  // 14 festons : rayon qui ondule autour de 46 % de la boîte.
  const points = Array.from({ length: 168 }, (_, i) => {
    const a = (i / 168) * Math.PI * 2;
    const r = 46.5 + 3 * Math.abs(Math.sin(a * 7));
    return `${(50 + r * Math.cos(a)).toFixed(2)}% ${(50 + r * Math.sin(a)).toFixed(2)}%`;
  }).join(', ');
</script>

<span class="sticker" style="width:{size}px;height:{size}px" aria-hidden="true">
  <span class="holo-sticker face" style="clip-path:polygon({points})"></span>
  <svg viewBox="0 0 100 100">
    <path id="wr-sticker-top" d="M 20 50 A 30 30 0 0 1 80 50" fill="none" />
    <path id="wr-sticker-bottom" d="M 14 50 A 36 36 0 0 0 86 50" fill="none" />
    <text><textPath href="#wr-sticker-top" startOffset="50%">Kotbo Wrapped</textPath></text>
    <text><textPath href="#wr-sticker-bottom" startOffset="50%">2026</textPath></text>
    <circle cx="50" cy="50" r="13" />
    <path d="M 44 50.5 L 48.5 55 L 56.5 46" />
  </svg>
</span>

<style>
  .sticker {
    position: relative;
    display: inline-block;
    flex-shrink: 0;
    transform: rotate(-9deg);
    filter: drop-shadow(0 3px 8px rgb(0 0 0 / 0.28));
  }
  .face,
  svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .face { box-shadow: none; }
  text {
    font: 800 10px var(--font-sans, sans-serif);
    fill: #17181c;
    text-anchor: middle;
  }
  circle,
  svg > path:last-child {
    fill: none;
    stroke: #17181c;
    stroke-width: 3;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
