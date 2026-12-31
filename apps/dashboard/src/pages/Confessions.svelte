<script lang="ts">
  import { router } from 'tinro';
  import { pageTabItems } from '../lib/config/pageTabs';
  import { activePageTab, openPageTab } from '../lib/tabRouting';
  import { onDestroy, onMount, untrack } from 'svelte';
  import {
    fetchConfessionsData,
    postConfessionPanel,
    updateConfessionSettings,
    type ConfessionEntry,
    type ConfessionsData,
    type ConfessionSettings,
  } from '../lib/api';
  import { channelDisplayName } from '../lib/channelUtils';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { unsavedChanges } from '../lib/stores/unsavedChanges.svelte';
  import { dateLocale, m } from '../lib/i18n';
  import EmptyState from '../lib/components/EmptyState.svelte';
  import MemberName from '../lib/components/MemberName.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import SearchableSelect from '../lib/components/SearchableSelect.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import ToggleSwitch from '../lib/components/ToggleSwitch.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import Callout from '../lib/components/ui/Callout.svelte';
  import Field from '../lib/components/ui/Field.svelte';
  import Tabs from '../lib/components/ui/Tabs.svelte';

  type Tab = 'messages' | 'reveals' | 'settings';

  const EMPTY: ConfessionSettings = { channelId: null, logChannelId: null, cooldownSeconds: 60, replyCooldownSeconds: 60, showAuthor: false, reviewEnabled: false };

  let loading = $state(true);
  let posting = $state(false);
  let data = $state<ConfessionsData | null>(null);
  let saved = $state<ConfessionSettings>({ ...EMPTY });
  let form = $state<ConfessionSettings>({ ...EMPTY });

  const canManageSettings = $derived(!!dashboardStore.state.access?.canManageSettings);
  const dirty = $derived(JSON.stringify(form) !== JSON.stringify(saved));
  const needsLog = $derived(!form.logChannelId && (form.showAuthor || form.reviewEnabled));
  const channelOptions = $derived(
    (dashboardStore.state.discordChannels || []).map((channel) => ({ id: channel.id, name: channelDisplayName(channel) }))
  );
  const tabItems = $derived(pageTabItems('/confessions', undefined, {
    settings: dirty ? m.cfs_tab_modified() : undefined,
  }));
  const activeTab = $derived(activePageTab('/confessions', tabItems, $router.path) as Tab);
  const openTab = (id: Tab) => openPageTab('/confessions', tabItems, id);

  function applyConfig(config: ConfessionSettings) {
    saved = { ...config };
    form = { ...config };
  }

  async function load() {
    loading = true;
    data = await fetchConfessionsData().catch(() => null);
    if (data) applyConfig(data.config);
    loading = false;
  }

  async function save(): Promise<boolean> {
    // Un champ numérique vidé vaut null : aucun délai.
    const result = await updateConfessionSettings({
      ...form,
      cooldownSeconds: form.cooldownSeconds ?? 0,
      replyCooldownSeconds: form.replyCooldownSeconds ?? 0,
    });
    if (!result) return false;
    applyConfig(result.config);
    return true;
  }

  async function postPanel() {
    posting = true;
    try {
      await postConfessionPanel();
    } finally {
      posting = false;
    }
  }

  $effect(() => {
    if (dirty && canManageSettings) {
      untrack(() => {
        unsavedChanges.register({
          id: 'confessions',
          label: m.cfs_title(),
          onSave: () => save(),
          onReset: () => { form = { ...saved }; },
        });
      });
    } else if (!dirty) {
      untrack(() => unsavedChanges.release('confessions'));
    }
  });

  onMount(async () => {
    await Promise.all([load(), dashboardStore.refresh()]);
  });

  onDestroy(() => unsavedChanges.release('confessions'));

  function formatDate(iso: string): string {
    return new Date(iso).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' });
  }

  function badge(entry: ConfessionEntry): { label: string; tone: string } | null {
    if (entry.deletedAt) return { label: m.cfs_status_removed(), tone: 'bg-error/10 text-on-error-container' };
    if (entry.status === 'PENDING') return { label: m.cfs_status_pending(), tone: 'bg-warning/10 text-on-warning-container' };
    if (entry.status === 'REJECTED') return { label: m.cfs_status_refused(), tone: 'bg-error/10 text-on-error-container' };
    return null;
  }
</script>

