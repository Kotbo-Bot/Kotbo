<!--
  Lecteur de transcription intégré à l'onglet : la conversation complète dans une
  fenêtre, avec recherche dans les messages, participants cliquables (fiche membre)
  et lien vers la page publique.
-->
<script lang="ts">
  import { publicOrigin } from '../../publicPaths';
  import { MessageList } from '@arcscord/discord-ui-svelte';
  import { m, dateLocale } from '../../i18n';
  import { searchHighlight } from '../../actions/searchHighlight';
  import { dashboardFetch, type TranscriptSummary } from '../../api';
  import { conversationOf, conversationViews, EMPTY_CONVERSATION, type DiscordApiMessage, type DiscordConversation } from '../../discordConversation';
  import { memberCaseModal } from '../../stores/memberCaseModal.svelte';
  import { themeStore } from '../../stores/theme.svelte';
  import { toast } from '../../stores/toast.svelte';
  import Papicon from '../Papicon.svelte';
  import Modal from '../Modal.svelte';
  import Button from '../ui/Button.svelte';
  import Callout from '../ui/Callout.svelte';
  import DiscordScope from '../discord/DiscordScope.svelte';

  const { transcript, query = '', canDelete = false, onclose, ondelete }: {
    transcript: TranscriptSummary | null;
    /** Recherche de la liste : préremplit la recherche dans la conversation. */
    query?: string;
    canDelete?: boolean;
    onclose: () => void;
    ondelete: (transcript: TranscriptSummary) => void;
  } = $props();

  /** Messages affichés par tranche : un gros salon s'ouvre sans bloquer la fenêtre. */
  const PAGE_SIZE = 200;

  let conversation = $state<DiscordConversation>(EMPTY_CONVERSATION);
  let loading = $state(false);
  let failed = $state(false);
  let search = $state('');
  let visibleCount = $state(PAGE_SIZE);
  let loadSeq = 0;

  $effect(() => {
    const target = transcript;
    if (!target) return;
    search = query;
    visibleCount = PAGE_SIZE;
    conversation = EMPTY_CONVERSATION;
    failed = false;
    loading = true;
    const seq = ++loadSeq;
    void (async () => {
      try {
        const res = await dashboardFetch(`/tickets/transcripts/${target.id}`);
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        if (seq === loadSeq) conversation = conversationOf(data.conversation);
      } catch {
        if (seq === loadSeq) failed = true;
      } finally {
        if (seq === loadSeq) loading = false;
      }
    })();
  });

  /** Texte lisible d'un message : contenu, titre et description de ses embeds. */
  function textOf(message: DiscordApiMessage): string {
    return [message.content, ...(message.embeds ?? []).flatMap((embed) => [embed.title, embed.description])]
      .filter((part): part is string => typeof part === 'string')
      .join('\n')
      .toLowerCase();
  }

  const needle = $derived(search.trim().toLowerCase());
  const views = $derived.by(() => {
    const all = conversationViews(conversation);
    return needle ? all.filter((_, index) => textOf(conversation.messages[index]).includes(needle)) : all;
  });
  const shown = $derived(views.slice(0, visibleCount));
  const remaining = $derived(Math.max(0, views.length - visibleCount));

  /** Auteurs distincts, dans l'ordre d'apparition. Les transcriptions historiques n'ont pas d'identifiant Discord réel. */
  const participants = $derived.by(() => {
    const seen = new Map<string, { id: string; name: string; real: boolean }>();
    for (const message of conversation.messages) {
      const id = message.author.id;
      if (seen.has(id)) continue;
      const name = conversation.authors[id]?.displayName || message.author.global_name || message.author.username;
      seen.set(id, { id, name, real: /^\d{15,25}$/.test(id) });
    }
    return [...seen.values()];
  });

  async function copyLink(target: TranscriptSummary) {
    try {
      await navigator.clipboard.writeText(`${publicOrigin()}/transcripts/${target.id}`);
      toast.success(m.tkr2_link_copied());
    } catch {
      toast.error(m.tkr2_link_copy_failed());
    }
  }

  const period = $derived(
    transcript?.startTime && transcript.endTime
      ? `${new Date(transcript.startTime).toLocaleDateString(dateLocale())} → ${new Date(transcript.endTime).toLocaleDateString(dateLocale())}`
      : m.e1_tickets_period_all(),
  );
  const subtitle = $derived(
    transcript ? m.tkr2_reader_sub({ period, date: new Date(transcript.createdAt).toLocaleDateString(dateLocale()) }) : '',
  );
