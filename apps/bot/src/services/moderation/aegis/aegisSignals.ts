/**
 * Décisions et signaux du module, sans effet de bord : ce qu'il faut faire
 * d'une note de toxicité, et les trois détecteurs dérivés (escalade d'un
 * salon, harcèlement d'un membre, détresse). Les effets (suppression,
 * alertes, mode lent) vivent dans aegisActions.ts.
 *
 * Tout tient en mémoire : un seul process bot, et ces fenêtres se comptent en
 * minutes. Un redémarrage remet les compteurs à zéro, ce qui est sans gravité.
 */
import type { AegisEmotion } from './aegisClient.js';

export type ToxicDecision = 'auto' | 'review' | 'none';

/**
 * Au-dessus du seuil automatique le bot agit seul, sauf :
 * - si la note arrive en retard : supprimer un message vieux de plusieurs
 *   minutes déroute le salon ;
 * - si l'auteur est exempté (administrateur, rôle ou salon exempté) : il est
 *   noté comme tout le monde, mais c'est le staff qui tranche.
 */
export function decideToxicity(
  toxicity: number,
  thresholds: { reviewThreshold: number; autoThreshold: number },
  late: boolean,
  exempt = false,
): ToxicDecision {
  const points = toxicity * 100;
  if (points >= thresholds.autoThreshold) return late || exempt ? 'review' : 'auto';
  if (points >= thresholds.reviewThreshold) return 'review';
  return 'none';
}

/** Colère nette : compte pour l'escalade même sans insulte. */
const ANGER_POINTS = 80;

export function isHeated(toxicity: number | undefined, emotion: { label: AegisEmotion; score: number } | undefined, reviewThreshold: number): boolean {
  if (toxicity !== undefined && toxicity * 100 >= reviewThreshold) return true;
  return emotion?.label === 'anger' && emotion.score * 100 >= ANGER_POINTS;
}

/**
 * Détresse : tristesse ou peur très marquée, dans un message qui n'est pas
 * lui-même toxique (une insulte sort souvent en « sad » chez AegisAI).
 */
export function isDistress(
  emotion: { label: AegisEmotion; score: number } | undefined,
  toxicity: number | undefined,
  thresholds: { distressThreshold: number; reviewThreshold: number },
): boolean {
  if (!emotion || (emotion.label !== 'sad' && emotion.label !== 'fear')) return false;
  if (emotion.score * 100 < thresholds.distressThreshold) return false;
  return toxicity === undefined || toxicity * 100 < thresholds.reviewThreshold;
}

const MAX_KEYS = 20_000;

function prune(map: Map<string, unknown>): void {
  if (map.size <= MAX_KEYS) return;
  // Les plus anciennes clés d'abord (ordre d'insertion).
  for (const key of map.keys()) {
    map.delete(key);
    if (map.size <= MAX_KEYS * 0.9) return;
  }
}

/**
 * Escalade : `threshold` messages échauffés d'au moins deux membres dans le
 * même salon sur `windowMs`. Après un déclenchement, le salon est tenu pour
 * calmé par le mode lent jusqu'à `cooldownUntil`.
 */
export class ConflictTracker {
  private events = new Map<string, Array<{ at: number; authorId: string }>>();
  private cooldownUntil = new Map<string, number>();

  record(
    key: string,
    authorId: string,
    at: number,
    opts: { windowMs: number; threshold: number; cooldownMs: number },
  ): { triggered: false } | { triggered: true; authors: string[]; count: number } {
    if ((this.cooldownUntil.get(key) ?? 0) > at) return { triggered: false };
    const recent = (this.events.get(key) ?? []).filter((e) => at - e.at <= opts.windowMs);
    recent.push({ at, authorId });
    this.events.set(key, recent);
    prune(this.events);

    const authors = [...new Set(recent.map((e) => e.authorId))];
    if (recent.length < opts.threshold || authors.length < 2) return { triggered: false };

    this.events.delete(key);
    this.cooldownUntil.set(key, at + opts.cooldownMs);
    prune(this.cooldownUntil);
    return { triggered: true, authors, count: recent.length };
  }
}

