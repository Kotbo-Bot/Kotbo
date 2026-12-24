<script lang="ts">
  /** Tous les emojis Discord (Unicode + serveur) : recherche, catégories, un clic copie l'emoji. */
  import { m } from '../../i18n';
  import { toast } from '../../stores/toast.svelte';
  import EmojiPanel from '../EmojiPanel.svelte';

  async function copy(value: string) {
    await navigator.clipboard.writeText(value);
    toast.success(m.studio_emoji_copied({ emoji: value }));
  }
</script>

<section class="section-card flex h-[calc(100dvh-12rem)] min-h-[34rem] flex-col gap-3 p-4">
  <p class="text-sm text-on-surface-variant">{m.studio_emojis_hint()}</p>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-outline-variant">
    <EmojiPanel fill onpick={copy} />
  </div>
</section>
