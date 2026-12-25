<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { MARKET_BLOCKED_ITEMS_MAX, MARKET_SETTING_RANGES, type MarketSettingNumber, type MarketSettings, type MarketSettingSwitch } from '@kotbo/shared';
  import { fetchDiscordChannels, fetchMarketSettings, updateMarketSettings } from '../../api';
  import { stripCustomEmoji } from '../../emojiParser';
  import { changedSettings } from '../../marketplace/changedSettings';
  import { m } from '../../i18n';
  import { toast } from '../../stores/toast.svelte';
  import { unsavedChanges } from '../../stores/unsavedChanges.svelte';
  import EmptyState from '../EmptyState.svelte';
  import MultiSelect from '../MultiSelect.svelte';
  import Papicon from '../Papicon.svelte';
  import SearchableSelect from '../SearchableSelect.svelte';
  import Skeleton from '../Skeleton.svelte';
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import Field from '../ui/Field.svelte';

  const { canManage }: { canManage: boolean } = $props();

  type NumberField = { key: MarketSettingNumber; label: () => string; hint: () => string };
  const SALE_FIELDS: NumberField[] = [
    { key: 'marketplaceTaxPercent', label: m.eco_market_tax, hint: m.eco_market_tax_hint },
    { key: 'marketMaxDurationHours', label: m.mar_set_duration, hint: m.mar_set_duration_hint },
    { key: 'marketMaxListings', label: m.mar_set_max_listings, hint: m.mar_set_max_listings_hint },
    { key: 'marketMinUnitPrice', label: m.mar_set_min_price, hint: m.mar_set_min_price_hint },
    { key: 'marketMaxUnitPrice', label: m.mar_set_max_price, hint: m.mar_set_max_price_hint },
  ];
  const AUCTION_FIELDS: NumberField[] = [
    { key: 'marketBidStepPercent', label: m.mar_set_bid_step, hint: m.mar_set_bid_step_hint },
    { key: 'marketAntiSnipeMin', label: m.mar_set_snipe, hint: m.mar_set_snipe_hint },
  ];

  let loading = $state(true);
  let saved = $state<MarketSettings | null>(null);
  let form = $state<MarketSettings | null>(null);
  let items = $state<{ id: string; name: string }[]>([]);
  let channels = $state<{ id: string; name: string }[]>([]);

  const dirty = $derived(!!form && !!saved && JSON.stringify(form) !== JSON.stringify(saved));
  const channelOptions = $derived([
    { id: '', name: m.mar_set_channel_none() },
    ...channels.map((channel) => ({ id: channel.id, name: `#${channel.name}` })),
  ]);

  const copy = (config: MarketSettings): MarketSettings => ({ ...config, marketBlockedItemIds: [...config.marketBlockedItemIds] });

  function apply(config: MarketSettings) {
    saved = config;
    form = copy(config);
  }

  function reset() {
    if (saved) form = copy(saved);
  }

  async function load() {
    loading = true;
    const [data, found] = await Promise.all([fetchMarketSettings().catch(() => null), fetchDiscordChannels().catch(() => null)]);
    if (data) {
      items = data.items.map((item) => ({ id: item.id, name: `${stripCustomEmoji(item.emoji)} ${item.name}`.trim() }));
      apply(data.config);
    }
    channels = found?.textChannels ?? [];
    loading = false;
  }

  /** Appelé par la barre « Modifications non enregistrées » du layout. */
  async function save(): Promise<boolean> {
    if (!form || !saved) return false;
    if (form.marketMinUnitPrice > form.marketMaxUnitPrice) {
      toast.error(m.api_err_mar_price_range());
      return false;
    }
    const result = await updateMarketSettings(changedSettings($state.snapshot(form), saved));
    if (!result) return false;
    apply(result.config);
    return true;
  }

  $effect(() => {
    if (dirty && canManage) {
      untrack(() => unsavedChanges.register({ id: 'marketplace', label: m.mar_unsaved(), onSave: save, onReset: reset }));
    } else if (!dirty) {
      untrack(() => unsavedChanges.release('marketplace'));
    }
  });

  onMount(load);
  onDestroy(() => unsavedChanges.release('marketplace'));
