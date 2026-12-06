<script lang="ts">
  /** Détails chiffrés en bas de slide : valeur en gras, libellé dessous. */
  import { dateLocale } from '../../i18n';
  import { nf } from '../../wrapped/format';

  const { items, d = 6 }: { items: ReadonlyArray<readonly [number | string, string]>; d?: number } = $props();
</script>

<div class="foot r" style="--d:{d}">
  {#each items as [value, label] (label)}
    <span><b>{typeof value === 'number' ? nf(dateLocale()).format(value) : value}</b>{label}</span>
  {/each}
</div>
