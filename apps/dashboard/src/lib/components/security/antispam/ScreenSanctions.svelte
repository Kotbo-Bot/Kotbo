<script lang="ts">
  import { m } from '../../../i18n';
  import { ListGroup, ListRow } from '../../ui';
  import type { SpamConfig, SpamStats } from './types';

  let { config = $bindable(), stats }: { config: SpamConfig; stats: SpamStats | null } = $props();

  type TierField = 'logThreshold' | 'deleteThreshold' | 'timeoutThreshold' | 'banThreshold';
  const tiers: { field: TierField; label: () => string; help: () => string }[] = [
    { field: 'logThreshold', label: () => m.asp_tier_log(), help: () => m.asp_tier_log_help() },
    { field: 'deleteThreshold', label: () => m.asp_tier_delete(), help: () => m.asp_tier_delete_help() },
    { field: 'timeoutThreshold', label: () => m.asp_tier_timeout(), help: () => m.asp_tier_timeout_help() },
    { field: 'banThreshold', label: () => m.asp_tier_ban(), help: () => m.asp_tier_ban_help() },
  ];

  const histogramMax = $derived(Math.max(1, ...(stats?.histogram ?? []).map((b) => b.count)));

  /** Ce que les seuils actuels auraient produit sur la période observée. */
  const projection = $derived.by(() => {
    if (!stats) return null;
    const count = (min: number, max: number) =>
      stats.histogram.filter((b) => b.from >= min && b.from < max).reduce((s, b) => s + b.count, 0);
    return {
      logged: count(config.logThreshold, config.deleteThreshold),
      deleted: count(config.deleteThreshold, config.timeoutThreshold),
      timedOut: count(config.timeoutThreshold, config.banThreshold),
      banned: count(config.banThreshold, 101),
    };
  });

  function bandColor(from: number): string {
    if (from >= config.banThreshold) return 'bg-error';
    if (from >= config.timeoutThreshold) return 'bg-warning';
    if (from >= config.deleteThreshold) return 'bg-primary';
    return 'bg-outline-variant';
  }
</script>

<ListGroup title={m.asp_tiers_title()} footer={m.asp_tiers_desc()}>
  {#each tiers as tier (tier.field)}
    <ListRow label={tier.label()} description={tier.help()} stacked>
      <div class="flex items-center gap-3">
        <input aria-label={tier.label()} type="range" min="0" max="101" bind:value={config[tier.field]} class="w-full accent-primary" />
        <span class="w-8 text-right text-sm font-semibold tabular-nums text-on-surface">{config[tier.field]}</span>
      </div>
    </ListRow>
  {/each}
</ListGroup>

{#if stats && stats.total > 0}
  <ListGroup title={m.asm_distribution_title()}>
    <div class="px-4 py-4">
      <div class="flex h-24 items-end gap-1">
        {#each stats.histogram as band (band.from)}
          <div class="flex flex-1 flex-col items-center justify-end gap-1">
            <div
              class="w-full rounded-t {bandColor(band.from)}"
              style="height: {Math.max(2, (band.count / histogramMax) * 76)}px"
              title={m.asp_band_tooltip({ count: band.count, from: band.from, to: band.to })}
            ></div>
            <span class="text-2xs tabular-nums text-on-surface-variant">{band.from}</span>
          </div>
        {/each}
      </div>
      {#if projection}
        <p class="mt-3 text-xs text-on-surface-variant">
          {projection.logged} {m.asp_proj_logged()} · {projection.deleted} {m.asp_proj_deleted()} · {projection.timedOut} {m.asp_proj_timed_out()} · {projection.banned} {m.asp_proj_banned()}
          — {m.asp_projection({ total: stats.total })}
        </p>
      {/if}
    </div>
  </ListGroup>
{:else}
  <p class="px-1 text-sm text-on-surface-variant">{m.asp_no_evaluation()}</p>
{/if}
