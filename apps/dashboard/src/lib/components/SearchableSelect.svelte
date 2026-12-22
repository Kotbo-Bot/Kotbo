<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import { SearchableSelect as KotboSearchableSelect, type SearchableOption } from '@kotbo/ui';
  import ChannelSelect from './ChannelSelect.svelte';
  import { resolveChannelOptions } from '../logs/channelGroups';
  import { dashboardStore } from '../stores/dashboard.svelte';
  import { m } from '../i18n';

  let {
    id = '',
    describedBy = undefined,
    value = $bindable<string | null>(null),
    options = [],
    placeholder = '',
    className = '',
    clearable = true,
    disabled = false,
    showId = true,
    onCreate = null,
    onchange,
    oninput,
  }: {
    id?: string;
    describedBy?: string | undefined;
    value?: string | null;
    options?: SearchableOption[];
    placeholder?: string;
    className?: string;
    clearable?: boolean;
    disabled?: boolean;
    showId?: boolean;
    onCreate?: ((name: string) => Promise<{ id: string; name: string } | null>) | null;
    onchange?: (value: string | null) => void;
    oninput?: (value: string | null) => void;
  } = $props();

  // Une liste de salons ou de catégories prend le sélecteur dédié : recherche, catégories, clavier.
  const salons = $derived(
    onCreate
      ? null
      : resolveChannelOptions(options, {
          channels: dashboardStore.state.discordChannels,
          voice: dashboardStore.state.discordVoiceChannels,
          categories: dashboardStore.state.discordCategories,
        }),
  );

  const dispatch = createEventDispatcher<{ change: { value: string | null }; input: { value: string | null } }>();

  function handleChange(next: string | null) {
    onchange?.(next);
    dispatch('change', { value: next });
  }

  function handleInput(next: string | null) {
    oninput?.(next);
    dispatch('input', { value: next });
  }
</script>

{#if salons}
  <ChannelSelect
    channels={salons}
    {id}
    {describedBy}
    {value}
    nullable
    {disabled}
    class="w-full {className}"
    noneLabel={clearable ? m.common_none() : ''}
    {placeholder}
    label={placeholder || m.lg_select_channel_ph()}
    onchange={(next) => {
      value = next;
      handleChange(next);
      handleInput(next);
    }}
  />
{:else}
<KotboSearchableSelect
  {id}
  {describedBy}
  bind:value
  {options}
  {placeholder}
  {className}
  {clearable}
  {disabled}
  {showId}
  {onCreate}
  onchange={handleChange}
  oninput={handleInput}
/>
{/if}
