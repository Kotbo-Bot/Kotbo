<!--
  Journal de l'AutoMod natif de Discord : règles Kotbo comme règles propres au
  serveur. Réutilisé dans Sanctions, Détections et Journaux ; `compact` ne
  garde que le résumé (utile dans une carte d'analytics).
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { splitAutomodMatch } from '../../automodMessageView';
  import { formatRelative } from '../staff/format';
  import { channelDetailsModal } from '../../stores/channelDetailsModal.svelte';
  import { memberCaseModal } from '../../stores/memberCaseModal.svelte';
  import { memberAvatarSrc } from '../../discordMedia';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import Skeleton from '../Skeleton.svelte';
  import BarList from '../analytics/BarList.svelte';
  import { fmtNumber } from '../analytics/analyticsFormat';
  import { EmptyState, FilterPills, SectionCard, type FilterOption } from '../ui';
  import { dateLocale, m } from '../../i18n';
  import { fetchDiscordAutomodEvents, type DiscordAutomodReport } from '../../api';

  let { compact = false, userId = undefined }: { compact?: boolean; userId?: string } = $props();

  let days = $state('7');
  let report = $state<DiscordAutomodReport | null>(null);
  let loading = $state(true);
  let failed = $state(false);

  const periodOptions = $derived<FilterOption[]>([
    { value: '7', label: m.dam_period_7() },
    { value: '30', label: m.dam_period_30() },
    { value: '90', label: m.dam_period_90() },
  ]);

  const kinds = {
    BLOCK: { tag: m.dam_tag_blocked, verb: m.dam_alert_blocked, tone: 'bg-error/15 text-on-error-container' },
    ALERT: { tag: m.dam_tag_flagged, verb: m.dam_alert_flagged, tone: 'bg-warning/15 text-on-warning-container' },
    TIMEOUT: { tag: m.dam_tag_timeout, verb: m.dam_alert_timeout, tone: 'bg-primary/15 text-primary' },
  };

  const channelName = (id: string | null) =>
    (dashboardStore.state.discordChannels ?? []).find((c: { id: string }) => c.id === id)?.name as string | undefined;

  async function load() {
    loading = true;
    failed = false;
    try {
      report = await fetchDiscordAutomodEvents({ days: Number(days), userId, limit: compact ? 1 : 100 });
      failed = report === null;
    } catch {
      failed = true;
    } finally {
      loading = false;
    }
  }

  onMount(load);
</script>

<div class="space-y-6">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <p class="text-body-sm text-on-surface-variant">{m.dam_desc()}</p>
    <FilterPills label={m.dam_period()} options={periodOptions} value={days} onchange={(value) => { days = value; load(); }} />
  </div>

  {#if loading && !report}
    <Skeleton class="h-48 w-full" />
  {:else if failed || !report}
    <p class="text-body-sm text-error" role="alert">{m.dam_error()}</p>
  {:else if report.total === 0}
    <EmptyState icon="check-circle" title={m.dam_empty_title()} description={m.dam_empty_desc()} reason="all-clear" />
  {:else}
    <div class="grid gap-6 lg:grid-cols-2">
      <SectionCard title={m.dam_by_rule({ total: fmtNumber(report.total) })}>
        <div class="p-4">
          <BarList items={report.byRule.map((r) => ({ id: r.ruleId, label: r.ruleName, value: r.count, sub: r.managed ? m.dam_kotbo() : m.dam_server() }))} empty="" />
        </div>
      </SectionCard>
      <SectionCard title={m.dam_top_users()}>
        <div class="p-4">
          <BarList items={report.topUsers.map((u) => ({ id: u.userId, label: u.name, value: u.count }))} empty="" />
        </div>
      </SectionCard>
    </div>

    {#if !compact}
      <SectionCard title={m.dam_events()} flush>
        <div class="grid gap-x-4 gap-y-5 p-4 grid-cols-[repeat(auto-fill,minmax(min(100%,28rem),1fr))]">
          {#each report.events as event (event.id)}
            {@const kind = kinds[event.action]}
            {@const channel = channelName(event.channelId)}
            {@const matched = event.matchedContent ?? event.keyword ?? undefined}
            <article class="flex min-w-0 flex-col gap-2">
              <div class="flex flex-wrap items-center gap-2 text-sm">
                <span class="rounded-full px-2.5 py-0.5 text-2xs font-bold {kind.tone}">{kind.tag()}</span>
                <span class="text-on-surface-variant">
                  <strong class="text-on-surface">AutoMod</strong>
                  {kind.verb({ channel: channel ? `#${channel}` : m.dam_unknown_channel() })}
                </span>
                <time class="ml-auto text-xs text-on-surface-variant" datetime={event.createdAt} title={new Date(event.createdAt).toLocaleString(dateLocale())}>{formatRelative(event.createdAt)}</time>
              </div>
              <div class="flex flex-1 flex-col rounded-2xl border border-outline-variant bg-surface-container-low">
                <div class="flex gap-3 px-4 py-3">
                  <img src={memberAvatarSrc(event.user.avatar, event.user.name, event.user.userId)} alt="" class="h-9 w-9 shrink-0 rounded-full object-cover" />
                  <div class="min-w-0">
                    <p class="text-sm font-semibold text-on-surface">{event.user.name}</p>
                    <p class="text-sm text-on-surface whitespace-pre-wrap break-words">{#each splitAutomodMatch(event.content ?? matched ?? '', matched) as part, index (index)}{#if part.matched}<mark class="rounded bg-warning/30 px-0.5 text-inherit">{part.text}</mark>{:else}{part.text}{/if}{/each}</p>
                    <div class="mt-2 flex flex-wrap gap-1.5 text-xs text-on-surface-variant">
                      {#if event.keyword}<span class="rounded-lg bg-surface-container-highest px-2 py-1">{m.dam_keyword({ keyword: event.keyword })}</span>{/if}
                      <span class="rounded-lg bg-surface-container-highest px-2 py-1">{m.dam_rule({ rule: event.ruleName })}</span>
                      {#if event.action === 'TIMEOUT'}<span class="rounded-lg bg-surface-container-highest px-2 py-1 text-warning">{m.dam_action_timeout()}</span>{/if}
                    </div>
                  </div>
                </div>
                {#if memberCaseModal.canOpen || event.channelId}
                  <div class="mt-auto flex flex-wrap gap-4 border-t border-outline-variant px-4 py-2.5 text-sm font-semibold text-primary">
                    {#if memberCaseModal.canOpen}<button type="button" class="hover:underline" onclick={() => void memberCaseModal.show(event.user.userId, event.user.name)}>{m.dam_member_case()}</button>{/if}
                    {#if event.channelId}<button type="button" class="hover:underline" onclick={() => channelDetailsModal.show(event.channelId!, channel)}>{m.dam_nearby()}</button>{/if}
                  </div>
                {/if}
              </div>
            </article>
          {/each}
        </div>
      </SectionCard>
    {/if}
  {/if}
</div>
