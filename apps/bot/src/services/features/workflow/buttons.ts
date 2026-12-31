import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type MessageActionRowComponentBuilder } from 'discord.js';
import { normalizeButtonKey } from '@kotbo/shared';
import prisma from '../../../utils/db.js';
import type { WorkflowRunResult } from './workflowService.js';

/** Limite Discord : 5 boutons par rangée ; une seule rangée suffit ici. */
export const MAX_BUTTONS = 5;
export const BUTTON_PREFIX = 'wfbtn';

const MAX_LABEL_LENGTH = 80;
const MAX_CUSTOM_ID_LENGTH = 100;
const SENDING_NODES = new Set(['SendMessage', 'SendEmbed']);

export type WorkflowButton = { label: string; key: string; reply: string };

/**
 * Un bouton par ligne, « Libellé | clé | réponse privée ». Sans clé, elle est
 * tirée du libellé. Les lignes sans libellé, sans clé possible ou dont la clé
 * est déjà prise sont ignorées : les boutons ne doivent jamais empêcher l'envoi.
 */
export function parseWorkflowButtons(raw: unknown): WorkflowButton[] {
  if (typeof raw !== 'string') return [];
  const buttons: WorkflowButton[] = [];
  const keys = new Set<string>();
  for (const line of raw.split('\n')) {
    const [rawLabel = '', rawKey = '', ...rest] = line.split('|');
    const label = rawLabel.trim().slice(0, MAX_LABEL_LENGTH);
    if (!label) continue;
    const key = normalizeButtonKey(rawKey.trim() || label);
    if (!key || keys.has(key)) continue;
    // « \n » écrit littéralement dans le champ devient un retour à la ligne.
    const reply = rest.join('|').trim().replace(/\\n/g, '\n').slice(0, 2000);
    keys.add(key);
    buttons.push({ label, key, reply });
    if (buttons.length === MAX_BUTTONS) break;
  }
  return buttons;
}

/** Identifiant Discord du bouton, ou null s'il dépasse la limite de Discord. */
export function buttonCustomId(workflowId: string, nodeId: string, key: string): string | null {
  const id = `${BUTTON_PREFIX}:${workflowId}:${nodeId}:${key}`;
  return id.length <= MAX_CUSTOM_ID_LENGTH ? id : null;
}

/** La clé ne contient jamais « : » ; l'identifiant de nœud, lui, pourrait. */
export function parseButtonCustomId(customId: string): { workflowId: string; nodeId: string; key: string } | null {
  const [prefix, workflowId, ...rest] = customId.split(':');
  const key = rest.pop();
  const nodeId = rest.join(':');
  if (prefix !== BUTTON_PREFIX || !workflowId || !nodeId || !key) return null;
  return { workflowId, nodeId, key };
}

export function buttonRow(workflowId: string, nodeId: string, buttons: WorkflowButton[]) {
  const built = buttons.flatMap((button) => {
    const customId = buttonCustomId(workflowId, nodeId, button.key);
    return customId ? [new ButtonBuilder().setCustomId(customId).setLabel(button.label).setStyle(ButtonStyle.Primary)] : [];
  });
  return built.length > 0 ? new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(built) : null;
}

/**
 * Bouton cliqué, relu dans le graphe à chaque clic : modifier l'automatisation
 * met à jour la réponse des messages déjà publiés. Null si le workflow, le
 * nœud ou le bouton n'existent plus (ou autre serveur).
 */
export async function resolveWorkflowButton(guildId: string, customId: string): Promise<WorkflowButton | null> {
  const parsed = parseButtonCustomId(customId);
  if (!parsed) return null;
  // Le serveur dans le filtre, et non comparé après coup : dans un réseau, il est redirigé vers le principal.
  const workflow = await prisma.workflow.findFirst({ where: { id: parsed.workflowId, guildId }, select: { graph: true } });
  if (!workflow) return null;
  const nodes = (workflow.graph as { nodes?: Array<{ id: string; type: string; config?: Record<string, unknown> }> } | null)?.nodes ?? [];
  const node = nodes.find((n) => n.id === parsed.nodeId && SENDING_NODES.has(n.type));
  if (!node) return null;
  return parseWorkflowButtons(node.config?.buttons).find((button) => button.key === parsed.key) ?? null;
}

export const CLICK_FAILED = 'Ton clic n\'a pas pu être pris en compte. Réessaie plus tard ou préviens le staff.';
export const CLICK_PENDING = 'C\'est noté, le traitement est en cours.';
export const CLICK_BUSY = 'Ton clic précédent est encore en cours de traitement.';

export type ClickResult = WorkflowRunResult[] | 'timeout' | 'busy';

/**
 * Au-delà, un traitement est tenu pour bloqué : le membre peut cliquer de
 * nouveau plutôt que de rester refusé jusqu'au redémarrage du bot.
 */
const CLICK_LOCK_MAX_MS = 120_000;

/** Clics en cours, avec leur jeton : un double-clic ne relance pas les automatisations. */
const inFlight = new Map<string, { token: symbol; until: number }>();

/**
 * Lance les automatisations d'un clic et attend leur issue au plus `waitMs`.
 * Passé ce délai, elles continuent sans qu'on les attende. Le verrou `lock`
 * tient jusqu'à leur fin réelle, pas jusqu'à la réponse au membre, et au plus
 * `maxHoldMs`.
 */
export async function runClickOnce(
  lock: string,
  start: () => Promise<WorkflowRunResult[]>,
  waitMs: number,
  maxHoldMs = CLICK_LOCK_MAX_MS,
): Promise<ClickResult> {
  const held = inFlight.get(lock);
  // L'échéance est celle du détenteur : un appelant plus patient ne rend pas un verrou expiré à nouveau valide.
  if (held && Date.now() < held.until) return 'busy';

  const token = Symbol(lock);
  inFlight.set(lock, { token, until: Date.now() + maxHoldMs });
  // Un traitement expiré qui finit tard ne doit pas libérer le verrou de celui qui l'a remplacé.
  const release = () => {
    if (inFlight.get(lock)?.token === token) inFlight.delete(lock);
  };

  let run: Promise<WorkflowRunResult[]>;
  try {
    run = start().finally(release);
  } catch (error) {
    release();
    throw error;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), waitMs);
  });
  return Promise.race([run, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Message privé à montrer au membre une fois les automatisations passées, ou
 * null s'il n'y a rien à dire. La réponse prévue n'est donnée que si rien n'a
 * échoué : « Tu es inscrit ! » ne doit pas partir quand le rôle n'a pas été donné.
 */
export function clickFeedback(results: ClickResult, reply: string): string | null {
  if (results === 'busy') return CLICK_BUSY;
  if (results === 'timeout') return CLICK_PENDING;
  if (results.includes('failed')) return CLICK_FAILED;
  return reply || null;
}
