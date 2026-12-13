<script lang="ts">
  /** Un emoji du Wrapped : le caractère, ou l'image quand c'est un emoji de serveur. */
  import { isCustomEmoji } from '../../wrapped/format';

  const { value }: { value: string } = $props();
</script>

{#if isCustomEmoji(value)}<img class="wr-emo" src="https://cdn.discordapp.com/emojis/{value}.webp?size=128" alt="emoji" />{:else}{value}{/if}
