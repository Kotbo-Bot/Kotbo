<script lang="ts">
  import { router } from 'tinro';
  import { pageTabItems } from '../lib/config/pageTabs';
  import { activePageTab, openPageTab } from '../lib/tabRouting';
  import { onDestroy, onMount, tick } from 'svelte';
  import { MediaQuery, SvelteSet } from 'svelte/reactivity';
  import { lotteryCopy, lotteryPublishBlocker, type LotterySettings } from '@kotbo/shared';
  import {
    cancelLottery,
    decideLotteryRequest,
    deleteLottery,
    drawLotteryNow,
    fetchDiscordChannels,
    fetchLotteries,
    markLotteryPrizeDelivered,
    publishLottery,
    rerollLotteryWinner,
    retryLotteryPrizes,
    type LotteriesData,
    type Lottery,
    type LotteryRequest,
    type LotteryWinner,
  } from '../lib/api';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { authStore } from '../lib/stores/auth.svelte';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import { subscribeRealtime } from '../lib/stores/realtime.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import { StatTile } from '../lib/components/ui';
  import EmptyState from '../lib/components/EmptyState.svelte';
  import UserDisplay from '../lib/components/UserDisplay.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import Modal from '../lib/components/Modal.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import Callout from '../lib/components/ui/Callout.svelte';
  import DiscordEventsCallout from '../lib/components/DiscordEventsCallout.svelte';
  import Tabs from '../lib/components/ui/Tabs.svelte';
  import LotteryEditorModal from '../lib/components/lottery/LotteryEditorModal.svelte';
  import LotteryStatsModal from '../lib/components/lottery/LotteryStatsModal.svelte';
  import LotteryOverviewPanel from '../lib/components/lottery/LotteryOverviewPanel.svelte';
  import { LOTTERY_PUBLISH_MESSAGES } from '../lib/components/lottery/lotteryMessages';
  import { createLotteryLabels } from '../lib/components/lottery/lotteryLabels';
  import { seasonRoleRefusal } from '../lib/components/seasons/seasonRoleBlockers';
  import { countdown } from '../lib/countdown';
  import { m, dateLocale } from '../lib/i18n';

  type Tab = 'current' | 'history' | 'overview';

  let loading = $state(true);
  let data = $state<LotteriesData | null>(null);
  let textChannels = $state<Array<{ id: string; name: string }>>([]);
  let editorOpen = $state(false);
  let editing = $state<Lottery | null>(null);
  /** Réglages de la loterie dupliquée, qui préremplissent une nouvelle loterie. */
  let template = $state<LotterySettings | null>(null);
  let statusOpen = $state(false);
  let statsOpen = $state(false);
  let statsLottery = $state<Lottery | null>(null);
  /** Adresse de la page publique des loteries, partageable telle quelle. */
  const publicLotteriesUrl = $derived(authStore.selectedGuildId ? `${window.location.origin}/${authStore.selectedGuildId}/lotteries` : '');
  let copied = $state(false);
  async function copyPublicLotteriesUrl() {
    await navigator.clipboard.writeText(publicLotteriesUrl);
    copied = true;
    setTimeout(() => { copied = false; }, 2000);
  }

  /** Loteries de l'historique dépliées à la main ; les autres s'y résument à une ligne. */
  const expanded = new SvelteSet<string>();
  /** Action en cours, `<id>:<geste>` : un seul bouton tourne à la fois. */
  let busy = $state<string | null>(null);
  const wide = new MediaQuery('min-width: 64rem');
  /** Fait avancer le temps restant avant chaque tirage. */
  let now = $state(new Date());
  const nowTicker = setInterval(() => now = new Date(), 30 * 1000);

  /** Les loteries sont réservées aux administrateurs : l'API refuse les autres écritures. */
  const canManage = $derived(!!dashboardStore.state.access?.canManageSettings);
  /** @everyone porte l'id du serveur : il n'a rien à faire dans un lot. */
  const roles = $derived(
    ((dashboardStore.state.discordRoles || []) as Array<{ id: string; name: string; position?: number }>).filter((role) => role.id !== authStore.selectedGuildId)
  );

  const lotteries = $derived(data?.lotteries ?? []);
  /** Ouvertes d'abord, de la plus proche du tirage à la plus lointaine, puis les brouillons. */
  const current = $derived([
    ...lotteries.filter((lottery) => lottery.status === 'OPEN').sort((a, b) => a.endsAt.localeCompare(b.endsAt)),
    ...lotteries.filter((lottery) => lottery.status === 'DRAFT'),
  ]);
  const history = $derived(lotteries.filter((lottery) => lottery.status === 'DRAWN' || lottery.status === 'CANCELLED'));
  const openCount = $derived(lotteries.filter((lottery) => lottery.status === 'OPEN').length);
  const draftCount = $derived(lotteries.filter((lottery) => lottery.status === 'DRAFT').length);
  const openTickets = $derived(lotteries.filter((lottery) => lottery.status === 'OPEN').reduce((sum, lottery) => sum + lottery.ticketCount, 0));
  const awaitingPrizes = $derived(lotteries.reduce((sum, lottery) => sum + lottery.winners.filter((winner) => !winner.paidAt).length, 0));
  const pendingRequests = $derived(lotteries.reduce((sum, lottery) => sum + lottery.requests.length, 0));
  const firstWithRequests = $derived(lotteries.find((lottery) => lottery.requests.length > 0));
  const firstAwaitingPrize = $derived(lotteries.find((lottery) => lottery.winners.some((winner) => !winner.paidAt)));
  const currencyLabel = $derived(data ? `${data.currency.emoji} ${data.currency.name}`.trim() : '');

  // Le bilan montre ce que chaque membre a joué : réservé aux admins, comme l'API.
  const tabItems = $derived(pageTabItems('/lotteries', (id) => id !== 'overview' || canManage, {
    current: current.length || undefined,
    history: history.length || undefined,
  }));
  const activeTab = $derived(activePageTab('/lotteries', tabItems, $router.path) as Tab);
  const openTab = (id: Tab) => openPageTab('/lotteries', tabItems, id);

  const STATUS: Record<Lottery['status'], { label: () => string; cls: string }> = {
    DRAFT: { label: () => m.lot_status_draft(), cls: 'bg-surface-container-high/40 text-on-surface-variant border-outline-variant/20' },
    OPEN: { label: () => m.lot_status_open(), cls: 'bg-success/10 text-on-success-container border-success/20' },
    DRAWN: { label: () => m.lot_status_drawn(), cls: 'bg-primary/10 text-primary border-primary/20' },
    CANCELLED: { label: () => m.lot_status_cancelled(), cls: 'bg-error/10 text-on-error-container border-error/20' },
  };

  const FAILURES: Record<NonNullable<LotteryWinner['failure']>, () => string> = {
    member_left: () => m.lot_failure_member_left(),
    role_blocked: () => m.lot_failure_role_blocked(),
    item_gone: () => m.lot_failure_item_gone(),
    error: () => m.lot_failure_error(),
  };

  function formatDateTime(iso: string): string {
    return new Date(iso).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  function formatNumber(value: number): string {
    return value.toLocaleString(dateLocale());
  }

  function channelName(channelId: string | null): string {
    if (!channelId) return m.lot_none();
    return `#${textChannels.find((channel) => channel.id === channelId)?.name ?? channelId}`;
  }

  const { itemLabel, prizeLabel, offerLabel } = createLotteryLabels(() => ({ items: data?.items ?? [], currencyLabel, roles }));

  /**
   * Plafond de toute la loterie, `null` sans limite. Une API pas encore à jour (bot déployé
   * après le dashboard) n'envoie pas le champ : absent vaut alors sans limite.
   */
  function maxTotal(lottery: Lottery): number | null {
    return lottery.maxTickets ?? null;
  }

  /** Part du plafond de la loterie déjà vendue, en pourcentage ; `null` sans plafond. */
  function fillPercent(lottery: Lottery): number | null {
    const max = maxTotal(lottery);
    return max === null ? null : Math.min(100, Math.round((lottery.ticketCount / max) * 100));
  }

  /** Échéance d'une loterie ouverte, avec le temps restant ; le tirage passé attend le cycle du bot. */
  function drawLabel(lottery: Lottery): string {
    const endsAt = new Date(lottery.endsAt);
    if (lottery.status !== 'OPEN') return m.lot_draw_on({ date: formatDateTime(lottery.endsAt) });
    if (endsAt <= now) return m.lot_draw_due();
    return m.lot_draw_on_countdown({ date: formatDateTime(lottery.endsAt), when: countdown(endsAt, now, dateLocale()) });
  }

  /** Tickets en jeu, rapportés au plafond de la loterie s'il y en a un. */
  function poolLabel(lottery: Lottery): string {
    const count = formatNumber(lottery.ticketCount);
    const max = maxTotal(lottery);
    return max === null ? count : m.lot_pool_of_max({ count, max: formatNumber(max) });
  }

  function roleNames(roleIds: string[]): string {
    return roleIds.map((roleId) => `@${roles.find((role) => role.id === roleId)?.name ?? roleId}`).join(', ');
  }

  /** Ce qui manque à un brouillon pour être publié, `null` s'il est prêt. */
  function publishProblem(lottery: Lottery): string | null {
    const blocker = lotteryPublishBlocker({ ...lottery, endsAt: new Date(lottery.endsAt) }, new Date());
    return blocker ? LOTTERY_PUBLISH_MESSAGES[blocker]() : null;
  }

  /** Rôles de lot que le bot ne pourra pas donner, avec la raison. */
  function blockedRoles(lottery: Lottery): string[] {
    return lottery.prizes.flatMap((prize) => {
      if (prize.kind !== 'ROLE') return [];
      const reason = seasonRoleRefusal(prize.roleId, roles, data?.botRoleAccess ?? null);
      return reason ? [m.lot_blocked_role_line({ role: prizeLabel(prize), reason })] : [];
    });
  }

  /** Monnaie et objets vivent dans l'économie : sans elle, ces offres et ces lots ne marchent pas. */
  function needsEconomy(lottery: Lottery): boolean {
    return !data?.economyEnabled && [...lottery.offers, ...lottery.prizes].some((entry) => entry.kind === 'COINS' || entry.kind === 'ITEM');
  }

  /** Une offre ou un lot en objets ne fonctionne pas sans le RPG, qui porte l'inventaire. */
  function needsRpg(lottery: Lottery): boolean {
    return !!data?.economyEnabled && !data.rpgEnabled && [...lottery.offers, ...lottery.prizes].some((entry) => entry.kind === 'ITEM');
  }

  function requestLabel(request: LotteryRequest): string {
    return request.offer ? offerLabel(request.offer) : m.lot_prize_unreadable();
  }

  /** Lots en base ou rôles qui n'ont pas pu être remis ; les lots libres attendent le staff. */
  function failedPrizes(lottery: Lottery): LotteryWinner[] {
    return lottery.winners.filter((winner) => !winner.paidAt && winner.prize?.kind !== 'CUSTOM');
  }

  async function load(quiet = false) {
    if (!quiet) loading = true;
    try {
      data = await fetchLotteries();
    } catch {
      data = null;
    } finally {
      loading = false;
    }
  }

  async function run(lottery: Lottery, action: string, task: () => Promise<boolean>) {
    busy = `${lottery.id}:${action}`;
    try {
      if (await task()) await load(true);
    } finally {
      busy = null;
    }
  }

  function openStats(lottery: Lottery) {
    statsLottery = lottery;
    statsOpen = true;
  }

  function openEditor(lottery: Lottery | null, copied: LotterySettings | null = null) {
    editing = lottery;
    template = copied;
    editorOpen = true;
  }

  /** Rien n'est enregistré avant « Créer le brouillon » : la date et les lots se revoient d'abord. */
  function handleDuplicate(lottery: Lottery) {
    openEditor(null, lotteryCopy(lottery, m.lot_copy_title({ title: lottery.title }), new Date()));
  }

  async function handlePublish(lottery: Lottery) {
    const confirmed = await confirmDialog.ask({
      title: m.lot_publish_confirm_title({ title: lottery.title }),
      description: m.lot_publish_confirm_desc({ channel: channelName(lottery.channelId) }),
      confirmLabel: m.lot_btn_publish(),
      impacts: [m.lot_publish_impact_locked(), m.lot_publish_impact_draw({ date: formatDateTime(lottery.endsAt) })],
    });
    if (confirmed) await run(lottery, 'publish', () => publishLottery(lottery.id));
  }

  async function handleDraw(lottery: Lottery) {
    const confirmed = await confirmDialog.ask({
      title: m.lot_draw_confirm_title({ title: lottery.title }),
      description: m.lot_draw_confirm_desc({ tickets: formatNumber(lottery.ticketCount), participants: formatNumber(lottery.participants) }),
      confirmLabel: m.lot_btn_draw(),
      variant: 'warning',
    });
    if (confirmed) await run(lottery, 'draw', () => drawLotteryNow(lottery.id));
  }

  async function handleReroll(lottery: Lottery, winner: LotteryWinner) {
    const confirmed = await confirmDialog.ask({
      title: m.lot_reroll_confirm_title({ rank: winner.rank }),
      description: m.lot_reroll_confirm_desc({ name: winner.name ?? winner.userId }),
      confirmLabel: m.lot_btn_reroll(),
      variant: 'warning',
    });
    if (confirmed) await run(lottery, `reroll:${winner.id}`, () => rerollLotteryWinner(lottery.id, winner.id));
  }

  async function handleCancel(lottery: Lottery) {
    const confirmed = await confirmDialog.ask({
      title: m.lot_cancel_confirm_title({ title: lottery.title }),
      description: m.lot_cancel_confirm_desc(),
      confirmLabel: m.lot_btn_cancel(),
      variant: 'danger',
      impacts: [m.lot_cancel_impact_refund({ tickets: formatNumber(lottery.ticketCount) }), m.lot_cancel_impact_final()],
    });
    if (confirmed) await run(lottery, 'cancel', () => cancelLottery(lottery.id));
  }

  /** Une loterie terminée qui demande encore une action reste dépliée dans l'historique. */
  function needsAttention(lottery: Lottery): boolean {
    return lottery.winners.some((winner) => !winner.paidAt) || lottery.unrefundedPurchases > 0;
  }

  function isExpanded(lottery: Lottery): boolean {
    return expanded.has(lottery.id) || needsAttention(lottery);
  }

  /** Ouvre l'onglet de la loterie, la déplie et l'amène à l'écran (depuis le panneau d'état). */
  async function focusLottery(lottery: Lottery | undefined) {
    if (!lottery) return;
    statusOpen = false;
    openTab(lottery.status === 'OPEN' || lottery.status === 'DRAFT' ? 'current' : 'history');
    expanded.add(lottery.id);
    await tick();
    document.getElementById(`lottery-${lottery.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function handleDelete(lottery: Lottery) {
    const confirmed = await confirmDialog.ask({
      title: m.lot_delete_confirm_title({ title: lottery.title }),
      description: m.lot_delete_confirm_desc(),
      confirmLabel: m.lot_btn_delete(),
      variant: 'danger',
    });
    if (confirmed) await run(lottery, 'delete', () => deleteLottery(lottery.id));
  }

  let unsubscribeRealtime: (() => void) | null = null;

  onMount(async () => {
    // Les achats ne préviennent pas la page : le filet d'une minute fait monter les compteurs.
    unsubscribeRealtime = subscribeRealtime({
      reasons: ['lottery_updated'],
      fallbackMs: 60_000,
      onUpdate: () => load(true),
    });
    await load();
    const channels = await fetchDiscordChannels().catch(() => null);
    textChannels = channels?.textChannels ?? [];
  });

  onDestroy(() => {
    unsubscribeRealtime?.();
    clearInterval(nowTicker);
  });
</script>

{#snippet statusPanel()}
  {#if loading || !data}
    <Skeleton height="140px" />
  {:else}
    <dl class="space-y-2 text-sm">
      <div class="flex items-center justify-between gap-3">
        <dt class="text-on-surface-variant shrink-0">{m.lot_status_panel_open()}</dt>
        <dd class="font-semibold">{openCount}</dd>
      </div>
      <div class="flex items-center justify-between gap-3">
        <dt class="text-on-surface-variant shrink-0">{m.lot_status_panel_drafts()}</dt>
        <dd class="font-semibold">{draftCount}</dd>
      </div>
      <div class="flex items-center justify-between gap-3">
        <dt class="text-on-surface-variant shrink-0">{m.lot_status_panel_tickets()}</dt>
        <dd class="font-semibold">{formatNumber(openTickets)}</dd>
      </div>
      <div class="flex items-center justify-between gap-3">
        <dt class="text-on-surface-variant shrink-0">{m.lot_status_panel_requests()}</dt>
        <dd class="font-semibold">
          {#if pendingRequests > 0}
            <button type="button" class="text-warning hover:underline" aria-label={m.lot_status_panel_requests_jump({ count: pendingRequests })} onclick={() => focusLottery(firstWithRequests)}>{pendingRequests}</button>
          {:else}0{/if}
        </dd>
      </div>
      <div class="flex items-center justify-between gap-3">
        <dt class="text-on-surface-variant shrink-0">{m.lot_status_panel_awaiting()}</dt>
        <dd class="font-semibold">
          {#if awaitingPrizes > 0}
            <button type="button" class="text-warning hover:underline" aria-label={m.lot_status_panel_awaiting_jump({ count: awaitingPrizes })} onclick={() => focusLottery(firstAwaitingPrize)}>{awaitingPrizes}</button>
          {:else}0{/if}
        </dd>
      </div>
    </dl>
  {/if}
{/snippet}

{#snippet statusPill(status: Lottery['status'])}
  <span class="text-2xs font-semibold px-2 py-0.5 rounded-full border {STATUS[status].cls}">{STATUS[status].label()}</span>
{/snippet}

{#snippet chips(lottery: Lottery)}
  <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
    <div class="space-y-2">
      <h4 class="text-xs font-semibold flex items-center gap-1.5 text-on-surface-variant"><Papicon icon="Award" size={13} /> {m.lot_prizes_heading()}</h4>
      <ul class="flex flex-wrap gap-2">
        {#each lottery.prizes as prize, index (index)}
          <li class="text-xs px-2.5 py-1 rounded-full bg-surface-container-high/40 border border-outline-variant/20 flex items-center gap-1.5">
            <span class="font-semibold">#{index + 1}</span> {prizeLabel(prize)}
            {#if prize.kind === 'CUSTOM'}<Papicon icon="User" size={12} />{/if}
          </li>
        {:else}
          <li class="text-xs text-on-surface-variant">{m.lot_prizes_none()}</li>
        {/each}
      </ul>
    </div>
    <div class="space-y-2">
      <h4 class="text-xs font-semibold flex items-center gap-1.5 text-on-surface-variant"><Papicon icon="Ticket" size={13} /> {m.lot_offers_heading()}</h4>
      <ul class="flex flex-wrap gap-2">
        {#each lottery.offers as offer, index (index)}
          <li class="text-xs px-2.5 py-1 rounded-full bg-primary/10 text-primary border border-primary/20">{offerLabel(offer)}</li>
        {:else}
          <li class="text-xs text-on-surface-variant">{m.lot_offers_none()}</li>
        {/each}
      </ul>
    </div>
  </div>
{/snippet}

{#snippet winnersList(lottery: Lottery)}
  {#if lottery.winners.length === 0}
    <p class="text-sm text-on-surface-variant">{m.lot_no_winner()}</p>
  {:else}
    <ol class="space-y-1">
      {#each lottery.winners as winner (winner.id)}
        <li class="flex flex-wrap items-center gap-2 px-2.5 py-2 rounded-lg bg-surface-container-high/10 text-sm">
          <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-2xs font-bold bg-warning/15 text-on-warning-container">{winner.rank}</span>
          <UserDisplay userId={winner.userId} name={winner.name ?? winner.userId} avatarUrl={winner.avatarUrl} size="xs" class="min-w-0 flex-1" />
          <span class="text-xs text-on-surface-variant">{prizeLabel(winner.prize)}</span>
          {#if winner.paidAt}
            <span class="text-2xs px-2 py-0.5 rounded-full bg-success/10 text-on-success-container border border-success/20 flex items-center gap-1"><Papicon icon="Check" size={11} /> {m.lot_prize_given()}</span>
          {:else if winner.prize?.kind === 'CUSTOM'}
            <span class="text-2xs px-2 py-0.5 rounded-full bg-warning/10 text-on-warning-container border border-warning/30">{m.lot_prize_to_deliver()}</span>
            {#if canManage}
              <Button size="sm" icon="Check" loading={busy === `${lottery.id}:deliver:${winner.id}`} onclick={() => run(lottery, `deliver:${winner.id}`, () => markLotteryPrizeDelivered(lottery.id, winner.id))}>{m.lot_btn_mark_delivered()}</Button>
            {/if}
          {:else}
            <span class="text-2xs px-2 py-0.5 rounded-full bg-warning/10 text-on-warning-container border border-warning/30 flex items-center gap-1" title={winner.failure ? FAILURES[winner.failure]() : undefined}>
              <Papicon icon="AlertTriangle" size={11} /> {winner.failure ? FAILURES[winner.failure]() : m.lot_prize_pending()}
            </span>
          {/if}
          {#if !winner.paidAt && canManage}
            <Button size="sm" variant="ghost" icon="RotateCcw" loading={busy === `${lottery.id}:reroll:${winner.id}`} onclick={() => handleReroll(lottery, winner)}>{m.lot_btn_reroll()}</Button>
          {/if}
        </li>
      {/each}
    </ol>
  {/if}
{/snippet}

{#snippet requestsList(lottery: Lottery)}
  <div class="space-y-2">
    <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="Ticket" size={15} /> {m.lot_requests_heading({ count: lottery.requests.length })}</h3>
    <p class="text-xs text-on-surface-variant">{m.lot_requests_desc()}</p>
    <ul class="space-y-1">
      {#each lottery.requests as request (request.id)}
        <li class="flex flex-wrap items-center gap-2 px-2.5 py-2 rounded-lg bg-surface-container-high/10 text-sm">
          <UserDisplay userId={request.userId} name={request.name ?? request.userId} avatarUrl={request.avatarUrl} size="xs" class="min-w-0 flex-1" />
          <span class="text-xs text-on-surface-variant">{requestLabel(request)}</span>
          <span class="text-2xs text-on-surface-variant">{formatDateTime(request.createdAt)}</span>
          {#if canManage}
            <Button size="sm" icon="Check" loading={busy === `${lottery.id}:accept:${request.id}`} onclick={() => run(lottery, `accept:${request.id}`, () => decideLotteryRequest(lottery.id, request.id, true))}>{m.lot_btn_accept()}</Button>
            <Button size="sm" variant="ghost" icon="Cross" loading={busy === `${lottery.id}:reject:${request.id}`} onclick={() => run(lottery, `reject:${request.id}`, () => decideLotteryRequest(lottery.id, request.id, false))}>{m.lot_btn_reject()}</Button>
          {/if}
        </li>
      {/each}
    </ul>
  </div>
{/snippet}

{#snippet historyRow(lottery: Lottery)}
  {@const first = lottery.winners.find((winner) => winner.rank === 1)}
  {@const at = lottery.drawnAt ?? lottery.cancelledAt}
  <button
    type="button"
    id="lottery-{lottery.id}"
    aria-expanded="false"
    onclick={() => expanded.add(lottery.id)}
    class="scroll-mt-4 w-full flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 rounded-xl bg-surface-container-low/40 border border-outline-variant/30 text-left hover:bg-surface-container-high/20 transition-colors"
  >
    <span class="min-w-0 flex-1 truncate font-semibold text-on-surface">{lottery.title}</span>
    {@render statusPill(lottery.status)}
    {#if at}<span class="text-xs text-on-surface-variant">{formatDateTime(at)}</span>{/if}
    <span class="text-xs text-on-surface-variant flex items-center gap-1"><Papicon icon="Ticket" size={12} /> {formatNumber(lottery.ticketCount)}</span>
    {#if first}
      <span class="text-xs text-on-surface flex items-center gap-1"><Papicon icon="Crown" size={12} /> {first.name ?? first.userId}</span>
    {/if}
    <Papicon icon="ChevronDown" size={14} />
  </button>
{/snippet}

{#snippet lotteryCard(lottery: Lottery)}
  {@const problem = lottery.status === 'DRAFT' ? publishProblem(lottery) : null}
  {@const blocked = lottery.status === 'DRAFT' || lottery.status === 'OPEN' ? blockedRoles(lottery) : []}
  {@const failed = lottery.status === 'DRAWN' ? failedPrizes(lottery) : []}
  <section id="lottery-{lottery.id}" class="scroll-mt-4 bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="text-lg font-semibold text-on-surface">{lottery.title}</h2>
          {@render statusPill(lottery.status)}
          {#if lottery.requests.length > 0}
            <span class="text-2xs font-semibold px-2 py-0.5 rounded-full border bg-warning/10 text-on-warning-container border-warning/30">{m.lot_requests_heading({ count: lottery.requests.length })}</span>
          {/if}
        </div>
        <div class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-on-surface-variant mt-1">
          <span class="flex items-center gap-1"><Papicon icon="Calendar" size={13} />
            {#if lottery.status === 'DRAWN' && lottery.drawnAt}{m.lot_drawn_on({ date: formatDateTime(lottery.drawnAt) })}
            {:else if lottery.status === 'CANCELLED' && lottery.cancelledAt}{m.lot_cancelled_on({ date: formatDateTime(lottery.cancelledAt) })}
            {:else}{drawLabel(lottery)}{/if}
          </span>
          <span class="flex items-center gap-1"><Papicon icon="Hash" size={13} /> {channelName(lottery.channelId)}</span>
          <span class="flex items-center gap-1"><Papicon icon="User" size={13} /> {lottery.maxTicketsPerMember > 0 ? m.lot_limit_value({ count: formatNumber(lottery.maxTicketsPerMember) }) : m.lot_limit_unlimited()}</span>
          {#if maxTotal(lottery) !== null}
            <span class="flex items-center gap-1"><Papicon icon="Ticket" size={13} /> {m.lot_max_total_value({ count: formatNumber(lottery.maxTickets ?? 0) })}</span>
          {/if}
          {#if typeof lottery.interested === 'number'}
            <span class="flex items-center gap-1"><Papicon icon="Bell" size={13} /> {m.discord_events_interested({ count: formatNumber(lottery.interested) })}</span>
          {/if}
          {#if lottery.requestChannelId}
            <span class="flex items-center gap-1"><Papicon icon="Send" size={13} /> {m.lot_requests_in({ channel: channelName(lottery.requestChannelId) })}</span>
          {/if}
          {#if lottery.requiredRoleIds.length > 0}
            <span class="flex items-center gap-1"><Papicon icon="Users" size={13} /> {m.lot_reserved_to({ roles: roleNames(lottery.requiredRoleIds) })}</span>
          {/if}
        </div>
        {#if lottery.description}<p class="text-sm text-on-surface-variant mt-2 whitespace-pre-line">{lottery.description}</p>{/if}
      </div>
      <div class="flex flex-wrap gap-2">
        {#if lottery.messageUrl}
          <Button size="sm" variant="ghost" icon="ExternalLink" href={lottery.messageUrl} target="_blank">{m.lot_btn_view_discord()}</Button>
        {/if}
        {#if lottery.status !== 'DRAFT' && canManage}
          <Button size="sm" variant="ghost" icon="BarChart3" onclick={() => openStats(lottery)}>{m.lot_btn_stats()}</Button>
        {/if}
        {#if canManage}
          <Button size="sm" variant="ghost" icon="Copy" onclick={() => handleDuplicate(lottery)}>{m.lot_btn_duplicate()}</Button>
          {#if lottery.status === 'DRAFT'}
            <Button size="sm" variant="primary" icon="Send" disabled={!!problem} disabledReason={problem ?? undefined} loading={busy === `${lottery.id}:publish`} onclick={() => handlePublish(lottery)}>{m.lot_btn_publish()}</Button>
            <Button size="sm" variant="ghost" icon="Pencil" aria-label={m.lot_btn_edit()} onclick={() => openEditor(lottery)} />
            <Button size="sm" variant="ghost" icon="Trash" aria-label={m.lot_btn_delete()} loading={busy === `${lottery.id}:delete`} onclick={() => handleDelete(lottery)} />
          {:else if lottery.status === 'OPEN'}
            <Button size="sm" icon="Pencil" onclick={() => openEditor(lottery)}>{m.lot_btn_edit()}</Button>
            <Button size="sm" icon="Gift" loading={busy === `${lottery.id}:draw`} onclick={() => handleDraw(lottery)}>{m.lot_btn_draw()}</Button>
            <Button size="sm" variant="danger" icon="Cross" loading={busy === `${lottery.id}:cancel`} onclick={() => handleCancel(lottery)}>{m.lot_btn_cancel()}</Button>
          {:else if lottery.status === 'DRAWN' && failed.length > 0}
            <Button size="sm" icon="RefreshCw" loading={busy === `${lottery.id}:retry`} onclick={() => run(lottery, 'retry', () => retryLotteryPrizes(lottery.id))}>{m.lot_btn_retry_prizes()}</Button>
          {/if}
        {/if}
      </div>
    </div>

    {#if problem}
      <Callout variant="info" title={m.lot_draft_not_ready()}><p>{problem}</p></Callout>
    {/if}
    {#if blocked.length > 0}
      <Callout variant="warning" title={m.lot_advice_blocked_title()}>
        <p>{m.lot_advice_blocked_desc()}</p>
        <ul class="mt-1 list-disc pl-4 space-y-0.5">{#each blocked as line (line)}<li>{line}</li>{/each}</ul>
      </Callout>
    {/if}
    {#if needsEconomy(lottery) && (lottery.status === 'DRAFT' || lottery.status === 'OPEN')}
      <Callout variant="warning" title={m.lot_advice_economy_off_title()}><p>{m.lot_advice_economy_off_desc()}</p></Callout>
    {/if}
    {#if needsRpg(lottery) && (lottery.status === 'DRAFT' || lottery.status === 'OPEN')}
      <Callout variant="warning" title={m.lot_advice_rpg_off_title()}><p>{m.lot_advice_rpg_off_desc()}</p></Callout>
    {/if}
    {#if failed.length > 0}
      <Callout variant="warning" title={m.lot_advice_failed_title({ count: failed.length })}><p>{m.lot_advice_failed_desc()}</p></Callout>
    {/if}
    {#if lottery.status === 'CANCELLED' && lottery.unrefundedPurchases > 0}
      <Callout variant="warning" title={m.lot_advice_unrefunded_title({ count: lottery.unrefundedPurchases })}><p>{m.lot_advice_unrefunded_desc()}</p></Callout>
    {/if}

    {#if lottery.status !== 'DRAFT'}
      {@const fill = fillPercent(lottery)}
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatTile icon="Ticket" tone="bg-primary/10 text-primary" value={poolLabel(lottery)} label={m.lot_stat_tickets()} />
        <StatTile icon="Users" tone="bg-success/10 text-on-success-container" value={formatNumber(lottery.participants)} label={m.lot_stat_participants()} />
        <StatTile icon="Award" tone="bg-warning/10 text-on-warning-container" value={String(lottery.prizes.length)} label={m.lot_stat_prizes()} />
      </div>
      {#if fill !== null}
        <div class="space-y-1">
          <div class="h-2 rounded-full bg-surface-container-high/50 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={fill} aria-label={m.lot_stat_tickets()}>
            <div class="h-full rounded-full {fill >= 100 ? 'bg-warning' : 'bg-primary'}" style="width: {fill}%"></div>
          </div>
          <p class="text-xs text-on-surface-variant">{fill >= 100 && lottery.status === 'OPEN' ? m.lot_fill_full() : m.lot_fill_value({ percent: fill })}</p>
        </div>
      {/if}
    {/if}

    {#if lottery.requests.length > 0}
      {@render requestsList(lottery)}
    {/if}

    {@render chips(lottery)}

    {#if lottery.status === 'DRAWN'}
      <div class="space-y-2">
        <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="Crown" size={15} /> {m.lot_winners_heading()}</h3>
        {@render winnersList(lottery)}
      </div>
    {/if}
  </section>
{/snippet}

<ModulePage
  title={m.lot_page_title()}
  description={m.lot_page_desc()}
  icon="ticket"
  featureKey="lottery"
>
  {#snippet actions()}
    {#if canManage}
      <Button variant="primary" icon="Plus" onclick={() => openEditor(null)}>{m.lot_btn_new()}</Button>
    {/if}
  {/snippet}

  {#if !wide.current}
    <div class="mb-4">
      <Button size="sm" icon="List" onclick={() => statusOpen = true}>{m.lot_status_panel_title()}</Button>
    </div>
    <Modal bind:open={statusOpen} onClose={() => statusOpen = false} title={m.lot_status_panel_title()}>
      {@render statusPanel()}
    </Modal>
  {/if}

  <div class="lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-6">
    <div class="min-w-0">
      <Tabs label={m.lot_tabs_label()} tabs={tabItems} active={activeTab} onchange={(id) => openTab(id as Tab)} class="mb-6" />

      {#if loading}
        <div class="space-y-6">
          <Skeleton height="200px" />
          <Skeleton height="200px" />
        </div>
      {:else if !data}
        <EmptyState icon="ticket" title={m.lot_load_error()} actionLabel={m.lot_retry()} onAction={() => load()} />
      {:else if activeTab === 'current'}
        {#if canManage}<DiscordEventsCallout canCreateEvents={data.canCreateEvents} class="mb-6" />{/if}
        {#if current.length === 0}
          <EmptyState
            icon="ticket"
            title={m.lot_empty_title()}
            description={m.lot_empty_desc()}
            actionLabel={canManage ? m.lot_btn_new() : ''}
            onAction={canManage ? () => openEditor(null) : undefined}
            reason={canManage ? undefined : 'read-only'}
          />
        {:else}
          <div class="space-y-6">
            {#each current as lottery (lottery.id)}
              {@render lotteryCard(lottery)}
            {/each}
          </div>
        {/if}
      {:else if activeTab === 'overview' && canManage}
        <LotteryOverviewPanel {currencyLabel} />
      {:else if history.length === 0}
        <EmptyState icon="clock" title={m.lot_history_empty_title()} description={m.lot_history_empty_desc()} reason="accumulating" />
      {:else}
        <div class="space-y-3">
          {#each history as lottery (lottery.id)}
            {#if isExpanded(lottery)}
              {#if !needsAttention(lottery)}
                <div class="flex justify-end">
                  <Button size="sm" variant="ghost" icon="ChevronUp" onclick={() => expanded.delete(lottery.id)}>{m.lot_history_collapse()}</Button>
                </div>
              {/if}
              {@render lotteryCard(lottery)}
            {:else}
              {@render historyRow(lottery)}
            {/if}
          {/each}
        </div>
      {/if}

      <!-- Page publique : vitrine sans compte, une ligne sous la liste comme pour les giveaways. -->
      {#if publicLotteriesUrl}
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-outline-variant/20 pt-4 text-sm text-on-surface-variant">
          <Papicon icon="Globe" size={14} class="shrink-0" />
          <span>{m.lot_public_line()}</span>
          <span class="flex items-center gap-1">
            <Button href={publicLotteriesUrl} target="_blank" variant="ghost" size="sm" iconRight="ExternalLink">{m.lot_public_view()}</Button>
            <Button variant="ghost" size="sm" icon={copied ? 'Check' : 'Copy'} onclick={copyPublicLotteriesUrl}>{copied ? m.lot_public_copied() : m.lot_public_copy()}</Button>
          </span>
        </div>
      {/if}
    </div>

    {#if wide.current}
      <aside class="sticky top-4 space-y-4" aria-label={m.lot_status_panel_title()}>
        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-4 rounded-xl space-y-3">
          <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="List" size={15} /> {m.lot_status_panel_title()}</h3>
          {@render statusPanel()}
        </section>
      </aside>
    {/if}
  </div>
</ModulePage>

<LotteryEditorModal
  bind:open={editorOpen}
  lottery={editing}
  {template}
  {roles}
  channels={textChannels}
  items={data?.items ?? []}
  economyEnabled={data?.economyEnabled ?? false}
  rpgEnabled={data?.rpgEnabled ?? false}
  currency={data?.currency ?? { name: 'KotboCoins', emoji: '' }}
  botRoleAccess={data?.botRoleAccess ?? null}
  onDone={() => load(true)}
/>

<LotteryStatsModal bind:open={statsOpen} lottery={statsLottery} {currencyLabel} {offerLabel} {itemLabel} />
