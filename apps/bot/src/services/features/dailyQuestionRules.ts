/** Règles pures de la question du jour : saisie, correction, prochaine publication. */

export const DAILY_QUESTION_PROMPT_MAX = 1000;
export const DAILY_QUESTION_ANSWER_MAX = 200;
/** Une rangée de boutons Discord, et un libellé de bouton. */
export const DAILY_QUESTION_CHOICES_MAX = 5;
export const DAILY_QUESTION_CHOICE_MAX = 80;

export type QuestionInput = { prompt: string; choices: string[]; answers: string[] };
export type QuestionError = 'prompt' | 'choices' | 'answer';

/** Casse, accents, espaces et ponctuation finale ne comptent pas. */
export function normalizeAnswer(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').replace(/[\s.!?;,]+$/, '').trim();
}

const lines = (values: readonly unknown[]): string[] =>
  [...new Set(values.filter((v): v is string => typeof v === 'string').map((v) => v.trim()).filter(Boolean))];

export function parseQuestion(prompt: unknown, choices: unknown, answers: unknown): QuestionInput | { error: QuestionError } {
  const text = typeof prompt === 'string' ? prompt.trim() : '';
  if (!text || text.length > DAILY_QUESTION_PROMPT_MAX) return { error: 'prompt' };

  const options = lines(Array.isArray(choices) ? choices : []);
  if (options.length === 1 || options.length > DAILY_QUESTION_CHOICES_MAX || options.some((c) => c.length > DAILY_QUESTION_CHOICE_MAX)) {
    return { error: 'choices' };
  }

  let accepted = lines(Array.isArray(answers) ? answers : []);
  if (accepted.some((a) => a.length > DAILY_QUESTION_ANSWER_MAX) || accepted.length > 10) return { error: 'answer' };
  if (options.length > 0 && accepted.length > 0) {
    // La bonne réponse doit être un des choix, sinon personne ne pourrait la donner.
    const wanted = new Set(accepted.map(normalizeAnswer));
    accepted = options.filter((c) => wanted.has(normalizeAnswer(c)));
    if (accepted.length === 0) return { error: 'answer' };
  }
  return { prompt: text, choices: options, answers: accepted };
}

/** Sans bonne réponse définie, participer suffit. */
export function isCorrectAnswer(answer: string, accepted: readonly string[]): boolean {
  if (accepted.length === 0) return true;
  const given = normalizeAnswer(answer);
  return accepted.some((a) => normalizeAnswer(a) === given);
}

/** Créneau suivant sur la grille d'origine, sans rattraper les créneaux manqués. */
// shortcut: intervalle en heures UTC, l'heure locale glisse d'une heure au changement d'heure.
export function nextSlot(previous: Date, intervalHours: number, now: Date): Date {
  const step = intervalHours * 3_600_000;
  const missed = Math.max(0, Math.floor((now.getTime() - previous.getTime()) / step));
  return new Date(previous.getTime() + (missed + 1) * step);
}
