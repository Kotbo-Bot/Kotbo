<!--
  Page d'un membre, au même gabarit que les fiches : identité illustrée et
  actions dans la colonne, sections à droite. Le dossier détaillé (messages,
  permissions, graphe, notes) reste à un clic, dans la fiche du dashboard.
-->
<script lang="ts">
  import UserDisplay from '../UserDisplay.svelte';
  import MemberTag from '../MemberTag.svelte';
  import FicheCard, { type FicheFact } from '../fiche/FicheCard.svelte';
  import FicheChart from '../fiche/FicheChart.svelte';
  import FicheNav from '../fiche/FicheNav.svelte';
  import KpiTile from '../analytics/KpiTile.svelte';
  import FichePager from '../fiche/FichePager.svelte';
  import { groupTabs, flatTabs } from '../../fiche/groups';
  import { fmtMinutes, SERIES } from '../analytics/analyticsFormat';
  import { inviteDetailsModal } from '../../stores/inviteDetailsModal.svelte';
  import { channelDetailsModal } from '../../stores/channelDetailsModal.svelte';
  import { memberIdentities } from '../../stores/memberIdentities.svelte';
  import { router } from 'tinro';
  import Papicon from '../Papicon.svelte';
  import Skeleton from '../Skeleton.svelte';
  import MemberCaseModal from '../LazyMemberCaseModal.svelte';
  import BarList from '../analytics/BarList.svelte';
  import MemberClimateCard from '../aegis/MemberClimateCard.svelte';
  import MemberMessageSearch from './MemberMessageSearch.svelte';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { fmtNumber } from '../analytics/analyticsFormat';
  import { Button, Callout, EmptyState, FilterPills, SectionCard, type FilterOption } from '../ui';
  import { memberAvatarSrc } from '../../discordMedia';
  import { toast } from '../../stores/toast.svelte';
  import { m, dateLocale } from '../../i18n';
  import {
    fetchMemberCase,
    fetchMemberSummary,
    fetchMemberTimeline,
    type MemberActivityStats,
    type MemberClimate,
    type MemberSummary,
    type TimelineCategory,
    type TimelineItem,
  } from '../../api';
  import type { MemberCaseResponse } from '@kotbo/contracts';
  import { canModerateFeature } from '../../permissions.svelte';
  import { typeLabel } from '../../sanctions/formatters';
  import type { MemberKeyDate } from '../../api/memberProfile';

  const { userId }: { userId: string } = $props();

  // Voir un membre n'est pas le modérer : sans ce droit, la fiche s'ouvre en lecture seule,
  // donc « Modérer » et « Modifier la note » ne sont pas proposés.
  const canModerateMembers = $derived(canModerateFeature('members'));

  let caseData = $state<MemberCaseResponse | null>(null);
  let caseLoading = $state(true);
  let caseError = $state('');
  let summary = $state<MemberSummary | null>(null);
  let stats = $state<MemberActivityStats | null>(null);
  let climate = $state<MemberClimate | null>(null);
  let summaryLoading = $state(true);

  async function loadCase(id: string) {
    caseLoading = true;
    caseError = '';
    try {
      caseData = await fetchMemberCase(id);
    } catch (err) {
      caseError = err instanceof Error ? err.message : m.mp_load_error();
    } finally {
      caseLoading = false;
    }
  }

  async function loadSummary(id: string) {
    summaryLoading = true;
    try {
      const res = await fetchMemberSummary(id);
      summary = res?.summary ?? null;
      stats = res?.insights ?? null;
      climate = res?.climate ?? null;
    } catch {
      summary = null;
      stats = null;
      climate = null;
    } finally {
      summaryLoading = false;
    }
  }

  $effect(() => {
    const id = userId;
    caseData = null;
    summary = null;
    stats = null;
    climate = null;
    void loadCase(id);
    void loadSummary(id);
  });

  const profile = $derived(caseData?.profile ?? null);
  const displayName = $derived(profile?.displayName || profile?.globalName || profile?.username || m.mb_member_fallback());

  // ── Chronologie ────────────────────────────────────────
  type CategoryFilter = 'all' | TimelineCategory;
  let category = $state<CategoryFilter>('all');
  let items = $state<TimelineItem[]>([]);
  let nextBefore = $state<string | null>(null);
  let timelineLoading = $state(false);

  const categoryOptions: FilterOption<CategoryFilter>[] = $derived([
    { value: 'all', label: m.mp_cat_all() },
    { value: 'membership', label: m.mp_cat_membership() },
    { value: 'moderation', label: m.mp_cat_moderation() },
    { value: 'support', label: m.mp_cat_support() },
    { value: 'community', label: m.mp_cat_community() },
    { value: 'changes', label: m.mp_cat_changes() },
  ]);

  async function loadTimeline(reset: boolean) {
    timelineLoading = true;
    try {
      const res = await fetchMemberTimeline(userId, {
        before: reset ? null : nextBefore,
        categories: category === 'all' ? [] : [category],
      });
      if (res) {
        items = reset ? res.items : [...items, ...res.items];
        nextBefore = res.nextBefore;
      }
    } catch {
      toast.error(m.mp_timeline_error());
    } finally {
      timelineLoading = false;
    }
  }

  $effect(() => {
    void userId;
    void category;
    items = [];
    nextBefore = null;
    void loadTimeline(true);
  });

  /** Regroupe la chronologie par mois, comme un fil d'activité. */
  const groups = $derived.by(() => {
    const result: Array<{ key: string; label: string; items: TimelineItem[] }> = [];
    for (const item of items) {
      const date = new Date(item.at);
      const key = `${date.getFullYear()}-${date.getMonth()}`;
      let group = result[result.length - 1];
      if (!group || group.key !== key) {
        group = { key, label: date.toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric' }), items: [] };
        result.push(group);
      }
      group.items.push(item);
    }
    return result;
  });

  const TONE_DOT: Record<TimelineItem['tone'], string> = {
    neutral: 'bg-outline-variant',
    info: 'bg-primary',
    success: 'bg-success',
    warning: 'bg-warning',
    danger: 'bg-error',
  };

  const CATEGORY_ICON: Record<TimelineCategory, string> = {
    membership: 'log-in',
    moderation: 'shield',
    support: 'message-square',
    community: 'sparkles',
    changes: 'edit',
  };

    /** Le bot rédige ses signaux en français ; on les traduit d'après leur clé, son libellé en repli. */
  const SIGNAL_LABELS: Record<string, (count: number) => string> = {
    active_sanction: (count) => m.mps_active_sanction({ count }),
    suspected_alt: () => m.mps_suspected_alt(),
    reports: (count) => m.mps_reports({ count }),
    warns: (count) => m.mps_warns({ count }),
    young_account: (count) => m.mps_young_account({ count }),
    linked: (count) => m.mps_linked({ count }),
    rejoins: (count) => m.mps_rejoins({ count }),
    invite_churn: () => m.mps_invite_churn(),
  };

  function signalLabel(signal: { key: string; label: string; count?: number }): string {
    const translate = SIGNAL_LABELS[signal.key];
    return translate && (signal.count !== undefined || translate.length === 0) ? translate(signal.count ?? 0) : signal.label;
  }

  const SIGNAL_CLASS = {
    danger: 'bg-error/10 text-on-error-container',
    warning: 'bg-warning/10 text-on-warning-container',
    info: 'bg-surface-container text-on-surface-variant',
  } as const;

  // ── Dossier détaillé ───────────────────────────────────
  let modalOpen = $state(false);
  let modalTab = $state<'resume' | 'notes' | 'messages' | 'sanctions' | 'identite'>('resume');

  function openCase(tab: typeof modalTab) {
    modalTab = tab;
    modalOpen = true;
  }

  async function copyId() {
    try {
      await navigator.clipboard.writeText(userId);
      toast.success(m.mp_id_copied());
    } catch {
      /* presse-papiers refusé : rien d'utile à dire */
    }
  }

  // ── Sections ───────────────────────────────────────────
  // Contenu de messages : réservé au staff de modération, comme l'API.
  const canSearchMessages = $derived(!!dashboardStore.state.access?.canModerateContent);
  type Section = 'summary' | 'timeline' | 'messages' | 'relations' | 'profile';
  let section = $state<Section>('summary');
  const sectionGroups = $derived.by(() => {
    const tabs = [
      { id: 'summary', label: m.mcm_tab_summary() },
      { id: 'timeline', label: m.mp_timeline_title() },
      ...(canSearchMessages ? [{ id: 'messages', label: m.mp_messages() }] : []),
      { id: 'relations', label: m.fiche_tab_relations() },
      { id: 'profile', label: m.fiche_group_profile() },
    ];
    return groupTabs(tabs, tabs.map((tab) => ({ ...tab, tabs: [tab.id] })));
  });
  const sections = $derived(flatTabs(sectionGroups));
  const swipe = $derived({
    index: sections.findIndex((t) => t.id === section),
    count: sections.length,
    onselect: (i: number) => (section = sections[i]!.id as Section),
    label: (i: number) => sections[i]?.label ?? '',
  });
  $effect(() => {
    void userId;
    section = 'summary';
  });

  const avatarSrc = $derived(memberAvatarSrc(profile?.avatarUrl, displayName, userId));
  const handle = $derived([`@${profile?.username ?? userId}`, profile?.pronouns].filter(Boolean).join(' · '));

  const identityFacts: FicheFact[] = $derived.by(() => {
    const invite = caseData?.invite;
    const inviterId = invite?.inviterId;
    return [
      { label: m.mp_joined(), value: formatDate(profile?.guildJoinedAt) },
      { label: m.mp_account_created(), value: formatDate(profile?.accountCreatedAt) },
      { label: m.mp_last_seen(), value: relativeDays(profile?.lastSeenAt ?? profile?.lastMessageAt) },
      ...(invite?.inviterTag
        ? [{
            label: m.mp_invited_by(),
            value: invite.inviterTag,
            image: inviterId ? memberAvatarSrc(memberIdentities.get(inviterId)?.avatarUrl, invite.inviterTag, inviterId) : null,
            onclick: inviterId ? () => router.goto(`/members/${inviterId}`) : undefined,
          }]
        : []),
      ...(invite?.code ? [{ label: m.mcm_invite_code(), value: invite.code, onclick: () => inviteDetailsModal.show(invite.code!) }] : []),
    ];
  });

  // ── Formats ────────────────────────────────────────────
  const formatDate = (iso: string | null | undefined) =>
    iso ? new Date(iso).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  const formatTime = (iso: string) => new Date(iso).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  function relativeDays(iso: string | null | undefined): string {
    if (!iso) return '—';
    const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
    if (days <= 0) return m.mp_today();
    if (days === 1) return m.mp_yesterday();
    return m.mp_days_ago({ count: days });
  }

  function rankLabel(rank: number | null | undefined, total?: number): string {
    if (!rank) return '';
    return total ? m.mp_rank_of({ rank, total: fmtNumber(total) }) : m.mp_rank({ rank });
  }

  const trend = $derived(stats?.activity.dailyTrend ?? []);
  const hasTrend = $derived(trend.some((day) => day.messages > 0 || day.voiceMinutes > 0));
  const chartMetrics = $derived.by(() => {
    const messages = trend.map((day) => day.messages);
    const voice = trend.map((day) => day.voiceMinutes);
    const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
    return [
      { id: 'messages', label: m.mp_legend_messages(), value: fmtNumber(sum(messages)), color: SERIES[0]!, format: fmtNumber, values: messages },
      { id: 'voice', label: m.mp_legend_voice(), value: fmtMinutes(sum(voice)), color: SERIES[2]!, format: fmtMinutes, values: voice },
    ];
  });
  let chartMetric = $state('messages');
  const voiceHours = $derived(Math.round((stats?.activity.totalVoiceMinutes ?? 0) / 6) / 10);

  function historyIcon(field: string): string {
    switch (field) {
      case 'username': return 'user';
      case 'displayName': return 'badge-check';
      case 'avatar': return 'image';
      case 'bio': return 'align-left';
      case 'tag': return 'tag';
      case 'pronouns': return 'heart';
      default: return 'edit';
    }
  }

  // ── Dates à retenir ────────────────────────────────────
  const KEY_DATE_ICON: Record<MemberKeyDate['kind'], string> = {
    join_anniversary: 'calendar',
    birthday: 'gift',
    sanction_end: 'shield',
  };

  function keyDateLabel(date: MemberKeyDate): string {
    if (date.kind === 'join_anniversary') return date.years === 1 ? m.mp_key_join_one() : m.mp_key_join({ count: date.years });
    if (date.kind === 'birthday') return m.mp_key_birthday();
    return m.mp_key_sanction_end({ type: typeLabel(date.sanctionType) });
  }

  /** `on` est un jour du calendrier : lu en date locale, sans décalage de fuseau. */
  function keyDateWhen(date: MemberKeyDate): string {
    const [year, month, day] = date.on.split('-').map(Number);
    const value = date.kind === 'sanction_end'
      ? new Date(date.at).toLocaleString(dateLocale(), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
      : new Date(year!, month! - 1, day!).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric' });
    const relative = date.inDays === 0 ? m.mp_today() : date.inDays === 1 ? m.mp_key_tomorrow() : m.mp_key_in_days({ count: date.inDays });
    return `${value} · ${relative}`;
  }

  /** Niveau de risque : le bot le renvoie en français. */
  const RISK_LABELS: Record<string, () => string> = {
    faible: m.mp_risk_level_low,
    'modéré': m.mp_risk_level_moderate,
    'élevé': m.mp_risk_level_high,
    critique: m.mp_risk_level_critical,
  };
</script>

{#if caseLoading && !caseData}
  <div class="space-y-4">
    <Skeleton height="h-36" />
    <div class="grid gap-4 xl:grid-cols-[18rem_minmax(0,1fr)_18rem]">
      <Skeleton height="h-96" />
      <Skeleton height="h-96" />
      <Skeleton height="h-96" />
    </div>
  </div>
{:else if caseError || !caseData}
  <SectionCard>
    <EmptyState icon="user-x" title={m.mp_not_found()} description={caseError || m.mp_not_found_desc()} actionLabel={m.mp_back()} actionIcon="ArrowLeft" actionHref="/members" />
  </SectionCard>
{:else}
  <div class="mp">
    <aside class="mp__rail">
      <Button variant="ghost" size="sm" icon="arrow-left" href="/members">{m.mp_back()}</Button>

      {#snippet identityBadges()}
        <MemberTag {userId} />
        {#if profile?.isOnServer}
          <span class="mp-chip bg-success/10 text-on-success-container">{m.mp_on_server()}</span>
        {:else}
          <span class="mp-chip bg-surface-container text-on-surface-variant">{m.mp_left()}</span>
        {/if}
        {#if profile?.isBot}<span class="mp-chip bg-surface-container text-on-surface-variant">Bot</span>{/if}
        {#if profile?.staffGrade}<span class="mp-chip bg-primary/10 text-primary">{profile.staffGrade}</span>{/if}
      {/snippet}
      <FicheCard banner={profile?.bannerUrl} pictures={[{ src: avatarSrc, alt: displayName }]} title={displayName} subtitle={handle} badges={identityBadges} facts={identityFacts} />

      <div class="grid grid-cols-2 gap-2">
        {#if canModerateMembers}
          <Button size="sm" variant="primary" icon="shield" class="col-span-2 justify-center" onclick={() => openCase('resume')}>{m.mp_moderate()}</Button>
        {/if}
        <Button size="sm" icon="folder" onclick={() => openCase('resume')}>{m.mp_open_case()}</Button>
        <Button size="sm" icon="message-square" onclick={() => openCase('messages')}>{m.mp_messages()}</Button>
        <Button size="sm" icon="history" onclick={() => openCase('identite')}>{m.mcm_identity_history()}</Button>
        <Button size="sm" icon="copy" onclick={copyId}>{m.mp_copy_id()}</Button>
      </div>

      {#if stats}
        <SectionCard title={m.mp_risk_title()}>
          <div class="px-5 pb-5 pt-3 space-y-2">
            <div class="flex items-baseline justify-between">
              <span class="text-xl font-semibold text-on-surface tabular-nums">{stats.risk.riskLevel}/100</span>
              <span class="mp-chip {stats.risk.riskLevel >= 60 ? 'bg-error/10 text-error' : stats.risk.riskLevel >= 30 ? 'bg-warning/10 text-warning' : 'bg-success/10 text-success'}">{RISK_LABELS[stats.risk.riskLabel]?.() ?? stats.risk.riskLabel}</span>
            </div>
            <div class="mp-meter" aria-hidden="true"><span style="width: {stats.risk.riskLevel}%"></span></div>
            <p class="text-2xs text-on-surface-variant">
              {m.mp_risk_detail({ warns: stats.risk.warnCount, score: stats.risk.warnScore })}
              {#if stats.risk.daysSinceLastSanction !== null}· {m.mp_risk_last({ days: stats.risk.daysSinceLastSanction })}{/if}
            </p>
          </div>
        </SectionCard>
      {/if}

      {#if summary?.keyDates && summary.keyDates.length > 0}
        <SectionCard title={m.mp_key_dates()}>
          <ul class="px-5 pb-5 pt-3 space-y-3">
            {#each summary.keyDates as date (date.kind)}
              <li class="flex items-start gap-3">
                <span class="mt-0.5 text-on-surface-variant"><Papicon icon={KEY_DATE_ICON[date.kind]} size={16} /></span>
                <span class="min-w-0">
                  <span class="block text-sm font-medium text-on-surface">{keyDateLabel(date)}</span>
                  <span class="block text-2xs text-on-surface-variant">{keyDateWhen(date)}</span>
                </span>
              </li>
            {/each}
          </ul>
        </SectionCard>
      {/if}
    </aside>

    <div class="mp__main">
      <div class="mp__nav">
        <FicheNav groups={sectionGroups} active={section} onchange={(id) => (section = id as Section)} label={displayName} />
      </div>

  {#if summary && summary.signals.length > 0}
    <div role="group" class="flex flex-wrap gap-2" aria-label={m.mp_signals()}>
      {#each summary.signals as signal (signal.key + signal.label)}
        <span class="mp-chip {SIGNAL_CLASS[signal.tone]}">
          <Papicon icon={signal.tone === 'info' ? 'info' : 'alert-triangle'} size={12} />
          {signalLabel(signal)}
        </span>
      {/each}
    </div>
  {/if}

      <div class="mp__pager">
        <FichePager {swipe} ids={sections.map((t) => t.id)} active={section}>
          {#snippet children(tab: string)}
        {#if tab === 'summary'}
  {#if profile?.moderatorNote}
    {#snippet editNoteAction()}<Button size="sm" variant="ghost" onclick={() => openCase('notes')}>{m.mp_edit_note()}</Button>{/snippet}
    <!-- Passé seulement avec le droit de modération : un snippet vide laisserait un bloc d'actions vide. -->
    <Callout variant="info" title={m.mp_note()} icon="edit" actions={canModerateMembers ? editNoteAction : undefined}>
      <span class="whitespace-pre-line">{profile.moderatorNote}</span>
    </Callout>
  {/if}

        {#if summaryLoading && !summary}
          <div class="mp-kpis">{#each Array(6) as _}<Skeleton height="h-24" />{/each}</div>
        {:else}
          <section class="mp-kpis" aria-label={m.mp_brief()}>
            <KpiTile label={m.mp_messages_90()} value={fmtNumber(stats?.activity.totalMessages ?? profile?.messageCount ?? 0)} hint={rankLabel(stats?.ranking.messages.rank, stats?.ranking.totalRankedMembers)} />
            <KpiTile label={m.mp_voice_90()} value={`${voiceHours.toLocaleString(dateLocale())} h`} hint={rankLabel(stats?.ranking.voice.rank)} />
            <KpiTile label={m.mp_active_days()} value={String(stats?.activity.activeDays ?? 0)} hint={m.mp_streak({ current: stats?.activity.currentStreak ?? 0, best: stats?.activity.longestStreak ?? 0 })} />
            {#if summary?.level}
              <KpiTile label={m.mp_level()} value={String(summary.level.level)} hint={`${fmtNumber(summary.level.xp)} XP · ${rankLabel(summary.level.rank)}`} />
            {/if}
            <KpiTile label={m.mp_reputation()} value={String(summary?.reputation.received ?? 0)} hint={m.mp_rep_given({ count: summary?.reputation.given ?? 0 })} />
            {#if summary?.economy}
              <KpiTile label={m.mp_balance()} value={fmtNumber(summary.economy.balance)} hint={rankLabel(summary.economy.rank)} />
            {/if}
            <KpiTile label={m.mp_invites()} value={String(summary?.invites.total ?? 0)} hint={m.mp_invites_stayed({ count: summary?.invites.stillHere ?? 0 })} />
            <KpiTile label={m.mp_tickets()} value={String(summary?.support.tickets ?? 0)} hint={summary?.support.averageRating !== null && summary?.support.averageRating !== undefined ? m.mp_tickets_rating({ rating: summary.support.averageRating }) : summary?.support.openTickets ? m.mp_tickets_open({ count: summary.support.openTickets }) : ''} />
            <KpiTile label={m.mp_contributions()} value={String((summary?.community.suggestions ?? 0) + (summary?.community.forms ?? 0))} hint={m.mp_giveaways_won({ count: summary?.community.giveawayWins ?? 0 })} />
          </section>
        {/if}

          <SectionCard title={m.mp_activity_title()} description={stats ? m.mp_activity_desc({ days: stats.period }) : ''}>
            {#if summaryLoading && !stats}
              <Skeleton height="h-24" />
            {:else if !hasTrend}
              <p class="text-body-sm text-on-surface-variant">{m.mp_activity_empty()}</p>
            {:else}
              <FicheChart metrics={chartMetrics} dates={trend.map((day) => day.dateKey)} bind:active={chartMetric} />
            {/if}
          </SectionCard>

          {#if climate}
            <MemberClimateCard {climate} />
          {/if}
        {:else if tab === 'timeline'}
      <SectionCard title={m.mp_timeline_title()} description={m.mp_timeline_desc()} flush>
        <div class="px-5 py-3 border-b border-outline-variant">
          <FilterPills label={m.mp_timeline_title()} options={categoryOptions} value={category} onchange={(value) => (category = value)} />
        </div>
        {#if timelineLoading && items.length === 0}
          <div class="p-5 space-y-2">{#each Array(5) as _}<Skeleton height="h-12" />{/each}</div>
        {:else if items.length === 0}
          <EmptyState icon="history" title={m.mp_timeline_empty()} description={m.mp_timeline_empty_desc()} reason="nothing-matches" />
        {:else}
          <div class="px-5 py-4 space-y-5">
            {#each groups as group (group.key)}
              <div>
                <h4 class="text-2xs font-medium text-on-surface-variant mb-2 first-letter:uppercase">{group.label}</h4>
                <ol class="mp-timeline">
                  {#each group.items as item (item.id)}
                    <li class="mp-event">
                      <span class="mp-event__dot {TONE_DOT[item.tone]}" aria-hidden="true"></span>
                      <div class="min-w-0 flex-1">
                        <div class="flex flex-wrap items-baseline justify-between gap-x-3">
                          <span class="flex items-center gap-1.5 text-body-sm text-on-surface">
                            <Papicon icon={CATEGORY_ICON[item.category]} size={13} class="text-on-surface-variant" />
                            {#if item.link}<a class="hover:underline" href={item.link}>{item.title}</a>{:else}{item.title}{/if}
                          </span>
                          <time class="text-2xs text-on-surface-variant tabular-nums" datetime={item.at}>{formatTime(item.at)}</time>
                        </div>
                        {#if item.description}<p class="text-body-sm text-on-surface-variant mt-0.5 wrap-break-word">{item.description}</p>{/if}
                        {#if item.actor?.name}
                          <p class="text-2xs text-on-surface-variant mt-0.5">
                            {m.mp_by()} {#if item.actor.id}<a class="text-primary hover:underline" href={`/members/${item.actor.id}`}>{item.actor.name}</a>{:else}{item.actor.name}{/if}
                          </p>
                        {/if}
                      </div>
                    </li>
                  {/each}
                </ol>
              </div>
            {/each}
          </div>
          {#if nextBefore}
            <div class="p-3 flex justify-center border-t border-outline-variant">
              <Button size="sm" variant="ghost" loading={timelineLoading} onclick={() => loadTimeline(false)}>{m.mp_load_more()}</Button>
            </div>
          {/if}
        {/if}
      </SectionCard>
        {:else if tab === 'messages'}
          {#key userId}
            <MemberMessageSearch {userId} />
          {/key}
        {:else if tab === 'relations'}
          {#if stats}
            <div class="grid items-start gap-4 md:grid-cols-2">
        <SectionCard title={m.mp_where()}>
          <div class="px-5 pb-5 pt-3">
            <BarList items={stats.social.topChannels.slice(0, 6).map((c) => ({ id: c.channelId, label: `#${c.channelName}`, value: c.count }))} empty={m.mp_where_empty()} onselect={(item) => channelDetailsModal.show(item.id, item.label.replace(/^#/, ''))} />
          </div>
        </SectionCard>
        <SectionCard title={m.mp_with_whom()}>
          <ul class="px-5 pb-5 pt-3 space-y-2">
            {#each stats.social.topInterlocutors.slice(0, 6) as peer (peer.userId)}
              <li class="flex items-center gap-2.5 rounded-lg -mx-1.5 px-1.5 py-1 hover:bg-surface-container-low">
                <UserDisplay
                  userId={peer.userId}
                  name={peer.userTag}
                  avatarUrl={peer.avatarUrl}
                  size="xs"
                  class="min-w-0 flex-1"
                  onClick={(id) => router.goto(`/members/${id}`)}
                />
                <span class="text-2xs text-on-surface-variant tabular-nums">{peer.total}</span>
              </li>
            {:else}
              <li class="text-body-sm text-on-surface-variant">{m.mp_with_whom_empty()}</li>
            {/each}
          </ul>
        </SectionCard>
            </div>
          {:else}
            <Skeleton height="h-48" />
          {/if}
      {#if caseData.linkedAccounts.length > 0}
        <SectionCard title={m.mp_linked()}>
          <ul class="px-5 pb-5 pt-3 space-y-2">
            {#each caseData.linkedAccounts as account (account.userId)}
              <li>
                <a class="flex items-center gap-2.5 rounded-lg -mx-1.5 px-1.5 py-1 hover:bg-surface-container-low" href={`/members/${account.userId}`}>
                  <UserDisplay userId={account.userId} name={account.userTag} avatarUrl={account.avatarUrl} size="xs" class="min-w-0 flex-1" />
                  <span class="text-2xs text-on-surface-variant">{account.status === 'VALIDATED' ? m.mp_linked_validated() : m.mp_linked_pending()}</span>
                </a>
              </li>
            {/each}
          </ul>
        </SectionCard>
      {/if}
        {:else}
          <div class="grid items-start gap-4 md:grid-cols-2">
      {#if caseData.roles.length > 0}
        <SectionCard title={m.mp_roles({ count: caseData.roles.length })}>
          <div class="px-5 pb-5 pt-3 flex flex-wrap gap-1.5">
            {#each caseData.roles.slice(0, 30) as role (role.id)}
              <span class="mp-role"><span class="w-2 h-2 rounded-full" style="background: {role.color && role.color !== '#000000' ? role.color : 'var(--outline-variant)'}"></span>{role.name}</span>
            {/each}
          </div>
        </SectionCard>
      {/if}
      {#if caseData.history && caseData.history.length > 0}
        <SectionCard title={m.mcm_identity_history()} description={m.mcm_identity_history_desc()}>
          <div class="px-5 pb-4 pt-3 space-y-2.5">
            {#each caseData.history.slice(0, 4) as item (item.id)}
              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="flex items-center gap-1.5 min-w-0 text-on-surface truncate">
                  <Papicon icon={historyIcon(item.field)} size={12} class="text-on-surface-variant shrink-0" />
                  {#if item.field === 'avatar'}
                    <span class="truncate">{m.mcm_history_avatar()}</span>
                  {:else if item.field === 'username'}
                    <span class="truncate">@{item.newValue ?? item.oldValue ?? '—'}</span>
                  {:else}
                    <span class="truncate">{item.newValue ?? item.oldValue ?? '—'}</span>
                  {/if}
                </span>
                <span class="text-2xs text-on-surface-variant shrink-0">{relativeDays(item.recordedAt)}</span>
              </div>
            {/each}
            <div class="pt-2 border-t border-outline-variant">
              <Button size="sm" variant="ghost" class="w-full justify-center" onclick={() => openCase('identite')}>{m.mcm_see_more()}</Button>
            </div>
          </div>
        </SectionCard>
      {/if}
          </div>
        {/if}
          {/snippet}
        </FichePager>
      </div>
    </div>
  </div>
{/if}

<MemberCaseModal
  open={modalOpen}
  {userId}
  userName={displayName}
  {caseData}
  loading={caseLoading}
  error={caseError}
  initialTab={modalTab}
  showProfileLink={false}
  onClose={() => {
    modalOpen = false;
    // Une action ou une note a pu changer le dossier : la fiche se relit.
    void loadCase(userId);
    void loadSummary(userId);
    void loadTimeline(true);
  }}
  onSelectUser={(id: string) => {
    modalOpen = false;
    router.goto(`/members/${id}`);
  }}
/>

<style>
  .mp {
    display: grid;
    gap: 1rem;
    align-items: start;
  }
  .mp__rail,
  .mp__main {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: 1rem;
  }
  @media (min-width: 1024px) {
    .mp {
      grid-template-columns: 19rem minmax(0, 1fr);
    }
    .mp__rail {
      position: sticky;
      top: calc(var(--app-navbar-height) + 1rem);
      max-height: calc(100dvh - var(--app-navbar-height) - 2rem);
      overflow-y: auto;
      scrollbar-width: none;
    }
    .mp__rail > :global(*) {
      flex: none;
    }
  }
  .mp__pager {
    overflow-x: clip;
  }
  .mp__nav {
    max-width: 36rem;
  }
  .mp-kpis {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(10.5rem, 1fr));
    gap: 0.75rem;
  }

  .mp-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.15rem 0.55rem;
    border-radius: 999px;
    font-size: 0.6875rem;
    font-weight: 500;
  }

  .mp-role {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.15rem 0.5rem;
    border: 1px solid var(--outline-variant);
    border-radius: 999px;
    font-size: 0.75rem;
    color: var(--on-surface);
  }

  .mp-timeline {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
    padding-left: 1.1rem;
  }
  .mp-timeline::before {
    content: '';
    position: absolute;
    left: 0.25rem;
    top: 0.4rem;
    bottom: 0.4rem;
    width: 1px;
    background: var(--outline-variant);
  }
  .mp-event {
    position: relative;
    display: flex;
    gap: 0.75rem;
  }
  .mp-event__dot {
    position: absolute;
    left: -1.1rem;
    top: 0.35rem;
    width: 0.55rem;
    height: 0.55rem;
    border-radius: 999px;
    box-shadow: 0 0 0 3px var(--surface-container-lowest);
  }

  .mp-meter {
    height: 6px;
    border-radius: 999px;
    background: var(--surface-container-low);
    overflow: hidden;
  }
  .mp-meter span {
    display: block;
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--success), var(--warning), var(--error));
  }
</style>
