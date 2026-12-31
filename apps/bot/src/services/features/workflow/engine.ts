import {
  DEFAULT_BUDGET,
  MAX_COOLDOWN_SECONDS,
  getNodeDef,
  isCooldownScope,
  normalizeVariableName,
  resolveNodeInputs,
  type ExecutionBudget,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
} from '@kotbo/shared';
import {
  coerceToBoolean,
  coerceToList,
  coerceToNumber,
  coerceToString,
  daysSince,
  isChannel,
  isMember,
  isRole,
  type ChannelValue,
  type MemberValue,
  type RoleValue,
} from './values.js';
import { UserFacingError } from '../../../utils/userFacingError.js';

/**
 * Interpréteur de workflows.
 *
 * Deux mécanismes distincts cohabitent :
 *
 *  - Les **données** sont tirées à la demande : quand un nœud a besoin d'une
 *    entrée, on remonte le fil et on évalue la source, récursivement. Un nœud
 *    de données jamais relié à une entrée utile n'est donc jamais évalué.
 *
 *  - L'**exécution** avance sur une pile de continuations explicite plutôt que
 *    par récursion. C'est ce qui permet à un nœud « Attendre » de suspendre
 *    l'exécution au milieu d'une boucle et de la reprendre plus tard : la pile
 *    est un simple tableau sérialisable.
 *
 * Tout ce qui touche Discord passe par l'interface `WorkflowEffects`, ce qui
 * rend le moteur entièrement testable sans client Discord.
 */

// ============================================================================
// EFFETS EXTERNES
// ============================================================================

/**
 * Clé des sorties du déclencheur sous laquelle voyagent les compteurs du nœud
 * « Fréquence du membre ». Rangés là, ils sont sérialisés avec l'exécution et
 * une reprise après « Attendre » relit les valeurs du déclenchement.
 */
export const RUN_INFO_KEY = '__run';

export interface WorkflowEffects {
  getRole(roleId: string): Promise<RoleValue | null>;
  getChannel(channelId: string): Promise<ChannelValue | null>;
  getMember(userId: string): Promise<MemberValue | null>;
  /** Score de risque 0-100 du membre ; absent (essai à blanc, tests) = 0. */
  getMemberRisk?(userId: string): Promise<number>;
  /** Niveau d'XP du membre ; absent (tests) = 0. */
  getMemberLevel?(userId: string): Promise<number>;
  /** `timezone` : fuseau du serveur, pour l'heure et le jour ; absent = Europe/Paris. */
  getGuildInfo(): Promise<{ name: string; memberCount: number; timezone?: string }>;
  /** Classements en texte ; absent (essai à blanc, tests) = vides. */
  getRankings?(): Promise<Partial<Record<'topMessagesMonth' | 'topVoiceMonth' | 'topThanksMonth' | 'topXp', string>>>;
  /** Exécute une action à effet de bord et retourne ses éventuelles sorties. */
  runAction(
    type: string,
    inputs: Record<string, unknown>,
    config: Record<string, unknown>,
    /** L'étape qui agit : une action qui se souvient d'un passage à l'autre s'y rattache. */
    context?: { nodeId: string },
  ): Promise<Record<string, unknown>>;
  /**
   * Vérifie, sans rien modifier, que le bot pourrait faire l'action : module
   * actif, permissions, rôle et membre à sa portée. Lève l'erreur que l'action
   * lèverait. Absent, rien n'est vérifié à l'avance.
   */
  checkAction?(type: string, inputs: Record<string, unknown>): Promise<void>;
  /**
   * Réserve le passage d'un délai de récupération : `true` s'il était libre
   * (et le voilà occupé pour `seconds`), `false` s'il court encore. Absent,
   * le délai laisse toujours passer.
   */
  claimCooldown?(nodeId: string, subject: string, seconds: number): Promise<boolean>;
  /** Valeur d'une variable du serveur ; `subject` vide pour celle du serveur. */
  getVariable?(name: string, subject: string): Promise<number>;
  /** Ajoute à une variable ou la remplace, et rend sa nouvelle valeur. */
  updateVariable?(name: string, subject: string, operation: VariableOperation, amount: number): Promise<number>;
}

