<script lang="ts">
  /** Les cinq blocs HelloAsso de l'accueil, sur les mêmes données. */
  import { router } from 'tinro';
  import { m } from '../../i18n';
  import type { HomeWidgetsData } from '../../api/homeWidgets';
  import { money } from './format';

  const { kind, data }: { kind: string; data: HomeWidgetsData['helloasso'] } = $props();

  const title = $derived(
    kind === 'helloassoTotal'
      ? m.home_mod_ha_total_title()
      : kind === 'helloassoGoal'
        ? m.home_mod_ha_goal_title()
        : kind === 'helloassoLatest'
          ? m.home_mod_ha_latest_title()
          : kind === 'helloassoUnlinked'
            ? m.home_mod_ha_unlinked_title()
            : m.home_mod_ha_month_title(),
  );
  const peak = $derived(Math.max(1, ...(data?.history ?? [])));
</script>

<div class="flex h-full flex-col gap-3">
  <div class="flex items-center justify-between">
    <h3 class="text-sm font-medium text-on-surface-variant">{title}</h3>
    <button onclick={() => router.goto('/extensions/helloasso')} class="cursor-pointer text-2xs font-medium text-primary hover:underline">
      {m.home_see_everything()}
    </button>
  </div>

  <div class="flex grow flex-col justify-center gap-2">
    {#if !data}
      <p class="text-center text-2xs text-on-surface-variant">-</p>
    {:else if !data.connected}
      <p class="text-center text-2xs text-on-surface-variant">{m.home_ha_not_connected()}</p>
    {:else if kind === 'helloassoTotal'}
      <p class="text-2xl font-bold tabular-nums text-on-surface">{money(data.total)}</p>
      <p class="text-2xs text-on-surface-variant">{m.home_ha_count({ count: data.count })}</p>
    {:else if kind === 'helloassoGoal'}
      {#each data.goals.slice(0, 3) as goal (goal.campaign)}
        <div class="space-y-1">
          <p class="flex justify-between gap-2 text-2xs text-on-surface">
            <span class="truncate">{goal.campaign}</span>
            <span class="shrink-0 tabular-nums">{money(goal.collected)} / {money(goal.target)}</span>
          </p>
          <progress class="h-1.5 w-full accent-primary" max={goal.target} value={Math.min(goal.collected, goal.target)} aria-label={goal.campaign}></progress>
        </div>
      {:else}
        <p class="text-center text-2xs text-on-surface-variant">{m.home_ha_no_goal()}</p>
      {/each}
    {:else if kind === 'helloassoLatest'}
      {#each data.latest as payment (payment.id)}
        <p class="flex justify-between gap-2 text-2xs text-on-surface">
          <span class="truncate">{payment.name ?? m.ha_unknown_payer()}</span>
          <span class="shrink-0 tabular-nums">{money(payment.amount)}</span>
        </p>
      {:else}
        <p class="text-center text-2xs text-on-surface-variant">{m.ha_none()}</p>
      {/each}
    {:else if kind === 'helloassoUnlinked'}
      <p class="text-2xl font-bold tabular-nums text-on-surface">{data.unlinked}</p>
      <p class="text-2xs text-on-surface-variant">{m.home_mod_ha_unlinked_desc()}</p>
    {:else}
      <p class="text-2xl font-bold tabular-nums text-on-surface">{money(data.periodAmount)}</p>
      <div class="flex h-10 items-end gap-px" aria-hidden="true">
        {#each data.history as value, i (i)}
          <span class="flex-1 rounded-sm bg-primary/70" style:height="{Math.max(4, (value / peak) * 100)}%"></span>
        {/each}
      </div>
    {/if}
  </div>
</div>
