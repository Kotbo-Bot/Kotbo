<!--
  Réglages des journaux (/logs/settings) : rendu dans Discord, salons, types de
  journaux et accès. Un sommaire collant à gauche mène à chaque section.

  Ce qui s'enregistrait déjà tout de suite le reste (format, pièces jointes,
  mémoire, salon par défaut, salon par famille) ; ce qui passait par un
  brouillon l'est toujours (types de journaux, salons ignorés) et s'enregistre
  par la barre « modifications non enregistrées ».
-->
<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import { onDestroy, onMount, untrack } from 'svelte';
  import { router } from 'tinro';
  import {
    DEFAULT_LOG_MESSAGE_CACHE_HOURS,
    LOG_EVENT_CATEGORIES,
    LOG_FORMATS,
    LOG_MESSAGE_CACHE_HOURS,
    type LogEventCategory,
    type LogEventConfig,
    type LogFormat,
    type LogSettings,
  } from '@kotbo/shared';
  import { m } from '../lib/i18n';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { unsavedChanges } from '../lib/stores/unsavedChanges.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import { resyncDraft } from '../lib/draftSync';
  import { LOG_CATEGORY_META } from '../lib/logEventLabels';
  import {
    fetchFeatureConfigurations,
    fetchLogEventConfigs,
    fetchLogSettings,
    updateFeatureConfiguration,
    updateGlobalSettings,
    updateLogEventConfigs,
    updateLogSettings,
  } from '../lib/api';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import ChannelSelect from '../lib/components/ChannelSelect.svelte';
  import LogDiscordPreview from '../lib/components/logs/LogDiscordPreview.svelte';
  import LogTypesSettings from '../lib/components/logs/LogTypesSettings.svelte';
  import RolePermissionSettings from '../lib/components/RolePermissionSettings.svelte';
  import { Button, Callout, Segmented, SettingsRow, ToggleSwitch } from '../lib/components/ui';

  type FeatureAccessConfig = {
    featureKey: string;
    channelId?: string | null;
    roleAccessByRole?: ComponentProps<typeof RolePermissionSettings>['roleAccess'];
  };

  const canManageSettings = $derived(
    !!dashboardStore.state.featureAccess?.logs?.canConfigure ||
      !!dashboardStore.state.featureAccess?.settings?.canConfigure ||
      !!dashboardStore.state.access?.canManageSettings,
  );

  // ── Salons disponibles ────────────────────────────────────────────────
  // Les vocaux de l'état du serveur n'ont pas de `type` : sans lui ils s'afficheraient avec un dièse.
  const textChannels = $derived(dashboardStore.state.discordChannels || []);
  const allChannels = $derived([
    ...textChannels,
    ...(dashboardStore.state.discordVoiceChannels || []).map((c) => ({ ...c, type: 'voice' as const })),
  ]);
  const categories = $derived(dashboardStore.state.discordCategories || []);
  const channelName = (id: string | null | undefined): string => {
    const c = textChannels.find((x) => x.id === id);
    return c ? `#${c.name}` : '';
  };

  // ── Réglages d'affichage (enregistrés tout de suite) ──────────────────
  let settings = $state<LogSettings | null>(null);
  let settingsFailed = $state(false);
  let savingSettings = $state(false);

  async function saveSettings(patch: Partial<LogSettings>) {
    if (!settings || savingSettings) return;
    savingSettings = true;
    try {
      const res = await updateLogSettings(patch);
      if (res?.settings) settings = res.settings;
    } finally {
      savingSettings = false;
    }
  }

  function setCategoryChannel(category: LogEventCategory, channelId: string) {
    if (!settings) return;
    const next = { ...settings.categoryChannels };
    if (channelId) next[category] = channelId;
    else delete next[category];
    void saveSettings({ categoryChannels: next });
  }

  const formatLabels: Record<LogFormat, () => string> = {
    default: m.lg_format_default,
    framed: m.lg_format_framed,
    compact: m.lg_format_compact,
  };

  // ── Salon par défaut (enregistré tout de suite) ───────────────────────
  let defaultChannelId = $state('');
  $effect(() => {
    defaultChannelId = dashboardStore.state.logChannelId || '';
  });
  let logsConfig = $state<FeatureAccessConfig | null>(null);

  async function saveDefaultChannel(next: string | string[]) {
    const channelId = (next as string) || '';
    try {
      const ok = await updateGlobalSettings({ logChannelId: channelId });
      if (!ok) throw new Error('save');
      if (logsConfig) {
        await updateFeatureConfiguration('logs', { channelId });
        logsConfig.channelId = channelId;
      }
      await dashboardStore.refresh();
      toast.success(m.lg_log_channel_updated());
    } catch (err) {
      toast.error((err as { userMessage?: string })?.userMessage ?? m.sc_api_error());
      defaultChannelId = dashboardStore.state.logChannelId || '';
    }
  }

  // ── Brouillon : salons ignorés et types de journaux ───────────────────
  let ignoredChannelIds = $state<string[]>([]);
  let syncedIgnored: string[] = [];
  $effect(() => {
    const stored = [...(dashboardStore.state.logIgnoredChannelIds || [])];
    untrack(() => {
      ignoredChannelIds = resyncDraft(ignoredChannelIds, syncedIgnored, stored);
      syncedIgnored = stored;
    });
  });
  const ignoredDirty = $derived(
    JSON.stringify(ignoredChannelIds) !== JSON.stringify(dashboardStore.state.logIgnoredChannelIds || []),
  );

  let eventConfigs = $state<LogEventConfig[]>([]);
  let savedEventConfigs = $state<LogEventConfig[]>([]);
  let moduleChannels = $state<Partial<Record<string, string | null>>>({});
  let loadingConfig = $state(true);
  let saving = $state(false);

  const eventsDirty = $derived(JSON.stringify(eventConfigs) !== JSON.stringify(savedEventConfigs));

  async function saveDraft(): Promise<boolean> {
    saving = true;
    try {
      if (eventsDirty) {
        const ok = await updateLogEventConfigs(eventConfigs);
        if (!ok) throw new Error('save');
        savedEventConfigs = JSON.parse(JSON.stringify(eventConfigs));
      }
      if (ignoredDirty) {
        const ok = await updateGlobalSettings({ logIgnoredChannelIds: ignoredChannelIds });
        if (!ok) throw new Error('save');
        await dashboardStore.refresh();
      }
      toast.success(m.lg_events_saved());
      return true;
    } catch (err) {
      toast.error((err as { userMessage?: string })?.userMessage ?? m.sc_api_error());
      return false;
    } finally {
      saving = false;
    }
  }

  function resetDraft() {
    eventConfigs = JSON.parse(JSON.stringify(savedEventConfigs));
    ignoredChannelIds = [...(dashboardStore.state.logIgnoredChannelIds || [])];
  }

  $effect(() => {
    const dirty = (eventsDirty || ignoredDirty) && canManageSettings;
    untrack(() => {
      if (dirty) {
        unsavedChanges.register({ id: 'logs-settings', label: m.lgs_title(), onSave: () => saveDraft(), onReset: resetDraft });
      } else {
        unsavedChanges.release('logs-settings');
      }
    });
  });
  onDestroy(() => unsavedChanges.release('logs-settings'));

  onMount(async () => {
    void dashboardStore.ensureFullState();
    const [settingsRes, configs, eventsRes] = await Promise.allSettled([
      fetchLogSettings(),
      fetchFeatureConfigurations(),
      fetchLogEventConfigs(),
    ]);
    if (settingsRes.status === 'fulfilled') settings = settingsRes.value as LogSettings;
    else settingsFailed = true;
    if (configs.status === 'fulfilled') {
      logsConfig = configs.value?.features?.find((c: FeatureAccessConfig) => c.featureKey === 'logs') || null;
    }
    if (eventsRes.status === 'fulfilled') {
      eventConfigs = eventsRes.value?.configs || [];
      savedEventConfigs = JSON.parse(JSON.stringify(eventConfigs));
      moduleChannels = eventsRes.value?.moduleChannels || {};
    }
    loadingConfig = false;
  });

  // ── Sommaire ──────────────────────────────────────────────────────────
  const sections = $derived([
    { id: 's-render', label: m.lgs_sec_render() },
    { id: 's-channels', label: m.lgs_sec_channels() },
    { id: 's-types', label: m.lgs_sec_types() },
    ...(logsConfig ? [{ id: 's-access', label: m.lgs_sec_access() }] : []),
  ]);
  let activeSection = $state('s-render');

  function goTo(event: MouseEvent, id: string) {
    event.preventDefault();
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(id)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    activeSection = id;
  }

  $effect(() => {
    const ids = sections.map((s) => s.id);
    const observer = new IntersectionObserver(
      (entries) => {
        const hit = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (hit) activeSection = hit.target.id;
      },
      { rootMargin: '-20% 0px -65% 0px' },
    );
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  });
</script>

