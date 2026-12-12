<script lang="ts">
  /**
   * Page publique des loteries d'un serveur.
   *
   * Un seul composant sert la liste (`/:serverId/lotteries`) et la fiche d'une loterie
   * (`/:serverId/lotteries/:lotteryId`), comme la page des giveaways : en-tête, états et
   * compte à rebours sont communs. On y lit les lots, les offres, les totaux et les
   * gagnants ; jamais la liste des participants ni ce que chacun a acheté.
   */
  import { onMount } from 'svelte';
  import { router } from 'tinro';
  import { errorMessage } from '@kotbo/shared';
  import PublicShell from '../lib/components/public/PublicShell.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import { fetchPublicLotteries, fetchPublicLottery, type PublicLotteryEntry } from '../lib/api/lottery';
  import { createLotteryLabels, type LotteryLabelContext } from '../lib/components/lottery/lotteryLabels';
  import { countdown } from '../lib/countdown';
  import { m, dateLocale } from '../lib/i18n';

  interface Props {
    serverId: string;
    /** Absent sur la liste, renseigné sur la fiche d'une loterie. */
    lotteryId?: string;
  }
  const { serverId, lotteryId }: Props = $props();

  let loading = $state(true);
  let errorMsg = $state<string | null>(null);
  let enabled = $state(false);
  let guildName = $state('Kotbo Server');
  let guildIcon = $state<string | null>(null);
  let lotteries = $state<PublicLotteryEntry[]>([]);
  let detail = $state<PublicLotteryEntry | null>(null);
  let labelContext = $state<LotteryLabelContext>({ items: [], currencyLabel: '', roles: [] });
  const { prizeLabel, offerLabel } = createLotteryLabels(() => labelContext);

  /** Fait avancer les comptes à rebours sans re-solliciter l'API. */
  let now = $state(new Date());
  onMount(() => {
    const timer = setInterval(() => { now = new Date(); }, 30_000);
    return () => clearInterval(timer);
  });

  $effect(() => {
    const guild = serverId;
    const target = lotteryId;
    let cancelled = false;
    loading = true;
    errorMsg = null;

    (async () => {
      try {
        const res = target ? await fetchPublicLottery(guild, target) : await fetchPublicLotteries(guild);
        if (cancelled) return;
        enabled = res.enabled;
        guildName = res.guildName ?? 'Kotbo Server';
        guildIcon = res.guildIcon ?? null;
        labelContext = { items: res.items ?? [], currencyLabel: res.currency ?? '', roles: res.roles ?? [] };
        detail = 'lottery' in res ? res.lottery : null;
        lotteries = 'lotteries' in res ? res.lotteries ?? [] : [];
      } catch (err) {
        if (cancelled) return;
        console.error(err);
        errorMsg = errorMessage(err) || m.lot_public_failed();
      } finally {
        if (!cancelled) loading = false;
      }
    })();

    return () => { cancelled = true; };
  });

  const notFound = $derived(!!lotteryId && enabled && !detail);
  const openLotteries = $derived(lotteries.filter((lottery) => lottery.status === 'OPEN'));
  const drawnLotteries = $derived(lotteries.filter((lottery) => lottery.status === 'DRAWN'));

  const formatNumber = (value: number) => value.toLocaleString(dateLocale());
  const formatDate = (iso: string) => new Date(iso).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  /** Échéance d'une loterie ouverte ; une fois passée, le bot tire au prochain cycle. */
  function drawLabel(lottery: PublicLotteryEntry): string {
    const endsAt = new Date(lottery.endsAt);
    if (endsAt <= now) return m.lot_draw_due();
    return m.lot_draw_on_countdown({ date: formatDate(lottery.endsAt), when: countdown(endsAt, now, dateLocale()) });
  }

  function ticketsLabel(lottery: PublicLotteryEntry): string {
    return lottery.maxTickets
      ? m.lot_public_tickets_max({ count: formatNumber(lottery.ticketCount), max: formatNumber(lottery.maxTickets) })
      : m.lot_public_tickets({ count: formatNumber(lottery.ticketCount) });
  }

  const listPath = $derived(`/${serverId}/lotteries`);
  const detailPath = (id: string) => `/${serverId}/lotteries/${id}`;

  function goto(event: MouseEvent, path: string) {
    // Le lien reste un vrai `href` (nouvel onglet, partage) ; le clic simple navigue sans recharger.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    router.goto(path);
  }

  const STATUS = {
    OPEN: { label: () => m.lot_status_open(), cls: 'bg-primary/10 text-primary border-primary/20' },
    DRAWN: { label: () => m.lot_status_drawn(), cls: 'bg-success/10 text-on-success-container border-success/20' },
  } as const;
</script>

