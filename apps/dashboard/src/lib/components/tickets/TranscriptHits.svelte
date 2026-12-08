<!--
  Messages trouvés par la recherche, intégrés sous le salon comme dans Discord
  (@arcscord). Le bloc entier ouvre la transcription ; le mot cherché est surligné.
-->
<script lang="ts">
  import { MessageList } from '@arcscord/discord-ui-svelte';
  import { m } from '../../i18n';
  import { searchHighlight } from '../../actions/searchHighlight';
  import { conversationViews } from '../../discordConversation';
  import { themeStore } from '../../stores/theme.svelte';
  import type { TranscriptHits } from '../../api';
  import DiscordScope from '../discord/DiscordScope.svelte';

  const { hits, query, channel, onopen }: {
    hits: TranscriptHits;
    query: string;
    channel: string;
    onopen: () => void;
  } = $props();

  // Les mentions ne sont pas jointes aux extraits : elles s'affichent telles quelles, le lecteur les nomme.
  const views = $derived(conversationViews({ messages: hits.messages, entities: {}, authors: hits.authors }));
  const more = $derived(hits.total - hits.messages.length);
</script>

<div class="relative rounded-xl overflow-hidden {themeStore.mode === 'light' ? 'bg-[#fbfbfb]' : 'bg-[#313338]'}">
  <button type="button" class="absolute inset-0 z-10 cursor-pointer hover:bg-white/5 transition-colors focus-visible:outline-2 focus-visible:outline-primary" aria-label={m.tkr2_hit_open({ channel })} onclick={onopen}></button>
  <div class="pointer-events-none py-1" use:searchHighlight={query}>
    <DiscordScope class="transcript-hits" entities={{}}>
      <MessageList messages={views} />
    </DiscordScope>
  </div>
  {#if more > 0}
    <p class="pointer-events-none px-4 pb-2.5 text-xs {themeStore.mode === 'light' ? 'text-black/55' : 'text-white/55'}">{m.tkr2_hit_more({ count: more })}</p>
  {/if}
</div>
