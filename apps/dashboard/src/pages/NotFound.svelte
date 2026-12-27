<script lang="ts">
  import { brandingStore } from '../lib/stores/branding.svelte';
  import { pageTitle } from '../lib/pageFocus';
  import { router } from 'tinro';
  import Papicon from '../lib/components/Papicon.svelte';
  import LostReindeer from '../lib/components/seasonal/LostReindeer.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import { authStore } from '../lib/stores/auth.svelte';
  import { searchStore } from '../lib/stores/search.svelte';
  import { feedbackModal } from '../lib/stores/feedbackModal.svelte';
  import { userPrefs } from '../lib/stores/userPreferences.svelte';
  import { prefersReducedMotion } from '../lib/stores/media.svelte';
  import { dashboardSeasonFor } from '@kotbo/shared';
  import { m } from '../lib/i18n';

  /**
   * Une page introuvable guide au lieu de s'excuser : on propose de chercher
   * la bonne page, de revenir a l'accueil, et de signaler le lien casse. Les
   * deux premieres demandent une session ; un visiteur anonyme garde l'accueil.
   */
  const signedIn = $derived(authStore.isAuthenticated);
  // En hiver, l'habillage de saison remplace l'icône par un renne perdu.
  const lostReindeer = $derived(dashboardSeasonFor(new Date()) === 'winter' && userPrefs.prefs.seasonalSkin);
  const animated = $derived(userPrefs.prefs.animationsEnabled && !$prefersReducedMotion);
</script>

<svelte:head><title>{pageTitle(m.nf_title(), brandingStore.brandName)}</title></svelte:head>

<div class="min-h-screen flex flex-col items-center justify-center p-6 text-center">
  {#if lostReindeer}
    <div class="mb-8">
      <LostReindeer {animated} />
    </div>
  {:else}
    <div class="mb-8 p-6 rounded-full bg-surface-variant/20">
      <Papicon name="warning" size={64} class="text-primary" />
    </div>
  {/if}

  <h1 class="text-lg font-bold mb-4">{m.nf_title()}</h1>
  <p class="text-on-surface-variant mb-8 max-w-md">
    {m.nf_desc()}
  </p>

  <div class="flex flex-wrap items-center justify-center gap-2">
    {#if signedIn}
      <Button variant="primary" icon="Search" onclick={() => (searchStore.open = true)}>{m.nf_search()}</Button>
      <Button variant="secondary" icon="home" onclick={() => router.goto('/')}>{m.nf_back_home()}</Button>
    {:else}
      <Button variant="primary" icon="home" onclick={() => router.goto('/')}>{m.nf_back_home()}</Button>
    {/if}
  </div>

  {#if signedIn}
    <button
      type="button"
      class="mt-6 text-sm text-on-surface-variant underline-offset-2 hover:text-on-surface hover:underline"
      onclick={() => feedbackModal.show()}
    >
      {m.nf_report_link()}
    </button>
  {/if}
</div>