<ModulePage title={m.lgs_title()} description={m.lgs_desc()} icon="Settings" featureKey="logs">
  {#snippet actions()}
    <Button variant="secondary" icon="ArrowLeft" onclick={() => router.goto('/logs')}>{m.lgs_back()}</Button>
  {/snippet}

  {#if !canManageSettings}
    <Callout variant="warning">{m.lgs_no_access()}</Callout>
  {:else}
    <div class="flex flex-wrap items-start gap-x-8 gap-y-6">
      <nav class="toc" aria-label={m.lgs_toc()}>
        {#each sections as section (section.id)}
          <a
            href="#{section.id}"
            class="toc-link"
            aria-current={activeSection === section.id ? 'location' : undefined}
            onclick={(e) => goTo(e, section.id)}
          >{section.label}</a>
        {/each}
      </nav>

      <div class="flex min-w-0 flex-1 flex-col gap-8" style="flex-basis: 34rem">
        <!-- Rendu dans Discord -->
        <section id="s-render" class="anchor" aria-labelledby="h-render">
          <h2 id="h-render" class="h2">{m.lgs_sec_render()}</h2>
          <div class="card">
            {#if settingsFailed}
              <div class="p-4"><Callout variant="warning">{m.lg_display_load_failed()}</Callout></div>
            {:else if settings}
              <SettingsRow label={m.lg_format_label()} description={m.lgs_format_desc()}>
                <Segmented
                  label={m.lg_format_label()}
                  value={settings.format}
                  options={LOG_FORMATS.map((value) => ({ value, label: formatLabels[value]() }))}
                  onchange={(value) => void saveSettings({ format: value })}
                />
              </SettingsRow>
              <div class="border-t border-outline-variant p-4" aria-live="polite">
                <LogDiscordPreview format={settings.format} />
              </div>
              <div class="border-t border-outline-variant">
                <SettingsRow label={m.lg_attachment_copy_label()} description={m.lg_attachment_copy_desc()}>
                  <ToggleSwitch
                    checked={settings.attachmentCopy}
                    disabled={savingSettings}
                    ariaLabel={m.lg_attachment_copy_label()}
                    onToggle={(checked) => void saveSettings({ attachmentCopy: checked })}
                    size="lg"
                  />
                </SettingsRow>
              </div>
              <div class="border-t border-outline-variant">
                <SettingsRow label={m.lg_message_cache_label()} description={m.lg_message_cache_desc()}>
                  <Segmented
                    label={m.lg_message_cache_label()}
                    value={String(settings.messageCacheHours ?? DEFAULT_LOG_MESSAGE_CACHE_HOURS)}
                    options={LOG_MESSAGE_CACHE_HOURS.map((hours) => ({ value: String(hours), label: m.lg_message_cache_hours({ hours }) }))}
                    onchange={(value) => void saveSettings({ messageCacheHours: Number(value) })}
                  />
                </SettingsRow>
              </div>
            {:else}
              <div class="space-y-3 p-4" aria-busy="true">
                {#each [0, 1, 2] as i (i)}<div class="h-12 animate-pulse rounded-xl bg-surface-container"></div>{/each}
              </div>
            {/if}
          </div>
        </section>

        <!-- Salons -->
        <section id="s-channels" class="anchor" aria-labelledby="h-channels">
          <h2 id="h-channels" class="h2">{m.lgs_sec_channels()}</h2>
          <div class="card">
            <div data-guide="logs-channel">
              <SettingsRow label={m.lg_default_channel()} description={m.lgs_default_desc()}>
                <ChannelSelect
                  channels={textChannels}
                  {categories}
                  bind:value={defaultChannelId}
                  placeholder={m.lg_select_channel_ph()}
                  label={m.lg_default_channel()}
                  onchange={saveDefaultChannel}
                />
              </SettingsRow>
            </div>

            <div class="border-t border-outline-variant">
              <SettingsRow label={m.lg_ignored_channels()} description={m.lgs_ignored_desc()} stacked>
                <ChannelSelect
                  multiple
                  class="justify-end"
                  channels={allChannels}
                  {categories}
                  bind:values={ignoredChannelIds}
                  label={m.lgs_ignored_add()}
                />
              </SettingsRow>
            </div>

            <div class="border-t border-outline-variant px-4 pb-1 pt-4">
              <h3 class="text-sm font-semibold text-on-surface">{m.lg_category_channels_title()}</h3>
              <p class="mt-1 text-sm text-on-surface-variant">
                {channelName(defaultChannelId) ? m.lg_category_channels_desc({ channel: channelName(defaultChannelId) }) : m.lg_category_channels_desc_none()}
              </p>
            </div>
            {#if settings}
              {#each LOG_EVENT_CATEGORIES as category (category)}
                {@const meta = LOG_CATEGORY_META[category]}
                <SettingsRow label={meta.label()}>
                  <ChannelSelect
                    channels={textChannels}
                    {categories}
                    value={settings.categoryChannels[category] ?? ''}
                    noneLabel={m.lgs_family_default()}
                    noneHint={channelName(defaultChannelId)}
                    placeholder={m.lgs_family_default()}
                    label={m.lgs_family_channel_for({ family: meta.label() })}
                    disabled={savingSettings}
                    onchange={(next) => setCategoryChannel(category, next as string)}
                  />
                </SettingsRow>
              {/each}
            {/if}
          </div>
        </section>

        <!-- Types de journaux -->
        <section id="s-types" class="anchor" aria-labelledby="h-types">
          <h2 id="h-types" class="h2">{m.lgs_sec_types()}</h2>
          {#if loadingConfig}
            <div class="space-y-3" aria-busy="true">
              {#each [0, 1, 2] as i (i)}<div class="h-16 animate-pulse rounded-xl bg-surface-container"></div>{/each}
            </div>
          {:else}
            <LogTypesSettings
              bind:configs={eventConfigs}
              savedConfigs={savedEventConfigs}
              {moduleChannels}
              defaultChannelId={defaultChannelId || null}
              categoryChannels={settings?.categoryChannels ?? {}}
              channels={textChannels}
              {categories}
              disabled={saving}
            />
          {/if}
        </section>

        <!-- Accès -->
        {#if logsConfig}
          <section id="s-access" class="anchor" aria-labelledby="h-access">
            <h2 id="h-access" class="h2">{m.lgs_sec_access()}</h2>
            <div class="card p-4">
              <RolePermissionSettings featureKey="logs" roleAccess={logsConfig.roleAccessByRole} />
            </div>
          </section>
        {/if}
      </div>
    </div>
  {/if}
</ModulePage>

<style>
  .h2 {
    margin: 0 0 0.625rem 0.25rem;
    font-size: 1rem;
    font-weight: 800;
    color: var(--color-on-surface);
  }
  .card {
    border-radius: 1.25rem;
    border: 1px solid var(--color-outline-variant);
    background: var(--color-surface-container-lowest, var(--color-surface));
  }
  .anchor {
    scroll-margin-top: calc(var(--app-navbar-height, 3.5rem) + 1rem);
  }
  .toc {
    display: none;
    flex: 0 0 11.5rem;
    flex-direction: column;
    gap: 1px;
    position: sticky;
    top: calc(var(--app-navbar-height, 3.5rem) + 1rem);
  }
  @media (min-width: 1024px) {
    .toc {
      display: flex;
    }
  }
  .toc-link {
    display: flex;
    align-items: center;
    min-height: 2.125rem;
    padding: 0 0.75rem;
    border-radius: 0.75rem;
    font-size: 0.875rem;
    color: var(--color-on-surface-variant);
  }
  .toc-link:hover {
    background: var(--color-surface-container);
  }
  .toc-link[aria-current='location'] {
    background: var(--color-surface-container);
    color: var(--color-on-surface);
    font-weight: 600;
  }
  .toc-link:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
</style>