export type VariableOperation = 'add' | 'set';

/** Au-delà, l'échéance d'un « Attendre » n'a plus de sens, et finit par sortir des dates valides. */
const MAX_DELAY_SECONDS = 30 * 86_400;

/** Actions qui écrivent une variable, traitées par le moteur et non par `runAction`. */
const VARIABLE_ACTIONS: Record<string, VariableOperation> = {
  AddToVariable: 'add',
  SetVariable: 'set',
};

// ============================================================================
// ÉTAT D'EXÉCUTION
// ============================================================================

/** Une continuation : soit un nœud à exécuter, soit une boucle à poursuivre. */
export type Frame =
  | { kind: 'node'; nodeId: string }
  | { kind: 'loop'; nodeId: string; items: unknown[]; index: number };

export interface StepRecord {
  order: number;
  nodeId: string;
  nodeType: string;
  status: 'OK' | 'ERROR' | 'SKIPPED';
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
  error?: string;
  durationMs: number;
}

/** État sérialisable d'une exécution, suffisant pour la reprendre plus tard. */
export interface ExecutionState {
  stack: Frame[];
  /** Valeurs des sorties du déclencheur, réinjectées à chaque reprise */
  triggerOutputs: Record<string, unknown>;
  /** Élément et index courants de chaque boucle en cours */
  loopValues: Record<string, { item: unknown; index: number }>;
  /**
   * Sorties de la dernière exécution de chaque action, par nœud puis par port.
   * Contrairement au cache des valeurs, elles survivent aux itérations et aux
   * reprises. Absente d'un état sérialisé avant son introduction.
   */
  actionOutputs?: Record<string, Record<string, unknown>>;
  nodeVisits: number;
  iterations: number;
  /**
   * Rang de la prochaine étape tracée. Reporté d'une reprise à l'autre : sans
   * lui, les étapes exécutées après un « Attendre » repartiraient du rang 0 et
   * s'entremêleraient avec les précédentes dans le détail d'exécution.
   */
  stepOrder: number;
  /**
   * Profondeur de cascade au départ de l'exécution. Le moteur ne s'en sert
   * pas : il la transporte pour que `workflowService` la retrouve à la reprise.
   * Sans elle, une chaîne d'automatisations coupée par un « Attendre »
   * repartirait de zéro et sa borne ne l'arrêterait jamais.
   */
  cascadeDepth?: number;
  /**
   * Serveur où l'exécution a commencé. Dans un réseau, la ligne est rangée sous
   * le principal : sans ce repère, la reprise agirait sur lui.
   */
  originGuildId?: string;
}

export type ExecutionOutcome =
  | { status: 'COMPLETED'; steps: StepRecord[]; state: ExecutionState }
  | { status: 'SUSPENDED'; steps: StepRecord[]; state: ExecutionState; resumeAt: Date }
  | { status: 'FAILED'; steps: StepRecord[]; state: ExecutionState; error: string };

export interface RunOptions {
  graph: WorkflowGraph;
  effects: WorkflowEffects;
  budget?: ExecutionBudget;
  /** État repris après une suspension ; absent pour un premier départ */
  state?: ExecutionState;
  /** Sorties du nœud déclencheur, pour un premier départ */
  triggerOutputs?: Record<string, unknown>;
  now?: () => number;
}

// ============================================================================
// MOTEUR
// ============================================================================

class BudgetExceededError extends UserFacingError {}

