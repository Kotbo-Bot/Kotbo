<!--
  Lecture publique d'une transcription partagée par lien à jeton (/t/:token).
  Lecture seule ; le serveur a déjà retiré, masqué et pseudonymisé ce qu'il fallait.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { MessageList } from '@arcscord/discord-ui-svelte';
  import { API_BASE_URL, fetchPublicTranscript, type PublicTranscript } from '../lib/api';
  import Papicon from '../lib/components/Papicon.svelte';
  import DiscordScope from '../lib/components/discord/DiscordScope.svelte';
  import TranscriptEntries from '../lib/components/transcripts/TranscriptEntries.svelte';
  import { conversationOf, conversationViews } from '../lib/discordConversation';
  import { dateLocale, m } from '../lib/i18n';
  import { themeStore } from '../lib/stores/theme.svelte';
  import type { LogTranscriptEntry } from '../lib/api/transcripts';

  const { token } = $props<{ token: string }>();

  let transcript = $state<PublicTranscript | null>(null);
  let problem = $state<'login' | 'gone' | 'notFound' | 'error' | null>(null);
  let loading = $state(true);

  const loginUrl = $derived(`${API_BASE_URL}/api/auth/discord/login?returnTo=${encodeURIComponent(`/t/${token}`)}`);
  const isLogs = $derived(transcript?.meta.kind === 'logs');
  const entries = $derived<LogTranscriptEntry[]>(isLogs ? ((transcript?.data.entries as LogTranscriptEntry[] | undefined) ?? []) : []);
  const conversation = $derived(
    transcript && !isLogs ? conversationOf((transcript.data as { conversation?: object }).conversation ?? transcript.data) : null,
  );
  const views = $derived(conversation ? conversationViews(conversation).slice(0, 500) : []);
  const messages = $derived(
    problem === 'login' ? m.tl_pub_login_required()
      : problem === 'gone' ? m.tl_pub_gone()
        : problem === 'notFound' ? m.tl_pub_not_found()
          : problem === 'error' ? m.tl_pub_error()
            : '',
  );
  const dark = $derived(themeStore.mode !== 'light');

  onMount(async () => {
    const result = await fetchPublicTranscript(token);
    if (result.status === 'ok') transcript = result.transcript;
    else problem = result.status;
    loading = false;
  });
</script>

<svelte:head><title>{transcript?.meta.title || m.tl_pub_title()}</title></svelte:head>

<div class="fixed inset-0 flex h-full w-full flex-col overflow-y-auto {dark ? 'bg-[#313338] text-white/80' : 'bg-[#fbfbfb] text-black/70'}">
  {#if loading}
    <div class="flex h-full items-center justify-center" role="status" aria-label={m.common_loading()}>
      <div class="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent"></div>
    </div>
  {:else if problem}
    <div class="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
      <p class="text-sm" role="alert">{messages}</p>
      {#if problem === 'login'}
        <a href={loginUrl} class="btn btn-primary"><Papicon icon="discord" size={18} />{m.d7_ts_login_discord()}</a>
      {/if}
    </div>
  {:else if transcript}
    {@const meta = transcript.meta}
    <main class="mx-auto flex w-full max-w-[900px] flex-col gap-4 p-6">
      <header class="flex flex-col gap-1">
        <h1 class="text-xl font-semibold">{meta.title || m.tl_pub_title()}</h1>
        {#if meta.startTime && meta.endTime}
          <p class="text-xs opacity-70">{m.tl_viewer_sub({ from: new Date(meta.startTime).toLocaleString(dateLocale()), to: new Date(meta.endTime).toLocaleString(dateLocale()), count: meta.messageCount })}</p>
        {/if}
      </header>

      {#if meta.gaps.length > 0}
        <p class="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm" role="note">{m.tl_gap_banner({ date: new Date(meta.gaps[0].before).toLocaleString(dateLocale()) })}</p>
      {/if}
      {#if meta.notes}
        <p class="whitespace-pre-wrap rounded-lg border border-outline-variant/40 px-4 py-3 text-sm">{meta.notes}</p>
      {/if}

      <section class="overflow-hidden rounded-xl border border-outline-variant/40" aria-label={m.tl_entries_label()}>
        {#if isLogs}
          {#if entries.length === 0}
            <p class="p-6 text-sm opacity-70">{m.tl_no_entries()}</p>
          {:else}
            <TranscriptEntries {entries} />
          {/if}
        {:else if conversation}
          {#if views.length === 0}
            <p class="p-6 text-sm opacity-70">{m.tl_no_entries()}</p>
          {:else}
            <DiscordScope class="transcript-view" entities={conversation.entities}>
              <MessageList messages={views} showDateSeparators />
            </DiscordScope>
          {/if}
        {/if}
      </section>
    </main>
  {/if}
</div>
