<script lang="ts">
  import AiAssist from '../lib/components/AiAssist.svelte';
  import ChannelSelect from '../lib/components/ChannelSelect.svelte';
  import { onMount, onDestroy } from "svelte";
  import { router } from "tinro";
  import { pageTabItems } from "../lib/config/pageTabs";
  import { activePageTab, openPageTab } from "../lib/tabRouting";
  import { dashboardStore } from "../lib/stores/dashboard.svelte";
  import { toast } from "../lib/stores/toast.svelte";
  import {
    searchMessages,
    formatMessageSearchTotal,
    fetchMessageLogChannels,
    fetchMessageLogStats,
    updateMessageLogConfig,
    deleteMessageLog,
    fetchDiscordChannels,
    type MessageLogEntry,
  } from "../lib/api";
  import ModulePage from "../lib/components/ModulePage.svelte";
  import RefreshButton from "../lib/components/RefreshButton.svelte";
  import Papicon from "../lib/components/Papicon.svelte";
  import { Message } from "@arcscord/discord-ui-svelte";
  import DiscordScope from "../lib/components/discord/DiscordScope.svelte";
  import { toLoggedMessageView } from "../lib/loggedMessageView";
  import { memberIdentities } from "../lib/stores/memberIdentities.svelte";
  import { memberCaseModal } from "../lib/stores/memberCaseModal.svelte";
  import {
    Button,
    Callout,
    EmptyState,
    SettingsGroup,
    SettingsRow,
    Tabs,
    ToggleSwitch,
  } from "../lib/components/ui";
  import MultiSelect from "../lib/components/MultiSelect.svelte";
  import { m, dateLocale } from "../lib/i18n";

  const PAGE_SIZE = 50;

  let messages = $state<MessageLogEntry[]>([]);
  let total = $state(0);
  let totalCapped = $state(false);
  let hasMore = $state(false);
  let offset = $state(0);
  let loading = $state(false);
  let loadingMore = $state(false);
  let hasSearched = $state(false);

  // Filters
  let query = $state("");
  let channelId = $state("");
  let authorId = $state("");
  let botFilter = $state<"all" | "true" | "false">("all");
  let onlyAttachments = $state(false);
  let includeDeleted = $state(false);
  let order = $state<"desc" | "asc">("desc");
  let showFilters = $state(false);

  // Config / stats
  let channels = $state<
    { channelId: string; channelName: string; count: number }[]
  >([]);
  let stats = $state<{
    total: number;
    enabled: boolean;
    retentionDays: number;
    ignoredChannels: string[];
    cacheEnabled?: boolean;
    status: {
      status: "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED" | "FAILED";
      error: string | null;
      scrapedChannelsCount: number;
      totalChannelsCount: number;
      scrapedMessagesCount: number;
      currentChannelName: string;
      startedAt: string;
      completedAt?: string;
    } | null;
  } | null>(null);
  let savingConfig = $state(false);
  let retentionInput = $state(90);
  let guildChannels = $state<{ id: string; name: string }[]>([]);
  let ignoredDraft = $state<string[]>([]);
  let pendingDeleteId = $state<string | null>(null);

  const isAdmin = $derived(
    dashboardStore.state.access?.canManageSettings === true,
  );
  const tabItems = $derived(pageTabItems("/message-search", (id) => id !== "settings" || isAdmin));
  const tab = $derived(activePageTab("/message-search", tabItems, $router.path));

  const activeFilters = $derived(
    [
      channelId,
      authorId.trim(),
      botFilter !== "all",
      onlyAttachments,
      includeDeleted,
      order !== "desc",
    ].filter(Boolean).length,
  );

  const ignoredDirty = $derived(
    ignoredDraft.join(",") !== (stats?.ignoredChannels ?? []).join(","),
  );

  // Logging only captures messages sent AFTER activation, so early on there is
  // little/no data. Surface this so users don't mistake it for a bug.
  const enabledButEmpty = $derived(
    stats?.enabled === true && stats.total === 0,
  );
  const enabledLowData = $derived(
    stats?.enabled === true && stats.total > 0 && stats.total < 50,
  );

  // Polling logic for retroactive backfill/indexing status
  let pollInterval: ReturnType<typeof setTimeout> | null = null;

  $effect(() => {
    if (stats?.status?.status === "IN_PROGRESS") {
      if (!pollInterval) {
        pollInterval = setInterval(async () => {
          const st = await fetchMessageLogStats();
          if (st) {
            stats = st;
            if (st.status?.status !== "IN_PROGRESS") {
              if (pollInterval) {
                clearInterval(pollInterval);
                pollInterval = null;
              }
              await refreshMeta();
              await search(true);
            }
          }
        }, 4000);
      }
    } else {
      if (pollInterval) {
        clearInterval(pollInterval);
        pollInterval = null;
      }
    }
  });

  onDestroy(() => {
    if (pollInterval) clearInterval(pollInterval);
  });

  let searchTimer: ReturnType<typeof setTimeout> | null = null;

  function buildParams(currentOffset: number) {
    return {
      q: query.trim() || undefined,
      channelId: channelId || undefined,
      authorId: authorId.trim() || undefined,
      isBot: botFilter === "all" ? undefined : (botFilter as "true" | "false"),
      hasAttachment: onlyAttachments ? ("true" as const) : undefined,
      includeDeleted: includeDeleted || undefined,
      order,
      limit: PAGE_SIZE,
      offset: currentOffset,
    };
  }

  async function search(reset = true) {
    if (reset) {
      loading = true;
      offset = 0;
    } else {
      loadingMore = true;
    }
    hasSearched = true;
    try {
      const res = await searchMessages(buildParams(reset ? 0 : offset));
      total = res.total;
      totalCapped = res.totalCapped;
      hasMore = res.hasMore;
      messages = reset ? res.messages : [...messages, ...res.messages];
    } catch {
      if (reset) messages = [];
    } finally {
      loading = false;
      loadingMore = false;
    }
  }

  function onQueryInput() {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => search(true), 350);
  }

  async function loadMore() {
    offset += PAGE_SIZE;
    await search(false);
  }

  async function refreshMeta() {
    const [ch, st] = await Promise.all([
      fetchMessageLogChannels(),
      fetchMessageLogStats(),
    ]);
    channels = ch;
    stats = st;
    if (st) {
      retentionInput = st.retentionDays;
      ignoredDraft = [...(st.ignoredChannels ?? [])];
    }
  }

  async function toggleLogging(enabled: boolean) {
    savingConfig = true;
    try {
      const res = await updateMessageLogConfig({ enabled });
      if (res) {
        stats = stats
          ? {
              ...stats,
              enabled: res.enabled,
              retentionDays: res.retentionDays,
              status: (res as typeof res & { status?: NonNullable<typeof stats>['status'] }).status ?? null,
            }
          : null;
        if (enabled) {
          toast.success(m.ms_logging_enabled());
        } else {
          toast.success(m.ms_logging_disabled());
        }
      }
    } finally {
      savingConfig = false;
    }
  }

  async function toggleCache(cacheEnabled: boolean) {
    savingConfig = true;
    try {
      const res = await updateMessageLogConfig({ cacheEnabled });
      if (res && stats) {
        stats = { ...stats, cacheEnabled: res.cacheEnabled ?? cacheEnabled };
        toast.success(cacheEnabled ? m.ms_cache_enabled() : m.ms_cache_disabled());
      }
    } finally {
      savingConfig = false;
    }
  }

  async function saveIgnoredChannels() {
    savingConfig = true;
    try {
      const res = await updateMessageLogConfig({
        ignoredChannels: ignoredDraft,
      });
      if (res && stats) {
        stats = { ...stats, ignoredChannels: res.ignoredChannels };
        ignoredDraft = [...res.ignoredChannels];
        toast.success(m.ms_ignored_channels_saved());
      }
    } finally {
      savingConfig = false;
    }
  }

  async function saveRetention() {
    savingConfig = true;
    try {
      const res = await updateMessageLogConfig({
        retentionDays: retentionInput,
      });
      if (res && stats) stats = { ...stats, retentionDays: res.retentionDays };
    } finally {
      savingConfig = false;
    }
  }

  async function confirmDelete(id: string) {
    const ok = await deleteMessageLog(id);
    if (ok) {
      messages = messages.filter((m) => m.id !== id);
      if (!totalCapped) total = Math.max(0, total - 1);
      pendingDeleteId = null;
    }
  }

  function resetFilters() {
    channelId = "";
    authorId = "";
    botFilter = "all";
    onlyAttachments = false;
    includeDeleted = false;
    order = "desc";
    search(true);
  }

  onMount(async () => {
    await refreshMeta();
    await search(true);
    // La journalisation couvre aussi le salon textuel des salons vocaux.
    const channelsData = await fetchDiscordChannels().catch(() => null);
    if (channelsData) {
      guildChannels = [
        ...(channelsData.textChannels || []),
        ...(channelsData.voiceChannels || []),
      ];
    }
  });
