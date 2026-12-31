<script lang="ts">
  import { onMount } from 'svelte';
  import { clearClanPointDebt, fetchClanBets, type ClanBetEntry, type ClanPointDebtEntry } from '../../api';
  import { betActions, splitBets } from '../../clanBetDecision';
  import { createAsyncActionState } from '../../asyncAction.svelte';
  import { m, dateLocale } from '../../i18n';
  import { subscribeRealtime } from '../../stores/realtime.svelte';
  import InlineFeedback from '../InlineFeedback.svelte';
  import Papicon from '../Papicon.svelte';
  import Skeleton from '../Skeleton.svelte';
  import { Button, EmptyState, Modal, SectionCard } from '../ui';
  import ClanBetDecisionModal, { type BetDecision } from './ClanBetDecisionModal.svelte';

  const { canManageSettings }: { canManageSettings: boolean } = $props();

  const action = createAsyncActionState();
  let bets = $state<ClanBetEntry[]>([]);
  let debts = $state<ClanPointDebtEntry[]>([]);
  // Totaux en base : l'historique et les dettes s'arrêtent aux 50 premières lignes.
  let betCount = $state(0);
  let debtCount = $state(0);
  let loading = $state(true);
  let loaded = $state(false);

  // Listes repliées : sinon un serveur qui parie beaucoup fait défiler toute la page.
  const FIRST_ROWS = 5;
  const MORE_ROWS = 10;
  let pastShown = $state(FIRST_ROWS);
  let debtsShown = $state(FIRST_ROWS);
  const split = $derived(splitBets(bets));
  const pastTotal = $derived(betCount - split.open.length);

  // Dérivé plutôt que constant : la langue peut changer sans rechargement.
  const statusLabels = $derived<Record<string, string>>({
    PENDING: m.clan_bet_status_pending(),
    LOCKED: m.clan_bet_status_locked(),
    ACTIVE: m.clan_bet_status_active(),
    RESOLVED: m.clan_bet_status_resolved(),
    REFUNDED: m.clan_bet_status_refunded(),
    DECLINED: m.clan_bet_status_declined(),
    CANCELLED: m.clan_bet_status_cancelled(),
    EXPIRED: m.clan_bet_status_expired(),
  });

  function statusClass(status: string): string {
    if (status === 'ACTIVE') return 'bg-primary/15 text-primary';
    if (status === 'RESOLVED') return 'bg-success/15 text-on-success-container';
    if (status === 'PENDING' || status === 'LOCKED') return 'bg-warning/15 text-on-warning-container';
    return 'bg-surface-container-high/60 text-on-surface-variant';
  }

  const points = (amount: number) => amount.toLocaleString(dateLocale());

  async function refresh() {
    try {
      const res = await fetchClanBets();
      if (!res) return;
      ({ bets, debts } = res);
      betCount = res.betCount ?? bets.length;
      debtCount = res.debtCount ?? debts.length;
      loaded = true;
    } catch (err) {
      // Un rechargement raté garde la liste affichée ; le premier est annoncé.
      console.error(err);
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void refresh();
    return subscribeRealtime({
      reasons: ['clan_bets_updated', 'clans_updated'],
      onUpdate: () => void refresh(),
    });
  });

  let decision = $state<BetDecision | null>(null);

  // La part ferme part toujours, le crédit engagé dans des paris en cours
  // seulement si on le demande : l'effacer rendrait ces paris gratuits.
  let debtToClear = $state<ClanPointDebtEntry | null>(null);
  let clearEngaged = $state(false);

  function askClear(debt: ClanPointDebtEntry) {
    debtToClear = debt;
    clearEngaged = false;
  }

  async function clearDebt() {
    if (!canManageSettings || !debtToClear) return;
    const { userId } = debtToClear;
    debtToClear = null;
    let left = 0;
    const done = await action.run(async () => {
      if (!(await clearClanPointDebt(userId, clearEngaged))) return false;
      await refresh();
      // Relu sur le serveur : un pari réglé entre-temps a pu changer le reste dû.
      left = debts.find((debt) => debt.userId === userId)?.amount ?? 0;
      return true;
    }, { successMessage: m.clan_bets_debt_cleared() });

    if (done && left > 0) action.setMessage(m.clan_bets_debt_cleared_partial({ amount: points(left) }));
  }
</script>

