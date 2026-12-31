<!--
  « A traiter » : ce qui attend le staff, en tete de l'accueil.

  Une ligne par sujet - appel de ban, ticket sans prise en charge, double compte
  suspecte, salon de logs supprime - avec son compteur et la page ou le regler.
  A cote, pour qui configure, ce qui manque encore au parcours de prise en main,
  chaque etape avec sa consigne et un « Me guider » qui montre le champ.
  Le bloc n'est pas dans la grille personnalisable : c'est la raison d'etre de
  la page, pas un widget qu'on range.

  Chaque sujet et chaque etape s'ecarte depuis son menu « ... » : pour
  l'instant, pour de bon, ou tout le bloc Configuration. Le choix est propre au
  lecteur et se defait d'un clic en bas du bloc.
-->
<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import {
    HOME_TASKS_SNOOZE_ONLY,
    emptyHomeTodoPrefs,
    normalizeHomeTodoPrefs,
    type HomeSetupGap,
    type HomeTodoPrefs,
  } from '@kotbo/contracts';
  import { authStore } from '../../stores/auth.svelte';
  import { subscribeRealtime } from '../../stores/realtime.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { fetchHomeTasks, fetchUserSettings, updateUserSettings, type HomeTask, type HomeTaskKey, type HomeTasksData } from '../../api';
  import { applyHomeTodoPrefs, hideSetupStep, hideTask, pruneSnoozes, snoozeTask } from '../../home/homeTodoPrefs';
  import { setupStepTitle, setupStepWhy, startSetupGuide } from '../../home/setupGuides';
  import { m, dateLocale } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import Skeleton from '../Skeleton.svelte';
  import { Button, Menu, type MenuItem } from '../ui';

  let {
    /** Incremente par la page pour forcer un rechargement (bouton Actualiser). */
    refreshKey = 0,
    /** Nombre de sujets, remonte pour le sous-titre de l'accueil. */
    count = $bindable(0),
  }: { refreshKey?: number; count?: number } = $props();

  /** Au-dela, la liste se replie : dix lignes d'affilee ne se lisent plus. */
  const COLLAPSED_SIZE = 6;
  /** Chaque etape porte sa consigne et son bouton : au-dela, le bloc deborde. */
  const SETUP_PREVIEW = 3;

  let data = $state<HomeTasksData | null>(null);
  let loading = $state(false);
  let failed = $state(false);
  let expanded = $state(false);
  let loadedGuildId: string | null = null;

  let prefs = $state<HomeTodoPrefs>(emptyHomeTodoPrefs());
  /**
   * Tant que les preferences du serveur ne sont pas lues, aucune ecriture :
   * enregistrer a partir des valeurs vides par defaut effacerait ce que le
   * lecteur avait masque.
   */
  let prefsGuildId = $state<string | null>(null);
  const prefsReady = $derived(prefsGuildId !== null && prefsGuildId === authStore.selectedGuildId);

  const TASK_ICON: Record<HomeTaskKey, string> = {
    bot_permissions: 'lock',
    broken_references: 'hash',
    tickets_pending_validation: 'message-square',
    tickets_unclaimed: 'message-square',
    ban_appeals_pending: 'gavel',
    sanction_reports_missing: 'file-text',
    admin_requests_pending: 'shield',
    aegis_detections: 'shield',
    alt_detections: 'user-check',
    alt_links_pending: 'link',
    absences_pending: 'calendar',
    staff_tasks_mine: 'check-circle',
    polls_unvoted: 'bar-chart',
    meetings_upcoming: 'users',
    recruitment_pending: 'user-plus',
    suggestions_pending: 'thumbs-up',
    channel_health_alerts: 'activity',
    workflow_failures: 'git-branch',
  };

  const TASK_TITLE: Record<HomeTaskKey, () => string> = {
    bot_permissions: m.home_task_bot_permissions,
    broken_references: m.home_task_broken_references,
    tickets_pending_validation: m.home_task_tickets_pending_validation,
    tickets_unclaimed: m.home_task_tickets_unclaimed,
    ban_appeals_pending: m.home_task_ban_appeals_pending,
    sanction_reports_missing: m.home_task_sanction_reports_missing,
    admin_requests_pending: m.home_task_admin_requests_pending,
    aegis_detections: m.home_task_aegis_detections,
    alt_detections: m.home_task_alt_detections,
    alt_links_pending: m.home_task_alt_links_pending,
    absences_pending: m.home_task_absences_pending,
    staff_tasks_mine: m.home_task_staff_tasks_mine,
    polls_unvoted: m.home_task_polls_unvoted,
    meetings_upcoming: m.home_task_meetings_upcoming,
    recruitment_pending: m.home_task_recruitment_pending,
    suggestions_pending: m.home_task_suggestions_pending,
    channel_health_alerts: m.home_task_channel_health_alerts,
    workflow_failures: m.home_task_workflow_failures,
  };

  const SEVERITY_CLASS: Record<HomeTask['severity'], { tile: string; badge: string; label: () => string }> = {
    critical: { tile: 'bg-error/10 text-on-error-container', badge: 'bg-error/15 text-on-error-container', label: m.home_todo_sev_critical },
    warning: { tile: 'bg-warning/10 text-on-warning-container', badge: 'bg-warning/15 text-on-warning-container', label: m.home_todo_sev_warning },
    info: { tile: 'bg-primary/10 text-primary', badge: 'bg-surface-container-highest text-on-surface-variant', label: m.home_todo_sev_info },
  };

  const setup = $derived(data?.setup ?? null);
  const applied = $derived(applyHomeTodoPrefs(data?.tasks ?? [], setup?.missing ?? null, prefs));
  const tasks = $derived(applied.tasks);
  const visibleTasks = $derived(expanded ? tasks : tasks.slice(0, COLLAPSED_SIZE));
  const hiddenCount = $derived(Math.max(0, tasks.length - COLLAPSED_SIZE));
  const setupMissing = $derived(applied.setupMissing);
  const setupPercent = $derived(setup && setup.total > 0 ? Math.round((setup.done / setup.total) * 100) : 0);
  const hiddenTotal = $derived(applied.hiddenTaskCount + applied.hiddenSetupCount);

  $effect(() => {
    count = tasks.length;
  });

  /** Menage des mises en attente perimees, une fois donnees et preferences lues. */
  function prune() {
    if (!prefsReady || !data || loadedGuildId !== prefsGuildId) return;
    const next = pruneSnoozes(prefs, data.tasks);
    if (next) void persist(next, { quiet: true });
  }

  async function loadPrefs(guildId: string) {
    try {
      const settings = await fetchUserSettings(guildId);
      if (authStore.selectedGuildId !== guildId) return;
      prefs = normalizeHomeTodoPrefs(settings?.homeTodoPrefs);
      prefsGuildId = guildId;
      prune();
    } catch {
      // Sans preferences lues, le bloc s'affiche en entier et les menus
      // restent fermes : mieux vaut trop montrer qu'ecraser un choix.
    }
  }

  async function load(force = false) {
    const guildId = authStore.selectedGuildId;
    if (!guildId || (loading && !force)) return;
    if (loadedGuildId !== guildId) {
      data = null;
      expanded = false;
    }
    loading = true;
    try {
      const result = await fetchHomeTasks(guildId);
      if (authStore.selectedGuildId !== guildId) return;
      if (result) {
        data = result;
        failed = false;
        loadedGuildId = guildId;
        prune();
      } else if (!data) {
        failed = true;
      }
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    // Relire au changement de serveur et a chaque « Actualiser » de la page.
    // `load` lit et ecrit l'etat du bloc : sans `untrack`, l'effet s'abonnerait
    // a `loading` et se relancerait a chaque fin de chargement.
    void refreshKey;
    if (authStore.selectedGuildId) untrack(() => void load(true));
  });

  $effect(() => {
    const guildId = authStore.selectedGuildId;
    if (!guildId) return;
    untrack(() => {
      if (prefsGuildId !== guildId) {
        prefs = emptyHomeTodoPrefs();
        void loadPrefs(guildId);
      }
    });
  });

  /**
   * Applique tout de suite, enregistre ensuite. En cas d'echec, on revient a
   * l'etat d'avant : le lecteur ne doit pas croire masque ce qui reviendra au
   * prochain chargement.
   */
  async function persist(next: HomeTodoPrefs, options: { quiet?: boolean; undoable?: boolean } = {}) {
    const guildId = authStore.selectedGuildId;
    if (!prefsReady || !guildId) return;
    const previous = prefs;
    prefs = next;
    try {
      await updateUserSettings({ homeTodoPrefs: next }, guildId);
    } catch {
      if (authStore.selectedGuildId === guildId) prefs = previous;
      if (!options.quiet) toast.error(m.home_todo_save_error());
      return;
    }
    if (options.undoable) {
      toast.success(m.home_todo_hidden_toast(), undefined, {
        label: m.home_todo_undo(),
        onClick: () => persist(previous),
      });
    }
  }

  /** Au-delà, un compteur : les suivants apparaissent à mesure que les premiers sont réglés. */
  const LINKS_SHOWN = 6;

  function taskMenu(task: HomeTask): MenuItem[] {
    const items: MenuItem[] = [{
      label: m.home_todo_snooze(),
      description: m.home_todo_snooze_desc(),
      icon: 'clock',
      onselect: () => persist(snoozeTask(prefs, task), { undoable: true }),
    }];
    if (!HOME_TASKS_SNOOZE_ONLY.includes(task.key)) {
      items.push({
        label: m.home_todo_hide(),
        description: m.home_todo_hide_desc(),
        icon: 'eye-off',
        onselect: () => persist(hideTask(prefs, task.key), { undoable: true }),
      });
    }
    return items;
  }

  function setupMenu(gap: HomeSetupGap): MenuItem[] {
    return [{
      label: m.home_setup_skip(),
      description: m.home_setup_skip_desc(),
      icon: 'eye-off',
      onselect: () => persist(hideSetupStep(prefs, gap.key), { undoable: true }),
    }];
  }

  const setupBlockMenu = $derived<MenuItem[]>([{
    label: m.home_setup_hide_block(),
    description: m.home_setup_hide_block_desc(),
    icon: 'eye-off',
    onselect: () => persist({ ...prefs, setupHidden: true }, { undoable: true }),
  }]);

  function restoreAll() {
    void persist(emptyHomeTodoPrefs());
  }

  // Toute ecriture du dashboard peut vider une file : on relit a chaque
  // changement pousse pour ce serveur. Ce qui arrive depuis Discord (un ticket
  // ouvert, un appel depose) n'emet pas toujours d'evenement, d'ou le filet.
  const unsubscribe = subscribeRealtime({
    reasons: '*',
    throttleMs: 5_000,
    fallbackMs: 60_000,
    onUpdate: () => load(),
  });
  onDestroy(unsubscribe);

  const relative = new Intl.RelativeTimeFormat(dateLocale(), { numeric: 'auto' });

  /** « il y a 3 jours », « dans 2 heures » : la date seule oblige a calculer. */
  function relativeTo(iso: string): string {
    const diff = new Date(iso).getTime() - Date.now();
    const abs = Math.abs(diff);
    const minute = 60_000;
    const hour = 60 * minute;
    const day = 24 * hour;
    if (abs < hour) return relative.format(Math.round(diff / minute), 'minute');
    if (abs < day) return relative.format(Math.round(diff / hour), 'hour');
    return relative.format(Math.round(diff / day), 'day');
  }

  /** Duree d'attente sans « il y a » : elle suit « depuis ». */
  function ageOf(iso: string): string {
    const ms = Math.max(0, Date.now() - new Date(iso).getTime());
    const hours = Math.floor(ms / 3_600_000);
    const format = (value: number, unit: 'minute' | 'hour' | 'day') =>
      new Intl.NumberFormat(dateLocale(), { style: 'unit', unit, unitDisplay: 'short' }).format(value);
    if (hours < 1) return format(Math.max(1, Math.floor(ms / 60_000)), 'minute');
    if (hours < 24) return format(hours, 'hour');
    return format(Math.floor(hours / 24), 'day');
  }

  function detailOf(task: HomeTask): string {
    const parts: string[] = [];
    if (task.mine && task.key !== 'staff_tasks_mine' && task.key !== 'polls_unvoted') {
      parts.push(m.home_todo_mine({ n: task.mine }));
    }
    if (task.oldestAt) parts.push(m.home_todo_oldest({ age: ageOf(task.oldestAt) }));
    const preview = (task.preview ?? [])
      .map((item) => (item.at && (task.key === 'meetings_upcoming' || task.key === 'staff_tasks_mine')
        ? `${item.label} (${relativeTo(item.at)})`
        : item.label))
      .join(' · ');
    if (preview) parts.push(preview);
    return parts.join(' · ');
  }
