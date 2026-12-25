<script lang="ts">
  /**
   * Le cadre du parcours de configuration.
   *
   * Il ne porte que ce qui vaut pour tous les ecrans : qui parle, ou l'on en
   * est, de quoi revenir, de quoi changer d'avis. Pas de barre laterale, pas
   * d'en-tete de tableau de bord, aucune page a atteindre - il n'y a rien a
   * naviguer tant que rien n'est monte.
   *
   * Trois dispositions, et c'est l'alternance qui fait le rythme :
   *
   * - `centered` pour les ecrans qui n'ont rien a montrer : une colonne, la
   *   question, les reponses. C'est la disposition d'origine.
   * - `split` pour le cas general : question a gauche, apercu Discord a droite,
   *   qui se met a jour pendant qu'on regle. Personne ne juge un message
   *   d'accueil a travers ses accolades, ni une couleur dans une pastille.
   * - `stage` pour les trois moments ou l'on ne repond a rien : le montage du
   *   serveur, la demonstration de moderation, le recapitulatif. Plein ecran,
   *   sans question, sans colonne - on regarde.
   *
   * Un parcours entierement en deux colonnes serait aussi plat qu'un parcours
   * entierement centre. Ces bascules sont la seule mise en scene du produit
   * avant qu'on le paie.
   *
   * La progression suit les ecrans reellement retenus, pas la liste complete :
   * une piste decochee disparait de la barre. On lit le parcours qu'on s'est
   * choisi, pas celui qu'on aurait pu prendre.
   */
  import type { Snippet } from 'svelte';
  import { fly } from 'svelte/transition';
  import { m } from '../../i18n';
  import { brandingStore } from '../../stores/branding.svelte';
  import { pageTitle } from '../../pageFocus';
  import { authStore } from '../../stores/auth.svelte';
  import { wizard } from '../../stores/onboardingWizard.svelte';
  import { PHASES, phaseOf, stepDefinition, sound } from '../../onboarding';
  import Papicon from '../Papicon.svelte';
  import KotboMark from './KotboMark.svelte';
  import { router } from 'tinro';
  import { completeOnboarding } from '../../api';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { settleSaves } from '../../onboarding/backgroundSave';

  const {
    title,
    lead,
    children,
    preview,
    footer,
    canGoBack = true,
    /** Remplace l'en-tete de titre par le contenu, pour les ecrans qui se rendent seuls. */
    bare = false,
    /**
     * Force la disposition, quand l'ecran en change en cours de route.
     *
     * La structure est en `split` tant qu'on regarde ce qui va etre pose, puis
     * bascule en `stage` pendant le montage : c'est le meme ecran, et c'est bien
     * deux moments differents.
     */
    layout,
    /** Ouvre l'ecran de selection des pistes. Masque sur cet ecran meme. */
    onEditTracks,
  }: {
    title?: string;
    lead?: string;
    children?: Snippet;
    preview?: Snippet;
    footer?: Snippet;
    canGoBack?: boolean;
    bare?: boolean;
    layout?: 'centered' | 'split' | 'stage';
    onEditTracks?: () => void;
  } = $props();

  const definition = $derived(stepDefinition(wizard.step));
  // Une disposition en deux colonnes sans rien a mettre a droite laisse une
  // colonne vide : c'est l'apercu fourni qui tranche, pas la seule declaration.
  const effective = $derived(
    layout ?? (definition.layout === 'split' && !preview ? 'centered' : definition.layout)
  );

  const selectedGuild = $derived(
    authStore.guilds.find((guild) => guild.id === authStore.selectedGuildId)
  );

  const guildIconUrl = $derived(
    selectedGuild?.icon
      ? `https://cdn.discordapp.com/icons/${selectedGuild.id}/${selectedGuild.icon}.png?size=64`
      : null
  );

  const steps = $derived(wizard.steps);
  const index = $derived(wizard.index);
  const currentPhase = $derived(phaseOf(wizard.step));

  /**
   * Les phases a afficher, avec leurs ecrans retenus.
   *
   * Une phase dont toutes les pistes ont ete decochees n'a plus aucun ecran :
   * elle sort de la barre entierement, sinon on afficherait un intitule pour
   * une portion de parcours qui n'existe pas.
   */
  const visiblePhases = $derived(
    PHASES
      .map((phase) => ({
        key: phase.key,
        label: phase.label(),
        steps: steps.filter((step) => phaseOf(step) === phase.key),
      }))
      .filter((phase) => phase.steps.length > 0)
  );

  let soundOn = $state(sound.enabled);

  let footerEl = $state<HTMLElement>();

  /** Entrée = l'action principale, sauf quand le focus a déjà son propre usage. */
  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.repeat || event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('a, button, input, textarea, select, summary, [contenteditable="true"], [role="dialog"]')) return;
    footerEl?.querySelector<HTMLButtonElement>('.btn-primary:not(:disabled)')?.click();
  }

  /**
   * Quitter sans perdre : ce qui est validé est déjà écrit, le tableau de bord
   * propose de finir le reste. Sans cette sortie, on ferme l'onglet.
   * La mise en service est déjà la fin.
   */
  const canDefer = $derived(wizard.step !== 'checkout');
  let deferring = $state(false);

  async function defer() {
    if (deferring) return;
    deferring = true;
    try {
      // Au mieux : un échec ne doit pas retenir quelqu'un qui veut partir.
      await settleSaves();
      await completeOnboarding(undefined, { deferred: true });
      await dashboardStore.refresh();
      router.goto('/');
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : m.obx_wc_defer_failed());
    } finally {
      deferring = false;
    }
  }

  // La largeur du cadre suit la disposition : deux colonnes ont besoin de
  // place, une question seule se lit mieux serree.
  const frame = $derived(
    effective === 'centered' ? 'max-w-2xl' : effective === 'split' ? 'max-w-6xl' : 'max-w-5xl'
  );