</script>

<ModulePage
  title={m.ms_page_title()}
  description={m.ms_page_desc()}
  icon="search"
  featureKey=""
>
  {#snippet actions()}
    <RefreshButton
      onClick={() => {
        refreshMeta();
        search(true);
      }}
    />
  {/snippet}

  {#snippet children()}
    <div class="flex flex-col gap-4">
      {#if isAdmin}
        <Tabs
          label={m.ms_page_title()}
          tabs={tabItems}
          active={tab}
          onchange={(id) => openPageTab("/message-search", tabItems, id)}
        />
      {/if}

      <!-- Delay-before-data notice: logging only captures messages sent after activation -->
      {#if stats?.status?.status === "IN_PROGRESS"}
        <div
          class="flex items-start gap-3 p-4 bg-primary/10 border border-primary/20 rounded-xl"
        >
          <div class="shrink-0 mt-1 text-primary">
            <div
              class="animate-spin w-4 h-4 border-2 border-primary border-t-transparent rounded-full"
            ></div>
          </div>
          <div class="text-sm">
            <p class="font-semibold text-on-surface">
              {m.ms_indexing_in_progress()}
            </p>
            <p class="text-on-surface-variant mt-0.5">
              {m.ms_indexing_desc({ days: stats.retentionDays })}
            </p>
            <div
              class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-on-surface-variant font-medium"
            >
              <span
                >{m.ms_current_channel()}
                <strong>#{stats.status.currentChannelName || "..."}</strong
                ></span
              >
              <span
                >{m.ms_channels_scraped()}
                <strong
                  >{stats.status.scrapedChannelsCount} / {stats.status
                    .totalChannelsCount}</strong
                ></span
              >
              <span
                >{m.ms_messages_imported()}
                <strong
                  >{stats.status.scrapedMessagesCount.toLocaleString(
                    dateLocale(),
                  )}</strong
                ></span
              >
            </div>
          </div>
        </div>
      {:else if stats?.status?.status === "FAILED"}
        <div
          class="flex items-start gap-3 p-4 bg-error/10 border border-error/20 rounded-xl"
        >
          <div class="shrink-0 mt-0.5 text-error">
            <Papicon icon="alert-circle" size={18} />
          </div>
          <div class="text-sm">
            <p class="font-semibold text-on-surface">
              {m.ms_indexing_failed()}
            </p>
            <p class="text-on-surface-variant mt-0.5">
              {m.ms_indexing_error({ error: stats.status.error || "" })}
            </p>
          </div>
        </div>
      {:else if enabledButEmpty}
        <div
          class="flex items-start gap-3 p-4 bg-primary/10 border border-primary/20 rounded-xl"
        >
          <div class="shrink-0 mt-0.5 text-primary">
            <Papicon icon="info" size={18} />
          </div>
          <div class="text-sm">
            <p class="font-semibold text-on-surface">
              {m.ms_collect_started_title()}
            </p>
            <p class="text-on-surface-variant mt-0.5">
              {m.ms_collect_started_desc()}
            </p>
          </div>
        </div>
      {:else if enabledLowData}
        <div
          class="flex items-start gap-3 p-3 bg-surface-container-low/60 border border-outline-variant/20 rounded-xl"
        >
          <div class="shrink-0 mt-0.5 text-on-surface-variant">
            <Papicon icon="info" size={16} />
          </div>
          <p class="text-xs text-on-surface-variant">
            {m.ms_logging_recent_notice()}
          </p>
        </div>
      {/if}

      {#if isAdmin && tab === "settings"}
        <SettingsGroup>
          <SettingsRow
            label={`${m.ms_logging_label()} ${stats?.enabled ? m.common_enabled() : m.common_disabled()}`}
            description={stats
              ? m.ms_messages_recorded({ count: stats.total })
              : m.common_loading()}
          >
            <ToggleSwitch
              checked={stats?.enabled ?? false}
              disabled={savingConfig}
              onToggle={toggleLogging}
              size="lg"
            />
          </SettingsRow>
          <SettingsRow label={m.ms_retention_days()} labelFor="retention">
            <input
              id="retention"
              type="number"
              min="0"
              max="3650"
              bind:value={retentionInput}
              onchange={saveRetention}
              disabled={savingConfig}
              class="input !w-24"
            />
          </SettingsRow>
          <SettingsRow
            label={m.ms_ignored_channels_label()}
            labelFor="message-log-ignored-channels"
            description={m.ms_ignored_channels_help()}
            stacked
          >
            <div class="flex flex-col items-end gap-2 w-full">
              <div class="w-full">
                <MultiSelect
                  id="message-log-ignored-channels"
                  bind:values={ignoredDraft}
                  options={guildChannels.map((c) => ({
                    id: c.id,
                    name: `#${c.name}`,
                  }))}
                  disabled={savingConfig}
                  accentClass="bg-error-container text-on-error-container border-error/40"
                />
              </div>
              {#if ignoredDirty}
                <Button variant="primary" size="sm" onclick={saveIgnoredChannels} disabled={savingConfig}>
                  {m.common_save()}
                </Button>
              {/if}
            </div>
          </SettingsRow>
          <SettingsRow label={m.ms_cache_label()} description={m.ms_cache_help()}>
            <ToggleSwitch
              checked={stats?.cacheEnabled ?? false}
              disabled={savingConfig}
              onToggle={toggleCache}
            />
          </SettingsRow>
        </SettingsGroup>
      {:else}
        {#if isAdmin && stats && !stats.enabled}
          <Callout variant="warning">
            {m.ms_empty_disabled()}
            {#snippet actions()}
              <Button variant="primary" size="sm" onclick={() => toggleLogging(true)} loading={savingConfig}>
                {m.ms_enable_logging()}
              </Button>
            {/snippet}
          </Callout>
        {/if}

        <div class="flex flex-col sm:flex-row gap-2">
          <div class="relative flex-1">
            <div class="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none">
              <Papicon icon="search" size={18} />
            </div>
            <input
              aria-label={m.ms_search_placeholder()}
              type="search"
              bind:value={query}
              oninput={onQueryInput}
              placeholder={m.ms_search_placeholder()}
              class="input !py-2.5 !pl-10"
            />
          </div>
          <Button icon="filter" aria-expanded={showFilters} onclick={() => (showFilters = !showFilters)}>
            {m.ms_filters_btn()}{activeFilters ? ` (${activeFilters})` : ""}
          </Button>
        </div>

        {#if showFilters}
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 p-4 bg-surface-container-lowest border border-outline-variant/30 rounded-xl">
          <div class="flex flex-col gap-1.5">
            <label for="f-channel" class="field-label"
              >{m.ms_filter_channel()}</label
            >
            <ChannelSelect
              id="f-channel"
              class="w-full"
              channels={channels.map((c) => ({ id: c.channelId, name: `${c.channelName} (${c.count})` }))}
              bind:value={channelId}
              noneLabel={m.ms_all_channels()}
              placeholder={m.ms_all_channels()}
              label={m.lg_select_channel_ph()}
              onchange={() => search(true)}
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <label for="f-author" class="field-label">{m.ms_author_id()}</label>
            <input
              id="f-author"
              type="text"
              bind:value={authorId}
              onchange={() => search(true)}
              placeholder="123456789012345678"
              class="input"
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <label for="f-bot" class="field-label">{m.ms_author_type()}</label>
            <select
              id="f-bot"
              bind:value={botFilter}
              onchange={() => search(true)}
              class="input"
            >
              <option value="all">{m.ms_authors_all()}</option>
              <option value="false">{m.ms_humans_only()}</option>
              <option value="true">{m.ms_bots_only()}</option>
            </select>
          </div>

          <div class="flex flex-col gap-1.5">
            <label for="f-order" class="field-label">{m.ms_sort_label()}</label>
            <select
              id="f-order"
              bind:value={order}
              onchange={() => search(true)}
              class="input"
            >
              <option value="desc">{m.ms_newer_first()}</option>
              <option value="asc">{m.ms_older_first()}</option>
            </select>
          </div>

          <label
            class="flex items-center gap-2 text-sm text-on-surface cursor-pointer self-end pb-2"
          >
            <input
              type="checkbox"
              bind:checked={onlyAttachments}
              onchange={() => search(true)}
              class="w-4 h-4 accent-primary"
            />
            {m.ms_with_attachments()}
          </label>

          <label
            class="flex items-center gap-2 text-sm text-on-surface cursor-pointer self-end pb-2"
          >
            <input
              type="checkbox"
              bind:checked={includeDeleted}
              onchange={() => search(true)}
              class="w-4 h-4 accent-primary"
            />
            {m.ms_include_deleted()}
          </label>

          </div>
        {/if}

        <div class="flex items-center justify-between gap-3 min-h-8">
          <p class="text-sm text-on-surface-variant" aria-live="polite">
            {m.ms_results_count({
              count: formatMessageSearchTotal({ total, totalCapped }),
            })}
          </p>
          {#if activeFilters}
            <Button variant="ghost" size="sm" onclick={resetFilters}>{m.ms_reset_filters()}</Button>
          {/if}
        </div>

        {#if loading}
          <div class="flex items-center justify-center py-16">
            <div class="animate-spin w-6 h-6 border-2 border-primary border-t-transparent rounded-full"></div>
          </div>
        {:else if messages.length === 0}
          <EmptyState
            icon="message"
            title={m.ms_no_message_title()}
            description={!stats?.enabled
              ? m.ms_empty_disabled()
              : enabledButEmpty
                ? m.ms_empty_just_started()
                : hasSearched
                  ? m.ms_empty_no_match()
                  : m.ms_empty_default()}
            reason={enabledButEmpty ? "accumulating" : "nothing-matches"}
          />
        {:else}
          <AiAssist
            task="message_summary"
            names={messages.map((msg) => msg.authorName)}
            context={() => messages.map((msg) => `#${msg.channelName} ${msg.authorName} : ${msg.content ?? ''}`).join('\n')}
          />
          <ul class="bg-surface-container-lowest border border-outline-variant/30 rounded-xl divide-y divide-outline-variant/30">
            {#each messages as message (message.id)}
              {@const prepared = toLoggedMessageView(message, {
                roles: dashboardStore.state.discordRoles,
                channels: guildChannels.length ? guildChannels : dashboardStore.state.discordChannels,
                userName: (id) => memberIdentities.get(id)?.displayName,
              })}
              <li class="px-3 py-2 first:rounded-t-xl last:rounded-b-xl {message.deletedAt ? 'bg-error/5' : ''}">
                <div class="flex items-center justify-between gap-2 min-h-8">
                  <div class="flex items-center gap-2 flex-wrap min-w-0">
                    <span class="text-xs font-medium text-on-surface-variant truncate">#{message.channelName}</span>
                    {#if message.deletedAt}
                      <span class="px-1.5 py-0.5 text-2xs font-bold bg-error-container text-on-error-container rounded">
                        {m.ms_deleted_badge()}
                      </span>
                    {/if}
                  </div>

                  {#if isAdmin}
                    {#if pendingDeleteId === message.id}
                      <div class="flex items-center gap-2 shrink-0">
                        <Button variant="danger" size="sm" onclick={() => confirmDelete(message.id)}>{m.common_delete()}</Button>
                        <Button size="sm" onclick={() => (pendingDeleteId = null)}>{m.common_cancel()}</Button>
                      </div>
                    {:else}
                      <button
                        type="button"
                        onclick={() => (pendingDeleteId = message.id)}
                        class="flex items-center justify-center w-8 h-8 text-on-surface-variant hover:text-error hover:bg-error/10 rounded-md transition-colors shrink-0"
                        title={m.ms_delete_history_title()}
                        aria-label={m.ms_delete_aria()}
                      >
                        <Papicon icon="trash" size={15} />
                      </button>
                    {/if}
                  {/if}
                </div>

                <DiscordScope class="ms-discord-message" entities={prepared.entities}>
                  <Message
                    message={prepared.view}
                    onUserClick={!message.isBot && memberCaseModal.canOpen
                      ? () => memberCaseModal.show(message.authorId, message.authorName)
                      : undefined}
                    onMentionClick={memberCaseModal.canOpen
                      ? (target) => target.kind === "user" && memberCaseModal.show(target.id, target.name)
                      : undefined}
                  />
                </DiscordScope>
              </li>
            {/each}
          </ul>

          {#if hasMore}
            <div class="flex justify-center">
              <Button onclick={loadMore} loading={loadingMore}>{m.ms_load_more()}</Button>
            </div>
          {/if}
        {/if}
      {/if}
    </div>
  {/snippet}
</ModulePage>

<style>
  /* Le message prend le fond de sa carte : il suit ainsi tous les thèmes. */
  :global(.arcscord-discord-ui.ms-discord-message),
  :global(.arcscord-discord-ui.ms-discord-message .dui-message) {
    background: transparent;
  }
</style>