{#snippet toggleRow(title: string, description: string, checked: boolean, onToggle: (value: boolean) => void)}
  <div class="flex items-start justify-between gap-4">
    <div class="min-w-0">
      <p class="text-sm font-semibold">{title}</p>
      <p class="text-xs text-on-surface-variant mt-1">{description}</p>
    </div>
    <ToggleSwitch {checked} disabled={!canManageSettings} {onToggle} ariaLabel={title} />
  </div>
{/snippet}

{#snippet delayField(label: string, key: 'cooldownSeconds' | 'replyCooldownSeconds')}
  <Field {label} hint={m.cfs_cooldown_hint()}>
    {#snippet children(id, describedBy)}
      <input
        {id}
        aria-describedby={describedBy}
        type="number"
        min="0"
        max="86400"
        step="1"
        bind:value={form[key]}
        class="input"
        disabled={!canManageSettings}
      />
    {/snippet}
  </Field>
{/snippet}

<ModulePage title={m.cfs_title()} description={m.cfs_desc()} icon="message-circle" featureKey="confessions">
  <Tabs label={m.cfs_tabs_label()} tabs={tabItems} active={activeTab} onchange={(id) => openTab(id as Tab)} class="mb-6" />

  {#if loading}
    <div class="space-y-6">
      <Skeleton height="80px" />
      <Skeleton height="300px" />
    </div>
  {:else if !data}
    <EmptyState icon="MessageCircle" title={m.cfs_load_error()} actionLabel={m.cfs_retry()} onAction={() => void load()} />
  {:else if activeTab === 'messages'}
    {#if !saved.channelId}
      <Callout variant="info" title={m.cfs_setup_title()} class="mb-4">
        <p>{m.cfs_setup_desc()}</p>
        {#snippet actions()}
          <Button size="sm" icon="Gears" onclick={() => openTab('settings')}>{m.cfs_setup_action()}</Button>
        {/snippet}
      </Callout>
    {/if}
    {#if data.confessions.length > 0}
      <p class="text-xs text-on-surface-variant mb-3">{m.cfs_author_hint()}</p>
      <ul class="space-y-3">
        {#each data.confessions as entry (entry.number)}
          {@const status = badge(entry)}
          <li class="bg-surface-container-low/40 border border-outline-variant/30 rounded-xl p-4 space-y-2">
            <div class="flex flex-wrap items-center gap-2 text-xs text-on-surface-variant">
              <span class="font-semibold text-on-surface">#{entry.number}</span>
              <span>{formatDate(entry.createdAt)}</span>
              {#if entry.replies > 0}<span>{m.cfs_replies({ count: entry.replies })}</span>{/if}
              {#if status}<span class="rounded-full px-2 py-0.5 font-semibold {status.tone}">{status.label}</span>{/if}
            </div>
            <p class="whitespace-pre-wrap break-words text-sm {entry.deletedAt ? 'line-through text-on-surface-variant' : 'text-on-surface'}">{entry.content}</p>
          </li>
        {/each}
      </ul>
    {:else if saved.channelId}
      <EmptyState icon="MessageCircle" title={m.cfs_empty()} reason="accumulating" />
    {/if}
  {:else if activeTab === 'reveals'}
    <p class="text-xs text-on-surface-variant mb-3">{m.cfs_reveals_desc()}</p>
    {#if data.reveals.length === 0}
      <EmptyState icon="Eye" title={m.cfs_reveals_empty()} reason="accumulating" />
    {:else}
      <ul class="space-y-3">
        {#each data.reveals as entry (entry.id)}
          <li class="bg-surface-container-low/40 border border-outline-variant/30 rounded-xl p-4 space-y-1 text-sm">
            <p>
              <MemberName userId={entry.revealedBy} name={entry.revealedByName} class="font-semibold" />
              <span class="text-on-surface-variant">
                · {entry.isReply ? m.cfs_reveal_reply({ number: entry.number }) : m.cfs_reveal_confession({ number: entry.number })}
                · {formatDate(entry.createdAt)}
              </span>
            </p>
            <p class="text-on-surface-variant break-words">{entry.reason ?? m.cfs_reveal_no_reason()}</p>
          </li>
        {/each}
      </ul>
    {/if}
  {:else}
    <div class="space-y-6">
      <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
        <h3 class="text-lg font-semibold flex items-center gap-2"><Papicon icon="MessageCircle" size={18} /> {m.cfs_section_channels()}</h3>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
          <Field label={m.cfs_channel_label()}>
            {#snippet children(id)}
              <SearchableSelect {id} bind:value={form.channelId} options={channelOptions} placeholder={m.cfs_no_channel()} disabled={!canManageSettings} />
            {/snippet}
          </Field>
          <Field label={m.cfs_log_label()}>
            {#snippet children(id)}
              <SearchableSelect {id} bind:value={form.logChannelId} options={channelOptions} placeholder={m.cfs_no_channel()} disabled={!canManageSettings} />
            {/snippet}
          </Field>
          {@render delayField(m.cfs_cooldown_label(), 'cooldownSeconds')}
          {@render delayField(m.cfs_reply_cooldown_label(), 'replyCooldownSeconds')}
        </div>
      </section>

      <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
        <h3 class="text-lg font-semibold flex items-center gap-2"><Papicon icon="Shield" size={18} /> {m.cfs_section_moderation()}</h3>
        {@render toggleRow(m.cfs_review_title(), m.cfs_review_desc(), form.reviewEnabled, (value) => (form.reviewEnabled = value))}
        {@render toggleRow(m.cfs_show_author_title(), m.cfs_show_author_desc(), form.showAuthor, (value) => (form.showAuthor = value))}
        {#if needsLog}
          <Callout variant="warning"><p>{m.cfs_log_required()}</p></Callout>
        {/if}
        <p class="text-xs text-on-surface-variant">
          {m.cfs_words_hint()}
          <a href="/security/filters/discord" class="font-semibold underline">{m.cfs_words_link()}</a>
        </p>
      </section>

      <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
        <h3 class="text-lg font-semibold flex items-center gap-2"><Papicon icon="Send" size={18} /> {m.cfs_panel_title()}</h3>
        <p class="text-sm text-on-surface-variant">{m.cfs_panel_desc()}</p>
        <Button icon="Send" loading={posting} disabled={!canManageSettings || !saved.channelId || dirty || posting} onclick={() => void postPanel()}>
          {m.cfs_panel_action()}
        </Button>
        {#if dirty}<p class="text-xs text-on-surface-variant">{m.cfs_panel_save_first()}</p>{/if}
      </section>
    </div>
  {/if}
</ModulePage>