</script>

<svelte:window {onkeydown} />

<svelte:head><title>{pageTitle(title ?? '', brandingStore.brandName)}</title></svelte:head>

<div class="min-h-screen bg-background text-on-background flex flex-col">
  <!-- ── En-tête : identité, serveur, sortie ──────────────────────────────── -->
  <header class="shrink-0 border-b border-outline-variant bg-surface-container-lowest/70 backdrop-blur-md">
    <!-- Largeur fixe : dans le cadre étroit, les boutons recouvraient le nom du serveur. -->
    <div class="mx-auto w-full max-w-5xl px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3">
      <div class="flex items-center gap-2.5 min-w-0">
        <KotboMark size={26} />
        <span class="hidden sm:inline font-semibold tracking-tight text-on-surface shrink-0">Kotbo</span>
        {#if selectedGuild}
          <Papicon icon="plus" size={11} class="shrink-0 text-on-surface-variant" />
          <span class="flex items-center gap-1.5 min-w-0">
            {#if guildIconUrl}
              <img src={guildIconUrl} alt="" class="w-5 h-5 rounded-full shrink-0 object-cover" />
            {:else}
              <span class="w-5 h-5 rounded-full shrink-0 bg-surface-container text-on-surface-variant text-[10px] font-bold flex items-center justify-center">
                {selectedGuild.name.slice(0, 1).toUpperCase()}
              </span>
            {/if}
            <span class="text-body-sm font-medium text-on-surface-variant truncate">
              {selectedGuild.name}
            </span>
          </span>
        {/if}
      </div>

      <div class="shrink-0 flex items-center gap-2">
        {#if onEditTracks}
          <button
            type="button"
            onclick={onEditTracks}
            class="btn btn-ghost btn-sm"
          >
            <Papicon icon="list-checks" size={13} />
            <span class="hidden md:inline">{m.onb_tracks_edit()}</span>
          </button>
        {/if}

        {#if canDefer}
          <button type="button" onclick={defer} disabled={deferring} class="btn btn-tonal btn-sm" title={m.onb_defer_hint()}>
            <Papicon icon="clock" size={13} />
            {m.obx_wc_defer()}
          </button>
        {/if}

        <!-- Le son est actif par defaut, et se coupe d'un clic. Le reglage est
             retenu par navigateur : personne n'a a le recouper a chaque visite. -->
        <button
          type="button"
          onclick={() => { soundOn = sound.toggle(); }}
          class="btn btn-ghost btn-sm px-2"
          title={soundOn ? m.onb_shell_sound_on() : m.onb_shell_sound_off()}
          aria-label={soundOn ? m.onb_shell_sound_on() : m.onb_shell_sound_off()}
          aria-pressed={soundOn}
        >
          <Papicon icon={soundOn ? 'volume-2' : 'volume-x'} size={15} />
        </button>

        <a
          href="/servers"
          class="btn btn-ghost btn-sm"
        >
          <Papicon icon="arrow-left-right" size={13} />
          <span class="hidden sm:inline">{m.sbx_switch_server()}</span>
        </a>
      </div>
    </div>
  </header>

  <!-- ── Progression, par phases ──────────────────────────────────────────── -->
  <div class="shrink-0 border-b border-outline-variant bg-surface-container-low/50">
    <div class="mx-auto w-full {frame} px-6 py-3 transition-[max-width] duration-300">
      <div class="flex items-center gap-3">
        {#each visiblePhases as phase (phase.key)}
          <div class="flex-1 min-w-0 flex items-center gap-1" style="flex-grow: {phase.steps.length}">
            {#each phase.steps as step (step)}
              {@const position = steps.indexOf(step)}
              <div
                class="h-1.5 flex-1 rounded-full transition-colors duration-500
                {position < index
                  ? 'bg-primary'
                  : position === index
                    ? 'bg-primary/65'
                    : 'bg-outline-variant'}"
              ></div>
            {/each}
          </div>
        {/each}
      </div>

      <div class="mt-2 flex items-baseline justify-between gap-3">
        <p class="text-xs font-semibold text-primary truncate">
          {visiblePhases.find((phase) => phase.key === currentPhase)?.label ?? ''}
        </p>
        <p class="text-2xs font-medium tabular-nums text-on-surface-variant shrink-0">
          {definition.label()} · {index + 1}/{wizard.total}
        </p>
      </div>
    </div>
  </div>

  <!-- ── L'écran ──────────────────────────────────────────────────────────── -->
  <main class="flex-1 mx-auto w-full {frame} px-6 py-9 sm:py-12 transition-[max-width] duration-300">
    <!-- La clef sur l'etape rejoue la transition a chaque changement d'ecran :
         sans elle, Svelte reutilise le bloc et rien ne bouge. -->
    {#key wizard.step}
      {#if effective === 'stage'}
        <!-- Plein ecran : ni titre ni colonne. Ce qu'on regarde se suffit. -->
        <div in:fly={{ y: 12, duration: 320 }}>
          {@render children?.()}
        </div>

      {:else if effective === 'split'}
        <div in:fly={{ y: 10, duration: 260 }} class="grid gap-8 lg:gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] items-start">
          <div class="min-w-0">
            {#if !bare && title}
              <div class="flex items-center gap-2.5 mb-3">
                <span class="w-8 h-8 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
                  <Papicon icon={definition.icon} size={15} />
                </span>
                <span class="text-xs font-semibold text-on-surface-variant">
                  {definition.label()}
                </span>
              </div>

              <h1 class="text-2xl sm:text-[28px] leading-tight font-semibold tracking-tight text-on-surface font-headline">
                {title}
              </h1>
              {#if lead}
                <p class="mt-2.5 text-[15px] text-on-surface-variant leading-relaxed">{lead}</p>
              {/if}
            {/if}

            <div class={bare || !title ? '' : 'mt-8'}>
              {@render children?.()}
            </div>
          </div>

          <!-- L'apercu suit le defilement : sur un ecran de reglement ou de
               boutique, la colonne de gauche est plus longue que l'ecran, et un
               apercu reste en haut ne montre plus rien de ce qu'on modifie. -->
          <aside class="min-w-0 lg:sticky lg:top-6">
            <p class="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-on-surface-variant">
              <Papicon icon="eye" size={12} />
              {m.onb_shell_preview_hint()}
            </p>
            {@render preview?.()}
          </aside>
        </div>

      {:else}
        <div in:fly={{ y: 10, duration: 260 }}>
          {#if !bare && title}
            <div class="flex items-center gap-2.5 mb-3">
              <span class="w-8 h-8 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
                <Papicon icon={definition.icon} size={15} />
              </span>
              <span class="text-xs font-semibold text-on-surface-variant">
                {definition.label()}
              </span>
            </div>

            <h1 class="text-2xl sm:text-[28px] leading-tight font-semibold tracking-tight text-on-surface font-headline">
              {title}
            </h1>
            {#if lead}
              <p class="mt-2.5 text-[15px] text-on-surface-variant leading-relaxed">{lead}</p>
            {/if}
          {/if}

          <div class={bare || !title ? '' : 'mt-8'}>
            {@render children?.()}
          </div>
        </div>
      {/if}
    {/key}
  </main>

  <!-- ── Pied : retour et action ──────────────────────────────────────────── -->
  <!-- Collé en bas : sur un écran long, « Continuer » ne doit pas se chercher. -->
  <footer bind:this={footerEl} class="wizard-footer shrink-0 border-t border-outline-variant bg-surface-container-lowest/90 backdrop-blur-md">
    <div class="mx-auto w-full {frame} px-4 sm:px-6 py-3 sm:py-4 flex flex-wrap items-center justify-between gap-2 sm:gap-4 transition-[max-width] duration-300">
      {#if canGoBack && !wizard.isFirst}
        <button
          type="button"
          onclick={() => wizard.back()}
          class="btn btn-ghost btn-sm"
        >
          <Papicon icon="ChevronLeft" size={14} />
          {m.ppf_back_short()}
        </button>
      {:else}
        <span></span>
      {/if}

      <div class="flex flex-1 flex-wrap items-center justify-end gap-2 sm:gap-3">
        {@render footer?.()}
      </div>
    </div>
  </footer>
</div>

<style>
  .wizard-footer {
    position: sticky;
    bottom: 0;
    z-index: 20;
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }
</style>
