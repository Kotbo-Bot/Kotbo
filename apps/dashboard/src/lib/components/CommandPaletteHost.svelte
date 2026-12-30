<script lang="ts">
  /** Les raccourcis de la recherche, sans la palette : elle se télécharge à sa première ouverture. */
  import { userPrefs } from '../stores/userPreferences.svelte';
  import { searchStore } from '../stores/search.svelte';
  import { serverSwitcherStore } from '../stores/serverSwitcher.svelte';
  import { onboardingStore } from '../stores/tutorial.svelte';

  let opened = $state(false);
  $effect(() => {
    if (searchStore.open) opened = true;
  });

  /**
   * « / » et Ctrl+K ouvrent la meme recherche. Ils visaient avant un champ de
   * la barre laterale (`.sidebar input`) qui n'existait plus, et un double
   * Ctrl+K basculait sur la palette : deux recherches, deux gestes, pour les
   * memes pages. La barre laterale n'a plus de champ ; tout passe par ici.
   */
  function handleGlobalKeydown(e: KeyboardEvent) {
    const active = document.activeElement;
    const isEditing = active && (
      active.tagName === 'INPUT' ||
      active.tagName === 'TEXTAREA' ||
      active.getAttribute('contenteditable') === 'true'
    );

    const isSlash = userPrefs.prefs.singleKeyShortcuts && e.key === '/' && !searchStore.open && !isEditing;
    const isCtrlK = (e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K');
    if (!isSlash && !isCtrlK) return;

    e.preventDefault();
    serverSwitcherStore.close();
    if (isCtrlK) onboardingStore.markShortcutUsed();
    searchStore.toggle();
  }
</script>

<svelte:window onkeydown={handleGlobalKeydown} />

{#if opened}
  {#await import('./CommandPalette.svelte') then module}
    {@const CommandPalette = module.default}
    <CommandPalette />
  {/await}
{/if}