<svelte:head>
  <title>{detail ? m.lot_public_detail_title({ title: detail.title, guildName }) : m.lot_public_title({ guildName })}</title>
  <meta name="description" content={m.lot_public_meta_desc({ guildName })} />
</svelte:head>

{#snippet statusPill(status: PublicLotteryEntry['status'])}
  <span class="shrink-0 text-xs font-semibold px-2.5 py-1 rounded-full border {STATUS[status].cls}">{STATUS[status].label()}</span>
{/snippet}

{#snippet winnerChip(winner: PublicLotteryEntry['winners'][number])}
  {@const name = winner.displayName ?? m.lot_public_member_left()}
  <div class="flex items-center gap-2 min-w-0">
    <span class="text-xs font-semibold text-on-surface-variant tabular-nums">#{winner.rank}</span>
    {#if winner.avatarUrl}
      <img src={winner.avatarUrl} alt="" class="w-6 h-6 rounded-full object-cover border border-outline-variant" />
    {/if}
    <span class="text-sm font-semibold text-on-surface truncate">{name}</span>
  </div>
{/snippet}

{#snippet emptyState(icon: string, title: string, desc: string)}
  <div class="pub-card p-16 rounded-lg text-center flex flex-col items-center space-y-4">
    <div class="w-12 h-12 bg-surface-container border border-outline-variant rounded-full flex items-center justify-center text-on-surface-variant">
      <Papicon {icon} size={20} />
    </div>
    <div class="space-y-1.5">
      <p class="text-on-surface font-semibold text-lg">{title}</p>
      <p class="text-on-surface-variant text-sm max-w-md">{desc}</p>
    </div>
  </div>
{/snippet}

{#snippet lotteryCard(lottery: PublicLotteryEntry)}
  <a href={detailPath(lottery.id)} onclick={(event) => goto(event, detailPath(lottery.id))} class="pub-card block p-5 rounded-lg space-y-4 no-underline">
    <div class="flex items-start justify-between gap-3">
      <h3 class="text-base font-semibold text-on-surface leading-snug wrap-break-word">{lottery.title}</h3>
      {@render statusPill(lottery.status)}
    </div>
    {#if lottery.prizes.length > 0}
      <p class="text-xs text-on-surface-variant line-clamp-2">
        <Papicon icon="Award" size={12} class="inline -mt-0.5" /> {lottery.prizes.map(prizeLabel).join(' · ')}
      </p>
    {/if}
    <div class="flex flex-wrap items-center gap-3 text-xs text-on-surface-variant font-medium">
      <span class="inline-flex items-center gap-1.5"><Papicon icon="Ticket" size={12} />{ticketsLabel(lottery)}</span>
      <span class="inline-flex items-center gap-1.5"><Papicon icon="Users" size={12} />{m.lot_public_participants({ count: formatNumber(lottery.participants) })}</span>
    </div>
    <div class="pt-3 border-t border-outline-variant/50">
      {#if lottery.status === 'OPEN'}
        <span class="text-sm font-semibold text-primary">{drawLabel(lottery)}</span>
      {:else if lottery.winners.length > 0}
        <div class="flex flex-wrap gap-x-4 gap-y-2">
          {#each lottery.winners.slice(0, 3) as winner (winner.rank)}
            {@render winnerChip(winner)}
          {/each}
        </div>
      {:else}
        <span class="text-xs text-on-surface-variant italic">{m.lot_public_no_winner()}</span>
      {/if}
    </div>
  </a>
{/snippet}

<PublicShell {serverId} subtitle={m.lot_public_subtitle()} icon="Ticket" {guildName} {guildIcon} width="narrow" live>
  {#if loading}
    <div class="space-y-6">
      <Skeleton height="90px" radius="0.5rem" />
      <Skeleton height="220px" radius="0.5rem" />
    </div>

  {:else if errorMsg}
    {@render emptyState('AlertTriangle', m.lot_public_error_title(), errorMsg)}

  {:else if !enabled}
    {@render emptyState('Ticket', m.lot_public_disabled_title(), m.lot_public_disabled_desc())}

  {:else if notFound}
    {@render emptyState('Search', m.lot_public_not_found_title(), m.lot_public_not_found_desc())}
    <a href={listPath} onclick={(event) => goto(event, listPath)} class="inline-flex items-center gap-2 text-xs font-semibold text-on-surface-variant hover:text-on-surface">
      <Papicon icon="ArrowLeft" size={13} />{m.lot_public_back()}
    </a>

  {:else if detail}
    <a href={listPath} onclick={(event) => goto(event, listPath)} class="inline-flex items-center gap-2 text-xs font-semibold text-on-surface-variant hover:text-on-surface">
      <Papicon icon="ArrowLeft" size={13} />{m.lot_public_back()}
    </a>

    <section class="pub-card rounded-lg overflow-hidden">
      {#if detail.imageUrl}
        <img src={detail.imageUrl} alt="" class="w-full max-h-64 object-cover" />
      {/if}
      <div class="p-6 sm:p-8 space-y-6">
        <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div class="space-y-2 min-w-0">
            {@render statusPill(detail.status)}
            <h2 class="text-2xl font-semibold tracking-tight text-on-surface wrap-break-word">{detail.title}</h2>
          </div>
          {#if detail.messageUrl}
            <a href={detail.messageUrl} target="_blank" rel="noopener noreferrer" class="shrink-0 inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-primary/10 text-primary border border-primary/20 hover:bg-primary/20 transition-colors">
              <Papicon icon="ExternalLink" size={13} />{m.lot_btn_view_discord()}
            </a>
          {/if}
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="bg-surface-container border border-outline-variant rounded-lg p-4 space-y-1">
            <p class="text-xs font-semibold text-on-surface-variant">{detail.status === 'OPEN' ? m.lot_public_draw() : m.lot_status_drawn()}</p>
            <p class="text-sm font-bold text-on-surface">{detail.status === 'OPEN' ? drawLabel(detail) : formatDate(detail.drawnAt ?? detail.endsAt)}</p>
          </div>
          <div class="bg-surface-container border border-outline-variant rounded-lg p-4 space-y-1">
            <p class="text-xs font-semibold text-on-surface-variant">{m.lot_stat_tickets()}</p>
            <p class="text-sm font-bold text-on-surface tabular-nums">{ticketsLabel(detail)}</p>
          </div>
          <div class="bg-surface-container border border-outline-variant rounded-lg p-4 space-y-1">
            <p class="text-xs font-semibold text-on-surface-variant">{m.lot_stat_participants()}</p>
            <p class="text-sm font-bold text-on-surface tabular-nums">{formatNumber(detail.participants)}</p>
          </div>
        </div>

        {#if detail.description}
          <p class="text-sm text-on-surface-variant leading-relaxed whitespace-pre-line wrap-break-word">{detail.description}</p>
        {/if}

        <div class="space-y-2">
          <p class="text-xs font-semibold text-on-surface-variant">{detail.status === 'DRAWN' ? m.lot_winners_heading() : m.lot_prizes_heading()}</p>
          <ul class="space-y-1.5">
            {#each detail.prizes as prize, index (index)}
              {@const winner = detail.winners.find((entry) => entry.rank === index + 1)}
              <li class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-surface-container border border-outline-variant">
                {#if winner}
                  {@render winnerChip(winner)}
                {:else}
                  <span class="text-xs font-semibold text-on-surface-variant tabular-nums">#{index + 1}</span>
                {/if}
                <span class="text-sm text-on-surface">{prizeLabel(winner?.prize ?? prize)}</span>
              </li>
            {/each}
          </ul>
        </div>

        {#if detail.status === 'OPEN'}
          <div class="space-y-2">
            <p class="text-xs font-semibold text-on-surface-variant">{m.lot_offers_heading()}</p>
            <ul class="flex flex-wrap gap-2">
              {#each detail.offers as offer, index (index)}
                <li class="text-xs px-2.5 py-1 rounded-full bg-primary/10 text-primary border border-primary/20">{offerLabel(offer)}</li>
              {/each}
            </ul>
            <p class="text-xs text-on-surface-variant">
              {detail.maxTicketsPerMember > 0 ? m.lot_limit_value({ count: formatNumber(detail.maxTicketsPerMember) }) : m.lot_limit_unlimited()}
              {#if detail.requiredRoleIds.length > 0}
                · {m.lot_public_roles({ roles: detail.requiredRoleIds.map((id) => `@${labelContext.roles.find((role) => role.id === id)?.name ?? id}`).join(', ') })}
              {/if}
            </p>
          </div>
          <p class="text-xs text-on-surface-variant bg-surface-container border border-outline-variant rounded-lg px-3 py-2.5 flex items-center gap-2">
            <Papicon icon="Info" size={13} />{m.lot_public_join_hint()}
          </p>
        {/if}
      </div>
    </section>

  {:else if lotteries.length === 0}
    {@render emptyState('Ticket', m.lot_public_empty_title(), m.lot_public_empty_desc())}

  {:else}
    {#each [{ list: openLotteries, icon: 'Clock', title: m.lot_public_section_open }, { list: drawnLotteries, icon: 'Trophy', title: m.lot_public_section_drawn }] as section (section.icon)}
      {#if section.list.length > 0}
        <section class="space-y-4">
          <h2 class="text-sm font-semibold text-on-surface-variant flex items-center gap-2">
            <Papicon icon={section.icon} size={15} />{section.title({ count: section.list.length })}
          </h2>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            {#each section.list as lottery (lottery.id)}
              {@render lotteryCard(lottery)}
            {/each}
          </div>
        </section>
      {/if}
    {/each}
  {/if}
</PublicShell>
