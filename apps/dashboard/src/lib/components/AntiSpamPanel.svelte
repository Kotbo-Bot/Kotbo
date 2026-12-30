<script lang="ts">
  /**
   * Anti-spam comportemental présenté en menu : une entrée par type de spam,
   * puis les sanctions, la durée, le message public et les exemptions, chacun
   * sur son écran. La configuration (SpamDetectionConfig) est chargée et
   * enregistrée ici, une seule fois, par la barre « modifications non enregistrées ».
   */
  import { m } from '../i18n';
  import { onMount } from 'svelte';
  import { authStore } from '../stores/auth.svelte';
  import { fetchSpamDetection, updateSpamDetection } from '../api';
  import { toast } from '../stores/toast.svelte';
  import { Button, ListGroup, ListRow } from './ui';
  import RefreshButton from './RefreshButton.svelte';
  import EmptyState from './EmptyState.svelte';
  import LoadingHint from './LoadingHint.svelte';
  import { SPAM_DEFAULTS, type SpamConfig, type SpamScreen, type SpamStats } from './security/antispam/types';
  import ScreenGeneral from './security/antispam/ScreenGeneral.svelte';
  import ScreenMessages from './security/antispam/ScreenMessages.svelte';
  import ScreenDuplicates from './security/antispam/ScreenDuplicates.svelte';
  import ScreenCrossChannel from './security/antispam/ScreenCrossChannel.svelte';
  import ScreenAutomation from './security/antispam/ScreenAutomation.svelte';
  import ScreenContent from './security/antispam/ScreenContent.svelte';
  import ScreenThreads from './security/antispam/ScreenThreads.svelte';
  import ScreenSanctions from './security/antispam/ScreenSanctions.svelte';
  import ScreenDuration from './security/antispam/ScreenDuration.svelte';
  import ScreenPublicMessage from './security/antispam/ScreenPublicMessage.svelte';
  import ScreenIgnore from './security/antispam/ScreenIgnore.svelte';
  import ScreenReview from './security/antispam/ScreenReview.svelte';

  let config = $state<SpamConfig>({ ...SPAM_DEFAULTS });
  let original = $state<SpamConfig>({ ...SPAM_DEFAULTS });
  let stats = $state<SpamStats | null>(null);
  let loading = $state(true);
  let saving = $state(false);
  let error = $state('');
  let screen = $state<SpamScreen>('menu');

  const dirty = $derived(JSON.stringify(config) !== JSON.stringify(original));

  const on = (v: boolean) => (v ? m.asm_on() : m.asm_off());

  const TITLES: Record<Exclude<SpamScreen, 'menu'>, () => string> = {
    general: () => m.asm_menu_general(),
    messages: () => m.asm_menu_messages(),
    duplicates: () => m.asm_menu_duplicates(),
    crosschannel: () => m.asm_menu_crosschannel(),
    automation: () => m.asm_menu_automation(),
    content: () => m.asm_menu_content(),
    threads: () => m.asm_menu_threads(),
    sanctions: () => m.asm_menu_sanctions(),
    duration: () => m.asm_menu_duration(),
    publicmessage: () => m.asm_menu_public(),
    ignore: () => m.asm_menu_ignore(),
    review: () => m.asm_menu_review(),
  };

  async function load() {
    if (!authStore.selectedGuildId) return;
    loading = true;
    error = '';
    try {
      const res = await fetchSpamDetection(14, authStore.selectedGuildId);
      const loaded = { ...SPAM_DEFAULTS, ...(res?.config ?? {}) } as SpamConfig;
      config = loaded;
      original = { ...loaded };
      stats = res?.stats ?? null;
    } catch (err) {
      error = err instanceof Error ? err.message : m.asp_config_load_error();
    } finally {
      loading = false;
    }
  }

  async function refreshStats() {
    // Les poids sont recalibrés côté serveur après chaque décision.
    const res = await fetchSpamDetection(14, authStore.selectedGuildId).catch(() => null);
    stats = res?.stats ?? stats;
  }

  async function save() {
    if (!dirty || saving) return;
    saving = true;
    try {
      const res = await updateSpamDetection({ ...config }, authStore.selectedGuildId);
      const saved = { ...SPAM_DEFAULTS, ...(res?.config ?? {}) } as SpamConfig;
      config = saved;
      original = { ...saved };
      toast.success(m.ba_config_saved());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.tmac_err_save());
    } finally {
      saving = false;
    }
  }

  function reset() {
    config = { ...original };
  }

  onMount(load);

  $effect(() => {
    const guildId = authStore.selectedGuildId;
    if (guildId) {
      screen = 'menu';
      void load();
    }
  });
</script>

