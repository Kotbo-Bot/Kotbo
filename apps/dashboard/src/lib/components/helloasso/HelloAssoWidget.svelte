<script lang="ts">
  /** Les cinq blocs HelloAsso de l'accueil, sur les mêmes données. */
  import { router } from 'tinro';
  import { m } from '../../i18n';
  import type { HomeWidgetsData } from '../../api/homeWidgets';
  import PayerAvatar from './PayerAvatar.svelte';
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
  /** Courbe des 30 jours, dans un repère 300 × 60. */
  const curve = $derived.by(() => {
    const history = data?.history ?? [];
    const peak = Math.max(1, ...history);
    return history.map((value, i) => `${i ? 'L' : 'M'}${(i / Math.max(1, history.length - 1)) * 300} ${60 - (value / peak) * 60}`).join(' ');
  });
  const rows = $derived((kind === 'helloassoLatest' ? data?.latest.slice(0, 3) : data?.unlinkedLatest) ?? []);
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
      <p class="text-3xl font-bold tabular-nums text-on-surface">{money(data.total)}</p>
      <p class="text-2xs text-on-surface-variant">{m.home_ha_count({ count: data.count })}</p>
    {:else if kind === 'helloassoGoal'}
      {#each data.goals.slice(0, 2) as goal (goal.campaign)}
        <div class="space-y-1">
          <p class="text-2xl font-bold tabular-nums text-on-surface">{money(goal.collected)}</p>
          <p class="truncate text-2xs text-on-surface-variant">{goal.campaign}</p>
          <div class="h-2 overflow-hidden rounded-full bg-surface-container-highest" role="progressbar" aria-label={goal.campaign} aria-valuemin="0" aria-valuemax={goal.target} aria-valuenow={Math.min(goal.collected, goal.target)}>
            <div class="h-full rounded-full bg-primary" style="width: {Math.min(100, (goal.collected / goal.target) * 100)}%"></div>
          </div>
          <p class="text-2xs text-on-surface-variant">{m.home_ha_goal({ amount: money(goal.target) })}</p>
        </div>
      {:else}
        <p class="text-center text-2xs text-on-surface-variant">{m.home_ha_no_goal()}</p>
      {/each}
    {:else if kind === 'helloassoLatest' || kind === 'helloassoUnlinked'}
      {#each rows as payment (payment.id)}
        <button type="button" class="flex w-full items-center gap-3 rounded-lg py-1 text-left hover:bg-surface-container" onclick={() => router.goto('/extensions/helloasso')}>
          <PayerAvatar name={payment.name} linked={payment.linked} />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium text-on-surface">{payment.name ?? m.ha_unknown_payer()}</span>
            <span class="block truncate text-2xs text-on-surface-variant">{payment.campaign}</span>
          </span>
          <span class="rounded-full px-2 py-0.5 text-2xs font-semibold {payment.linked ? 'bg-success/15 text-success' : 'bg-warning/15 text-warning'}">{payment.linked ? m.ha_linked() : m.ha_unlinked()}</span>
          <span class="shrink-0 text-sm font-semibold tabular-nums text-on-surface">{money(payment.amount)}</span>
        </button>
      {:else}
        <p class="text-center text-2xs text-on-surface-variant">{m.ha_none()}</p>
      {/each}
    {:else}
      <p class="text-3xl font-bold tabular-nums text-on-surface">{money(data.periodAmount)}</p>
      <p class="text-2xs text-on-surface-variant">{m.home_ha_period()}</p>
      <svg viewBox="0 -2 300 64" preserveAspectRatio="none" class="h-16 w-full" aria-hidden="true">
        <path d={curve} fill="none" stroke="var(--primary-color)" stroke-width="2" vector-effect="non-scaling-stroke" />
      </svg>
    {/if}
  </div>
</div>
