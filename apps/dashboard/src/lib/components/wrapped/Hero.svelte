<script lang="ts">
  /** Le chiffre ou le mot géant de la slide. Un nombre se compte ; un texte s'affiche tel quel. */
  import Count from './Count.svelte';
  import { dateLocale } from '../../i18n';
  import { compact, heroLength } from '../../wrapped/format';

  const { value, unit = '', d = 1, mode = '' }: { value: number | string; unit?: string; d?: number; mode?: '' | 'w' | 'm' } = $props();
  const length = $derived(heroLength(typeof value === 'number' ? compact(value, dateLocale()) : value, unit));
</script>

<div class="hero r {mode}" style="--d:{d};--n:{length}">
  <span class="nu">{#if typeof value === 'number'}<Count {value} />{:else}{value}{/if}{#if unit}<span class="u">{unit}</span>{/if}</span>
</div>
