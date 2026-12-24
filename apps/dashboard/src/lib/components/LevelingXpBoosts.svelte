<script lang="ts">
  import { onMount } from 'svelte';
  import { m, dateLocale } from '../i18n';
  import Papicon from './Papicon.svelte';
  import SearchableSelect from './SearchableSelect.svelte';
  import Button from './ui/Button.svelte';
  import { channelDisplayName } from '../channelUtils';
  import { toLocalInputValue } from '../datetimeLocal';
  import { createXpBoost, fetchXpBoosts, stopXpBoost } from '../api/modules';
  import {
    XP_BOOST_LABEL_MAX,
    XP_BOOST_MAX_DAYS,
    XP_BOOST_MAX_MULTIPLIER,
    XP_BOOST_MIN_MULTIPLIER,
    parseXpBoostInput,
    xpBoostStatus,
    type XpBoostError,
  } from '@kotbo/shared';
  import type { DashboardChannel } from '@kotbo/contracts';

  interface Boost {
    id: string;
    multiplier: number;
    startsAt: string;
    endsAt: string;
    label: string | null;
    announceChannelId: string | null;
  }

  const {
    channels,
    disabled = false,
  }: {
    channels: DashboardChannel[];
    disabled?: boolean;
  } = $props();

  let boosts = $state<Boost[]>([]);
  let saving = $state(false);
  let error = $state<string | null>(null);
  let form = $state(emptyForm());

  function emptyForm() {
    // Par défaut : un boost x2 de 48 h qui commence tout de suite.
    return {
      multiplier: 2,
      startsAt: '',
      endsAt: toLocalInputValue(new Date(Date.now() + 48 * 3_600_000)),
      label: '',
      announceChannelId: '',
    };
  }

  const ERROR_MESSAGES: Record<XpBoostError, () => string> = {
    BAD_MULTIPLIER: () => m.lv_boost_err_multiplier({ min: String(XP_BOOST_MIN_MULTIPLIER), max: String(XP_BOOST_MAX_MULTIPLIER) }),
    BAD_PERIOD: () => m.lv_boost_err_period(),
    TOO_LONG: () => m.lv_boost_err_too_long({ days: String(XP_BOOST_MAX_DAYS) }),
  };

  async function load() {
    const data = await fetchXpBoosts().catch(() => null);
    boosts = data?.boosts ?? [];
  }

  onMount(load);

  const toIso = (value: string) => (value ? new Date(value).toISOString() : null);

  async function submit() {
    const draft = {
      multiplier: Number(form.multiplier),
      startsAt: toIso(form.startsAt),
      endsAt: toIso(form.endsAt) ?? '',
      label: form.label,
      announceChannelId: form.announceChannelId || null,
    };
    const check = parseXpBoostInput(draft, new Date());
    if ('error' in check) {
      error = ERROR_MESSAGES[check.error]();
      return;
    }
    error = null;
    saving = true;
    const result = await createXpBoost(draft).catch(() => null);
    saving = false;
    if (result?.boost) {
      form = emptyForm();
      await load();
    }
  }

  async function stop(boost: Boost) {
    if (await stopXpBoost(boost.id)) await load();
  }

  const statusOf = (boost: Boost) => xpBoostStatus({ multiplier: boost.multiplier, startsAt: new Date(boost.startsAt), endsAt: new Date(boost.endsAt) }, new Date());
  const formatDate = (iso: string) => new Date(iso).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' });
  const formatMultiplier = (value: number) => new Intl.NumberFormat(dateLocale(), { maximumFractionDigits: 2 }).format(value);
  const channelName = (id: string | null) => {
    const channel = id ? channels.find((c) => c.id === id) : null;
    return channel ? channelDisplayName(channel) : null;
  };
  const STATUS_LABEL = { active: () => m.lv_boost_status_active(), upcoming: () => m.lv_boost_status_upcoming(), ended: () => m.lv_boost_status_ended() };
  const STATUS_CLASS = { active: 'bg-success/15 text-on-success-container', upcoming: 'bg-primary/10 text-primary', ended: 'bg-surface-container-high text-on-surface-variant' };
</script>

