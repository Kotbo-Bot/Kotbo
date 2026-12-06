<script lang="ts">
  /**
   * Barre de réactions d'une slide du Wrapped serveur : six emojis, un compteur chacun, ton choix mis en avant.
   * La bascule est optimiste ; un échec la remet comme avant et le dit.
   */
  import { WRAPPED_REACTION_EMOJIS } from '../../api/wrapped';
  import { m, dateLocale } from '../../i18n';
  import { toast } from '../../stores/toast.svelte';
  import type { WrappedReactions } from '../../stores/wrappedReactions.svelte';
  import { compactCount, countOf, isMine } from '../../wrapped/reactions';

  const { reactions, slideId, inline = false }: { reactions: WrappedReactions; slideId: string; inline?: boolean } = $props();

  const NAMES: Record<string, () => string> = {
    '🔥': () => m.wr_react_fire(), '😍': () => m.wr_react_love(), '😂': () => m.wr_react_laugh(),
    '😮': () => m.wr_react_wow(), '👏': () => m.wr_react_applause(), '❤️': () => m.wr_react_heart(),
  };
  const locale = $derived(dateLocale());

  async function press(emoji: string) {
    if (!(await reactions.toggle(slideId, emoji))) toast.error(m.wr_react_error());
  }
</script>

<div class="wr-react" class:inline role="group" aria-label={m.wr_react_group()}>
  {#each WRAPPED_REACTION_EMOJIS as emoji (emoji)}
    {@const count = countOf(reactions.state, slideId, emoji)}
    {@const mine = isMine(reactions.state, slideId, emoji)}
    <button
      type="button"
      aria-pressed={mine}
      aria-label={m.wr_react_item({ name: NAMES[emoji]?.() ?? emoji, count })}
      disabled={reactions.busy(slideId, emoji)}
      onclick={() => press(emoji)}
    >
      <span class="e" aria-hidden="true">{emoji}</span>
      {#if count > 0}<span class="n" aria-hidden="true">{compactCount(count, locale)}</span>{/if}
    </button>
  {/each}
</div>
