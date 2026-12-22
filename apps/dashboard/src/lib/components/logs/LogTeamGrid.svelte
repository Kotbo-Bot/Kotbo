<!--
  Vue « Par membre » : une ligne par personne, une colonne par case de la bande.
  Un clic sur une case ouvre la chronologie filtrée sur cette personne et ce jour.
-->
<script lang="ts">
  import { m, dateLocale } from '../../i18n';
  import LogAvatar from './LogAvatar.svelte';
  import type { LogTeamRow } from '../../logs/logsView';
  import type { LogBucket } from '../../logs/types';

  let {
    rows,
    buckets,
    onpick,
  }: {
    rows: LogTeamRow[];
    buckets: LogBucket[];
    onpick: (who: string, bucketKey: string) => void;
  } = $props();

  const fmt = (options: Intl.DateTimeFormatOptions, date: Date) => new Intl.DateTimeFormat(dateLocale(), options).format(date);
  const max = $derived(Math.max(1, ...rows.flatMap((r) => r.cells)));
  const columns = $derived(`grid-template-columns:minmax(10rem,1.4fr) repeat(${Math.max(1, buckets.length)},minmax(2.75rem,1fr)) minmax(6rem,.8fr)`);
  const head = (b: LogBucket) => (buckets.length > 14 ? fmt({ day: 'numeric', month: 'short' }, b.from) : fmt({ weekday: 'short', day: 'numeric' }, b.from));
</script>

<div class="overflow-x-auto rounded-2xl border border-outline-variant bg-surface-container-lowest">
  <div role="table" aria-label={m.lgj_team_label()} style="min-width:{Math.max(44, buckets.length * 3 + 24)}rem">
    <div role="row" class="grid items-center gap-2 px-4 py-3 text-xs text-on-surface-variant" style={columns}>
      <span role="columnheader">{m.lgj_team_member()}</span>
      {#each buckets as b (b.key)}<span role="columnheader" class="text-center">{head(b)}</span>{/each}
      <span role="columnheader" class="text-right">{m.lgj_team_total()}</span>
    </div>
    {#each rows as r (r.userId ?? r.name)}
      <div role="row" class="grid items-center gap-2 border-t border-outline-variant px-4 py-2.5" style={columns}>
        <span role="cell" class="flex min-w-0 items-center gap-2.5">
          <LogAvatar userId={r.userId} name={r.name} />
          <b class="truncate text-sm text-on-surface">{r.name}</b>
        </span>
        {#each r.cells as c, i (buckets[i].key)}
          <span role="cell" class="contents">
            <button
              type="button"
              disabled={c === 0}
              class="h-9 rounded-[0.7rem] text-sm font-bold disabled:cursor-default"
              style="background:{c ? `color-mix(in srgb,var(--primary-color) ${Math.round(14 + (c / max) * 76)}%,var(--surface-container))` : 'var(--surface-container)'};opacity:{c ? 1 : 0.45};color:{c / max > 0.55 ? 'var(--on-primary-color)' : 'var(--on-surface)'}"
              aria-label={m.lgj_team_cell({ name: r.name, when: fmt({ weekday: 'long', day: 'numeric', month: 'long' }, buckets[i].from), n: c })}
              onclick={() => onpick(r.name, buckets[i].key)}
            >{c || ''}</button>
          </span>
        {/each}
        <span role="cell" class="text-right"><b class="text-sm">{r.total}</b>
          <span class="block text-xs text-on-surface-variant">{fmt({ day: 'numeric', month: 'short' }, new Date(r.last))}</span></span>
      </div>
    {/each}
  </div>
</div>
