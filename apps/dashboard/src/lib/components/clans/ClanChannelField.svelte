<script lang="ts">
  import ChannelSelect from '../ChannelSelect.svelte';
  import { Field } from '../ui';
  import { postableChannels, type ClanChannel } from './clanOptions';

  let {
    id,
    label,
    hint = '',
    value = $bindable(),
    channels,
    noneLabel,
    disabled = false,
  }: {
    id: string;
    label: string;
    hint?: string;
    value: string | null;
    channels: ClanChannel[];
    /** Ce que « aucun salon » veut dire pour ce réglage. */
    noneLabel: string;
    disabled?: boolean;
  } = $props();
</script>

<Field {id} {label} {hint}>
  {#snippet children(id, describedBy)}
    <ChannelSelect {id} {describedBy} class="w-full" channels={postableChannels(channels)} bind:value nullable {noneLabel} placeholder={noneLabel} {label} {disabled} />
  {/snippet}
</Field>