export async function runWorkflow(options: RunOptions): Promise<ExecutionOutcome> {
  const { graph, effects } = options;
  const budget = options.budget ?? DEFAULT_BUDGET;
  const now = options.now ?? (() => Date.now());
  const startedAt = now();

  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const steps: StepRecord[] = [];

  const state: ExecutionState = options.state ?? {
    stack: [],
    triggerOutputs: options.triggerOutputs ?? {},
    loopValues: {},
    nodeVisits: 0,
    iterations: 0,
    stepOrder: 0,
  };

  // Un état sérialisé avant l'introduction du compteur reprend à zéro : mieux
  // vaut des rangs qui se chevauchent qu'une exécution qui échoue à la reprise.
  if (typeof state.stepOrder !== 'number') state.stepOrder = 0;

  // Premier départ : on part du nœud relié à la sortie du déclencheur.
  if (!options.state) {
    const trigger = graph.nodes.find((node) => getNodeDef(node.type)?.category === 'trigger');
    if (!trigger) {
      return { status: 'FAILED', steps, state, error: 'Aucun déclencheur dans le graphe.' };
    }
    const first = execTarget(graph, trigger.id, 'next');
    if (first) state.stack = [{ kind: 'node', nodeId: first }];
  }

  /**
   * Les valeurs mémorisées sont invalidées à chaque itération de boucle : un
   * nœud qui lit l'élément courant doit être réévalué, sinon toute la boucle
   * travaillerait sur le premier élément.
   */
  let generation = 0;
  const memo = new Map<string, unknown>();
  const resolving = new Set<string>();

  /** Nœuds de données dont la valeur vient, de près ou de loin, d'une variable. */
  const variableReaders = new Set(graph.nodes.filter((node) => node.type === 'GetVariable').map((node) => node.id));
  // Un Set parcourt aussi ce qu'on lui ajoute en route : la boucle suit les fils jusqu'au bout.
  for (const id of variableReaders) {
    for (const edge of graph.edges) {
      const target = edge.source === id ? nodeById.get(edge.target) : undefined;
      if (target && !resolveNodeInputs(target).some((port) => port.type === 'Exec')) variableReaders.add(target.id);
    }
  }

  /** Après une écriture, une variable déjà lue doit être relue, conditions comprises. */
  function forgetVariables(): void {
    for (const id of variableReaders) {
      for (const key of memo.keys()) {
        if (key.startsWith(`${generation}:${id}:`)) memo.delete(key);
      }
    }
  }

  function checkBudget(): void {
    if (state.nodeVisits > budget.maxNodeVisits) {
      throw new BudgetExceededError(`Budget dépassé : plus de ${budget.maxNodeVisits} nœuds parcourus.`);
    }
    if (state.iterations > budget.maxIterations) {
      throw new BudgetExceededError(`Budget dépassé : plus de ${budget.maxIterations} itérations.`);
    }
    if (now() - startedAt > budget.maxDurationMs) {
      throw new BudgetExceededError(`Budget dépassé : exécution de plus de ${budget.maxDurationMs} ms.`);
    }
  }

  // ── Évaluation des données (tirée à la demande) ──────────────────────────
  async function evaluatePort(nodeId: string, portId: string): Promise<unknown> {
    const key = `${generation}:${nodeId}:${portId}`;
    if (memo.has(key)) return memo.get(key);

    if (resolving.has(key)) {
      throw new Error(`Dépendance circulaire sur ${nodeId}.${portId}.`);
    }
    resolving.add(key);

    try {
      const node = nodeById.get(nodeId);
      if (!node) return null;

      const def = getNodeDef(node.type);
      if (!def) return null;

      // Déclencheur : ses sorties sont fournies au démarrage
      if (def.category === 'trigger') {
        const value = state.triggerOutputs[portId] ?? null;
        memo.set(key, value);
        return value;
      }

      // Action : ses sorties sont celles de sa dernière exécution
      if (def.category === 'action') {
        return state.actionOutputs?.[nodeId]?.[portId] ?? null;
      }

      // Fréquence du membre : comptée au déclenchement, voir `workflowService`
      if (node.type === 'RunInfo') {
        const run = state.triggerOutputs[RUN_INFO_KEY] as Record<string, unknown> | undefined;
        const value = run && typeof run[portId] === 'number' ? run[portId] : 0;
        memo.set(key, value);
        return value;
      }

      // Boucle : élément et index courants
      if (node.type === 'ForEach') {
        const loop = state.loopValues[nodeId];
        const value = portId === 'item' ? loop?.item ?? null : portId === 'index' ? loop?.index ?? 0 : null;
        memo.set(key, value);
        return value;
      }

      if (node.type === 'GetVariable') {
        const name = normalizeVariableName(node.config?.name);
        const subject = await variableSubject(node);
        const value = name && effects.getVariable ? await effects.getVariable(name, subject) : 0;
        memo.set(key, value);
        return value;
      }

      const outputs = await evaluateDataNode(node);
      for (const [outId, outValue] of Object.entries(outputs)) {
        memo.set(`${generation}:${nodeId}:${outId}`, outValue);
      }
      return outputs[portId] ?? null;
    } finally {
      resolving.delete(key);
    }
  }

  /** Valeur d'une entrée : le fil branché, sinon la configuration du nœud. */
  async function inputValue(node: WorkflowNode, portId: string): Promise<unknown> {
    const incoming = graph.edges.find((e) => e.target === node.id && e.targetHandle === portId);
    if (incoming) {
      const raw = await evaluatePort(incoming.source, incoming.sourceHandle);
      return applyCoercion(graph, incoming, raw);
    }
    return node.config?.[portId] ?? null;
  }

  async function collectInputs(node: WorkflowNode): Promise<Record<string, unknown>> {
    const def = getNodeDef(node.type);
    if (!def) return {};

    const inputs: Record<string, unknown> = {};
    for (const port of resolveNodeInputs(node)) {
      if (port.type === 'Exec') continue;
      inputs[port.id] = await inputValue(node, port.id);
    }
    return inputs;
  }

  /**
   * Titulaire d'une variable : le membre branché, sinon le serveur (chaîne
   * vide). Un membre branché mais absent - parti du serveur - est une erreur :
   * retomber sur la variable du serveur écrirait au mauvais endroit.
   */
  async function variableSubject(node: WorkflowNode): Promise<string> {
    const wired = graph.edges.some((e) => e.target === node.id && e.targetHandle === 'member');
    if (!wired) return '';
    const member = await inputValue(node, 'member');
    if (!isMember(member)) throw new Error('Membre absent : la variable du membre ne peut pas être lue ni écrite.');
    return member.id;
  }

  /** Clé d'un délai de récupération selon sa portée, lue sur le déclencheur. */
  function cooldownSubject(scope: unknown): string {
    if (!isCooldownScope(scope) || scope === 'guild') return '';
    const entity = state.triggerOutputs[scope] as { id?: unknown } | undefined;
    return typeof entity?.id === 'string' ? `${scope}:${entity.id}` : '';
  }

  async function runActionNode(node: WorkflowNode, inputs: Record<string, unknown>): Promise<Record<string, unknown>> {
    const operation = VARIABLE_ACTIONS[node.type];
    if (!operation) return effects.runAction(node.type, inputs, node.config ?? {}, { nodeId: node.id });

    const name = normalizeVariableName(node.config?.name);
    if (!name) throw new Error('Le nom de la variable n\'est pas renseigné.');
    const subject = await variableSubject(node);
    const amount = coerceToNumber(inputs.amount);
    // Sans stockage (effets de test), la valeur rendue est celle qui serait écrite
    // sur une variable encore vierge.
    if (!effects.updateVariable) return { value: amount };
    return { value: await effects.updateVariable(name, subject, operation, amount) };
  }

  async function evaluateDataNode(node: WorkflowNode): Promise<Record<string, unknown>> {
    const inputs = await collectInputs(node);
    const config = node.config ?? {};
    return evaluatePureNode(node.type, inputs, config, effects, now());
  }

  // ── Parcours du flux d'exécution ─────────────────────────────────────────
  try {
    while (state.stack.length > 0) {
      checkBudget();
      const frame = state.stack.pop() as Frame;

      // Poursuite d'une boucle
      if (frame.kind === 'loop') {
        if (frame.index < frame.items.length) {
          state.iterations++;
          generation++;
          state.loopValues[frame.nodeId] = { item: frame.items[frame.index], index: frame.index };
          // La continuation est empilée d'abord : le corps s'exécutera avant.
          state.stack.push({ ...frame, index: frame.index + 1 });
          const body = execTarget(graph, frame.nodeId, 'body');
          if (body) state.stack.push({ kind: 'node', nodeId: body });
        } else {
          delete state.loopValues[frame.nodeId];
          generation++;
          const done = execTarget(graph, frame.nodeId, 'done');
          if (done) state.stack.push({ kind: 'node', nodeId: done });
        }
        continue;
      }

      const node = nodeById.get(frame.nodeId);
      if (!node) continue;

      const def = getNodeDef(node.type);
      if (!def) {
        throw new Error(`Type de nœud inconnu : ${node.type}.`);
      }

      state.nodeVisits++;
      const stepStart = now();
      const inputs = await collectInputs(node);

      // ── Nœuds de contrôle de flux ──────────────────────────────────────
      if (node.type === 'If') {
        const condition = coerceToBoolean(inputs.condition);
        const target = execTarget(graph, node.id, condition ? 'true' : 'false');
        if (target) state.stack.push({ kind: 'node', nodeId: target });
        steps.push(step(state.stepOrder++, node, inputs, { branche: condition ? 'Vrai' : 'Faux' }, now() - stepStart));
        continue;
      }

      if (node.type === 'Switch') {
        const value = coerceToString(inputs.value);
        // Sans les cas vides, comme `resolveExecOutputs` qui numérote les sorties.
        const cases = Array.isArray(node.config?.cases)
          ? (node.config.cases as unknown[]).filter((c) => typeof c === 'string' && c.length > 0)
          : [];
        const matched = cases.indexOf(value);
        const handle = matched >= 0 ? `case-${matched}` : 'default';
        const target = execTarget(graph, node.id, handle);
        if (target) state.stack.push({ kind: 'node', nodeId: target });
        steps.push(step(state.stepOrder++, node, inputs, { sortie: matched >= 0 ? String(cases[matched]) : 'Sinon' }, now() - stepStart));
        continue;
      }

      if (node.type === 'Cooldown') {
        const seconds = Math.min(MAX_COOLDOWN_SECONDS, Math.max(1, coerceToNumber(node.config?.seconds ?? 3600)));
        const free = effects.claimCooldown
          ? await effects.claimCooldown(node.id, cooldownSubject(node.config?.scope), seconds)
          : true;
        const target = execTarget(graph, node.id, free ? 'next' : 'blocked');
        if (target) state.stack.push({ kind: 'node', nodeId: target });
        steps.push(step(state.stepOrder++, node, inputs, { disponible: free }, now() - stepStart));
        continue;
      }

      if (node.type === 'ForEach') {
        const items = coerceToList(inputs.list);
        if (items.length > budget.maxIterations) {
          throw new BudgetExceededError(
            `La liste parcourue contient ${items.length} éléments, au-delà de la limite de ${budget.maxIterations}.`,
          );
        }
        if (loopDepth(state.stack) >= budget.maxLoopDepth) {
          throw new BudgetExceededError(`Imbrication de boucles supérieure à ${budget.maxLoopDepth}.`);
        }
        state.stack.push({ kind: 'loop', nodeId: node.id, items, index: 0 });
        steps.push(step(state.stepOrder++, node, inputs, { éléments: items.length }, now() - stepStart));
        continue;
      }

      if (node.type === 'Delay') {
        const seconds = Math.min(MAX_DELAY_SECONDS, Math.max(1, coerceToNumber(inputs.seconds ?? node.config?.seconds ?? 60)));
        const next = execTarget(graph, node.id, 'next');
        // La reprise repartira du nœud suivant : le Delay lui-même est consommé.
        if (next) state.stack.push({ kind: 'node', nodeId: next });
        steps.push(step(state.stepOrder++, node, inputs, { secondes: seconds }, now() - stepStart));
        return {
          status: 'SUSPENDED',
          steps,
          state,
          resumeAt: new Date(now() + seconds * 1000),
        };
      }

      // ── Actions ────────────────────────────────────────────────────────
      if (def.category === 'action') {
        let outputs: Record<string, unknown>;
        try {
          outputs = await runActionNode(node, inputs);
        } catch (error) {
          // Consignée ici : sans elle, l'erreur retombait sur l'étape d'avant,
          // et le journal désignait un nœud qui n'avait pas échoué.
          steps.push({
            ...step(state.stepOrder++, node, inputs, {}, now() - stepStart, 'ERROR'),
            error: error instanceof Error ? error.message : String(error),
          });
          throw error;
        }
        if (VARIABLE_ACTIONS[node.type]) forgetVariables();
        for (const [outId, outValue] of Object.entries(outputs)) {
          memo.set(`${generation}:${node.id}:${outId}`, outValue);
        }
        (state.actionOutputs ??= {})[node.id] = outputs;
        steps.push(step(state.stepOrder++, node, inputs, outputs, now() - stepStart));

        const next = execTarget(graph, node.id, 'next');
        if (next) state.stack.push({ kind: 'node', nodeId: next });
        continue;
      }

      // Un nœud de données atteint par le flux d'exécution n'a rien à y faire
      steps.push(step(state.stepOrder++, node, inputs, {}, now() - stepStart, 'SKIPPED'));
    }

    return { status: 'COMPLETED', steps, state };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (steps.length > 0) {
      const last = steps[steps.length - 1];
      if (last.status === 'OK') {
        last.status = 'ERROR';
        last.error = message;
      }
    }
    return { status: 'FAILED', steps, state, error: message };
  }
}

