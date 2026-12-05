<!--
  Vue détaillée d'une catégorie, présentée comme la fiche membre : tuiles qui
  pilotent la courbe (période précédente en pointillé), son poids dans le
  serveur, ses salons comparés et les membres qui la font vivre.
-->
<script lang="ts">
  import FicheShell from '../fiche/FicheShell.svelte';
  import FicheNav from '../fiche/FicheNav.svelte';
  import FicheCard, { type FicheFact, type FichePicture } from '../fiche/FicheCard.svelte';
  import { flatTabs, groupTabs } from '../../fiche/groups';
  import { memberAvatarSrc } from '../../discordMedia';
  import { Button, Callout, SectionCard } from '../ui';
  import BarList, { type BarListItem } from './BarList.svelte';
  import type { MetricTab } from './MetricTabs.svelte';
  import FicheChart from '../fiche/FicheChart.svelte';
  import TimeSeriesChart from './TimeSeriesChart.svelte';
  import { fetchCategoryDetail, type CategoryDetail } from '../../api';
  import { channelDetailsModal } from '../../stores/channelDetailsModal.svelte';
  import { m } from '../../i18n';
  import { errorMessage } from '@kotbo/shared';
  import { analyticsFilters as filters, relativeDelta } from './analyticsFilters.svelte';
  import { daysSince, fmtMinutes, fmtNumber, fmtPct, shortDate, SERIES } from './analyticsFormat';

  const {
    categoryId,
    categoryName,
    onClose,
    onOpenMember,
  }: {
    categoryId: string;
    categoryName: string;
    onClose: () => void;
    onOpenMember?: (userId: string, name: string) => void;
  } = $props();

  type Tab = 'resume' | 'salons' | 'membres';

  let open = $state(true);
  let detail = $state<CategoryDetail | null>(null);
  let loading = $state(true);
  let error = $state('');
  let activeTab = $state<Tab>('resume');
  let activeMetric = $state('messages');

  $effect(() => {
    const query = filters.query;
    loading = true;
    error = '';
    fetchCategoryDetail(categoryId, query)
      .then((res) => (detail = res))
      .catch((e) => (error = errorMessage(e) || m.an_error_generic()))
      .finally(() => (loading = false));
  });

  function close() {
    open = false;
    onClose();
  }

  // Les fiches salon et membre sont montées avant cette modale : elle passerait
  // par-dessus. On la referme avant de les ouvrir.
  function openChannel(id: string, name: string) {
    close();
    channelDetailsModal.show(id, name);
  }

  function openMember(id: string, name: string) {
    close();
    onOpenMember?.(id, name);
  }

  const groups = $derived(
    groupTabs(
      [
        { id: 'resume', label: m.chd_tab_summary() },
        { id: 'salons', label: m.anx_category_channels_title() },
        { id: 'membres', label: m.anx_category_members_title() },
      ],
      [
        { id: 'resume', label: m.chd_tab_summary(), tabs: ['resume'] },
        { id: 'salons', label: m.anx_category_channels_title(), tabs: ['salons'] },
        { id: 'membres', label: m.anx_category_members_title(), tabs: ['membres'] },
      ],
    ),
  );
  const sections = $derived(flatTabs(groups));
  const swipe = $derived({
    index: sections.findIndex((t) => t.id === activeTab),
    count: sections.length,
    onselect: (i: number) => (activeTab = sections[i]!.id as Tab),
    label: (i: number) => sections[i]?.label ?? '',
  });

  const labels = $derived((detail?.series.current ?? []).map((d) => shortDate(d.dateKey)));

  const metrics: MetricTab[] = $derived.by(() => {
    if (!detail) return [];
    const k = detail.kpis;
    const cur = detail.series.current;
    return [
      { id: 'messages', label: m.anx_kpi_messages(), value: fmtNumber(k.messages.value), delta: relativeDelta(k.messages.value, k.messages.previous), spark: cur.map((d) => d.messages), color: SERIES[0] },
      { id: 'voice', label: m.anx_kpi_voice(), value: fmtMinutes(k.voiceMinutes.value), delta: relativeDelta(k.voiceMinutes.value, k.voiceMinutes.previous), spark: cur.map((d) => d.voiceMinutes), color: SERIES[1] },
      { id: 'members', label: m.anx_kpi_active_members(), value: fmtNumber(k.activeMembers), hint: m.anx_category_active_hint(), spark: detail.daily.map((d) => d.textOnly + d.voiceOnly + d.both), color: SERIES[2] },
    ];
  });

  const chartMetrics = $derived.by(() => {
    if (!detail) return [];
    const { current, previous } = detail.series;
    const values: Record<string, number[]> = {
      messages: current.map((d) => d.messages),
      voice: current.map((d) => d.voiceMinutes),
      members: detail.daily.map((d) => d.textOnly + d.voiceOnly + d.both),
    };
    const before: Record<string, number[]> = { messages: previous.map((d) => d.messages), voice: previous.map((d) => d.voiceMinutes), members: [] };
    return metrics.map((metric) => ({
      ...metric,
      color: metric.color!,
      format: metric.id === 'voice' ? fmtMinutes : fmtNumber,
      aggregate: metric.id === 'members' ? ('avg' as const) : ('sum' as const),
      values: values[metric.id]!,
      previousValues: before[metric.id]!,
    }));
  });

  const chart = $derived.by(() => {
    if (!detail) return null;
    const { current, previous } = detail.series;
    if (activeMetric === 'members') {
      // Membres actifs : qui parle, qui est en vocal, qui fait les deux.
      return {
        mode: 'stacked' as const,
        stacks: [
          { label: m.anx_category_text_only(), values: detail.daily.map((d) => d.textOnly), color: SERIES[0]! },
          { label: m.anx_category_voice_only(), values: detail.daily.map((d) => d.voiceOnly), color: SERIES[1]! },
          { label: m.anx_category_both(), values: detail.daily.map((d) => d.both), color: SERIES[2]! },
        ],
        format: fmtNumber,
      };
    }
    const key = activeMetric === 'voice' ? 'voiceMinutes' : 'messages';
    return {
      mode: 'line' as const,
      main: { label: activeMetric === 'voice' ? m.anx_kpi_voice() : m.anx_kpi_messages(), color: activeMetric === 'voice' ? SERIES[1]! : SERIES[0]!, values: current.map((d) => d[key]) },
      previous: { label: m.anx_trend_previous(), values: previous.map((d) => d[key]) },
      format: activeMetric === 'voice' ? fmtMinutes : fmtNumber,
    };
  });

  function quiet(lastActiveDate: string | null): string | undefined {
    const days = daysSince(lastActiveDate);
    if (days === null) return m.anx_channel_never_active();
    return days >= 7 ? m.anx_channel_quiet({ days: String(days) }) : undefined;
  }

  const textChannels: BarListItem[] = $derived(
    (detail?.channels ?? []).filter((c) => c.kind !== 'voice').map((c) => ({
      id: c.id, label: `#${c.name}`, value: c.messages, sub: quiet(c.lastActiveDate),
    })),
  );

  const voiceChannels: BarListItem[] = $derived(
    (detail?.channels ?? []).filter((c) => c.kind === 'voice').map((c) => ({
      id: c.id, label: c.name, value: c.voiceMinutes, display: fmtMinutes(c.voiceMinutes),
    })),
  );

  type MemberItem = BarListItem & { avatarUrl: string | null };
  const memberItems: MemberItem[] = $derived(
    (detail?.topMembers ?? []).map((mb) => ({
      id: mb.userId,
      label: mb.name ?? mb.userId,
      value: mb.messages,
      display: m.anx_category_member_messages({ count: fmtNumber(mb.messages) }),
      sub: mb.voiceMinutes > 0 ? m.anx_category_member_voice({ time: fmtMinutes(mb.voiceMinutes) }) : undefined,
      avatarUrl: mb.avatarUrl,
    })),
  );

  const pictures: FichePicture[] = $derived(
    (detail?.topMembers ?? []).slice(0, 4).map((mb) => ({
      src: memberAvatarSrc(mb.avatarUrl, mb.name, mb.userId),
      alt: mb.name ?? mb.userId,
      onclick: onOpenMember ? () => openMember(mb.userId, mb.name ?? mb.userId) : undefined,
    })),
  );

  const facts: FicheFact[] = $derived.by(() => {
    if (!detail) return [];
    const top = textChannels[0];
    return [
      { label: m.anx_category_share(), value: fmtPct(detail.kpis.messageShare.value) },
      { label: m.fiche_voice_share(), value: fmtPct(detail.kpis.voiceShare) },
      { label: m.anx_category_channels_title(), value: fmtNumber(detail.channels.length), onclick: () => (activeTab = 'salons') },
      ...(top ? [{ label: m.fiche_top_channel(), value: top.label, onclick: () => openChannel(top.id, top.label.replace(/^#/, '')) }] : []),
    ];
  });
</script>

{#snippet members(items: MemberItem[])}
  <BarList {items} empty={m.anx_category_no_members()} onselect={onOpenMember ? (item) => openMember(item.id, item.label) : undefined}>
    {#snippet leading(item)}
      <img src={memberAvatarSrc(item.avatarUrl, item.label, item.id)} alt="" width="28" height="28" class="h-7 w-7 shrink-0 rounded-full object-cover" loading="lazy" />
    {/snippet}
  </BarList>
{/snippet}

<FicheShell
  {open}
  onClose={close}
  title={detail?.name ?? categoryName}
  subtitle={m.anx_category_subtitle()}
  sectionKey={activeTab}
  pages={sections.map((t) => t.id)}
  {swipe}
>
  {#snippet avatar()}
    {#if pictures[0]}<img src={pictures[0].src} alt="" class="h-11 w-11 shrink-0 rounded-full" />{/if}
  {/snippet}
  {#snippet rail()}
    <FicheCard title={detail?.name ?? categoryName} subtitle={m.anx_category_subtitle()} {pictures} {facts} />
  {/snippet}
  {#snippet nav()}
    {#if detail}<FicheNav {groups} active={activeTab} onchange={(id) => (activeTab = id as Tab)} label={m.anx_category_subtitle()} />{/if}
  {/snippet}

  {#snippet children(tab: string)}
  {#if loading && !detail}
    <div class="space-y-4" aria-busy="true">
      <div class="section-card h-28 animate-pulse"></div>
      <div class="section-card h-64 animate-pulse"></div>
    </div>
  {:else if error}
    <Callout variant="danger" title={m.an_error_generic()}>{error}</Callout>
  {:else if detail}
    <div class="space-y-4" class:opacity-60={loading}>
      {#if detail.range.days > detail.voiceHistoryDays}
        <Callout variant="info">{m.anx_category_voice_history({ days: String(detail.voiceHistoryDays) })}</Callout>
      {/if}

      {#if tab === 'resume'}
        <div class="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <div class="min-w-0 space-y-4">
            <SectionCard title={m.anx_category_daily_title()} description={m.anx_category_daily_desc()}>
              <div class="space-y-3">
                <FicheChart metrics={chartMetrics} dates={detail.series.current.map((d) => d.dateKey)} bind:active={activeMetric} />
                {#if activeMetric === 'members' && chart}
                  <!-- Qui parle, qui est en vocal, qui fait les deux. -->
                  <TimeSeriesChart {labels} mode="stacked" stacks={chart.stacks ?? []} format={chart.format} height={220} />
                {/if}
              </div>
            </SectionCard>

            <SectionCard title={m.anx_category_members_title()}>
              {#snippet actions()}
                <Button size="sm" variant="ghost" iconRight="arrow-right" onclick={() => (activeTab = 'membres')}>{m.anx_category_members_title()}</Button>
              {/snippet}
              {@render members(memberItems.slice(0, 5))}
            </SectionCard>
          </div>

          <div class="space-y-4">
            <SectionCard title={m.anx_category_channels_title()}>
              {#snippet actions()}
                <Button size="sm" variant="ghost" iconRight="arrow-right" onclick={() => (activeTab = 'salons')}>{fmtNumber(detail.channels.length)}</Button>
              {/snippet}
              <BarList items={textChannels.slice(0, 5)} empty={m.anx_category_no_text()} onselect={(item) => openChannel(item.id, item.label)} />
            </SectionCard>
          </div>
        </div>

      {:else if tab === 'salons'}
        <div class="grid gap-4 md:grid-cols-2">
          <SectionCard title={m.anx_category_channels_title()}>
            <BarList items={textChannels} empty={m.anx_category_no_text()} onselect={(item) => openChannel(item.id, item.label)} />
          </SectionCard>
          {#if voiceChannels.length > 0}
            <SectionCard title={m.anx_category_voice_channels()}>
              <BarList items={voiceChannels} color={SERIES[1]} onselect={(item) => openChannel(item.id, item.label)} />
            </SectionCard>
          {/if}
        </div>

      {:else if tab === 'membres'}
        <SectionCard title={m.anx_category_members_title()}>
          {@render members(memberItems)}
        </SectionCard>
      {/if}
    </div>
  {/if}
  {/snippet}
</FicheShell>
