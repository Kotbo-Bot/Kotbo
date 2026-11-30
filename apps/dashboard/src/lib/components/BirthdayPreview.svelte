<script lang="ts">
  /**
   * Annonce d'anniversaire telle qu'elle tombera dans le salon : texte seul, ou
   * mentions au-dessus d'un embed coloré, avec l'image et le bouton de vœux.
   * Même mise en forme que `buildAnnouncement` côté bot.
   */
  import { ActionRow, Button, Embed, Markdown, type EmbedView } from '@arcscord/discord-ui-svelte';
  import DiscordScope from './discord/DiscordScope.svelte';

  const {
    text,
    mentions,
    embedEnabled,
    embedColor,
    imageUrl,
    wishLabel,
  }: {
    /** Texte du message, variables déjà remplies. */
    text: string;
    /** Mentions des membres fêtés, posées au-dessus d'un embed. */
    mentions: string;
    embedEnabled: boolean;
    embedColor: string;
    imageUrl: string;
    /** Libellé du bouton de vœux, vide sans bouton. */
    wishLabel: string;
  } = $props();

  const image = $derived(imageUrl.startsWith('https://') ? { id: 'image', url: imageUrl, alt: '' } : undefined);

  const embed = $derived<EmbedView | null>(
    embedEnabled
      ? { id: 'preview', description: text, color: embedColor || undefined, image }
      : image
        ? { id: 'preview', image }
        : null,
  );
</script>

<DiscordScope class="birthday-preview">
  <div class="message-content"><Markdown content={embedEnabled ? mentions : text} /></div>
  {#if embed}
    <Embed {embed} />
  {/if}
  {#if wishLabel}
    <!-- Bouton du bot : ButtonStyle.Primary. -->
    <ActionRow>
      <Button label={wishLabel} variant="primary" />
    </ActionRow>
  {/if}
</DiscordScope>

<style>
  :global(.arcscord-discord-ui.birthday-preview) {
    border-radius: 0.75rem;
    padding: 1rem;
  }

  .message-content {
    margin-bottom: 0.375rem;
  }
</style>
