/**
 * Code de partage d'une automatisation.
 *
 * Le code transporte le graphe tel quel, moins tout ce qui désigne quelque
 * chose du serveur d'origine : salons, rôles et messages n'existent pas chez
 * celui qui importe. Ils sont retirés comme s'ils n'avaient jamais été
 * choisis, ce qui ramène l'automatisation à la forme d'un modèle : l'éditeur
 * signale les champs vides et refuse l'enregistrement tant qu'ils le restent.
 *
 * Le préfixe porte la version du format, pour pouvoir le faire évoluer sans
 * rendre muets les codes déjà en circulation.
 */

import {
  TRIGGER_CHANNEL_FILTER_KEY,
  TRIGGER_MESSAGE_FILTER_KEY,
  TRIGGER_ROLE_FILTER_KEY,
  isTriggerNode,
} from './catalog.js';
import { DEFAULT_BUDGET, type WorkflowEdge, type WorkflowGraph, type WorkflowNode } from './types.js';

export const WORKFLOW_SHARE_PREFIX = 'KWF1.';

/** Un code collé plus long ne peut pas tenir dans le budget du moteur. */
const MAX_CODE_LENGTH = 200_000;
const MAX_NAME_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 500;

export interface SharedWorkflow {
  name: string;
  description: string | null;
  graph: WorkflowGraph;
}

/** `version` : code produit par une version de Kotbo que celle-ci ne sait pas lire. */
export type WorkflowShareError = 'format' | 'version';

export type WorkflowShareResult =
  | { ok: true; workflow: SharedWorkflow }
  | { ok: false; error: WorkflowShareError };

const REFERENCE_NODES = new Set(['SelectRole', 'SelectChannel']);
const TRIGGER_REFERENCE_KEYS = [TRIGGER_CHANNEL_FILTER_KEY, TRIGGER_ROLE_FILTER_KEY, TRIGGER_MESSAGE_FILTER_KEY];

/**
 * Retire du graphe ce qui pointe vers le serveur d'origine.
 *
 * Les nœuds de salon et de rôle partent avec leurs fils, exactement comme la
 * compilation d'une recette dont le champ est vide : l'entrée redevient « à
 * renseigner ». Leur identifiant de nœud contient l'ID Discord, il ne peut
 * donc pas être simplement vidé.
 */
export function stripGuildReferences(graph: WorkflowGraph): WorkflowGraph {
  const removed = new Set(graph.nodes.filter((node) => REFERENCE_NODES.has(node.type)).map((node) => node.id));

  return {
    nodes: graph.nodes
      .filter((node) => !removed.has(node.id))
      .map((node) => (isTriggerNode(node.type) && node.config ? { ...node, config: withoutKeys(node.config, TRIGGER_REFERENCE_KEYS) } : node)),
    edges: graph.edges.filter((edge) => !removed.has(edge.source) && !removed.has(edge.target)),
  };
}

export const WORKFLOW_MODERATION_NODES = ['BanMember', 'KickMember', 'TimeoutMember', 'DeleteMessage'] as const;
export type WorkflowModerationNode = (typeof WORKFLOW_MODERATION_NODES)[number];

/**
 * Actions de modération présentes dans le graphe, sans doublon. Un code reçu
 * d'un inconnu peut cacher une sanction : l'import la signale avant que le
 * déclencheur soit activé.
 */
export function moderationActions(graph: WorkflowGraph): WorkflowModerationNode[] {
  const found = new Set<WorkflowModerationNode>();
  for (const node of graph.nodes) {
    if ((WORKFLOW_MODERATION_NODES as readonly string[]).includes(node.type)) found.add(node.type as WorkflowModerationNode);
  }
  return [...found];
}

export function encodeWorkflowShare(workflow: SharedWorkflow): string {
  const payload: SharedWorkflow = {
    name: workflow.name,
    description: workflow.description,
    graph: stripGuildReferences(workflow.graph),
  };
  return WORKFLOW_SHARE_PREFIX + toBase64Url(JSON.stringify(payload));
}

export function decodeWorkflowShare(input: string): WorkflowShareResult {
  const code = input.trim();
  if (!code.startsWith(WORKFLOW_SHARE_PREFIX)) {
    return { ok: false, error: /^KWF\d+\./.test(code) ? 'version' : 'format' };
  }
  if (code.length > MAX_CODE_LENGTH) return { ok: false, error: 'format' };

  const json = fromBase64Url(code.slice(WORKFLOW_SHARE_PREFIX.length));
  if (json === null) return { ok: false, error: 'format' };

  let payload: unknown;
  try {
    payload = JSON.parse(json);
  } catch {
    return { ok: false, error: 'format' };
  }

  const workflow = readPayload(payload);
  if (!workflow) return { ok: false, error: 'format' };

  // L'import nettoie lui-même : un code peut avoir été écrit à la main.
  return { ok: true, workflow: { ...workflow, graph: stripGuildReferences(workflow.graph) } };
}

// ============================================================================
// LECTURE
// ============================================================================

function readPayload(value: unknown): SharedWorkflow | null {
  if (!isRecord(value) || typeof value.name !== 'string' || !isRecord(value.graph)) return null;

  const { nodes, edges } = value.graph;
  if (!Array.isArray(nodes) || !Array.isArray(edges) || nodes.length > DEFAULT_BUDGET.maxNodes) return null;

  const graph: WorkflowGraph = { nodes: [], edges: [] };
  for (const raw of nodes) {
    const node = readNode(raw);
    if (!node) return null;
    graph.nodes.push(node);
  }
  for (const raw of edges) {
    const edge = readEdge(raw);
    if (!edge) return null;
    graph.edges.push(edge);
  }

  return {
    name: value.name.slice(0, MAX_NAME_LENGTH),
    description: typeof value.description === 'string' ? value.description.slice(0, MAX_DESCRIPTION_LENGTH) : null,
    graph,
  };
}

function readNode(value: unknown): WorkflowNode | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.type !== 'string') return null;
  if (value.config !== undefined && !isRecord(value.config)) return null;

  const position = isRecord(value.position) ? value.position : {};
  return {
    id: value.id,
    type: value.type,
    position: { x: finiteOrZero(position.x), y: finiteOrZero(position.y) },
    ...(isRecord(value.config) ? { config: value.config } : {}),
  };
}

function readEdge(value: unknown): WorkflowEdge | null {
  if (!isRecord(value)) return null;
  const { id, source, sourceHandle, target, targetHandle } = value;
  if ([id, source, sourceHandle, target, targetHandle].some((field) => typeof field !== 'string')) return null;
  return { id, source, sourceHandle, target, targetHandle } as WorkflowEdge;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function withoutKeys(config: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(config).filter(([key]) => !keys.includes(key)));
}

// ============================================================================
// ENCODAGE
// ============================================================================

/** Base64 sans `+`, `/` ni `=` : le code se colle tel quel dans Discord ou une URL. */
function toBase64Url(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
  } catch {
    return null;
  }
}