<section class="bg-surface-container-low/30 border border-outline-variant/10 p-8 rounded-xl space-y-6">
  <div class="space-y-1">
    <h3 class="text-xl font-semibold flex items-center gap-3">
      <Papicon icon="Zap" size={20} class="text-primary" />
      {m.lv_boost_title()}
    </h3>
    <p class="text-sm text-on-surface-variant">{m.lv_boost_desc()}</p>
  </div>

  {#if boosts.length > 0}
    <ul class="space-y-2">
      {#each boosts as boost (boost.id)}
        {@const status = statusOf(boost)}
        <li class="flex flex-wrap items-center gap-3 rounded-lg border border-outline-variant/10 bg-surface-container-high/30 px-4 py-3">
          <span class="text-lg font-bold text-primary">x{formatMultiplier(boost.multiplier)}</span>
          <div class="min-w-0 flex-1">
            <p class="text-sm font-semibold truncate">{boost.label ?? m.lv_boost_default_label()}</p>
            <p class="text-xs text-on-surface-variant">
              {m.lv_boost_period({ start: formatDate(boost.startsAt), end: formatDate(boost.endsAt) })}
              {#if channelName(boost.announceChannelId)}
                · {m.lv_boost_announced_in({ channel: channelName(boost.announceChannelId) ?? '' })}
              {/if}
            </p>
          </div>
          <span class="rounded-full px-2.5 py-1 text-2xs font-bold {STATUS_CLASS[status]}">{STATUS_LABEL[status]()}</span>
          {#if status !== 'ended'}
            <Button variant="ghost" size="sm" onclick={() => stop(boost)} {disabled}>
              {status === 'active' ? m.lv_boost_stop() : m.lv_boost_cancel()}
            </Button>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <p class="text-sm text-on-surface-variant">{m.lv_boost_empty()}</p>
  {/if}

  <form class="grid gap-4 sm:grid-cols-2" onsubmit={(event) => { event.preventDefault(); submit(); }}>
    <label class="block">
      <span class="text-xs font-semibold text-on-surface-variant ml-2 mb-1.5 block">{m.lv_boost_multiplier()}</span>
      <input type="number" bind:value={form.multiplier} min={XP_BOOST_MIN_MULTIPLIER} max={XP_BOOST_MAX_MULTIPLIER} step="0.1" {disabled} class="w-full bg-surface-container-high text-sm px-4 py-2.5 rounded-xl border border-field-border focus:ring-1 ring-primary/30 transition-all outline-none" />
    </label>
    <label class="block">
      <span class="text-xs font-semibold text-on-surface-variant ml-2 mb-1.5 block">{m.lv_boost_label()}</span>
      <input type="text" bind:value={form.label} maxlength={XP_BOOST_LABEL_MAX} placeholder={m.lv_boost_label_ph()} {disabled} class="w-full bg-surface-container-high text-sm px-4 py-2.5 rounded-xl border border-field-border focus:ring-1 ring-primary/30 transition-all outline-none" />
    </label>
    <label class="block">
      <span class="text-xs font-semibold text-on-surface-variant ml-2 mb-1.5 block">{m.lv_boost_start()}</span>
      <input
        type="datetime-local"
        bind:value={form.startsAt}
        {disabled}
        class="w-full bg-surface-container-high text-sm px-4 py-2.5 rounded-xl border border-field-border focus:ring-1 ring-primary/30 transition-all outline-none"
      />
      <span class="text-2xs text-on-surface-variant ml-2 mt-1 block">{m.lv_boost_start_hint()}</span>
    </label>
    <label class="block">
      <span class="text-xs font-semibold text-on-surface-variant ml-2 mb-1.5 block">{m.lv_boost_end()}</span>
      <input
        type="datetime-local"
        bind:value={form.endsAt}
        required
        {disabled}
        class="w-full bg-surface-container-high text-sm px-4 py-2.5 rounded-xl border border-field-border focus:ring-1 ring-primary/30 transition-all outline-none"
      />
    </label>
    <div class="sm:col-span-2 space-y-1.5">
      <label for="xpBoostChannel" class="text-xs font-semibold text-on-surface-variant ml-2">{m.lv_boost_channel()}</label>
      <SearchableSelect
        id="xpBoostChannel"
        bind:value={form.announceChannelId}
        options={[{ id: '', name: m.lv_boost_no_announce() }, ...channels.map((c) => ({ id: c.id, name: channelDisplayName(c) }))]}
        placeholder={m.lv_select_placeholder()}
        {disabled}
      />
    </div>
    {#if error}
      <p class="sm:col-span-2 text-xs text-error" role="alert">{error}</p>
    {/if}
    <div class="sm:col-span-2 flex justify-end">
      <Button type="submit" variant="primary" size="sm" loading={saving} disabled={disabled || saving}>{m.lv_boost_create()}</Button>
    </div>
  </form>
</section>
