<!-- Partager la semaine : aperçu, abonnement d'agenda, image, récap et export. -->
<script lang="ts">
  import { m } from '../../i18n';
  import type { PlanningBlock } from '../../planning/types';
  import { isPhone } from '../../stores/media.svelte';
  import BottomSheet from '../mobile/BottomSheet.svelte';
  import Papicon from '../Papicon.svelte';
  import { Button, Modal } from '../ui';
  import SlidingTabs from './SlidingTabs.svelte';

  type Target = 'google' | 'apple' | 'outlook' | 'copy';

  let {
    open = $bindable(false),
    weekLabel,
    blocks,
    days,
    onSubscribe,
    onPoster,
    onCopyRecap,
    onExport,
  }: {
    open?: boolean;
    weekLabel: string;
    blocks: PlanningBlock[];
    days: Date[];
    onSubscribe: (target: Target) => void;
    onPoster: () => void;
    onCopyRecap: () => void;
    /** null : l'export n'est pas permis, la ligne disparaît. */
    onExport: ((format: 'csv' | 'json') => void) | null;
  } = $props();

  let format = $state<'csv' | 'json'>('csv');

  const tiles = $derived<{ target: Target; label: string; path: string }[]>([
    { target: 'google', label: 'Google', path: 'M12 4a8 8 0 108 8h-8' },
    {
      target: 'apple',
      label: 'Apple',
      path: 'M8 7c-3 0-4 3-4 5 0 4 3 8 5 8 1 0 2-1 3-1s2 1 3 1c2 0 5-4 5-6-2-1-3-2-3-4 0-1 1-2 2-3-3-1-4 0-7 0s-2 0-4 0zM12 6c0-2 1-3 3-4',
    },
    { target: 'outlook', label: 'Outlook', path: 'M3 6h18v12H3zM3 7l9 7 9-7' },
    {
      target: 'copy',
      label: m.pln_c_share_copy_link(),
      path: 'M10 14a4 4 0 006 0l3-3a4 4 0 00-6-6l-1 1M14 10a4 4 0 00-6 0l-3 3a4 4 0 006 6l1-1',
    },
  ]);

  const rows = $derived([
    { label: m.pln_c_share_image(), sub: m.pln_c_share_image_sub(), icon: 'image', run: onPoster },
    { label: m.pln_c_share_recap(), sub: m.pln_c_share_recap_sub(), icon: 'copy', run: onCopyRecap },
  ]);

  /** Barres en pourcentage de la journée affichée, 9 h – 23 h élargie si un bloc en sort. */
  const preview = $derived.by(() => {
    const perDay = days.map((day) => {
      const from = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
      const to = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
      return blocks
        .filter((b) => b.start.getTime() < to && (b.end.getTime() > from || b.start.getTime() >= from))
        .map((b) => ({
          key: b.key,
          color: b.color,
          allDay: b.allDay,
          start: Math.max(0, (b.start.getTime() - from) / 3_600_000),
          end: Math.min(24, (b.end.getTime() - from) / 3_600_000),
        }));
    });
    const timed = perDay.flat().filter((b) => !b.allDay);
    const first = Math.min(9, ...timed.map((b) => b.start));
    const span = Math.max(23, ...timed.map((b) => b.end)) - first;
    return perDay.map((bars) =>
      bars.map((b) => ({
        key: b.key,
        color: b.color,
        top: b.allDay ? 0 : ((b.start - first) / span) * 100,
        height: b.allDay ? 5 : Math.max(4, ((b.end - b.start) / span) * 100),
      })),
    );
  });
</script>

{#snippet body()}
  <div class="flex flex-col gap-4">
    <div
      role="img"
      aria-label={m.pln_c_share_preview()}
      class="relative grid h-[120px] gap-1 rounded-2xl border border-outline-variant bg-surface-container-low p-3"
      style="grid-template-columns: repeat({days.length}, minmax(0, 1fr))"
    >
      {#if preview.every((bars) => bars.length === 0)}
        <p class="absolute inset-0 grid place-items-center text-xs text-on-surface-variant">{m.planning_share_empty()}</p>
      {/if}
      {#each preview as bars, i (i)}
        <div class="relative">
          {#each bars as bar (bar.key)}
            <span class="absolute inset-x-0 rounded" style="top:{bar.top}%;height:{bar.height}%;background:{bar.color}"></span>
          {/each}
        </div>
      {/each}
    </div>

    <section>
      <h4 class="text-sm font-bold text-on-surface">{m.pln_c_share_follow()}</h4>
      <p class="text-xs text-on-surface-variant">{m.pln_c_share_follow_sub()}</p>
      <div class="mt-2.5 flex flex-wrap gap-4 max-md:justify-between max-md:gap-2">
        {#each tiles as tile (tile.target)}
          <button type="button" class="flex w-20 flex-col items-center gap-1.5 text-on-surface" onclick={() => onSubscribe(tile.target)}>
            <span class="tile grid h-14 w-14 place-items-center rounded-2xl border border-outline-variant bg-surface-container-lowest">
              <svg viewBox="0 0 24 24" aria-hidden="true" class="h-6 w-6 fill-none stroke-current" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                <path d={tile.path} />
              </svg>
            </span>
            <span class="text-center text-xs">{tile.label}</span>
          </button>
        {/each}
      </div>
    </section>

    <div class="divide-y divide-outline-variant rounded-2xl border border-outline-variant">
      {#each rows as row (row.label)}
        <button type="button" class="flex w-full items-center gap-3 px-4 py-3 text-left text-on-surface hover:bg-surface-hover" onclick={row.run}>
          <Papicon icon={row.icon} size={17} />
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-semibold">{row.label}</span>
            <span class="block text-xs text-on-surface-variant">{row.sub}</span>
          </span>
          <Papicon icon="chevron-right" size={14} class="text-on-surface-variant" />
        </button>
      {/each}
      {#if onExport}
        <div class="flex items-center gap-3 max-md:gap-2 px-4 py-3 text-on-surface">
          <Papicon icon="download" size={17} />
          <div class="min-w-0 flex-1">
            <p class="text-sm font-semibold text-on-surface">{m.pln_c_share_export()}</p>
            <p class="text-xs text-on-surface-variant">{m.pln_c_share_export_sub()}</p>
          </div>
          <SlidingTabs
            options={[
              { value: 'csv', label: 'CSV' },
              { value: 'json', label: 'JSON' },
            ]}
            value={format}
            onchange={(value: string) => (format = value === 'json' ? 'json' : 'csv')}
            label={m.pln_c_share_format()}
          />
          <Button size="sm" class="!rounded-full max-md:!min-h-11 max-md:!min-w-11" icon="download" aria-label={m.pln_c_share_download()} onclick={() => onExport?.(format)} />
        </div>
      {/if}
    </div>
  </div>
{/snippet}

{#if $isPhone}
  <BottomSheet {open} title={m.pln_c_share_title()} subtitle={weekLabel} onclose={() => (open = false)}>
    <div class="pb-4">{@render body()}</div>
  </BottomSheet>
{:else}
  <Modal bind:open title={m.pln_c_share_title()} subtitle={weekLabel}>{@render body()}</Modal>
{/if}

<style>
  .tile {
    box-shadow: var(--glass-quiet-shadow);
  }
</style>