</script>

{#snippet heading(icon: string, title: string, description: string)}
  <div class="border-b border-outline-variant/15 pb-3">
    <h3 class="text-lg font-semibold flex items-center gap-2"><Papicon {icon} size={18} /> {title}</h3>
    <p class="text-xs text-on-surface-variant mt-1">{description}</p>
  </div>
{/snippet}

{#snippet numberField(settings: MarketSettings, { key, label, hint }: NumberField)}
  <Field id="market-{key}" label={label()} hint={hint()}>
    {#snippet children(id, describedBy)}
      <input
        {id}
        aria-describedby={describedBy}
        type="number"
        class="input w-full"
        min={MARKET_SETTING_RANGES[key].min}
        max={MARKET_SETTING_RANGES[key].max}
        step="1"
        bind:value={settings[key]}
        disabled={!canManage}
      />
    {/snippet}
  </Field>
{/snippet}

{#snippet switchRow(settings: MarketSettings, key: MarketSettingSwitch, label: string, hint: string)}
  <div class="flex items-start justify-between gap-4">
    <div>
      <p class="text-sm font-semibold">{label}</p>
      <p class="text-xs text-on-surface-variant">{hint}</p>
    </div>
    <ToggleSwitch checked={settings[key]} onToggle={(value) => (settings[key] = value)} disabled={!canManage} ariaLabel={label} />
  </div>
{/snippet}

{#if loading}
  <Skeleton height="420px" />
{:else if !form}
  <EmptyState icon="alert-triangle" title={m.mar_load_error()} actionLabel={m.common_retry()} onAction={load} />
{:else}
  {@const settings = form}
  <div class="space-y-6">
    <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
      {@render heading('shopping-bag', m.mar_set_sales_title(), m.mar_set_sales_desc())}
      <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5">
        {#each SALE_FIELDS as field (field.key)}{@render numberField(settings, field)}{/each}
      </div>
      <Field id="market-blocked" label={m.mar_set_blocked()} hint={m.mar_set_blocked_hint({ max: MARKET_BLOCKED_ITEMS_MAX })}>
        {#snippet children(id, describedBy)}
          <MultiSelect {id} {describedBy} bind:values={settings.marketBlockedItemIds} options={items} disabled={!canManage} />
        {/snippet}
      </Field>
    </section>

    <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
      {@render heading('gavel', m.mar_set_auctions_title(), m.mar_set_auctions_desc())}
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-5">
        {#each AUCTION_FIELDS as field (field.key)}{@render numberField(settings, field)}{/each}
      </div>
      {@render switchRow(settings, 'marketLockBidAuctions', m.mar_set_lock(), m.mar_set_lock_hint())}
    </section>

    <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
      {@render heading('bell', m.mar_set_news_title(), m.mar_set_news_desc())}
      {@render switchRow(settings, 'marketDmEnabled', m.mar_set_dm(), m.mar_set_dm_hint())}
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-5">
        <Field id="market-channel" label={m.mar_set_channel()} hint={m.mar_set_channel_hint()}>
          {#snippet children(id, describedBy)}
            <SearchableSelect
              {id}
              {describedBy}
              value={settings.marketAnnounceChannelId ?? ''}
              onchange={(value) => (settings.marketAnnounceChannelId = value || null)}
              options={channelOptions}
              disabled={!canManage}
            />
          {/snippet}
        </Field>
        {#if settings.marketAnnounceChannelId}
          {@render numberField(settings, { key: 'marketBigSalePrice', label: m.mar_set_big_sale, hint: m.mar_set_big_sale_hint })}
        {/if}
      </div>
      {#if settings.marketAnnounceChannelId}
        {@render switchRow(settings, 'marketAnnounceListings', m.mar_set_announce_listings(), m.mar_set_announce_listings_hint())}
      {/if}
    </section>
  </div>
{/if}