</script>

<Modal open={!!transcript} onClose={onclose} title={transcript ? `#${transcript.channelName}` : ''} {subtitle} size="xl">
  {#if transcript}
    <div class="flex flex-col gap-3">
      {#if participants.length > 0}
        <ul class="flex flex-wrap items-center gap-1.5" aria-label={m.tkr2_participants()}>
          {#each participants as person (person.id)}
            <li>
              {#if person.real && memberCaseModal.canOpen}
                <button type="button" class="inline-flex items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-low px-2.5 py-1 text-xs font-medium text-on-surface hover:bg-surface-container transition-colors" aria-label={m.tkr2_member_open({ name: person.name })} onclick={() => void memberCaseModal.show(person.id, person.name)}>
                  <Papicon icon="user" size={12} />{person.name}
                </button>
              {:else}
                <span class="inline-flex items-center gap-1.5 rounded-full border border-outline-variant px-2.5 py-1 text-xs font-medium text-on-surface-variant">
                  <Papicon icon="user" size={12} />{person.name}
                </span>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}

      <label class="relative block">
        <span class="sr-only">{m.tkr2_reader_search_ph()}</span>
        <span class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-on-surface-variant"><Papicon icon="search" size={14} /></span>
        <input type="search" class="input w-full pl-9" placeholder={m.tkr2_reader_search_ph()} bind:value={search} />
      </label>

      {#if failed}
        <Callout variant="danger">{m.tkr2_reader_error()}</Callout>
      {:else if loading}
        <div class="flex items-center justify-center py-16" role="status" aria-label={m.common_loading()}>
          <div class="w-8 h-8 rounded-full border-4 border-primary border-t-transparent animate-spin"></div>
        </div>
      {:else}
        <p class="text-2xs text-on-surface-variant tabular-nums">{m.tkr2_reader_count({ count: views.length })}</p>
        <div class="max-h-[55vh] overflow-y-auto rounded-xl {themeStore.mode === 'light' ? 'bg-[#fbfbfb]' : 'bg-[#313338]'}" role="log" aria-label={m.e1_tickets_transcripts_title()}>
          {#if views.length === 0}
            <p class="p-6 text-sm text-on-surface-variant">{m.tkr2_reader_no_match({ query: search.trim() })}</p>
          {:else}
            <div use:searchHighlight={search}>
              <DiscordScope class="transcript-reader" entities={conversation.entities}>
                <MessageList messages={shown} showDateSeparators />
              </DiscordScope>
            </div>
            {#if remaining > 0}
              <div class="flex justify-center p-3">
                <Button size="sm" onclick={() => (visibleCount += PAGE_SIZE)}>{m.d7_ts_show_more({ count: Math.min(PAGE_SIZE, remaining) })}</Button>
              </div>
            {/if}
          {/if}
        </div>
      {/if}
    </div>
  {/if}

  {#snippet footer()}
    {#if transcript}
      <div class="flex w-full items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Button href="/transcripts/{transcript.id}" target="_blank" icon="external-link">{m.tkr2_open_tab()}</Button>
          <Button icon="copy" onclick={() => copyLink(transcript)}>{m.tkr2_copy_link()}</Button>
        </div>
        {#if canDelete}
          <Button variant="danger" icon="trash" onclick={() => ondelete(transcript)}>{m.common_delete()}</Button>
        {/if}
      </div>
    {/if}
  {/snippet}
</Modal>
