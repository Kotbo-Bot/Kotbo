<script lang="ts">
  import { MultiSelect as KotboMultiSelect } from '@kotbo/ui';
  import ChannelSelect from './ChannelSelect.svelte';
  import { resolveChannelOptions } from '../logs/channelGroups';
  import { dashboardStore } from '../stores/dashboard.svelte';
  import { m } from '../i18n';

  let {
    values = $bindable<string[]>([]),
    options = [],
    placeholder = undefined,
    disabled = false,
    accentClass = 'bg-primary/20 text-primary border-primary/40',
    id = '',
    describedBy = undefined,
    onchange,
  }: {
    values?: string[];
    options?: Array<{ id: string; name: string }>;
    placeholder?: string | undefined;
    disabled?: boolean;
    accentClass?: string;
    id?: string;
    describedBy?: string | undefined;
    onchange?: (values: string[]) => void;
  } = $props();

  const salons = $derived(
    resolveChannelOptions(options, {
      channels: dashboardStore.state.discordChannels,
      voice: dashboardStore.state.discordVoiceChannels,
      categories: dashboardStore.state.discordCategories,
    }),
  );
</script>

{#if salons}
  <ChannelSelect multiple channels={salons} bind:values {disabled} {id} {describedBy} label={placeholder || m.lgs_ch_add()} {onchange} />
{:else}
  <KotboMultiSelect bind:values {options} {placeholder} {disabled} {accentClass} {id} {describedBy} {onchange} />
{/if}