</script>

<!-- Cartes empilées : le bloc n'occupe que 2/3 de l'accueil, trois colonnes écrasaient « Configuration ». -->
<section class="flex flex-col gap-3.5" aria-labelledby="home-todo-title" data-tour="home-todo">
  <div class="section-card p-5 flex flex-col gap-3 flex-1">
    <div class="flex items-center justify-between gap-3">
      <h2 id="home-todo-title" class="text-base font-semibold text-on-surface flex items-center gap-2">
        <Papicon icon="tasks" size={18} class="text-on-surface-variant" />
        {m.home_todo_title()}
        {#if tasks.length > 0}
          <span class="text-xs font-medium px-2 py-0.5 rounded-full bg-primary/10 text-primary">{tasks.length}</span>
        {/if}
      </h2>
    </div>

    {#if !data && !failed}
      <div class="flex flex-col gap-2" aria-busy="true">
        {#each Array(3) as _, index (index)}
          <div class="flex items-center gap-3 py-2">
            <Skeleton width="w-9" height="h-9" rounded="rounded-lg" />
            <div class="flex-1 flex flex-col gap-1.5">
              <Skeleton width="w-1/2" height="h-3.5" />
              <Skeleton width="w-3/4" height="h-3" />
            </div>
          </div>
        {/each}
      </div>
    {:else if failed && !data}
      <div class="flex items-center justify-between gap-3 py-2">
        <p class="text-sm text-on-surface-variant">{m.home_todo_error()}</p>
        <Button size="sm" variant="ghost" icon="refresh-cw" onclick={() => load(true)}>{m.home_todo_retry()}</Button>
      </div>
    {:else if tasks.length === 0}
      <div class="flex items-center gap-3 py-2">
        <span class="w-9 h-9 rounded-lg bg-success/10 text-on-success-container flex items-center justify-center shrink-0">
          <Papicon icon="check-circle" size={18} />
        </span>
        <div>
          {#if applied.hiddenTaskCount > 0}
            <p class="text-sm font-medium text-on-surface">{m.home_todo_all_hidden()}</p>
          {:else}
            <p class="text-sm font-medium text-on-surface">{m.home_todo_all_clear()}</p>
            <p class="text-xs text-on-surface-variant">{m.home_todo_all_clear_sub()}</p>
          {/if}
        </div>
      </div>
    {:else}
      <!-- Tous les sujets visibles d'un coup : icone + compteur en ancre visuelle a gauche, puces de detail au milieu, 1 clic pour agir. -->
      <ul class="flex flex-col divide-y divide-outline-variant">
        {#each visibleTasks as task (task.key)}
          {@const tone = SEVERITY_CLASS[task.severity]}
          {@const detail = detailOf(task)}
          {@const title = TASK_TITLE[task.key]()}
          <!-- Éléments qui se règlent chacun sur leur page : un lien par élément, sous la ligne. -->
          {@const links = task.count > 1 ? (task.preview ?? []).filter((item) => item.href) : []}
          {@const previews = links.length > 0 ? [] : (task.preview ?? []).slice(0, 2)}
          <li class="flex flex-wrap items-center gap-x-2 py-2.5 first:pt-0.5 last:pb-0.5 group">
            <a href={task.href} class="flex-1 min-w-0 flex items-center gap-3 rounded-xl px-2 py-1.5 -mx-2 hover:bg-surface-hover transition-colors">
              <span class="relative w-9 h-9 rounded-xl flex items-center justify-center shrink-0 {tone.tile}" aria-hidden="true">
                <Papicon icon={TASK_ICON[task.key]} size={18} />
                <span class="absolute -top-1.5 -right-1.5 min-w-[1.15rem] h-[1.15rem] px-1 rounded-full bg-surface-container-lowest border border-outline-variant text-2xs font-bold tabular-nums text-on-surface flex items-center justify-center shadow-xs">
                  {task.count}
                </span>
              </span>

              <span class="flex-1 min-w-0">
                <span class="flex items-center gap-2">
                  <span class="text-sm font-semibold text-on-surface truncate group-hover:text-primary transition-colors">{title}</span>
                  {#if task.severity !== 'info'}
                    <span class="text-2xs font-semibold px-1.5 py-0.5 rounded-full {tone.badge} shrink-0">{tone.label()}</span>
                  {/if}
                </span>
                {#if previews.length > 0}
                  <span class="flex flex-wrap items-center gap-1.5 mt-1">
                    {#each previews as previewItem, idx (idx)}
                      <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-surface-container-high border border-outline-variant text-2xs font-medium text-on-surface max-w-[13rem]">
                        <span class="truncate">{previewItem.label}</span>
                        {#if previewItem.at && (task.key === 'meetings_upcoming' || task.key === 'staff_tasks_mine')}
                          <span class="shrink-0 opacity-75">· {relativeTo(previewItem.at)}</span>
                        {/if}
                      </span>
                    {/each}
                    {#if task.oldestAt}
                      <span class="text-2xs text-on-surface-variant">{m.home_todo_oldest({ age: ageOf(task.oldestAt) })}</span>
                    {/if}
                  </span>
                {:else if detail && links.length === 0}
                  <span class="block text-xs text-on-surface-variant truncate mt-0.5" title={detail}>{detail}</span>
                {/if}
              </span>

              <span class="text-on-surface-variant opacity-50 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all shrink-0" aria-hidden="true">
                <Papicon icon="chevron-right" size={16} />
              </span>
            </a>

            {#if prefsReady}
              <span class="shrink-0">
                <Menu items={taskMenu(task)} label={m.home_todo_menu({ title })} />
              </span>
            {/if}

            {#if links.length > 0}
              <ul class="flex w-full flex-wrap items-center gap-1.5 pb-1 pl-12">
                {#each links.slice(0, LINKS_SHOWN) as item (item.id)}
                  <li class="min-w-0">
                    <a href={item.href} class="inline-flex max-w-full items-center px-2.5 py-0.5 rounded-full bg-surface-container-high border border-outline-variant text-2xs font-medium text-on-surface hover:border-primary hover:text-primary transition-colors">
                      <span class="truncate">{item.label}</span>
                    </a>
                  </li>
                {/each}
                {#if links.length > LINKS_SHOWN}
                  <li class="text-2xs text-on-surface-variant">+{links.length - LINKS_SHOWN}</li>
                {/if}
              </ul>
            {/if}
          </li>
        {/each}
      </ul>
      {#if hiddenCount > 0}
        <div>
          <Button size="sm" variant="ghost" iconRight={expanded ? '' : 'chevron-down'} onclick={() => (expanded = !expanded)}>
            {expanded ? m.home_todo_show_less() : m.home_todo_show_more({ n: hiddenCount })}
          </Button>
        </div>
      {/if}
    {/if}

    {#if data && prefsReady && hiddenTotal > 0}
      <div class="mt-auto pt-3 border-t border-outline-variant flex flex-wrap items-center justify-between gap-2">
        <p class="text-xs text-on-surface-variant">{m.home_todo_hidden_count({ n: hiddenTotal })}</p>
        <Button size="sm" variant="ghost" icon="eye" onclick={restoreAll}>{m.home_todo_restore()}</Button>
      </div>
    {/if}
  </div>

  {#if setup && setupMissing}
    <!-- Pleine largeur : chaque étape tient sur une ligne, consigne comprise. -->
    <div class="section-card p-5 flex flex-col gap-3">
      <div class="flex items-center justify-between gap-3">
        <h2 class="text-base font-semibold text-on-surface flex items-center gap-2">
          <Papicon icon="gears" size={18} class="text-on-surface-variant" />
          {m.home_setup_title()}
        </h2>
        <div class="flex items-center gap-1">
          <span class="text-xs text-on-surface-variant">{m.home_setup_progress({ done: setup.done, total: setup.total })}</span>
          {#if prefsReady}
            <Menu items={setupBlockMenu} label={m.home_setup_block_menu()} />
          {/if}
        </div>
      </div>
      <div
        class="h-1.5 w-full rounded-full bg-surface-container-highest overflow-hidden"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={setup.total}
        aria-valuenow={setup.done}
        aria-label={m.home_setup_progress({ done: setup.done, total: setup.total })}
      >
        <div class="h-full rounded-full bg-primary transition-all" style="width: {setupPercent}%"></div>
      </div>
      <ul class="flex flex-col -mx-2">
        {#each setupMissing.slice(0, SETUP_PREVIEW) as gap (gap.key)}
          {@const title = setupStepTitle(gap)}
          {@const why = setupStepWhy(gap)}
          <li class="flex items-start gap-2 rounded-lg px-2 py-2 hover:bg-surface-container-high transition-colors">
            <span class="mt-1.5 w-1.5 h-1.5 rounded-full bg-warning shrink-0" aria-hidden="true"></span>
            <div class="flex-1 min-w-0">
              <p class="text-sm font-medium text-on-surface">{title}</p>
              {#if why}
                <p class="text-xs text-on-surface-variant line-clamp-2" title={why}>{why}</p>
              {/if}
              {#if gap.detail}
                <p class="text-xs text-warning">{m.home_setup_missing_detail({ detail: gap.detail })}</p>
              {/if}
            </div>
            <span class="shrink-0 flex items-center gap-0.5 -my-0.5">
              <Button size="sm" variant="secondary" icon="target" title={m.home_setup_intro()} onclick={() => startSetupGuide(gap)}>{m.home_setup_guide()}</Button>
              {#if prefsReady}
                <Menu items={setupMenu(gap)} label={m.home_todo_menu({ title })} />
              {/if}
            </span>
          </li>
        {/each}
      </ul>
      <div class="flex items-center justify-between gap-2">
        <p class="text-xs text-on-surface-variant">
          {#if setupMissing.length > SETUP_PREVIEW}{m.home_setup_more_steps({ n: setupMissing.length - SETUP_PREVIEW })}{/if}
        </p>
        <Button size="sm" variant="ghost" href="/setup" iconRight="arrow-right">{m.home_setup_continue()}</Button>
      </div>
    </div>
  {/if}
</section>