/**
 * Harcèlement : `threshold` messages toxiques d'un même auteur vers une même
 * cible sur `windowMs`. Le compteur repart de zéro après une alerte, pour ne
 * pas en émettre une à chaque message suivant.
 */
export class HarassmentTracker {
  private events = new Map<string, number[]>();

  record(key: string, at: number, opts: { windowMs: number; threshold: number }): { triggered: boolean; count: number } {
    const recent = (this.events.get(key) ?? []).filter((t) => at - t <= opts.windowMs);
    recent.push(at);
    if (recent.length >= opts.threshold) {
      this.events.delete(key);
      return { triggered: true, count: recent.length };
    }
    this.events.set(key, recent);
    prune(this.events);
    return { triggered: false, count: recent.length };
  }
}

/**
 * Harcèlement sur la durée : messages toxiques visant un même membre, tous
 * auteurs confondus. Les auteurs sont rendus du plus insistant au moins.
 */
export function tallyTargeting(authorIds: string[], threshold: number): { triggered: boolean; authors: { id: string; count: number }[] } {
  const counts = new Map<string, number>();
  for (const id of authorIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  const authors = [...counts].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count);
  return { triggered: authorIds.length >= threshold, authors };
}

/** Une alerte par membre et par période, pour ne pas assaillir le staff. */
export class CooldownGate {
  private last = new Map<string, number>();

  tryPass(key: string, at: number, cooldownMs: number): boolean {
    const previous = this.last.get(key);
    if (previous !== undefined && at - previous < cooldownMs) return false;
    this.last.set(key, at);
    prune(this.last);
    return true;
  }
}

// ── Blocs de conversation (sujets) ──────────────────────────────────────────
// kotopic lit un échange, pas un message : « A: … / B: … », 10 messages au plus
// à l'entraînement, et seuls ses 128 premiers tokens (~450 caractères).

export const TOPIC_BLOCK = { maxMessages: 8, maxChars: 450, idleMs: 5 * 60_000 };

/** `at` : date du message ; `seen` : son arrivée ici, qui mesure le silence. */
export type TopicMessage = { authorId: string; text: string; toxic: boolean; at: number; seen?: number };
export type TopicBlock = { key: string; messages: TopicMessage[] };

/** Le texte envoyé à `/topic` : les auteurs deviennent A, B, C dans l'ordre d'arrivée. */
export function formatTopicBlock(messages: TopicMessage[]): string {
  const speakers = new Map<string, string>();
  return messages
    .map((m) => {
      if (!speakers.has(m.authorId)) speakers.set(m.authorId, String.fromCharCode(65 + speakers.size));
      return `${speakers.get(m.authorId)}: ${m.text.replace(/\s+/g, ' ').trim()}`;
    })
    .join('\n');
}

// shortcut: blocs en mémoire, perdus au redémarrage (8 messages par salon au plus).
export class TopicWindows {
  private blocks = new Map<string, TopicMessage[]>();

  /** Ajoute un message et rend les blocs qui se ferment. */
  push(key: string, message: TopicMessage): TopicBlock[] {
    const closed: TopicBlock[] = [];
    const clipped = { ...message, seen: message.seen ?? message.at, text: message.text.slice(0, TOPIC_BLOCK.maxChars) };
    let current = this.blocks.get(key) ?? [];
    const chars = current.reduce((sum, m) => sum + m.text.length, 0);
    const last = current[current.length - 1];
    if (last && (Math.abs(clipped.at - last.at) > TOPIC_BLOCK.idleMs || chars + clipped.text.length > TOPIC_BLOCK.maxChars)) {
      closed.push({ key, messages: current });
      current = [];
    }
    current.push(clipped);
    if (current.length >= TOPIC_BLOCK.maxMessages) {
      closed.push({ key, messages: current });
      this.blocks.delete(key);
    } else {
      this.blocks.set(key, current);
    }
    return closed;
  }

  /** Ferme les blocs des salons devenus silencieux. */
  sweep(now: number): TopicBlock[] {
    const closed: TopicBlock[] = [];
    for (const [key, messages] of this.blocks) {
      if (now - messages[messages.length - 1]!.seen! <= TOPIC_BLOCK.idleMs) continue;
      closed.push({ key, messages });
      this.blocks.delete(key);
    }
    return closed;
  }
}
