<script lang="ts">
  /** Classement numéroté : photo, nom, précision, valeur. L'identité vient de `UserDisplay`/avatar fourni. */
  import { initials } from '../../wrapped/format';

  const { rows, d = 2 }: { rows: ReadonlyArray<{ name: string | null; avatarUrl?: string | null; sub?: string; value: string }>; d?: number } = $props();
</script>

<ol class="rank">
  {#each rows as row, i (i)}
    <li class="r" style="--d:{d + i}">
      <span class="ix">{i + 1}</span>
      {#if row.avatarUrl}<img src={row.avatarUrl} alt="" />{:else}<span class="av">{initials(row.name)}</span>{/if}
      <span class="nm">{row.name ?? '—'}{#if row.sub}<small>{row.sub}</small>{/if}</span>
      <b>{row.value}</b>
    </li>
  {/each}
</ol>
