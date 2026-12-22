<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import {
    ARCHIPELAGO_SEA_SIZES,
    DEFAULT_ARCHIPELAGO_SETTINGS,
    type ArchipelagoSeaSize,
    type ArchipelagoSettings,
  } from '@kotbo/shared';
  import { fetchArchipelagoData, fetchDiscordChannels, updateArchipelagoConfig, type ArchipelagoData } from '../lib/api';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { unsavedChanges } from '../lib/stores/unsavedChanges.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import EmptyState from '../lib/components/EmptyState.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import SearchableSelect from '../lib/components/SearchableSelect.svelte';
  import UserDisplay from '../lib/components/UserDisplay.svelte';
  import Field from '../lib/components/ui/Field.svelte';
  import { StatTile } from '../lib/components/ui';
  import { m, dateLocale } from '../lib/i18n';

  const SIZE_LABELS: Record<ArchipelagoSeaSize, { name: () => string; desc: () => string }> = {
    SMALL: { name: m.arcp_size_small, desc: m.arcp_size_small_desc },
    MEDIUM: { name: m.arcp_size_medium, desc: m.arcp_size_medium_desc },
    LARGE: { name: m.arcp_size_large, desc: m.arcp_size_large_desc },
  };

  let loading = $state(true);
  let data = $state<ArchipelagoData | null>(null);
  let saved = $state<ArchipelagoSettings>({ ...DEFAULT_ARCHIPELAGO_SETTINGS });
  let form = $state<Omit<ArchipelagoSettings, 'announceChannelId'> & { announceChannelId: string }>({
    ...DEFAULT_ARCHIPELAGO_SETTINGS,
    announceChannelId: '',
  });
  let channels = $state<Array<{ id: string; name: string }>>([]);

  const canManageSettings = $derived(
    !!dashboardStore.state.featureAccess?.archipelago?.canConfigure || !!dashboardStore.state.access?.canManageSettings,
  );
  const dirty = $derived(
    form.seaSize !== saved.seaSize || (form.announceChannelId || null) !== saved.announceChannelId,
  );
  const channelOptions = $derived([
    { id: '', name: m.arcp_channel_none() },
    ...channels.map((channel) => ({ id: channel.id, name: `#${channel.name}` })),
  ]);
  const formatDate = (iso: string) => new Intl.DateTimeFormat(dateLocale(), { dateStyle: 'long' }).format(new Date(iso));

  function resetForm() {
    form = { ...saved, announceChannelId: saved.announceChannelId ?? '' };
  }

  function applyConfig(config: ArchipelagoSettings) {
    saved = config;
    resetForm();
  }

  async function load() {
    loading = true;
    data = await fetchArchipelagoData();
    if (data) applyConfig(data.config);
    loading = false;
  }

  /** Appelé par la barre « Modifications non enregistrées » du layout. */
  async function save(): Promise<boolean> {
    const result = await updateArchipelagoConfig({
      seaSize: form.seaSize,
      announceChannelId: form.announceChannelId || null,
    });
    if (!result) return false;
    applyConfig(result.config);
    return true;
  }

  $effect(() => {
    if (dirty && canManageSettings) {
      untrack(() => unsavedChanges.register({ id: 'archipelago', label: m.arcp_unsaved(), onSave: save, onReset: resetForm }));
    } else if (!dirty) {
      untrack(() => unsavedChanges.release('archipelago'));
    }
  });

  onMount(async () => {
    const [, found] = await Promise.all([load(), fetchDiscordChannels().catch(() => null)]);
    channels = found?.textChannels ?? [];
  });
  onDestroy(() => unsavedChanges.release('archipelago'));
</script>