// ============================================================================
// HELPERS
// ============================================================================

function step(
  order: number,
  node: WorkflowNode,
  inputs: Record<string, unknown>,
  outputs: Record<string, unknown>,
  durationMs: number,
  status: StepRecord['status'] = 'OK',
): StepRecord {
  return { order, nodeId: node.id, nodeType: node.type, status, inputs, outputs, durationMs };
}

function execTarget(graph: WorkflowGraph, nodeId: string, handle: string): string | null {
  const edge = graph.edges.find((e) => e.source === nodeId && e.sourceHandle === handle);
  return edge?.target ?? null;
}

function loopDepth(stack: Frame[]): number {
  return stack.filter((frame) => frame.kind === 'loop').length;
}

/**
 * Applique la conversion implicite vers du texte quand le port cible est de
 * type String et que la source ne l'est pas.
 */
function applyCoercion(graph: WorkflowGraph, edge: WorkflowEdge, value: unknown): unknown {
  const target = graph.nodes.find((n) => n.id === edge.target);
  const port = target
    ? resolveNodeInputs(target).find((p) => p.id === edge.targetHandle)
    : undefined;
  if (port?.type === 'String' && typeof value !== 'string') return coerceToString(value);
  return value;
}

/** Heure et jour affichés par une horloge du fuseau, jour nommé en français. */
function wallClock(now: number, timeZone: string): { hour: number; weekday: string; isWeekend: boolean } {
  const parts = new Intl.DateTimeFormat('fr-FR', { timeZone, weekday: 'long', hour: 'numeric', hourCycle: 'h23' })
    .formatToParts(now);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
  const weekday = part('weekday');
  return { hour: Number(part('hour')), weekday, isWeekend: weekday === 'samedi' || weekday === 'dimanche' };
}

