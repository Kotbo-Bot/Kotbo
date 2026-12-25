<script lang="ts">
  /**
   * Prise en main : ce qu'il reste a faire, et par quoi commencer.
   *
   * Cette page etait une liste de cases a cocher qu'on ouvrait une fois, jamais
   * deux. C'est le sort de toute checklist qui ne dit pas ce qu'on gagne a la
   * remplir : on lit « salon de logs : a faire », on ne sait pas si c'est grave,
   * et on referme.
   *
   * Trois changements, dans cet ordre d'importance :
   *
   * - les prochaines actions passent en tete, en trois cartes. Pas la liste
   *   complete : les trois points qui manquent le plus, avec ce qu'ils
   *   apportent et un lien qui y mene. On ouvre la page en sachant quoi faire
   *   dans la minute.
   * - ce qu'on a laisse de cote pendant le parcours de configuration est
   *   rappele. Quelqu'un qui a decoche « L'economie » a l'ecran 3 ne savait pas
   *   encore ce que Kotbo faisait ; un mois plus tard, il le sait, et rien ne le
   *   lui reproposait.
   * - le renvoi vers la page « Reprise » disparait : la detection des autres
   *   bots se fait maintenant dans le parcours, avant que Kotbo ne pose quoi que
   *   ce soit. La proposer ici revenait a la proposer trop tard.
   *
   * Elle lit toujours la configuration reelle plutot qu'un compteur d'etapes
   * franchies : un reglage efface redevient « a faire », ce qu'un tutoriel
   * lineaire ne saurait pas montrer.
   *
   * La mise en place du serveur - poser salons, roles et modules d'un coup -
   * vivait sur sa propre page. C'etait le meme moment coupe en deux : on montait
   * la structure d'un cote, on decouvrait de l'autre ce qu'il restait a regler,
   * sans que rien ne dise dans quel ordre. Elle est desormais un bloc, replie
   * une fois faite puisqu'elle ne se relance pas.
   */
  import { onMount } from 'svelte';
  import { m } from '../lib/i18n';
  import { authStore } from '../lib/stores/auth.svelte';
  import { navigationStore } from '../lib/stores/navigation.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import { fetchSetupJourney } from '../lib/api';
  import { setupStepTitle, setupStepWhy, startSetupGuide } from '../lib/home/setupGuides';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import SectionCard from '../lib/components/SectionCard.svelte';
  import RefreshButton from '../lib/components/RefreshButton.svelte';
  import LoadingHint from '../lib/components/LoadingHint.svelte';
  import EmptyState from '../lib/components/EmptyState.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import { wizard } from '../lib/stores/onboardingWizard.svelte';
  import { TRACKS, type TrackKey } from '../lib/onboarding';
  import ServerTemplatePanel from '../lib/components/ServerTemplatePanel.svelte';
  import QuickSetupHub from '../lib/components/onboarding/QuickSetupHub.svelte';

  import { errorMessage } from '@kotbo/shared';
  type Step = {
    key: string;
    group: 'essentiel' | 'moderation' | 'engagement';
    label: string;
    why: string;
    done: boolean;
    href: string;
    detail?: string;
  };

  let steps = $state<Step[]>([]);
  let progress = $state({ done: 0, total: 0 });
  let loading = $state(true);

  /**
   * La mise en place ne se relance pas : une fois faite, son formulaire n'est
   * plus qu'une archive et n'a pas a pousser le parcours hors de l'ecran. Il
   * reste depliable, l'admin devant pouvoir revoir ce qui a ete pose.
   *
   * `null` tant que le bloc n'a pas rendu son etat : le repli ne se decide
   * qu'une fois, sinon un rechargement du plan refermerait ce que l'admin
   * vient d'ouvrir.
   */
  let templateApplied = $state<boolean | null>(null);
  let templateOpen = $state(true);

  // Poser des salons demande les droits d'administration : un moderateur n'y
  // verrait qu'un formulaire refuse.
  const canBuildServer = $derived(navigationStore.isAdmin);

  const GROUPS: { key: Step['group']; title: () => string; description: () => string; icon: string }[] = [
    {
      key: 'essentiel',
      title: m.setup_group_essential,
      description: m.setup_group_essential_desc,
      icon: 'star',
    },
    {
      key: 'moderation',
      title: m.setup_group_moderation,
      description: m.setup_group_moderation_desc,
      icon: 'shield',
    },
    {
      key: 'engagement',
      title: m.setup_group_engagement,
      description: m.setup_group_engagement_desc,
      icon: 'users',
    },
  ];

  const percent = $derived(progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0);
  const remaining = $derived(steps.filter((s) => !s.done));
  /** Les trois qui manquent le plus. L'ordre des groupes est l'ordre conseille. */
  const nextActions = $derived(remaining.slice(0, 3));

  /**
   * Ou aller pour configurer une piste laissee de cote.
   *
   * Le parcours de configuration ne se rouvre pas une fois clos - c'est le bot
   * qui en decide, et il a raison : rejouer la pose de structure sur un serveur
   * monte doublerait des salons. On renvoie donc vers la page qui fait le meme
   * travail, en plus complet.
   */
  const TRACK_PAGES: Record<TrackKey, string> = {
    structure: '/setup#structure',
    moderation: '/security',
    logs: '/logs',
    greeting: '/announcement',
    rules: '/regulation',
    tickets: '/tickets',
    levels: '/leveling',
    economy: '/economy',
    animation: '/quests',
    staff: '/staff-management/members',
    mcp: '/mcp-settings',
  };

  /**
   * Ce qu'on n'a pas coche pendant le parcours.
   *
   * Lu dans le store du parcours, qui garde la selection meme une fois le
   * parcours clos. Vide tant qu'on n'a rien coche - un serveur active avant
   * l'existence du menu de pistes n'a rien laisse de cote, il n'a jamais eu le
   * choix, et lui presenter onze modules comme des oublis serait faux.
   */
  const skippedTracks = $derived.by(() => {
    if (!wizard.tracksChosen) return [];
    const kept = new Set(wizard.tracks);
    return TRACKS.filter((track) => !kept.has(track.key));
  });

  /**
   * Une etape a faire ouvre sa page en montrant le champ, comme depuis
   * l'accueil. Le lien reste un vrai lien : clic molette et Ctrl+clic ouvrent
   * toujours la page dans un onglet, sans guidage.
   */
  function guideTo(event: MouseEvent, step: { key: string; label: string; href: string }) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    // tinro intercepte les liens sur `window` sans regarder `defaultPrevented` :
    // sans cet arret, il naviguerait une seconde fois vers la meme page.
    event.stopPropagation();
    startSetupGuide(step);
  }


  async function load() {
    if (!authStore.selectedGuildId) return;
    loading = true;
    try {
      const data = await fetchSetupJourney();
      steps = data?.steps ?? [];
      progress = data?.progress ?? { done: 0, total: 0 };
      void navigationStore.refreshSetupStatus();
    } catch (err) {
      toast.error(errorMessage(err) || m.setup_err_load());
      steps = [];
    } finally {
      loading = false;
    }
  }

  function onTemplateLoaded(state: { applied: boolean }): void {
    if (templateApplied !== null) return;
    templateApplied = state.applied;
    templateOpen = !state.applied;
  }

  /**
   * Les salons poses cochent plusieurs points du parcours : il est relu.
   *
   * Le bloc, lui, reste ouvert : il vient de servir, le replier escamoterait le
   * compte-rendu de ce qui a ete cree. Il se repliera a la visite suivante.
   */
  function onTemplateApplied(): void {
    templateApplied = true;
    void load();
  }

  onMount(load);

  $effect(() => {
    const guildId = authStore.selectedGuildId;
    if (!guildId) return;
    // L'etat du bloc appartient au serveur affiche : le garder ferait passer la
    // mise en place d'un serveur pour celle du suivant.
    templateApplied = null;
    templateOpen = true;
    void load();
  });
