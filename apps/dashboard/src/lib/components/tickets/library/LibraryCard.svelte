<!--
  Carte d'une réponse type ou d'un article : icône, titre, pastilles, aperçu,
  une jauge d'usage et les actions. Le contenu propre à chacun arrive en snippets.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Button } from '../../ui';
  import ToggleSwitch from '../../ToggleSwitch.svelte';

  let {
    enabled,
    title,
    icon,
    badges,
    preview,
    chips,
    usageLabel,
    usageRatio,
    toggleLabel,
    editLabel,
    duplicateLabel,
    deleteLabel,
    ontoggle,
    onedit,
    onduplicate,
    ondelete,
  }: {
    enabled: boolean;
    title: string;
    icon: Snippet;
    badges?: Snippet;
    preview: string;
    chips?: string[];
    usageLabel: string;
    /** 0 à 1 : part de l'élément le plus utilisé. */
    usageRatio: number;
    toggleLabel: string;
    editLabel: string;
    duplicateLabel: string;
    deleteLabel: string;
    ontoggle: (value: boolean) => void;
    onedit: () => void;
    onduplicate: () => void;
    ondelete: () => void;
  } = $props();
</script>

<article class="library-card group flex flex-col rounded-xl border border-outline-variant/20 bg-surface-container-low/40 p-4 {enabled ? '' : 'opacity-65'}">
  <div class="flex items-start gap-3">
    <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-container text-xl" aria-hidden="true">
      {@render icon()}
    </span>
    <div class="min-w-0 flex-1">
      <h4 class="truncate text-body-sm font-semibold text-on-surface">{title}</h4>
      {#if badges}
        <div class="mt-1 flex flex-wrap items-center gap-1.5">{@render badges()}</div>
      {/if}
    </div>
    <ToggleSwitch size="sm" checked={enabled} onToggle={ontoggle} ariaLabel={toggleLabel} />
  </div>

  <p class="mt-3 line-clamp-3 whitespace-pre-wrap text-xs text-on-surface-variant">{preview}</p>

  {#if chips?.length}
    <div class="mt-3 flex flex-wrap gap-1.5">
      {#each chips as chip (chip)}
        <span class="rounded-md bg-surface-container px-1.5 py-0.5 text-2xs text-on-surface-variant">{chip}</span>
      {/each}
    </div>
  {/if}

  <div class="mt-auto pt-4">
    <div class="mb-1 flex items-center justify-between text-2xs text-on-surface-variant">
      <span>{usageLabel}</span>
    </div>
    <div class="h-1 overflow-hidden rounded-full bg-surface-container" role="presentation">
      <div class="usage-bar h-full rounded-full bg-primary/70" style="width: {Math.round(usageRatio * 100)}%"></div>
    </div>
    <div class="mt-3 flex items-center gap-1.5">
      <Button size="sm" variant="secondary" icon="pencil" onclick={onedit}>{editLabel}</Button>
      <Button size="sm" variant="ghost" icon="copy" aria-label={duplicateLabel} title={duplicateLabel} onclick={onduplicate} />
      <Button size="sm" variant="ghost" icon="trash" class="ml-auto text-error" aria-label={deleteLabel} title={deleteLabel} onclick={ondelete} />
    </div>
  </div>
</article>

<style>
  .library-card {
    transition: border-color 150ms ease, background-color 150ms ease, opacity 150ms ease;
    animation: library-in 220ms ease both;
  }
  .library-card:hover {
    border-color: var(--outline);
  }
  .usage-bar {
    transition: width 300ms ease;
  }
  @keyframes library-in {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .library-card,
    .usage-bar {
      transition: none;
      animation: none;
    }
  }
</style>
