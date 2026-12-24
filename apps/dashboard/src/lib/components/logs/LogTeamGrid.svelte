<!--
  Vue « Par membre » : une ligne par personne, une colonne par case de la bande.
  Un clic sur une case ouvre la chronologie filtrée sur cette personne et cette
  période ; un clic sur la personne, tout son historique.
-->
<script lang="ts">
  import { m, dateLocale } from '../../i18n';
  import { isPhone } from '../../stores/media.svelte';
  import LogAvatar from './LogAvatar.svelte';
  import type { LogTeamRow } from '../../logs/logsView';
  import type { LogBucket, LogGranularity } from '../../logs/types';

  let {
    rows,
    buckets,
    granularity,
    onpick,
  }: {
    rows: LogTeamRow[];
    buckets: LogBucket[];
    granularity: LogGranularity;
    onpick: (who: string, bucketKey: string | null) => void;
  } = $props();

  const fmt = (options: Intl.DateTimeFormatOptions, date: Date) => new Intl.DateTimeFormat(dateLocale(), options).format(date);
  const max = $derived(Math.max(1, ...rows.flatMap((r) => r.cells)));
  const columns = $derived(`grid-template-columns:minmax(var(--lgj-team-name,10rem),1.4fr) repeat(${Math.max(1, buckets.length)},minmax(2.75rem,1fr)) minmax(6rem,.8fr)`);
  // Une case d'une semaine s'annonce par sa date : « lun. 23 » laissait croire à une seule journée.
  const head = (b: LogBucket) =>
    fmt(granularity === 'day' ? { weekday: 'short', day: 'numeric' } : granularity === 'week' ? { day: 'numeric', month: 'short' } : { month: 'short' }, b.from);
  const when = (b: LogBucket) =>
    granularity === 'week'
      ? m.lgj_week_of({ from: fmt({ day: 'numeric', month: 'short' }, b.from), to: fmt({ day: 'numeric', month: 'short' }, new Date(b.to.getTime() - 1)) })
      : fmt(granularity === 'day' ? { weekday: 'long', day: 'numeric', month: 'long' } : { month: 'long', year: 'numeric' }, b.from);
</script>

{#snippet cell(r: LogTeamRow, i: number)}
  {@const c = r.cells[i]}
  <button
    type="button"
    disabled={c === 0}
    class="h-9 min-w-0 rounded-[0.7rem] text-sm font-bold disabled:cursor-default"
    style="background:{c ? `color-mix(in srgb,var(--primary-color) ${Math.round(14 + (c / max) * 76)}%,var(--surface-container))` : 'var(--surface-container)'};opacity:{c ? 1 : 0.45};color:{c / max > 0.55 ? 'var(--on-primary-color)' : 'var(--on-surface)'}"
    aria-label={m.lgj_team_cell({ name: r.name, when: when(buckets[i]), n: c })}
    onclick={() => onpick(r.name, buckets[i].key)}
  >{c || ''}</button>
{/snippet}

{#if $isPhone}
  <div class="flex flex-col gap-2.5" aria-label={m.lgj_team_label()} role="group">
    {#each rows as r (r.userId ?? r.name)}
      <section class="rounded-2xl border border-outline-variant bg-surface-container-lowest p-3">
        <button type="button" class="flex min-h-11 w-full items-center gap-2.5 text-left" onclick={() => onpick(r.name, null)}>
          <LogAvatar userId={r.userId} name={r.name} />
          <span class="flex min-w-0 flex-1 flex-col">
            <b class="truncate text-sm text-on-surface">{r.name}</b>
            <span class="text-xs text-on-surface-variant">{fmt({ day: 'numeric', month: 'short' }, new Date(r.last))}</span>
          </span>
          <b class="text-lg tabular-nums text-on-surface">{r.total}</b>
        </button>
        <!-- Au-delà de sept cases, deux rangées : des cases touchables plutôt que des filets. -->
        <div class="mt-2 grid gap-1" style="grid-template-columns:repeat({buckets.length > 8 ? 7 : Math.max(1, buckets.length)},minmax(0,1fr))">
          {#each buckets as b, i (b.key)}
            <span class="flex min-w-0 flex-col gap-0.5">
              <span class="truncate text-center text-2xs text-on-surface-variant">{head(b)}</span>
              {@render cell(r, i)}
            </span>
          {/each}
        </div>
      </section>
    {/each}
  </div>
{:else}
<div class="overflow-x-auto rounded-2xl border border-outline-variant bg-surface-container-lowest">
  <div role="table" class="lgj-team" aria-label={m.lgj_team_label()} style="min-width:{Math.max(44, buckets.length * 3 + 24)}rem">
    <div role="row" class="grid items-center gap-2 px-4 py-3 text-xs text-on-surface-variant" style={columns}>
      <span role="columnheader">{m.lgj_team_member()}</span>
      {#each buckets as b (b.key)}<span role="columnheader" class="text-center">{head(b)}</span>{/each}
      <span role="columnheader" class="text-right">{m.lgj_team_total()}</span>
    </div>
    {#each rows as r (r.userId ?? r.name)}
      <div role="row" class="grid items-center gap-2 border-t border-outline-variant px-4 py-2.5" style={columns}>
        <span role="cell" class="flex min-w-0">
          <button type="button" class="flex min-w-0 items-center gap-2.5 rounded-lg text-left hover:underline" onclick={() => onpick(r.name, null)}>
            <LogAvatar userId={r.userId} name={r.name} />
            <b class="truncate text-sm text-on-surface">{r.name}</b>
          </button>
        </span>
        {#each r.cells as _, i (buckets[i].key)}
          <span role="cell" class="contents">{@render cell(r, i)}</span>
        {/each}
        <span role="cell" class="text-right"><b class="text-sm">{r.total}</b>
          <span class="block text-xs text-on-surface-variant">{fmt({ day: 'numeric', month: 'short' }, new Date(r.last))}</span></span>
      </div>
    {/each}
  </div>
</div>
{/if}
