<script lang="ts">
  /** Barres horizontales qui se remplissent ; la plus grande valeur prend toute la piste. */
  import { dateLocale } from '../../i18n';
  import { maxOf, nf, shareOfMax } from '../../wrapped/format';
  import Emoji from './Emoji.svelte';

  const { rows, d = 2 }: { rows: ReadonlyArray<{ label: string; value: number; text?: string; color?: string }>; d?: number } = $props();
  const max = $derived(maxOf(rows.map((row) => row.value)));
</script>

<div class="fill r" style="--d:{d}">
  {#each rows as row, i (row.label)}
    <div>
      <div class="fl">
        <span>{#if row.color}<i class="dot" style="--c:{row.color}"></i>{/if}<Emoji value={row.label} /></span>
        <b>{row.text ?? nf(dateLocale()).format(row.value)}</b>
      </div>
      <div class="tr" class:alt={!row.color && i % 2}><i style="--w:{shareOfMax(row.value, max)};--k:{i}{row.color ? `;--c:${row.color}` : ''}"></i></div>
    </div>
  {/each}
</div>
