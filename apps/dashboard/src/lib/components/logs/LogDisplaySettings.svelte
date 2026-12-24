<!--
  Réglages globaux des journaux : rendu dans Discord, salon par famille, copie
  des pièces jointes, mémoire des messages. Chaque choix s'enregistre tout de
  suite (pas de brouillon) : ce sont des réglages simples, validés par le bot.
-->
<script lang="ts">
  import {
    DEFAULT_LOG_MESSAGE_CACHE_HOURS,
    LOG_EVENT_CATEGORIES,
    LOG_FORMATS,
    LOG_MESSAGE_CACHE_HOURS,
    type LogEventCategory,
    type LogFormat,
    type LogSettings,
  } from "@kotbo/shared";
  import { m } from "../../i18n";
  import { channelDisplayName } from "../../channelUtils";
  import { LOG_CATEGORY_META } from "../../logEventLabels";
  import { fetchLogSettings, updateLogSettings } from "../../api";
  import { Callout, SectionCard, SettingsRow, ToggleSwitch } from "../ui";
  import Segmented from "../ui/Segmented.svelte";
  import SearchableSelect from "../SearchableSelect.svelte";
  import { onMount } from "svelte";

  let {
    channels = [],
    defaultChannelName = null,
  }: {
    channels?: Array<{ id: string; name: string; type?: string }>;
    defaultChannelName?: string | null;
  } = $props();

  let settings = $state<LogSettings | null>(null);
  let saving = $state(false);
  let failed = $state(false);

  const formatLabels: Record<LogFormat, () => string> = {
    default: m.lg_format_default,
    framed: m.lg_format_framed,
    compact: m.lg_format_compact,
  };

  onMount(async () => {
    try {
      settings = (await fetchLogSettings()) as LogSettings;
    } catch {
      failed = true;
    }
  });

  async function save(patch: Partial<LogSettings>) {
    if (!settings || saving) return;
    saving = true;
    try {
      const res = await updateLogSettings(patch);
      if (res?.settings) settings = res.settings;
    } finally {
      saving = false;
    }
  }

  function setCategoryChannel(category: LogEventCategory, channelId: string) {
    if (!settings) return;
    const next = { ...settings.categoryChannels };
    if (channelId) next[category] = channelId;
    else delete next[category];
    void save({ categoryChannels: next });
  }

  const channelOptions = $derived(channels.map((c) => ({ id: c.id, name: channelDisplayName(c) })));
</script>

<SectionCard title={m.lg_display_title()} icon="Settings" flush>
  {#if failed}
    <div class="p-4"><Callout variant="warning">{m.lg_display_load_failed()}</Callout></div>
  {:else if settings}
    <div class="divide-y divide-outline-variant">
      <SettingsRow label={m.lg_format_label()} description={m.lg_format_desc()}>
        <Segmented
          label={m.lg_format_label()}
          value={settings.format}
          options={LOG_FORMATS.map((value) => ({ value, label: formatLabels[value]() }))}
          onchange={(value) => void save({ format: value })}
        />
      </SettingsRow>

      <SettingsRow label={m.lg_attachment_copy_label()} description={m.lg_attachment_copy_desc()}>
        <ToggleSwitch
          checked={settings.attachmentCopy}
          disabled={saving}
          onToggle={(checked) => void save({ attachmentCopy: checked })}
          size="lg"
        />
      </SettingsRow>

      <SettingsRow label={m.lg_message_cache_label()} description={m.lg_message_cache_desc()}>
        <Segmented
          label={m.lg_message_cache_label()}
          value={String(settings.messageCacheHours ?? DEFAULT_LOG_MESSAGE_CACHE_HOURS)}
          options={LOG_MESSAGE_CACHE_HOURS.map((hours) => ({ value: String(hours), label: m.lg_message_cache_hours({ hours }) }))}
          onchange={(value) => void save({ messageCacheHours: Number(value) })}
        />
      </SettingsRow>

      <div class="p-4">
        <h3 class="text-sm font-medium text-on-surface">{m.lg_category_channels_title()}</h3>
        <p class="mt-1 text-sm text-on-surface-variant">
          {defaultChannelName
            ? m.lg_category_channels_desc({ channel: defaultChannelName })
            : m.lg_category_channels_desc_none()}
        </p>
      </div>
      {#each LOG_EVENT_CATEGORIES as category (category)}
        <SettingsRow label={LOG_CATEGORY_META[category].label()}>
          <div class="w-full sm:w-72">
            <SearchableSelect
              value={settings.categoryChannels[category] ?? ""}
              onchange={(next) => setCategoryChannel(category, next ?? "")}
              options={channelOptions}
              placeholder={m.lg_category_channel_ph()}
            />
          </div>
        </SettingsRow>
      {/each}
    </div>
  {/if}
</SectionCard>