</script>

<ModulePage
  title={m.setup_page_title()}
  description={m.setup_page_desc()}
  icon="compass"
  featureKey="settings"
>
  {#snippet actions()}
    <RefreshButton onclick={load} loading={loading} />
  {/snippet}

  {#if loading && steps.length === 0}
    <LoadingHint context="config" />
  {:else if steps.length === 0}
    <EmptyState icon="compass" title={m.setup_unavailable_title()} description={m.setup_unavailable_desc()} actionLabel={m.setup_retry()} actionIcon="RefreshCw" onAction={load} />
  {:else}
    <div class="space-y-4">
      <!-- Une ligne d'avancement plutot qu'un anneau de 110px : l'anneau
           virait a l'orange des 50 %, comme une alerte, et sa phrase
           « Le prochain : ... » repetait la premiere carte juste au-dessus. -->
      <div class="flex items-center gap-3">
        <div
          class="h-1.5 flex-1 rounded-full bg-surface-container-high overflow-hidden"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={progress.total}
          aria-valuenow={progress.done}
          aria-label={m.setup_progress()}
        >
          <div class="h-full rounded-full bg-primary transition-[width] duration-500" style="width: {percent}%"></div>
        </div>
        <p class="shrink-0 text-body-sm text-on-surface-variant">
          {#if remaining.length === 0}
            <span class="font-medium text-success">{m.setup_all_done()}</span>
          {:else}
            <span class="font-medium text-on-surface">{m.setup_progress_count({ done: progress.done, total: progress.total })}</span>
          {/if}
        </p>
      </div>

      <!-- ── Les trois prochaines actions ───────────────────────────────── -->
      {#if nextActions.length > 0}
        <div class="grid gap-3.5 sm:grid-cols-3">
          {#each nextActions as action, index (action.key)}
            <a
              href={action.href}
              onclick={(event) => guideTo(event, action)}
              class="section-card group p-4 flex flex-col justify-between gap-3 transition-transform active:scale-[0.99]
              {index === 0 ? 'ring-1 ring-primary/40' : ''}"
            >
              <div>
                <div class="flex items-center justify-between gap-2 mb-2.5">
                  <span class="w-7 h-7 rounded-full flex items-center justify-center shrink-0
                    {index === 0 ? 'bg-primary text-on-primary' : 'bg-primary/12 text-primary'}">
                    <Papicon icon="arrow-right" size={13} />
                  </span>
                  {#if index === 0}
                    <span class="text-2xs font-semibold px-2.5 py-0.5 rounded-full bg-primary/12 text-primary">
                      {m.setup_do_now()}
                    </span>
                  {/if}
                </div>

                <p class="text-sm font-semibold text-on-surface leading-tight group-hover:text-primary transition-colors">{setupStepTitle(action)}</p>
                <p class="mt-1 text-xs text-on-surface-variant leading-relaxed">{setupStepWhy(action)}</p>
              </div>
              {#if action.detail}
                <div>
                  <span class="text-2xs px-2.5 py-0.5 rounded-full bg-error/10 text-on-error-container font-medium inline-block">
                    {m.setup_missing({ detail: action.detail })}
                  </span>
                </div>
              {/if}
            </a>
          {/each}
        </div>
      {/if}

      <!-- ── Monter le serveur (replié par défaut pour garder la page compacte) ── -->
      {#if canBuildServer}
        <section id="structure" class="scroll-mt-6">
          <SectionCard
            title={m.st_title()}
            description={m.st_description()}
            icon="layers"
          >
            {#snippet actions()}
              <button aria-expanded={templateOpen}
                type="button"
                onclick={() => (templateOpen = !templateOpen)}
                class="btn btn-tonal btn-sm"
              >
                {templateOpen ? m.setup_hide() : templateApplied ? m.setup_review() : m.st_title()}
              </button>
            {/snippet}

            {#if !templateOpen}
              <p class="text-body-sm text-on-surface-variant leading-relaxed">
                {templateApplied ? m.setup_structure_done() : m.st_description()}
              </p>
            {/if}

            <!-- Toujours monté, même replié : c'est lui qui charge le plan, et
                 donc lui qui dit si la mise en place a déjà eu lieu. -->
            <div class:hidden={!templateOpen}>
              <ServerTemplatePanel onLoaded={onTemplateLoaded} onApplied={onTemplateApplied} />
            </div>
          </SectionCard>
        </section>
      {/if}

      <!-- ── Étapes par groupe + configurations rapides (grille 2 colonnes) ── -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {#each GROUPS as group (group.key)}
          {@const groupSteps = steps.filter((s) => s.group === group.key)}
          {#if groupSteps.length > 0}
            {@const groupDone = groupSteps.filter((s) => s.done).length}
            <SectionCard title={group.title()} description={group.description()} icon={group.icon} flush>
              {#snippet actions()}
                <span class="text-2xs px-2.5 py-0.5 rounded-full font-semibold tabular-nums
                  {groupDone === groupSteps.length ? 'bg-success/10 text-on-success-container' : 'bg-surface-container text-on-surface-variant'}">
                  {groupDone}/{groupSteps.length}
                </span>
              {/snippet}

              <ul class="divide-y divide-outline-variant">
                {#each groupSteps as step (step.key)}
                  <li>
                    <a
                      href={step.href}
                      onclick={(event) => { if (!step.done) guideTo(event, step); }}
                      class="flex items-start gap-3 px-4 py-2.5 transition-colors hover:bg-surface-hover group
                      {step.done ? 'opacity-75' : ''}"
                    >
                      <div class="w-6 h-6 shrink-0 rounded-full flex items-center justify-center mt-0.5
                        {step.done ? 'bg-success/15 text-on-success-container' : 'bg-primary/15 text-primary'}">
                        <Papicon icon={step.done ? 'check' : 'arrow-right'} size={13} />
                      </div>

                      <div class="min-w-0 flex-1">
                        <div class="flex items-center gap-2 flex-wrap">
                          <span class="text-body-sm font-semibold {step.done ? 'text-on-surface-variant' : 'text-on-surface group-hover:text-primary transition-colors'}">
                            {setupStepTitle(step)}
                          </span>
                          {#if !step.done && step.detail}
                            <span class="text-2xs px-2 py-0.5 rounded-full bg-error/10 text-on-error-container font-medium">
                              {m.setup_missing({ detail: step.detail })}
                            </span>
                          {:else if step.done && step.detail}
                            <span class="text-2xs px-2 py-0.5 rounded-full bg-surface-container text-on-surface-variant">
                              {step.detail}
                            </span>
                          {/if}
                        </div>
                        <p class="mt-0.5 text-xs text-on-surface-variant leading-snug">{setupStepWhy(step)}</p>
                      </div>
                    </a>
                  </li>
                {/each}
              </ul>
            </SectionCard>
          {/if}
        {/each}

        <QuickSetupHub />

        {#if skippedTracks.length > 0}
          <!-- Ce qu'on a laisse de cote pendant le parcours. Quelqu'un qui a
               decoche « L'economie » le premier jour ne savait pas encore ce ce que
               Kotbo faisait ; ici, il le sait, et personne ne le lui reproposait. -->
          <SectionCard
            title={m.setup_skipped_title()}
            description={m.setup_skipped_desc()}
            icon="package"
            flush
          >
            <div class="divide-y divide-outline-variant">
              {#each skippedTracks as track (track.key)}
                <a
                  href={TRACK_PAGES[track.key]}
                  class="flex items-center gap-3 px-4 py-3 hover:bg-surface-hover transition-colors group"
                >
                  <span class="w-8 h-8 shrink-0 rounded-full bg-surface-container text-on-surface-variant group-hover:bg-primary/15 group-hover:text-primary flex items-center justify-center transition-colors">
                    <Papicon icon={track.icon} size={15} />
                  </span>
                  <div class="min-w-0 flex-1">
                    <p class="text-body-sm font-semibold text-on-surface group-hover:text-primary transition-colors">{track.label()}</p>
                    <p class="mt-0.5 text-xs text-on-surface-variant leading-snug">{track.outcome()}</p>
                  </div>
                  <Papicon icon="ChevronRight" size={14} class="shrink-0 text-on-surface-variant group-hover:text-on-surface transition-colors" />
                </a>
              {/each}
            </div>
          </SectionCard>
        {/if}
      </div>
    </div>
  {/if}
</ModulePage>