/**
 * Évaluation d'un nœud de données ou de logique.
 *
 * Tout ce qui peut être calculé sans Discord l'est ici, ce qui laisse à
 * `WorkflowEffects` une surface minimale et rend l'essentiel testable.
 */
export async function evaluatePureNode(
  type: string,
  inputs: Record<string, unknown>,
  config: Record<string, unknown>,
  effects: WorkflowEffects,
  now: number,
): Promise<Record<string, unknown>> {
  switch (type) {
    // ── Constantes ─────────────────────────────────────────────────────────
    case 'ConstText':
      return { value: String(config.value ?? '') };
    case 'ConstNumber':
      return { value: coerceToNumber(config.value) };
    case 'ConstBoolean':
      return { value: Boolean(config.value) };

    /**
     * Texte composé : chaque `{slot}` du gabarit est remplacé par la valeur
     * branchée sur l'entrée du même nom. Un emplacement sans valeur donne une
     * chaîne vide plutôt que le jeton brut, pour ne jamais publier « {slot0} »
     * dans un salon.
     */
    case 'FormatText': {
      const template = String(config.template ?? '');
      return {
        value: template.replace(/\{([a-zA-Z0-9_]+)\}/g, (whole, slot: string) => (
          slot in inputs ? coerceToString(inputs[slot]) : whole
        )),
      };
    }

    // ── Sélecteurs Discord ─────────────────────────────────────────────────
    case 'SelectRole':
      return { role: await effects.getRole(String(config.roleId ?? '')) };
    case 'SelectChannel':
      return { channel: await effects.getChannel(String(config.channelId ?? '')) };
    case 'RankingInfo': {
      const rankings = (await effects.getRankings?.()) ?? {};
      return {
        topMessagesMonth: rankings.topMessagesMonth ?? '',
        topVoiceMonth: rankings.topVoiceMonth ?? '',
        topThanksMonth: rankings.topThanksMonth ?? '',
        topXp: rankings.topXp ?? '',
      };
    }
    case 'GuildInfo': {
      const guild = await effects.getGuildInfo();
      return { name: guild.name, memberCount: guild.memberCount, ...wallClock(now, guild.timezone ?? 'Europe/Paris') };
    }

    // ── Accesseurs ─────────────────────────────────────────────────────────
    case 'MemberInfo': {
      const member = inputs.member;
      if (!isMember(member)) {
        return { displayName: '', tag: '', id: '', accountAgeDays: 0, joinedDaysAgo: 0, isBot: false, hasAvatar: true, riskScore: 0, roles: [], serverTag: '', hasServerTag: false, isBooster: false, isAdmin: false, roleCount: 0, level: 0 };
      }
      // Les rôles sont résolus en entités pour rester utilisables en aval
      const roles = await Promise.all(member.roleIds.map((id) => effects.getRole(id)));
      return {
        displayName: member.displayName,
        tag: member.tag,
        id: member.id,
        accountAgeDays: daysSince(member.accountCreatedAt, now),
        joinedDaysAgo: daysSince(member.joinedAt, now),
        isBot: member.isBot,
        hasAvatar: member.hasAvatar ?? true,
        riskScore: (await effects.getMemberRisk?.(member.id)) ?? 0,
        roles: roles.filter((role): role is RoleValue => role !== null),
        serverTag: member.serverTag ?? '',
        hasServerTag: member.hasServerTag ?? false,
        isBooster: member.isBooster ?? false,
        isAdmin: member.isAdmin ?? false,
        roleCount: member.roleCount ?? 0,
        level: (await effects.getMemberLevel?.(member.id)) ?? 0,
      };
    }

    case 'MessageInfo': {
      const message = inputs.message;
      if (!message || typeof message !== 'object') {
        return { content: '', author: null, channel: null, length: 0, hasLink: false, hasAttachment: false, hasMention: false };
      }
      const value = message as { content?: string; authorId?: string; channelId?: string; attachmentCount?: number };
      return {
        content: value.content ?? '',
        author: value.authorId ? await effects.getMember(value.authorId) : null,
        channel: value.channelId ? await effects.getChannel(value.channelId) : null,
        length: (value.content ?? '').length,
        hasLink: /https?:\/\/\S|discord\.gg\/\S/i.test(value.content ?? ''),
        hasAttachment: (value.attachmentCount ?? 0) > 0,
        hasMention: /<@[!&]?\d+>|@everyone|@here/.test(value.content ?? ''),
      };
    }

    case 'ChannelInfo': {
      const channel = inputs.channel;
      if (!isChannel(channel)) return { name: '', id: '', categoryName: '' };
      return { name: channel.name, id: channel.id, categoryName: channel.categoryName ?? '' };
    }

    // ── Logique ────────────────────────────────────────────────────────────
    case 'HasRole': {
      const member = inputs.member;
      const role = inputs.role;
      if (!isMember(member) || !isRole(role)) return { result: false };
      return { result: member.roleIds.includes(role.id) };
    }

    case 'HasAnyRole': {
      const member = inputs.member;
      if (!isMember(member)) return { result: false };
      const wanted = coerceToString(inputs.roles).split(',').map((id) => id.trim());
      return { result: wanted.some((id) => member.roleIds.includes(id)) };
    }

    case 'TextStartsWith': {
      const needle = coerceToString(inputs.search).toLowerCase();
      return { result: needle !== '' && coerceToString(inputs.text).toLowerCase().startsWith(needle) };
    }

    case 'ChannelEquals': {
      const a = inputs.a;
      const b = inputs.b;
      if (!isChannel(a) || !isChannel(b)) return { result: false };
      return { result: a.id === b.id };
    }

    case 'TextContains': {
      const haystack = coerceToString(inputs.text);
      const needle = coerceToString(inputs.search);
      if (needle === '') return { result: false };
      return config.caseSensitive
        ? { result: haystack.includes(needle) }
        : { result: haystack.toLowerCase().includes(needle.toLowerCase()) };
    }

    case 'TextEquals': {
      const a = coerceToString(inputs.a);
      const b = coerceToString(inputs.b);
      return config.caseSensitive
        ? { result: a === b }
        : { result: a.toLowerCase() === b.toLowerCase() };
    }

    case 'Compare': {
      const a = coerceToNumber(inputs.a);
      const b = coerceToNumber(inputs.b);
      switch (config.operator) {
        case 'gte': return { result: a >= b };
        case 'lt': return { result: a < b };
        case 'lte': return { result: a <= b };
        case 'eq': return { result: a === b };
        case 'neq': return { result: a !== b };
        default: return { result: a > b };
      }
    }

    case 'Logic': {
      const a = coerceToBoolean(inputs.a);
      const b = coerceToBoolean(inputs.b);
      return { result: config.operator === 'or' ? a || b : a && b };
    }

    case 'Not':
      return { result: !coerceToBoolean(inputs.value) };

    case 'Concat': {
      const separator = typeof config.separator === 'string' ? config.separator : '';
      return { result: `${coerceToString(inputs.a)}${separator}${coerceToString(inputs.b)}` };
    }

    case 'TextLength':
      return { result: coerceToString(inputs.text).length };

    case 'Math': {
      const a = coerceToNumber(inputs.a);
      const b = coerceToNumber(inputs.b);
      switch (config.operator) {
        case 'sub': return { result: a - b };
        case 'mul': return { result: a * b };
        // Une division par zéro renvoie 0 plutôt que l'infini, qui ne serait
        // ni sérialisable en JSON ni exploitable en aval.
        case 'div': return { result: b === 0 ? 0 : a / b };
        default: return { result: a + b };
      }
    }

    case 'ListLength':
      return { result: coerceToList(inputs.list).length };

    default:
      return {};
  }
}
