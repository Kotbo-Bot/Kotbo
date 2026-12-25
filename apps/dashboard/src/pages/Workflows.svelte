<script lang="ts">
  import { explainDisabled } from '../lib/actions/explainDisabled';
  import { onMount, tick } from 'svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import RecipeEditor from '../lib/components/triggers/RecipeEditor.svelte';
  import WorkflowEditor from '../lib/components/workflows/WorkflowEditor.svelte';
  import ReplayStepPanel from '../lib/components/workflows/ReplayStepPanel.svelte';
  import { RECIPE_TEMPLATES, errorMessage, type RecipeTemplate } from '@kotbo/shared';
  import { canConfigureFeature, canDeleteFeature } from '../lib/permissions.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import { unsavedChanges } from '../lib/stores/unsavedChanges.svelte';
  import { useUnsavedChanges } from '../lib/useUnsavedChanges.svelte';
  import { workflowDraftKey } from '../lib/workflowDraft';
  import { failedNodeId, testReplayStatus } from '../lib/workflowTest';
  import { isNodeOffered } from '../lib/workflowAvailability';
  import MemberSearchSelect from '../lib/components/MemberSearchSelect.svelte';
  import { m, dateLocale } from '../lib/i18n';
  import {
    compileRecipe,
    decodeWorkflowShare,
    encodeWorkflowShare,
    getAction,
    getNodeDef,
    getTrigger,
    hasBlockingIssue,
    moderationActions,
    validateGraph,
    type WorkflowModerationNode,
    type ValidationIssue,
    type WorkflowGraph,
  } from '@kotbo/shared';
  import {
    fetchWorkflows,
    fetchWorkflow,
    createWorkflow,
    updateWorkflow,
    toggleWorkflow,
    deleteWorkflow,
    fetchWorkflowExecutions,
    fetchWorkflowExecution,
    testWorkflowGraph,
    type GuildMemberSearchResult,
    type WorkflowWarning,
    type WorkflowSummary,
    type WorkflowExecutionSummary,
    type WorkflowExecutionDetail,
  } from '../lib/api';

  /**
   * Automatisations - liste, création guidée et édition.
   *
   * L'édition se fait en phrases ; la vue graphe reste accessible et prend la
   * main d'office pour les automatisations qui ne s'expriment pas linéairement,
   * notamment celles écrites avec l'ancien éditeur. Rien n'est jamais converti
   * de force : les deux vues travaillent sur le même graphe.
   */

  const canConfigure = $derived(canConfigureFeature('workflows'));
  const canDelete = $derived(canDeleteFeature('workflows'));

  type View = 'list' | 'templates' | 'editor' | 'replay';
  let view = $state<View>('list');
  let tab = $state<'steps' | 'graph'>('steps');
  /** Vrai quand le graphe ouvert ne se lit pas comme une suite de phrases */
  let advancedOnly = $state(false);

  let loading = $state(true);
  let error = $state('');

  let workflows = $state<WorkflowSummary[]>([]);
  let executions = $state<WorkflowExecutionSummary[]>([]);

  /** Journal : filtres et pagination sur la date de départ. */
  const EXECUTIONS_PAGE = 25;
  let execStatus = $state<'' | WorkflowExecutionSummary['status']>('');
  let execWorkflow = $state('');
  let execHasMore = $state(false);
  let execLoading = $state(false);
  let executionsSection = $state<HTMLElement | null>(null);

  let searchFilter = $state('');
  let statusFilter = $state<'all' | 'active' | 'inactive'>('all');

  let editingId = $state<string | null>(null);
  let form = $state({ name: '', description: '', enabled: false });
  let graph = $state<WorkflowGraph>({ nodes: [], edges: [] });
  let issues = $state<ValidationIssue[]>([]);
  let saving = $state(false);

  /**
   * Dernier état enregistré (ou ouvert) de l'automatisation en cours d'édition.
   * Sans lui, revenir à la liste ou changer de page jetait le travail en cours
   * sans un mot.
   */
  let saved = $state<{ form: typeof form; graph: WorkflowGraph } | null>(null);

  function markSaved(): void {
    saved = { form: $state.snapshot(form), graph: $state.snapshot(graph) as WorkflowGraph };
  }

  const UNSAVED_ID = 'workflows';

  useUnsavedChanges({
    id: UNSAVED_ID,
    get label() { return m.wf_page_title(); },
    getConfig: () => (editingDraft ? workflowDraftKey(form, graph) : null),
    getSaved: () => (editingDraft && saved ? workflowDraftKey(saved.form, saved.graph) : null),
    onSave: save,
    onReset: () => {
      if (!saved) return;
      form = $state.snapshot(saved.form);
      graph = $state.snapshot(saved.graph) as WorkflowGraph;
      issues = validateGraph(graph);
    },
    canEdit: () => canConfigure,
  });

  /** Retour à la liste depuis l'éditeur, après confirmation s'il reste des modifications. */
  async function leaveEditor(): Promise<void> {
    if (unsavedChanges.isDirty && unsavedChanges.ownerId === UNSAVED_ID) {
      const confirmed = await confirmDialog.ask({
        title: m.banner_unsaved_title(),
        description: m.banner_unsaved_desc({ page: m.wf_page_title() }),
        confirmLabel: m.banner_unsaved_leave(),
        variant: 'warning',
      });
      if (!confirmed) return;
    }
    unsavedChanges.release(UNSAVED_ID);
    saved = null;
    view = 'list';
  }

  /**
   * Rejeu d'une exécution passée.
   *
   * Le moteur consigne chaque nœud traversé avec les valeurs qui y sont
   * entrées et sorties : rejouer, c'est réafficher le graphe enregistré en
   * s'arrêtant au rang choisi. Rien n'est réexécuté, on relit une trace.
   */
  let replay = $state<WorkflowExecutionDetail | null>(null);
  let replayIndex = $state(0);
  let replayLoading = $state(false);

  /**
   * Rejeu ouvert par le bouton « Tester » : il montre la trace d'un essai à
   * blanc du brouillon, et le quitter ramène à l'édition, brouillon intact.
   */
  let testSource = $state<'sample' | 'last' | null>(null);
  let testing = $state(false);
  /** Membre qui joue l'événement de l'essai ; à défaut, celui qui le lance. */
  let testMember = $state<GuildMemberSearchResult | null>(null);
  /** Nœud à montrer en ouvrant l'éditeur : celui de l'étape en erreur d'un rejeu. */
  let focusNodeId = $state<string | null>(null);
  /** Étapes que le bot ne pourra pas faire, d'après le dernier enregistrement. */
  let saveWarnings = $state<WorkflowWarning[]>([]);
  const editingDraft = $derived(view === 'editor' || (view === 'replay' && testSource !== null));

  const blocking = $derived(issues.filter((issue) => issue.severity === 'error'));

  const filteredWorkflows = $derived(
    workflows.filter((workflow) => {
      const matchesStatus =
        statusFilter === 'all' ||
        (statusFilter === 'active' && workflow.enabled) ||
        (statusFilter === 'inactive' && !workflow.enabled);

      const needle = searchFilter.trim().toLowerCase();
      const haystack = [
        workflow.name,
        workflow.description ?? '',
        getTrigger(workflow.triggerType)?.sentence ?? workflow.triggerType,
      ].join(' ').toLowerCase();

      return matchesStatus && (!needle || haystack.includes(needle));
    }),
  );

  /**
   * Numéro de la dernière demande. Deux changements de filtre rapprochés
   * lancent deux requêtes : la réponse de la première, arrivée après la
   * seconde, afficherait sinon le journal d'un filtre qui n'est plus choisi.
   */
  let execRequest = 0;

  async function loadExecutions(append = false): Promise<void> {
    const request = ++execRequest;
    execLoading = true;
    try {
      const runs = await fetchWorkflowExecutions({
        workflowId: execWorkflow || undefined,
        status: execStatus || undefined,
        before: append ? executions[executions.length - 1]?.startedAt : undefined,
        take: EXECUTIONS_PAGE,
      });
      if (request !== execRequest) return;
      const page = runs?.executions ?? [];
      executions = append ? [...executions, ...page] : page;
      execHasMore = page.length === EXECUTIONS_PAGE;
    } finally {
      if (request === execRequest) execLoading = false;
    }
  }

  async function loadList(): Promise<void> {
    try {
      const [list] = await Promise.all([fetchWorkflows(), loadExecutions()]);
      if (list) workflows = list.workflows;
    } catch (e) {
      error = errorMessage(e) || m.wf_error();
    }
  }

  async function applyExecutionFilters(): Promise<void> {
    try {
      await loadExecutions();
    } catch (e) {
      toast.error(errorMessage(e) || m.wf_error());
    }
  }

  async function showFailures(workflowId: string): Promise<void> {
    execWorkflow = workflowId;
    execStatus = 'FAILED';
    await applyExecutionFilters();
    executionsSection?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /**
   * Nom de l'étape en échec, sauf si l'erreur le porte déjà : les actions
   * préfixent leurs erreurs de leur libellé (« Donner des pièces : … »).
   */
  function failedStepLabel(execution: WorkflowExecutionSummary): string | null {
    if (!execution.failedStep) return null;
    const label = getAction(execution.failedStep)?.label ?? getNodeDef(execution.failedStep)?.label ?? execution.failedStep;
    return execution.error?.startsWith(label) ? null : label;
  }

  onMount(async () => {
    loading = true;
    await loadList();
    loading = false;
    await openLinkedExecution();
    openLinkedTemplate();
  });

  /**
   * Ouvre l'éditeur sur le modèle désigné par l'adresse : la page des rôles par
   * réaction y renvoie pour les réactions emoji.
   */
  function openLinkedTemplate(): void {
    const url = new URL(window.location.href);
    const templateId = url.searchParams.get('template');
    if (!templateId) return;
    // Retiré aussitôt : recharger la page ne doit pas rouvrir un brouillon.
    url.searchParams.delete('template');
    history.replaceState(history.state, '', url);
    const template = RECIPE_TEMPLATES.find((entry) => entry.id === templateId);
    if (template && canConfigure) startFromTemplate(template);
  }

  /**
   * Ouvre le rejeu désigné par l'adresse, celle du lien des alertes d'échec :
   * on arrive ainsi directement sur l'étape qui a cassé.
   */
  async function openLinkedExecution(): Promise<void> {
    const url = new URL(window.location.href);
    const executionId = url.searchParams.get('execution');
    const workflowId = url.searchParams.get('workflow');
    if (!executionId || !workflowId) return;
    // Retirés aussitôt : recharger la page ne doit pas rouvrir le rejeu.
    url.searchParams.delete('execution');
    url.searchParams.delete('workflow');
    history.replaceState(history.state, '', url);
    await openReplay({ id: executionId, workflowId });
  }

  /** Montre une étape signalée, même si elle l'était déjà. */
  async function showStep(nodeId: string): Promise<void> {
    focusNodeId = null;
    await tick();
    focusNodeId = nodeId;
  }

  // ── Création ──────────────────────────────────────────────────────────────

  function openEditor(name: string, next: WorkflowGraph, description = ''): void {
    editingId = null;
    form = { name, description, enabled: false };
    graph = next;
    issues = [];
    advancedOnly = false;
    tab = 'steps';
    testMember = null;
    focusNodeId = null;
    saveWarnings = [];
    markSaved();
    view = 'editor';
  }

  function startFromTemplate(template: RecipeTemplate): void {
    openEditor(TEMPLATE_LABELS[template.id]?.name() ?? '', compileRecipe(template.build()));
  }

  let importCode = $state('');

  const MODERATION_LABELS: Record<WorkflowModerationNode, () => string> = {
    BanMember: () => m.wf_import_moderation_ban(),
    KickMember: () => m.wf_import_moderation_kick(),
    TimeoutMember: () => m.wf_import_moderation_timeout(),
    DeleteMessage: () => m.wf_import_moderation_delete(),
  };

  /**
   * Le code ne contient ni salon ni rôle : l'automatisation s'ouvre dans
   * l'éditeur, désactivée, et celui-ci réclame ce qu'il reste à choisir avant
   * d'accepter l'enregistrement.
   */
  async function importFromCode(): Promise<void> {
    const result = decodeWorkflowShare(importCode);
    if ('error' in result) {
      toast.error(result.error === 'version' ? m.wf_import_version() : m.wf_import_invalid());
      return;
    }

    const moderation = moderationActions(result.workflow.graph);
    if (moderation.length > 0) {
      const confirmed = await confirmDialog.ask({
        title: m.wf_import_moderation_title(),
        description: m.wf_import_moderation_desc(),
        confirmLabel: m.wf_import(),
        variant: 'warning',
        impacts: moderation.map((action) => MODERATION_LABELS[action]()),
      });
      if (!confirmed) return;
    }

    importCode = '';
    openEditor(result.workflow.name, result.workflow.graph, result.workflow.description ?? '');
    toast.success(m.wf_imported());
  }

  async function edit(id: string, focus: string | null = null): Promise<void> {
    try {
      const result = await fetchWorkflow(id);
      if (!result?.workflow) return;

      editingId = id;
      form = {
        name: result.workflow.name,
        description: result.workflow.description ?? '',
        enabled: result.workflow.enabled,
      };
      graph = result.workflow.graph;
      issues = [];
      advancedOnly = false;
      tab = 'steps';
      // Le membre choisi valait pour l'automatisation précédente.
      testMember = null;
      focusNodeId = focus;
      saveWarnings = [];
      markSaved();
      view = 'editor';
    } catch (e) {
      toast.error(errorMessage(e) || m.wf_error());
    }
  }

  // ── Rejeu ─────────────────────────────────────────────────────────────────

  /**
   * Ouvre une exécution passée sur le graphe du workflow.
   *
   * Le graphe vient du workflow et non de l'exécution : seule la trace est
   * conservée pas à pas. Un workflow modifié depuis fait donc apparaître des
   * étapes rattachées à des nœuds disparus, que la carte ignore simplement.
   */
  async function openReplay(execution: Pick<WorkflowExecutionSummary, 'id' | 'workflowId'>): Promise<void> {
    if (replayLoading) return;
    replayLoading = true;
    try {
      const [detail, workflow] = await Promise.all([
        fetchWorkflowExecution(execution.id),
        fetchWorkflow(execution.workflowId),
      ]);

      if (!detail?.execution || !workflow?.workflow) return;
      if (detail.execution.steps.length === 0) {
        toast.error(m.wf_replay_empty());
        return;
      }

      graph = workflow.workflow.graph;
      replay = detail.execution;
      replayIndex = 0;
      view = 'replay';
    } catch (e) {
      toast.error(errorMessage(e) || m.wf_error());
    } finally {
      replayLoading = false;
    }
  }

  function closeReplay(): void {
    // Revenir d'un essai ramène sur l'étape qui a échoué, s'il y en a une.
    const failed = replay ? failedNodeId(replay.steps) : null;
    replay = null;
    replayIndex = 0;
    if (testSource !== null) {
      focusNodeId = failed;
      testSource = null;
      view = 'editor';
      return;
    }
    graph = { nodes: [], edges: [] };
    view = 'list';
  }

  /**
   * Quitte le rejeu pour corriger une étape : un essai revient au brouillon,
   * une exécution passée ouvre l'automatisation enregistrée.
   */
  async function fixInEditor(nodeId: string | null): Promise<void> {
    if (!replay) return;
    if (testSource !== null) {
      closeReplay();
      focusNodeId = nodeId;
      return;
    }
    await edit(replay.workflowId, nodeId);
    if (view === 'editor') {
      replay = null;
      replayIndex = 0;
    }
  }

  /** Rejoue l'essai avec un autre membre, ou avec soi-même quand `member` est nul. */
  function retestWith(member: GuildMemberSearchResult | null): void {
    testMember = member;
    void runTest();
  }

  /**
   * Essai à blanc du brouillon, enregistré ou non. Sa trace s'affiche dans le
   * rejeu : même lecture pas à pas qu'une vraie exécution, en partant de
   * l'étape en erreur s'il y en a une.
   */
  async function runTest(): Promise<void> {
    if (testing) return;
    if (hasBlockingIssue(issues)) {
      toast.error(m.wf_steps_incomplete());
      return;
    }
    testing = true;
    try {
      const { test } = await testWorkflowGraph(graph, {
        workflowId: editingId,
        memberId: testMember?.id ?? null,
        source: editingId ? 'last' : 'sample',
      });
      if (test.steps.length === 0) {
        toast.error(m.wf_test_nothing());
        return;
      }
      const now = new Date().toISOString();
      replay = {
        id: 'test',
        workflowId: editingId ?? '',
        status: testReplayStatus(test.status),
        error: test.error,
        nodeVisits: test.steps.length,
        iterations: 0,
        resumeAt: null,
        startedAt: now,
        completedAt: now,
        failedStep: null,
        steps: test.steps.map((step, index) => ({ ...step, id: `test-${index}`, error: step.error ?? null })),
      };
      const failedAt = test.steps.findIndex((step) => step.status === 'ERROR');
      replayIndex = failedAt >= 0 ? failedAt : 0;
      testSource = test.source;
      view = 'replay';
    } catch (e) {
      toast.error(errorMessage(e) || m.wf_error());
    } finally {
      testing = false;
    }
  }

  function seekReplay(delta: number): void {
    if (!replay) return;
    replayIndex = Math.min(replay.steps.length - 1, Math.max(0, replayIndex + delta));
  }

  // ── Enregistrement ────────────────────────────────────────────────────────

  /** Renvoie `true` une fois enregistré : la barre de sauvegarde s'en sert. */
  async function save(): Promise<boolean> {
    if (!canConfigure || saving) return false;

    if (!form.name.trim()) {
      toast.error(m.wf_need_name());
      return false;
    }
    if (hasBlockingIssue(issues)) {
      toast.error(m.wf_steps_incomplete());
      return false;
    }

    saving = true;
    try {
      const payload = {
        name: form.name,
        description: form.description || null,
        enabled: form.enabled,
        graph,
      };
      const result = editingId ? await updateWorkflow(editingId, payload) : await createWorkflow(payload);

      if (result?.workflow) editingId = result.workflow.id;
      markSaved();
      saveWarnings = result?.warnings ?? [];
      if (saveWarnings.length > 0) toast.warning(m.wf_saved_with_warnings({ n: saveWarnings.length }));
      else toast.success(m.wf_saved());
      await loadList();
      return true;
    } catch (e) {
      toast.error(errorMessage(e) || m.wf_error());
      return false;
    } finally {
      saving = false;
    }
  }

  async function toggle(workflow: WorkflowSummary): Promise<void> {
    try {
      await toggleWorkflow(workflow.id, !workflow.enabled);
      await loadList();
    } catch (e) {
      toast.error(errorMessage(e) || m.wf_error());
    }
  }

  async function duplicate(workflow: WorkflowSummary): Promise<void> {
    try {
      const full = await fetchWorkflow(workflow.id);
      if (!full?.workflow) return;

      await createWorkflow({
        name: m.wf_copy_name({ name: full.workflow.name }),
        description: full.workflow.description,
        enabled: false,
        graph: full.workflow.graph,
      });
      toast.success(m.wf_duplicated());
      await loadList();
    } catch (e) {
      toast.error(errorMessage(e) || m.wf_error());
    }
  }

  async function share(workflow: WorkflowSummary): Promise<void> {
    try {
      const full = await fetchWorkflow(workflow.id);
      if (!full?.workflow) return;

      await navigator.clipboard.writeText(encodeWorkflowShare({
        name: full.workflow.name,
        description: full.workflow.description,
        graph: full.workflow.graph,
      }));
      toast.success(m.wf_share_copied());
    } catch (e) {
      toast.error(errorMessage(e) || m.wf_error());
    }
  }

  async function remove(id: string): Promise<void> {
    if (!(await confirmDialog.danger(m.wf_delete_confirm()))) return;
    try {
      await deleteWorkflow(id);
      toast.success(m.wf_deleted());
      await loadList();
    } catch (e) {
      toast.error(errorMessage(e) || m.wf_error());
    }
  }

  // ── Affichage ─────────────────────────────────────────────────────────────

  /**
   * Un workflow actif qui n'a jamais rien produit.
   *
   * Le cas le plus courant d'un « ça ne marche pas » silencieux : déclencheur
   * mal choisi, condition qui ne passe jamais, module éteint après coup. On ne
   * le signale qu'au bout d'un moment, sinon tout workflow fraîchement
   * enregistré s'accuserait lui-même.
   */
  const SILENT_AFTER_MS = 24 * 60 * 60 * 1000;

  function isSilent(workflow: WorkflowSummary): boolean {
    if (!workflow.enabled || workflow.runCount > 0) return false;
    return Date.now() - new Date(workflow.updatedAt).getTime() > SILENT_AFTER_MS;
  }

  function successRate(workflow: WorkflowSummary): number {
    if (workflow.runCount === 0) return 0;
    return Math.round((workflow.successCount / workflow.runCount) * 100);
  }

  function formatDate(value: string | null): string {
    if (!value) return '-';
    return new Date(value).toLocaleString(dateLocale(), {
      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
    });
  }

  /** Libellés des modèles, tenus hors du fichier de données pour rester traduisibles. */
  const TEMPLATE_LABELS: Record<string, { name: () => string; description: () => string }> = {
    welcome: { name: m.wf_tpl_welcome, description: m.wf_tpl_welcome_desc },
    'young-account': { name: m.wf_tpl_young, description: m.wf_tpl_young_desc },
    'anti-invite': { name: m.wf_tpl_invite, description: m.wf_tpl_invite_desc },
    'level-reward': { name: m.wf_tpl_level, description: m.wf_tpl_level_desc },
    'ticket-welcome': { name: m.wf_tpl_ticket, description: m.wf_tpl_ticket_desc },
    'reputation-thanks-dm': { name: m.wf_tpl_rep_dm, description: m.wf_tpl_rep_dm_desc },
    'reputation-milestone': { name: m.wf_tpl_rep_milestone, description: m.wf_tpl_rep_milestone_desc },
    'reaction-role': { name: m.wf_tpl_reaction_role, description: m.wf_tpl_reaction_role_desc },
    'reaction-role-remove': { name: m.wf_tpl_reaction_role_remove, description: m.wf_tpl_reaction_role_remove_desc },
    'keyword-reply': { name: m.wf_tpl_keyword_reply, description: m.wf_tpl_keyword_reply_desc },
    'ephemeral-messages': { name: m.wf_tpl_ephemeral, description: m.wf_tpl_ephemeral_desc },
    'welcome-followup': { name: m.wf_tpl_followup, description: m.wf_tpl_followup_desc },
    'newcomer-role': { name: m.wf_tpl_newcomer, description: m.wf_tpl_newcomer_desc },
    'boost-thanks': { name: m.wf_tpl_boost, description: m.wf_tpl_boost_desc },
    'inactive-reminder': { name: m.wf_tpl_inactive, description: m.wf_tpl_inactive_desc },
    'tenure-anniversary': { name: m.wf_tpl_tenure, description: m.wf_tpl_tenure_desc },
    'anti-flood': { name: m.wf_tpl_flood, description: m.wf_tpl_flood_desc },
    'suspicious-account': { name: m.wf_tpl_suspicious, description: m.wf_tpl_suspicious_desc },
    'warn-escalation': { name: m.wf_tpl_escalation, description: m.wf_tpl_escalation_desc },
    'distress-ticket': { name: m.wf_tpl_distress, description: m.wf_tpl_distress_desc },
    'conflict-slowmode': { name: m.wf_tpl_conflict, description: m.wf_tpl_conflict_desc },
    'auto-thread': { name: m.wf_tpl_auto_thread, description: m.wf_tpl_auto_thread_desc },
    introductions: { name: m.wf_tpl_intro, description: m.wf_tpl_intro_desc },
    'weekly-reminder': { name: m.wf_tpl_weekly, description: m.wf_tpl_weekly_desc },
    'button-signup-post': { name: m.wf_tpl_button_signup_post, description: m.wf_tpl_button_signup_post_desc },
    'button-signup': { name: m.wf_tpl_button_signup, description: m.wf_tpl_button_signup_desc },
    'night-lock': { name: m.wf_tpl_night_lock, description: m.wf_tpl_night_lock_desc },
    'morning-unlock': { name: m.wf_tpl_morning_unlock, description: m.wf_tpl_morning_unlock_desc },
    'ticket-low-rating': { name: m.wf_tpl_low_rating, description: m.wf_tpl_low_rating_desc },
    'suggestion-approved': { name: m.wf_tpl_suggestion_ok, description: m.wf_tpl_suggestion_ok_desc },
  };

  const STATUS_META: Record<string, { label: () => string; color: string }> = {
    COMPLETED: { label: () => m.wf_exec_status_completed(), color: 'bg-success/15 text-on-success-container' },
    FAILED: { label: () => m.wf_exec_status_failed(), color: 'bg-error/15 text-on-error-container' },
    WAITING: { label: () => m.wf_exec_status_waiting(), color: 'bg-warning/15 text-on-warning-container' },
    RUNNING: { label: () => m.wf_exec_status_running(), color: 'bg-sky-500/15 text-sky-800 dark:text-sky-300' },
    CANCELLED: { label: () => m.wf_exec_status_cancelled(), color: 'bg-surface-container-highest text-on-surface-variant' },
  };
</script>

<!-- Points de départ : la galerie des modèles et la liste vide les montrent
     tous les deux, la seconde pour qu'on démarre sans détour. -->
{#snippet templateGallery()}
  <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-left">
    {#each RECIPE_TEMPLATES as template (template.id)}
      {@const labels = TEMPLATE_LABELS[template.id]}
      <button
        type="button"
        onclick={() => startFromTemplate(template)}
        class="flex items-start gap-3 p-4 rounded-2xl text-left bg-surface-container-high/50 border border-outline-variant/15 hover:border-primary/40 hover:bg-surface-container-high transition-all"
      >
        <span class="p-2.5 rounded-xl bg-primary/10 text-primary shrink-0">
          <Papicon icon={template.icon} size={16} />
        </span>
        <span class="min-w-0 space-y-1">
          <span class="block text-sm font-semibold text-on-surface">{labels?.name()}</span>
          <span class="block text-xs text-on-surface-variant leading-snug">{labels?.description()}</span>
        </span>
      </button>
    {/each}

    <button
      type="button"
      onclick={() => openEditor('', { nodes: [], edges: [] })}
      class="flex items-start gap-3 p-4 rounded-2xl text-left border border-dashed border-outline-variant/30 hover:border-primary/40 transition-all"
    >
      <span class="p-2.5 rounded-xl bg-surface-container-highest text-on-surface-variant shrink-0">
        <Papicon icon="Plus" size={16} />
      </span>
      <span class="min-w-0 space-y-1">
        <span class="block text-sm font-semibold text-on-surface">{m.wf_start_blank()}</span>
        <span class="block text-xs text-on-surface-variant leading-snug">{m.wf_start_blank_desc()}</span>
      </span>
    </button>
  </div>

  <form
    onsubmit={(event) => { event.preventDefault(); importFromCode(); }}
    class="mt-3 p-4 rounded-2xl border border-dashed border-outline-variant/30 space-y-2 text-left"
  >
    <label for="wf-import-code" class="block text-sm font-semibold text-on-surface">{m.wf_import_title()}</label>
    <div class="flex flex-wrap gap-2">
      <input
        id="wf-import-code"
        bind:value={importCode}
        placeholder={m.wf_import_placeholder()}
        autocomplete="off"
        spellcheck="false"
        class="flex-1 min-w-56 px-3 py-2 rounded-xl bg-surface-container-highest border border-field-border text-sm text-on-surface font-mono focus:border-primary/50 focus:outline-none"
      />
      <button
        type="submit"
        disabled={!importCode.trim()}
        use:explainDisabled={!importCode.trim() ? m.common_reason_fill_field() : ''}
        class="btn btn-primary btn-sm"
      >{m.wf_import()}</button>
    </div>
  </form>
{/snippet}

<ModulePage title={m.wf_page_title()} description={m.wf_page_desc()} icon="Workflow" featureKey="workflows">
  {#snippet actions()}
    <!-- Le rejeu ne modifie rien : il reste ouvert aux comptes sans droit de
         configuration, contrairement aux actions d'édition ci-dessous. -->
    {#if view === 'replay'}
      <div class="flex items-center gap-2">
      <button
        onclick={closeReplay}
        class="px-4 py-2.5 rounded-xl text-xs font-semibold bg-surface-container-high text-on-surface hover:bg-surface-container-highest transition-all"
      >{testSource !== null ? m.wf_back_to_editor() : m.wf_back()}</button>
      {#if testSource === null && canConfigure && replay && failedNodeId(replay.steps)}
        <button
          onclick={() => fixInEditor(failedNodeId(replay!.steps))}
          class="btn btn-primary btn-sm"
        >
          <Papicon icon="Pen" size={14} />
          {m.wf_fix_in_editor()}
        </button>
      {/if}
      </div>
    {:else if canConfigure}
      <div class="flex items-center gap-2">
        {#if view === 'editor'}
          <button
            onclick={leaveEditor}
            class="px-4 py-2.5 rounded-xl text-xs font-semibold bg-surface-container-high text-on-surface hover:bg-surface-container-highest transition-all"
          >{m.wf_back()}</button>
          <button
            onclick={runTest}
            disabled={testing || graph.nodes.length === 0 || hasBlockingIssue(issues)}
            title={m.wf_test_hint()}
            use:explainDisabled={(graph.nodes.length === 0) ? m.common_reason_select_one() : ''}
            class="px-4 py-2.5 rounded-xl text-xs font-semibold bg-surface-container-high text-on-surface hover:bg-surface-container-highest transition-all disabled:opacity-40 flex items-center gap-2"
          >
            <Papicon icon={testing ? 'Loader' : 'Play'} size={14} class={testing ? 'animate-spin' : ''} />
            {testing ? m.wf_testing() : m.wf_test()}
          </button>
          <button
            onclick={save}
            disabled={saving || hasBlockingIssue(issues)}
            use:explainDisabled={(graph.nodes.length === 0) ? m.common_reason_select_one() : ''}
            class="btn btn-primary btn-sm"
          >
            <Papicon icon={saving ? 'Loader' : 'Check'} size={14} class={saving ? 'animate-spin' : ''} />
            {saving ? m.wf_saving() : m.wf_save()}
          </button>
        {:else if view === 'templates'}
          <button
            onclick={() => { view = 'list'; }}
            class="px-4 py-2.5 rounded-xl text-xs font-semibold bg-surface-container-high text-on-surface hover:bg-surface-container-highest transition-all"
          >{m.wf_back()}</button>
        {:else}
          <button
            onclick={() => { view = 'templates'; }}
            class="btn btn-primary btn-sm"
          >
            <Papicon icon="Plus" size={14} />
            {m.wf_new_automation()}
          </button>
        {/if}
      </div>
    {/if}
  {/snippet}

  {#if loading}
    <div class="space-y-3">
      {#each Array(3) as _}
        <div class="h-24 rounded-2xl bg-surface-container-high/40 animate-pulse"></div>
      {/each}
    </div>

  {:else if error}
    <div class="p-6 rounded-2xl bg-error/10 border border-error/20 text-on-error-container flex items-center gap-3">
      <Papicon icon="Warning" size={20} />
      <span>{error}</span>
    </div>

  <!-- ══ Choix du point de départ ═══════════════════════════════════════ -->
  {:else if view === 'templates'}
    <div class="space-y-5">
      <div class="space-y-1">
        <h2 class="text-sm font-bold text-on-surface">{m.wf_start_title()}</h2>
        <p class="text-xs text-on-surface-variant">
          {m.wf_start_desc()}
        </p>
      </div>

      {@render templateGallery()}
    </div>

  <!-- ══ Rejeu d'une exécution ══════════════════════════════════════════ -->
  {:else if view === 'replay' && replay}
    <div class="space-y-3">
      {#if testSource !== null}
        <div class="flex items-start gap-2.5 p-3 rounded-2xl bg-primary/10 border border-primary/20 text-xs text-on-surface">
          <Papicon icon="FlaskConical" size={14} class="text-primary shrink-0 mt-0.5" />
          <span>{testSource === 'last'
            ? m.wf_test_banner_last()
            : testMember
              ? m.wf_test_banner_sample_member({ name: testMember.displayName || testMember.username })
              : m.wf_test_banner_sample()}</span>
        </div>
        <div class="flex flex-wrap items-center gap-2 text-xs text-on-surface-variant">
          <label for="wf-test-member">{m.wf_test_member_label()}</label>
          <div class="w-64 max-w-full">
            <MemberSearchSelect
              id="wf-test-member"
              value={testMember?.id ?? ''}
              placeholder={m.wf_test_member_placeholder()}
              disabled={testing}
              onselect={(member) => retestWith(member)}
            />
          </div>
          {#if testMember}
            <button
              type="button"
              onclick={() => retestWith(null)}
              disabled={testing}
              class="px-3 py-1.5 rounded-xl font-medium bg-surface-container-highest text-on-surface-variant hover:text-on-surface transition-all disabled:opacity-40"
            >{m.wf_test_member_me()}</button>
          {/if}
        </div>
        {#if replay.status === 'WAITING'}
          <div class="flex items-start gap-2.5 p-3 rounded-2xl bg-warning/10 border border-warning/20 text-xs text-amber-800 dark:text-amber-300">
            <Papicon icon="Warning" size={14} class="shrink-0 mt-0.5" />
            <span>{m.wf_test_suspended()}</span>
          </div>
        {/if}
      {/if}
      <!-- Transport -->
      <div class="flex flex-wrap items-center gap-3 p-3 rounded-2xl bg-surface-container-high/50 border border-outline-variant/10">
        <div class="flex items-center gap-1">
          <button
            onclick={() => seekReplay(-1)}
            disabled={replayIndex === 0}
            class="p-2 rounded-xl bg-surface-container-highest text-on-surface hover:bg-surface-container-highest/70 disabled:opacity-30 transition-all"
            aria-label={m.wf_replay_previous()}
          ><Papicon icon="ChevronLeft" size={14} /></button>
          <button
            onclick={() => seekReplay(1)}
            disabled={replayIndex >= replay.steps.length - 1}
            class="p-2 rounded-xl bg-surface-container-highest text-on-surface hover:bg-surface-container-highest/70 disabled:opacity-30 transition-all"
            aria-label={m.wf_replay_next()}
          ><Papicon icon="ChevronRight" size={14} /></button>
        </div>

        <span class="text-xs font-semibold text-on-surface tabular-nums">
          {m.wf_replay_position({ n: replayIndex + 1, total: replay.steps.length })}
        </span>

        <input
          type="range"
          min="0"
          max={replay.steps.length - 1}
          value={replayIndex}
          oninput={(event) => (replayIndex = Number(event.currentTarget.value))}
          class="flex-1 min-w-40 accent-primary cursor-pointer"
          aria-label={m.wf_replay_position({ n: replayIndex + 1, total: replay.steps.length })}
        />

        {#if replay.error}
          <span class="px-2.5 py-1 rounded-lg text-2xs font-semibold bg-error/10 text-on-error-container max-w-72 truncate" title={replay.error}>
            {replay.error}
          </span>
        {/if}
      </div>

      <div class="flex flex-col lg:flex-row gap-3">
        <div class="flex-1 min-w-0">
          <WorkflowEditor
            {graph}
            replaySteps={replay.steps}
            {replayIndex}
            readonly
            onSelectNode={(nodeId) => {
              // Cliquer un nœud rejoue jusqu'à son dernier passage : c'est la
              // lecture naturelle quand une boucle l'a traversé plusieurs fois.
              const last = replay!.steps.findLastIndex((step) => step.nodeId === nodeId);
              if (last >= 0) replayIndex = last;
            }}
          />
        </div>

        <ReplayStepPanel
          steps={replay.steps}
          index={replayIndex}
          {graph}
          isTest={testSource !== null}
          canFix={canConfigure}
          onSeek={(position) => (replayIndex = position)}
          onFix={(nodeId) => fixInEditor(nodeId)}
        />
      </div>
    </div>

  <!-- ══ Édition ════════════════════════════════════════════════════════ -->
  {:else if view === 'editor'}
    <div class="space-y-4">
      <div class="flex flex-wrap items-end gap-3">
        <div class="flex-1 min-w-56 space-y-1.5">
          <label for="wf-name" class="text-xs font-semibold text-on-surface-variant">{m.wf_name()}</label>
          <input
            id="wf-name"
            bind:value={form.name}
            placeholder={m.wf_name_example()}
            class="w-full px-3 py-2 rounded-xl bg-surface-container-highest border border-field-border text-sm text-on-surface focus:border-primary/50 focus:outline-none"
          />
        </div>

        <label class="flex items-center gap-2 px-3 py-2 cursor-pointer">
          <input type="checkbox" bind:checked={form.enabled} class="w-4 h-4 rounded accent-primary cursor-pointer" />
          <span class="text-xs text-on-surface font-medium">{m.wf_enabled()}</span>
        </label>

        <div class="flex items-center gap-1 p-1 rounded-xl bg-surface-container-highest/60 border border-outline-variant/15">
          <button
            onclick={() => (tab = 'steps')}
            disabled={advancedOnly}
            class="px-3 py-1.5 rounded-lg text-xs font-medium transition-all disabled:opacity-30 {tab === 'steps'
              ? 'bg-primary text-on-primary'
              : 'text-on-surface-variant hover:text-on-surface'}"
          >{m.wf_tab_steps()}</button>
          <button
            onclick={() => (tab = 'graph')}
            class="px-3 py-1.5 rounded-lg text-xs font-medium transition-all {tab === 'graph'
              ? 'bg-primary text-on-primary'
              : 'text-on-surface-variant hover:text-on-surface'}"
          >{m.wf_tab_graph()}</button>
        </div>
      </div>

      {#if advancedOnly}
        <p class="flex items-start gap-2 px-4 py-3 rounded-xl bg-warning/10 border border-warning/20 text-2xs text-amber-800 dark:text-amber-300">
          <Papicon icon="Warning" size={13} class="mt-0.5 shrink-0" />
          <span>
            {m.wf_advanced_notice()}
          </span>
        </p>
      {/if}

      {#if blocking.length > 0}
        <p class="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-warning/10 border border-warning/20 text-2xs text-amber-800 dark:text-amber-300">
          <Papicon icon="Warning" size={13} />
          {m.wf_incomplete({ n: blocking.length })}
        </p>
      {/if}

      {#if saveWarnings.length > 0}
        <div class="p-3 rounded-2xl bg-warning/10 border border-warning/20 space-y-2">
          <p class="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
            <Papicon icon="Warning" size={13} />
            {m.wf_save_warnings_title()}
          </p>
          <ul class="space-y-1">
            {#each saveWarnings as warning, index (index)}
              <li class="flex items-start gap-2 text-2xs text-on-surface">
                <span class="flex-1 min-w-0 break-words">{warning.message}</span>
                <button
                  type="button"
                  onclick={() => showStep(warning.nodeId)}
                  class="shrink-0 font-semibold text-primary hover:underline"
                >{m.wf_save_warnings_show()}</button>
              </li>
            {/each}
          </ul>
          <p class="text-2xs text-on-surface-variant">{m.wf_save_warnings_hint()}</p>
        </div>
      {/if}

      {#if tab === 'steps'}
        <RecipeEditor
          {graph}
          {focusNodeId}
          onChange={(next, nextIssues) => { graph = next; issues = nextIssues; }}
          onUnsupported={() => { advancedOnly = true; tab = 'graph'; }}
        />
      {:else}
        <WorkflowEditor
          {graph}
          {focusNodeId}
          onChange={(next, nextIssues) => { graph = next; issues = nextIssues; }}
        />
      {/if}
    </div>

  <!-- ══ Liste ══════════════════════════════════════════════════════════ -->
  {:else}
    <div class="space-y-6">
      <div class="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-surface-container-high/50 border border-outline-variant/10">
        <div class="flex items-center gap-1 bg-surface-container-highest/60 p-1 rounded-xl border border-outline-variant/15">
          {#each [
            { key: 'all' as const, label: m.wf_filter_all(), count: workflows.length },
            { key: 'active' as const, label: m.wf_filter_active(), count: workflows.filter((w) => w.enabled).length },
            { key: 'inactive' as const, label: m.wf_filter_paused(), count: workflows.filter((w) => !w.enabled).length },
          ] as filter (filter.key)}
            <button
              onclick={() => (statusFilter = filter.key)}
              class="px-3 py-1.5 rounded-lg text-xs font-medium transition-all {statusFilter === filter.key
                ? 'bg-primary text-on-primary shadow-sm'
                : 'text-on-surface-variant hover:text-on-surface'}"
            >{filter.label} ({filter.count})</button>
          {/each}
        </div>

        <div class="relative min-w-64">
          <Papicon icon="Search" size={14} class="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" />
          <input aria-label={m.wf_search_placeholder()}
            type="text"
            bind:value={searchFilter}
            placeholder={m.wf_search_placeholder()}
            class="w-full pl-9 pr-3 py-2 rounded-xl bg-surface-container-highest border border-field-border text-xs text-on-surface focus:border-primary/50 focus:outline-none"
          />
        </div>
      </div>

      {#if filteredWorkflows.length === 0}
        <div class="p-10 text-center rounded-2xl bg-surface-container-high/30 space-y-3">
          <div class="p-3 rounded-2xl bg-surface-container-highest/60 w-fit mx-auto text-on-surface-variant">
            <Papicon icon="Workflow" size={24} />
          </div>
          <div class="space-y-1">
            <p class="text-sm font-semibold text-on-surface">
              {workflows.length === 0 ? m.wf_empty_title() : m.wf_no_result()}
            </p>
            <p class="text-xs text-on-surface-variant">
              {workflows.length === 0 ? m.wf_empty_desc() : m.wf_try_other()}
            </p>
          </div>
          {#if workflows.length === 0 && canConfigure}
            {@render templateGallery()}
          {/if}
        </div>
      {:else}
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {#each filteredWorkflows as workflow (workflow.id)}
            {@const trigger = getTrigger(workflow.triggerType)}
            {@const orphaned = !isNodeOffered(workflow.triggerType)}
            <article class="p-4 rounded-2xl bg-surface-container-high/50 border border-outline-variant/10 space-y-3 hover:border-outline-variant/30 transition-all">
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0 space-y-1">
                  <h3 class="text-sm font-bold text-on-surface truncate">{workflow.name}</h3>
                  <p class="flex items-center gap-1.5 text-xs text-on-surface-variant">
                    <Papicon icon={trigger?.icon ?? 'Warning'} size={11} class="{trigger ? 'text-primary' : 'text-warning'} shrink-0" />
                    {trigger?.sentence ?? m.wf_trigger_unknown({ type: workflow.triggerType })}
                  </p>
                  {#if workflow.description}
                    <p class="text-2xs text-on-surface-variant line-clamp-2">{workflow.description}</p>
                  {/if}
                </div>
                {#if orphaned}
                  <span
                    class="px-2.5 py-1 rounded-full text-2xs font-bold shrink-0 bg-warning/15 text-amber-800 dark:text-amber-300 border border-warning/30"
                  >{m.wf_status_module_paused()}</span>
                {:else}
                  <span
                    class="px-2.5 py-1 rounded-full text-2xs font-bold shrink-0 {workflow.enabled
                      ? 'bg-success/15 text-on-success-container border border-success/30'
                      : 'bg-surface-container-highest text-on-surface-variant'}"
                  >{workflow.enabled ? m.wf_status_active() : m.wf_status_paused()}</span>
                {/if}
              </div>

              {#if orphaned}
                <p
                  class="flex items-start gap-2 px-2.5 py-1.5 rounded-lg bg-warning/10 border border-warning/20 text-2xs text-amber-800 dark:text-amber-300"
                >
                  <Papicon icon="Warning" size={11} class="mt-0.5 shrink-0" />
                  <span>{m.wf_module_paused_hint()}</span>
                </p>
              {:else if isSilent(workflow)}
                <p
                  class="flex items-start gap-2 px-2.5 py-1.5 rounded-lg bg-warning/10 border border-warning/20 text-2xs text-amber-800 dark:text-amber-300"
                >
                  <Papicon icon="Warning" size={11} class="mt-0.5 shrink-0" />
                  <span><strong>{m.wf_never_started()}</strong> {m.wf_never_started_hint()}</span>
                </p>
              {/if}

              <div class="flex flex-wrap items-center gap-3 text-2xs text-on-surface-variant pt-1 border-t border-outline-variant/10">
                <span>{m.wf_runs({ n: workflow.runCount })}</span>
                {#if workflow.runCount > 0}
                  <span class="text-success font-medium">{m.wf_success_rate({ n: successRate(workflow) })}</span>
                {/if}
                <span class="ml-auto">{workflow.lastRunAt ? m.wf_last_run({ date: formatDate(workflow.lastRunAt) }) : m.wf_never_run()}</span>
              </div>

              {#if workflow.lastError}
                <div class="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-error/10 border border-error/20">
                  <p class="flex-1 min-w-0 text-2xs text-error truncate">{workflow.lastError}</p>
                  <button
                    type="button"
                    onclick={() => showFailures(workflow.id)}
                    class="shrink-0 text-2xs font-semibold text-error hover:underline"
                  >{m.wf_show_failures()}</button>
                </div>
              {/if}

              {#if canConfigure || canDelete}
                <div class="flex items-center gap-2 pt-1">
                  {#if canConfigure}
                    <button
                      onclick={() => edit(workflow.id)}
                      class="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-surface-container-highest text-on-surface hover:bg-surface-container-highest/80 transition-all flex items-center gap-1.5"
                    >
                      <Papicon icon="Pen" size={12} />
                      {m.wf_edit()}
                    </button>
                    <button
                      onclick={() => duplicate(workflow)}
                      class="px-3 py-1.5 rounded-xl text-xs font-medium bg-surface-container-highest text-on-surface-variant hover:text-on-surface transition-all"
                    >{m.wf_duplicate()}</button>
                    <button
                      onclick={() => share(workflow)}
                      title={m.wf_share_hint()}
                      class="px-3 py-1.5 rounded-xl text-xs font-medium bg-surface-container-highest text-on-surface-variant hover:text-on-surface transition-all"
                    >{m.wf_share()}</button>
                    <button
                      onclick={() => toggle(workflow)}
                      class="px-3 py-1.5 rounded-xl text-xs font-medium bg-surface-container-highest text-on-surface-variant hover:text-on-surface transition-all"
                    >{workflow.enabled ? m.wf_pause() : m.wf_activate()}</button>
                  {/if}
                  {#if canDelete}
                    <button
                      onclick={() => remove(workflow.id)}
                      class="p-1.5 rounded-xl text-error/70 hover:text-error hover:bg-error/10 transition-all ml-auto"
                      aria-label={m.wf_delete()}
                    ><Papicon icon="Trash" size={13} /></button>
                  {/if}
                </div>
              {/if}
            </article>
          {/each}
        </div>
      {/if}

      <section bind:this={executionsSection} class="space-y-3 pt-4 border-t border-outline-variant/15">
        <div class="flex flex-wrap items-end justify-between gap-3">
          <div class="space-y-0.5">
            <h2 class="text-sm font-bold text-on-surface">{m.wf_executions()}</h2>
            {#if executions.length > 0}
              <p class="text-2xs text-on-surface-variant">{m.wf_executions_hint()}</p>
            {/if}
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <select
              value={execStatus}
              onchange={(e) => { execStatus = e.currentTarget.value as typeof execStatus; applyExecutionFilters(); }}
              aria-label={m.wf_exec_filter_status()}
              class="px-2.5 py-1.5 rounded-xl bg-surface-container-high border border-field-border text-xs text-on-surface"
            >
              <option value="">{m.wf_exec_filter_status_all()}</option>
              {#each Object.entries(STATUS_META) as [value, meta] (value)}
                <option {value}>{meta.label()}</option>
              {/each}
            </select>
            <select
              value={execWorkflow}
              onchange={(e) => { execWorkflow = e.currentTarget.value; applyExecutionFilters(); }}
              aria-label={m.wf_exec_filter_workflow()}
              class="px-2.5 py-1.5 rounded-xl bg-surface-container-high border border-field-border text-xs text-on-surface max-w-56"
            >
              <option value="">{m.wf_exec_filter_workflow_all()}</option>
              {#each workflows as workflow (workflow.id)}
                <option value={workflow.id}>{workflow.name}</option>
              {/each}
            </select>
          </div>
        </div>
        {#if executions.length === 0}
          <p class="text-xs text-on-surface-variant">
            {execStatus || execWorkflow ? m.wf_executions_empty_filtered() : m.wf_executions_empty()}
          </p>
        {:else}
          <ul class="space-y-2">
            {#each executions as execution (execution.id)}
              {@const failedAt = failedStepLabel(execution)}
              {@const meta = STATUS_META[execution.status] ?? STATUS_META.CANCELLED}
              <li>
                <button
                  type="button"
                  onclick={() => openReplay(execution)}
                  disabled={replayLoading}
                  class="w-full flex flex-wrap items-center gap-3 px-3.5 py-2.5 rounded-xl bg-surface-container-high/50 text-xs text-left border border-outline-variant/10 hover:border-primary/40 hover:bg-surface-container-high transition-all disabled:opacity-50"
                >
                  <span class="px-2.5 py-0.5 rounded-full font-semibold text-2xs {meta.color}">{meta.label()}</span>
                  <span class="text-on-surface font-medium truncate">
                    {workflows.find((w) => w.id === execution.workflowId)?.name ?? execution.workflowId}
                  </span>
                  {#if execution.resumeAt && execution.status === 'WAITING'}
                    <span class="text-warning">{m.wf_exec_resume_at({ date: formatDate(execution.resumeAt) })}</span>
                  {/if}
                  <span class="text-on-surface-variant ml-auto">{formatDate(execution.startedAt)}</span>
                  <Papicon icon="ChevronRight" size={12} class="text-on-surface-variant shrink-0" />
                  {#if execution.error}
                    <span class="basis-full text-2xs leading-snug text-error line-clamp-2">
                      {#if failedAt}<strong>{m.wf_exec_failed_step({ step: failedAt })}</strong> {/if}{execution.error}
                    </span>
                  {/if}
                </button>
              </li>
            {/each}
          </ul>
          {#if execHasMore}
            <button
              type="button"
              onclick={() => loadExecutions(true).catch((e: unknown) => toast.error(errorMessage(e) || m.wf_error()))}
              disabled={execLoading}
              class="w-full px-3 py-2 rounded-xl text-xs font-medium bg-surface-container-high text-on-surface-variant hover:text-on-surface transition-colors disabled:opacity-50"
            >{m.wf_exec_load_more()}</button>
          {/if}
        {/if}
      </section>
    </div>
  {/if}
</ModulePage>
