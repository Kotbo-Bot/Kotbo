<!-- Logo du Kotbo Wrapped 2026. Tracés dans `wrappedArt` (contrats) : aucune police à charger. -->
<script lang="ts">
  import { WRAPPED_LOGO_NUMBER as num, WRAPPED_LOGO_WORD as word } from '@kotbo/contracts';

  /** Hauteur en pixels. */
  let { size = 64 }: { size?: number } = $props();

  const uid = $props.id();
</script>

<svg height={size} width={(size * 176) / 138} viewBox="-3 5 176 138" aria-hidden="true">
  <linearGradient id={uid} x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#ff5ea8" />
    <stop offset="0.55" stop-color="#a855f7" />
    <stop offset="1" stop-color="#38bdf8" />
  </linearGradient>
  <g fill="none" stroke-width="2.2">
    <path d={num} transform="translate(0 -28)" stroke="#38bdf8" />
    <path d={num} transform="translate(0 -15)" stroke="#a855f7" />
  </g>
  <path d={num} fill="url(#{uid})" stroke="#fff" stroke-width="4" paint-order="stroke" />
  <g>
    <rect x="18" y="109" width="132" height="30" rx="15" fill="#17181c" />
    <path d={word} fill="#fff" />
  </g>
  <circle cx="151" cy="44" r="20" fill="#17181c" stroke="#fff" stroke-width="3" />
  <!-- Le K de public/favicon.svg. -->
  <g transform="translate(141 33.5) scale(0.25)" fill="#fff">
    <rect width="14" height="80" rx="7" />
    <path d="M20 41C34 37 46 23 60 8C68 25 52 47 22 49C18 49 17 42 20 41Z" />
    <path d="M22 55C38 54 54 62 64 72C60 83 48 83 40 78C32 73 25 67 20 62C17 58 18 55 22 55Z" />
    <circle cx="73" cy="40" r="8" />
  </g>
</svg>

<style>
  svg { flex-shrink: 0; }
</style>