<div class="space-y-6 animate-in fade-in duration-300">
  <header class="flex flex-col justify-between gap-x-6 gap-y-3 md:flex-row md:items-end">
    <div class="min-w-0">
      {#if screen === 'menu'}
        <h2 class="font-headline text-lg font-semibold leading-tight tracking-tight text-on-surface">{m.asp_title()}</h2>
        <p class="mt-1 max-w-prose text-sm text-on-surface-variant">{m.asp_intro()}</p>
      {:else}
        <Button variant="ghost" size="sm" icon="chevron-left" onclick={() => (screen = 'menu')}>{m.asm_back()}</Button>
        <h2 class="mt-2 font-headline text-lg font-semibold leading-tight tracking-tight text-on-surface">{TITLES[screen]()}</h2>
      {/if}
    </div>
    <div class="flex shrink-0 items-center gap-2">
      <RefreshButton onclick={load} {loading} />
    </div>
  </header>

  {#if loading}
    <LoadingHint context="config" />
  {:else if error}
    <EmptyState icon="AlertTriangle" title={m.asp_config_unavailable()} description={error} actionLabel={m.common_retry()} actionIcon="RefreshCw" onAction={load} />
  {:else if screen === 'menu'}
    <ListGroup title={m.asm_group_engine()}>
      <ListRow
        icon="Power"
        label={m.asm_menu_general()}
        description={m.asm_menu_general_desc()}
        onclick={() => (screen = 'general')}
      >
        <span class="text-xs text-on-surface-variant">{config.enabled ? (config.shadowMode ? m.asm_state_observation() : m.asm_on()) : m.asm_off()}</span>
      </ListRow>
    </ListGroup>

    <ListGroup title={m.asm_group_types()} footer={m.asm_group_types_footer()}>
      <ListRow icon="MessageSquare" label={m.asm_menu_messages()} description={m.asm_menu_messages_desc()} onclick={() => (screen = 'messages')}>
        <span class="text-xs text-on-surface-variant">{on(config.cadenceEnabled)}</span>
      </ListRow>
      <ListRow icon="Copy" label={m.asm_menu_duplicates()} description={m.asm_menu_duplicates_desc()} onclick={() => (screen = 'duplicates')}>
        <span class="text-xs text-on-surface-variant">{on(config.duplicateEnabled)}</span>
      </ListRow>
      <ListRow icon="Hash" label={m.asm_menu_crosschannel()} description={m.asm_menu_crosschannel_desc()} onclick={() => (screen = 'crosschannel')}>
        <span class="text-xs text-on-surface-variant">{on(config.crossChannelEnabled)}</span>
      </ListRow>
      <ListRow icon="Bot" label={m.asm_menu_automation()} description={m.asm_menu_automation_desc()} onclick={() => (screen = 'automation')}>
        <span class="text-xs text-on-surface-variant">{on(config.typingSignalEnabled || config.pasteSignalEnabled)}</span>
      </ListRow>
      <ListRow icon="Link" label={m.asm_menu_content()} description={m.asm_menu_content_desc()} onclick={() => (screen = 'content')}>
        <span class="text-xs text-on-surface-variant">{on(config.contentEnabled)}</span>
      </ListRow>
      <ListRow icon="MessagesSquare" label={m.asm_menu_threads()} description={m.asm_menu_threads_desc()} onclick={() => (screen = 'threads')}>
        <span class="text-xs text-on-surface-variant">{on(config.threadSpamEnabled)}</span>
      </ListRow>
    </ListGroup>

    <ListGroup title={m.asm_group_sanctions()}>
      <ListRow icon="Sliders" label={m.asm_menu_sanctions()} description={m.asm_menu_sanctions_desc()} onclick={() => (screen = 'sanctions')} />
      <ListRow icon="Clock" label={m.asm_menu_duration()} description={m.asm_menu_duration_desc()} onclick={() => (screen = 'duration')}>
        <span class="text-xs tabular-nums text-on-surface-variant">{m.asm_minutes({ count: config.timeoutMinutes })}</span>
      </ListRow>
      <ListRow icon="Megaphone" label={m.asm_menu_public()} description={m.asm_menu_public_desc()} onclick={() => (screen = 'publicmessage')}>
        <span class="text-xs text-on-surface-variant">{on(config.publicMessageEnabled)}</span>
      </ListRow>
    </ListGroup>

    <ListGroup title={m.asm_group_follow()}>
      <ListRow icon="Lock" label={m.asm_menu_ignore()} description={m.asm_menu_ignore_desc()} onclick={() => (screen = 'ignore')} />
      <ListRow icon="Scale" label={m.asm_menu_review()} description={m.asm_menu_review_desc()} onclick={() => (screen = 'review')}>
        {#if stats && stats.pendingDecision > 0}
          <span class="text-xs tabular-nums text-on-surface-variant">{stats.pendingDecision}</span>
        {/if}
      </ListRow>
    </ListGroup>
  {:else if screen === 'general'}
    <ScreenGeneral bind:config />
  {:else if screen === 'messages'}
    <ScreenMessages bind:config />
  {:else if screen === 'duplicates'}
    <ScreenDuplicates bind:config />
  {:else if screen === 'crosschannel'}
    <ScreenCrossChannel bind:config />
  {:else if screen === 'automation'}
    <ScreenAutomation bind:config />
  {:else if screen === 'content'}
    <ScreenContent bind:config />
  {:else if screen === 'threads'}
    <ScreenThreads bind:config />
  {:else if screen === 'sanctions'}
    <ScreenSanctions bind:config {stats} />
  {:else if screen === 'duration'}
    <ScreenDuration bind:config />
  {:else if screen === 'publicmessage'}
    <ScreenPublicMessage bind:config />
  {:else if screen === 'ignore'}
    <ScreenIgnore bind:config />
  {:else if screen === 'review'}
    <ScreenReview {config} {stats} ondecided={refreshStats} />
  {/if}

  {#if dirty && !loading && !error}
    <div class="sticky bottom-4 z-10">
      <div class="flex items-center justify-between gap-4 rounded-xl border border-primary/40 bg-surface-container-high/95 px-4 py-3 shadow-lg backdrop-blur">
        <p class="text-body-sm text-on-surface">{m.asp_unsaved()}</p>
        <div class="flex items-center gap-2">
          <Button variant="ghost" size="sm" onclick={reset} disabled={saving}>{m.common_cancel()}</Button>
          <Button variant="primary" size="sm" onclick={save} disabled={saving}>{saving ? m.asp_saving() : m.common_save()}</Button>
        </div>
      </div>
    </div>
  {/if}
</div>