{#snippet betRow(bet: ClanBetEntry)}
  {@const allowed = betActions(bet.status)}
  <li class="space-y-1.5 py-3">
    <div class="flex items-start justify-between gap-4">
      <span class="text-sm font-medium text-on-surface">{bet.subject}</span>
      <span class="shrink-0 rounded-full px-2 py-0.5 text-2xs font-bold {statusClass(bet.status)}">{statusLabels[bet.status] ?? bet.status}</span>
    </div>
    <div class="space-y-0.5 text-xs text-on-surface-variant">
      {#each bet.sides as side (side.id)}
        <p class:font-semibold={side.won} class:text-primary={side.won}>
          {#if side.won}<Papicon icon="Crown" size={12} class="inline-block align-[-0.2em] mr-0.5" />{/if}{side.label}{side.capacity ? ` (${side.members.length}/${side.capacity})` : ''} ·
          {side.members.length === 0
            ? '-'
            : side.members.map((entry) => (entry.displayName ?? entry.userId) + (entry.clanName ? ` (${entry.clanName})` : '')).join(', ')}
        </p>
      {/each}
    </div>
    <p class="text-2xs text-on-surface-variant">
      {m.clan_bets_history_line({ stake: points(bet.stake), pot: points(bet.pot), season: bet.season })}
      {#if bet.creditUsed > 0}· {m.clan_bets_history_credit({ amount: points(bet.creditUsed) })}{/if}
    </p>
    {#if canManageSettings && allowed.void}
      <div class="flex flex-wrap gap-2 pt-1">
        {#if allowed.resolve}
          <Button size="sm" onclick={() => (decision = { bet, kind: 'resolve' })}>{m.clan_bets_resolve_btn()}</Button>
        {/if}
        <Button size="sm" variant="ghost" onclick={() => (decision = { bet, kind: 'void' })}>{m.clan_bets_void_btn()}</Button>
      </div>
    {/if}
  </li>
{/snippet}

{#snippet more(total: number, shown: number, set: (count: number) => void)}
  {#if total > FIRST_ROWS}
    <div class="flex flex-wrap gap-2 pt-2">
      {#if shown < total}
        <Button size="sm" variant="ghost" iconRight="chevron-down" onclick={() => set(shown + MORE_ROWS)}>{m.clan_bets_show_more({ count: Math.min(MORE_ROWS, total - shown) })}</Button>
      {/if}
      {#if shown > FIRST_ROWS}
        <Button size="sm" variant="ghost" onclick={() => set(FIRST_ROWS)}>{m.home_todo_show_less()}</Button>
      {/if}
    </div>
  {/if}
{/snippet}

{#if loading}
  <Skeleton height="240px" />
{:else if !loaded}
  <EmptyState icon="Coins" title={m.clan_bets_load_error()} actionLabel={m.common_retry()} actionIcon="Refresh" onAction={() => { loading = true; void refresh(); }} />
{:else}
  <div class="space-y-6">
    <InlineFeedback state={action} />

    <SectionCard icon="Coins" title={m.clan_bets_open_heading()}>
      {#if split.open.length === 0}
        <p class="text-xs text-on-surface-variant">{m.clan_bets_open_empty()}</p>
      {:else}
        <ul class="divide-y divide-outline-variant/20">
          {#each split.open as bet (bet.id)}{@render betRow(bet)}{/each}
        </ul>
      {/if}
    </SectionCard>

    <SectionCard icon="Card" title={m.clan_bets_debt_list_label()}>
      {#if debts.length === 0}
        <p class="text-xs text-on-surface-variant">{m.clan_bets_debt_empty()}</p>
      {:else}
        <ul class="divide-y divide-outline-variant/20">
          {#each debts.slice(0, debtsShown) as debt (debt.userId)}
            <li class="flex items-center justify-between gap-4 py-2.5">
              <span class="truncate text-sm text-on-surface">{debt.displayName ?? debt.userId}</span>
              <div class="flex shrink-0 items-center gap-3">
                <span class="text-right text-sm font-semibold tabular-nums text-on-surface">
                  {m.clan_points_amount({ amount: points(debt.amount) })}
                  {#if debt.engaged > 0}
                    <span class="block text-2xs font-medium text-on-surface-variant">{m.clan_bets_debt_engaged_hint({ amount: points(debt.engaged) })}</span>
                  {/if}
                </span>
                {#if canManageSettings}
                  <Button variant="ghost" size="sm" onclick={() => askClear(debt)}>{m.clan_bets_debt_clear()}</Button>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
        {@render more(debts.length, debtsShown, (count) => (debtsShown = count))}
        {#if debtsShown >= debts.length && debtCount > debts.length}
          <p class="pt-2 text-2xs text-on-surface-variant">{m.clan_bets_list_truncated({ shown: debts.length, total: debtCount })}</p>
        {/if}
      {/if}
    </SectionCard>

    <SectionCard icon="Clock" title={m.clan_bets_past_heading()}>
      {#if split.past.length === 0}
        <p class="text-xs text-on-surface-variant">{m.clan_bets_past_empty()}</p>
      {:else}
        <ul class="divide-y divide-outline-variant/20">
          {#each split.past.slice(0, pastShown) as bet (bet.id)}{@render betRow(bet)}{/each}
        </ul>
        {@render more(split.past.length, pastShown, (count) => (pastShown = count))}
        {#if pastShown >= split.past.length && pastTotal > split.past.length}
          <p class="pt-2 text-2xs text-on-surface-variant">{m.clan_bets_list_truncated({ shown: split.past.length, total: pastTotal })}</p>
        {/if}
      {/if}
    </SectionCard>
  </div>
{/if}

{#if decision}
  <ClanBetDecisionModal {decision} {points} onClose={() => (decision = null)} onSettled={refresh} />
{/if}

<Modal open={debtToClear !== null} onClose={() => (debtToClear = null)} title={m.clan_bets_debt_clear_title()} size="sm">
  {#if debtToClear}
    <div class="space-y-4">
      <p class="text-sm font-semibold text-on-surface">
        {debtToClear.displayName ?? debtToClear.userId} · {m.clan_points_amount({ amount: points(debtToClear.amount) })}
      </p>
      <p class="text-xs text-on-surface-variant">{m.clan_bets_debt_clear_desc()}</p>
      {#if debtToClear.engaged > 0}
        <p class="text-xs text-on-surface-variant">{m.clan_bets_debt_clear_engaged_note({ amount: points(debtToClear.engaged) })}</p>
        <label class="flex items-center gap-3 text-sm text-on-surface cursor-pointer">
          <input type="checkbox" bind:checked={clearEngaged} class="w-4 h-4 accent-primary cursor-pointer" />
          {m.clan_bets_debt_clear_include_engaged()}
        </label>
      {/if}
    </div>
  {/if}
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (debtToClear = null)}>{m.clan_cancel_btn()}</Button>
    <Button variant="danger" onclick={clearDebt} disabled={!debtToClear || (debtToClear.firm <= 0 && !clearEngaged)}>{m.clan_bets_debt_clear()}</Button>
  {/snippet}
</Modal>
