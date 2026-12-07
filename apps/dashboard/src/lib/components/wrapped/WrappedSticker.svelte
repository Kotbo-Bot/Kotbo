<!-- Sticker festonné nacré du Wrapped. Décoratif : le texte utile est porté par la page autour. -->
<script lang="ts">
  import WrappedLogo from './WrappedLogo.svelte';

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
  <span class="logo"><WrappedLogo size={size * 0.62} /></span>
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
  .logo {
    position: absolute;
    inset: 0;
  }
  .face { box-shadow: none; }
  .logo {
    display: grid;
    place-items: center;
  }
</style>
