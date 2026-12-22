<!--
  Aperçu du message que le bot publie pour un journal, selon le format choisi.

  Il passe par `renderLogEmbedJson`, la même fonction que le bot au moment
  d'envoyer : ce qu'on voit ici est ce qui arrive dans le salon. `entry` est un
  embed au format JSON Discord ; sans lui, un exemple de sanction.
-->
<script lang="ts">
  import { renderLogEmbedJson, type LogEmbedJson, type LogFormat } from '@kotbo/shared';
  import { Avatar, Embed, Markdown, MessageFrame, MessageHeader, type EmbedView, type MessageAuthor } from '@arcscord/discord-ui-svelte';
  import { m } from '../../i18n';
  import DiscordScope from '../discord/DiscordScope.svelte';

  const { format, entry }: { format: LogFormat; entry?: LogEmbedJson } = $props();

  const sample = $derived<LogEmbedJson>({
    title: m.lgs_prev_title(),
    author: { name: m.lgs_prev_author() },
    description: m.lgs_prev_desc(),
    color: 0xb23a2e,
    fields: [
      { name: m.lgs_prev_status(), value: m.lgs_prev_status_value(), inline: true },
      { name: m.lgs_prev_duration(), value: m.lgs_prev_duration_value(), inline: true },
      { name: m.lgs_prev_channel(), value: '#journal-staff', inline: true },
    ],
    footer: { text: 'Kotbo' },
  });

  const rendered = $derived(renderLogEmbedJson(entry ?? sample, format));

  const embed = $derived<EmbedView | null>(
    rendered.embed
      ? {
          id: 'log-preview',
          title: rendered.embed.title,
          description: rendered.embed.description,
          color: rendered.embed.color !== undefined ? `#${rendered.embed.color.toString(16).padStart(6, '0')}` : undefined,
          author: rendered.embed.author ? { name: rendered.embed.author.name } : undefined,
          footer: rendered.embed.footer ? { text: rendered.embed.footer.text } : undefined,
          fields: (rendered.embed.fields ?? []).map((f, i) => ({ id: `f${i}`, name: f.name, value: f.value, inline: f.inline })),
        }
      : null,
  );

  const author: MessageAuthor = { id: 'log-preview-bot', displayName: 'Kotbo', avatarUrl: '/favicon.svg', bot: true };
  const timestamp = new Date().toISOString();
</script>

<div role="img" aria-label={m.lgs_prev_aria()}>
  <DiscordScope class="log-preview">
    <MessageFrame>
      {#snippet avatar()}<Avatar {author} />{/snippet}
      {#snippet header()}<MessageHeader {author} {timestamp} />{/snippet}
      {#if rendered.content}
        <Markdown content={rendered.content} />
      {/if}
      {#if embed}
        <Embed {embed} />
      {/if}
    </MessageFrame>
  </DiscordScope>
</div>

<style>
  :global(.arcscord-discord-ui.log-preview) {
    border-radius: 0.75rem;
    padding: 0.75rem 0.5rem;
  }
</style>
