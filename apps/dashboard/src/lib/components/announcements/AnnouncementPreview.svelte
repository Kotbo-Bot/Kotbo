<script lang="ts">
  import { m } from '../../i18n';
  import { Avatar, Markdown, MessageFrame, MessageHeader, type MessageAuthor } from '@arcscord/discord-ui-svelte';
  import type { CardDesign, CardKind } from '@kotbo/shared/welcomeCard';
  import CardCanvas from '../welcome/CardCanvas.svelte';
  import DiscordScope from '../discord/DiscordScope.svelte';
  import { toPreviewMarkdown } from '../discord/previewEntities.svelte';

  interface Props {
    time: string;
    text: string;
    /** Carte image sous le message, comme celle que le bot génère. */
    card?: { design: CardDesign; imageUrl: string | null; kind: CardKind } | null;
  }

  let { time, text, card = null }: Props = $props();

  const botAuthor: MessageAuthor = {
    id: 'kotbo',
    displayName: 'Kotbo',
    avatarUrl: '/favicon.svg',
    bot: true,
  };

  const timestamp = $derived.by(() => {
    const match = time.match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return new Date().toISOString();
    const date = new Date();
    date.setHours(Number(match[1]), Number(match[2]), 0, 0);
    return date.toISOString();
  });

  const prepared = $derived(toPreviewMarkdown(text));
</script>

<div class="space-y-1.5">
  <span class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_discord_preview()}</span>
  <DiscordScope class="announcement-preview" entities={prepared.entities}>
    <MessageFrame>
      {#snippet avatar()}<Avatar author={botAuthor} />{/snippet}
      {#snippet header()}<MessageHeader author={botAuthor} {timestamp} />{/snippet}
      {#if prepared.markdown}
        <Markdown content={prepared.markdown} />
      {/if}
      {#if card}
        <div class="mt-2 w-full max-w-sm">
          <CardCanvas design={card.design} imageUrl={card.imageUrl} kind={card.kind} />
        </div>
      {/if}
    </MessageFrame>
  </DiscordScope>
</div>

<style>
  :global(.arcscord-discord-ui.announcement-preview) {
    border-radius: 0.75rem;
    padding: 0.5rem 0;
  }
</style>
