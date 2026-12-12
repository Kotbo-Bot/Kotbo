<script lang="ts">
  /** Cartes inclinées empilées : un grand nombre, un titre, une précision. */
  const { cards, d = 1 }: { cards: ReadonlyArray<{ big: string; title: string; sub: string }>; d?: number } = $props();
  const ROT = [-2.5, 2, -1.5, 1.5];
</script>

<div class="stack">
  {#each cards as card, i (card.title)}
    <div class="r" style="--d:{d + i}">
      <div class="cd" style="--rot:{ROT[i % 4]}deg"><b>{card.big}</b><span>{card.title}</span><small>{card.sub}</small></div>
    </div>
  {/each}
</div>