{#snippet heading(icon: string, title: string, description: string)}
  <div class="border-b border-outline-variant/15 pb-3">
    <h3 class="text-lg font-semibold flex items-center gap-2"><Papicon {icon} size={18} /> {title}</h3>
    <p class="text-xs text-on-surface-variant mt-1">{description}</p>
  </div>
{/snippet}

<ModulePage title={m.nav_archipelago()} description={m.arcp_desc()} icon="route" featureKey="archipelago">
  {#if loading}
    <div class="space-y-6">
      <Skeleton height="180px" />
      <Skeleton height="320px" />
    </div>
  {:else if !data}
    <EmptyState icon="route" title={m.arcp_load_error()} actionLabel={m.arcp_retry()} onAction={load} />
  {:else}
    <div class="space-y-6">
      <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
        {#if data.sea}
          {@const sea = data.sea}
          {@render heading('Route', m.arcp_sea_title({ name: sea.name }), sea.completedAt
            ? m.arcp_sea_done({ date: formatDate(sea.completedAt) })
            : m.arcp_sea_since({ number: sea.number, size: SIZE_LABELS[sea.size].name(), date: formatDate(sea.startedAt) }))}
          <div class="space-y-2">
            <div class="flex items-baseline justify-between gap-3 text-sm">
              <span class="text-on-surface-variant">{m.arcp_explored()}</span>
              <span class="font-semibold">{sea.percent} %</span>
            </div>
            <div
              class="h-2.5 rounded-full bg-surface-container-high overflow-hidden"
              role="progressbar"
              aria-label={m.arcp_explored()}
              aria-valuemin="0"
              aria-valuemax="100"
              aria-valuenow={sea.percent}
            >
              <div class="h-full rounded-full bg-primary" style:width="{sea.percent}%"></div>
            </div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <StatTile icon="Users" tone="bg-primary/10 text-primary" value={sea.sailors} label={m.arcp_stat_sailors()} />
            <StatTile icon="MapPin" tone="bg-success/10 text-on-success-container" value="{sea.islands.found} / {sea.islands.total}" label={m.arcp_stat_islands()} />
            <StatTile icon="Lightbulb" tone="bg-warning/10 text-on-warning-container" value="{sea.lighthouses.lit} / {sea.lighthouses.total}" label={m.arcp_stat_lighthouses()} />
          </div>
        {:else}
          <EmptyState icon="route" title={m.arcp_sea_empty_title()} description={m.arcp_sea_empty_desc()} />
        {/if}
      </section>

      <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
        {@render heading('Settings', m.arcp_settings_title(), m.arcp_settings_desc())}
        <fieldset class="space-y-2" disabled={!canManageSettings}>
          <legend class="field-label">{m.arcp_size_label()}</legend>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {#each ARCHIPELAGO_SEA_SIZES as size (size)}
              <label
                class="flex items-start gap-3 rounded-xl border p-4 cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary
                  {form.seaSize === size ? 'border-primary bg-primary/5' : 'border-outline-variant/40'}"
              >
                <input type="radio" name="arc-size" value={size} bind:group={form.seaSize} class="accent-primary mt-0.5" />
                <span>
                  <span class="block text-sm font-semibold">{SIZE_LABELS[size].name()}</span>
                  <span class="block text-xs text-on-surface-variant mt-0.5">{SIZE_LABELS[size].desc()}</span>
                </span>
              </label>
            {/each}
          </div>
          <p class="field-hint">{m.arcp_size_hint()}</p>
        </fieldset>

        <div class="max-w-md">
          <Field id="arc-channel" label={m.arcp_channel_label()} hint={m.arcp_channel_hint()}>
            {#snippet children(id, describedBy)}
              <SearchableSelect {id} {describedBy} bind:value={form.announceChannelId} options={channelOptions} disabled={!canManageSettings} />
            {/snippet}
          </Field>
        </div>
      </section>

      {#if data.sea}
        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
          {@render heading('Award', m.arcp_top_title(), m.arcp_top_desc())}
          {#if data.leaderboard.length === 0}
            <p class="text-sm text-on-surface-variant">{m.arcp_top_empty()}</p>
          {:else}
            <ol class="divide-y divide-outline-variant/20">
              {#each data.leaderboard as entry, index (entry.userId)}
                <li class="flex items-center gap-3 py-2.5">
                  <span class="w-6 text-sm font-semibold text-on-surface-variant text-right">{index + 1}</span>
                  <div class="flex-1 min-w-0"><UserDisplay userId={entry.userId} name={entry.displayName} avatarUrl={entry.avatarUrl} size="sm" /></div>
                  <span class="text-sm font-semibold">{m.arcp_renown({ count: entry.renown })}</span>
                </li>
              {/each}
            </ol>
          {/if}
        </section>
      {/if}
    </div>
  {/if}
</ModulePage>
