<script lang="ts">
  /** Tous les emojis Discord (Unicode + serveur) : recherche, catégories, un clic copie l'emoji. */
  import { m } from '../../i18n';
  import { toast } from '../../stores/toast.svelte';
  import EmojiPanel from '../EmojiPanel.svelte';
  import SectionCard from '../SectionCard.svelte';

  async function copy(value: string) {
    await navigator.clipboard.writeText(value);
    toast.success(m.studio_emoji_copied({ emoji: value }));
  }
</script>

<SectionCard title={m.studio_tab_emojis()}>
  <p class="mb-3 text-sm text-on-surface-variant">{m.studio_emojis_hint()}</p>
  <div class="max-w-xl overflow-hidden rounded-lg border border-outline-variant">
    <EmojiPanel onpick={copy} />
  </div>
</SectionCard>
