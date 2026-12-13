/**
 * Fermeture d'un formulaire à une date ou à un nombre de réponses. Ne dépend ni
 * de la base ni du client Discord : testé sans eux.
 */
import * as m from '../../lib/paraglide/messages.js';
import type { BotLocale } from '../../utils/i18n.js';

export type FormClosure = 'DATE' | 'FULL';

const FORM_CLOSURES: readonly string[] = ['DATE', 'FULL'] satisfies FormClosure[];

interface FormLimits {
  closesAt: Date | null;
  maxSubmissions: number | null;
}

/** Ce qui ferme le formulaire à cet instant, ou `null` s'il accepte encore une réponse. */
export function formClosure(limits: FormLimits, submissions: number, now: Date): FormClosure | null {
  if (limits.closesAt && limits.closesAt <= now) return 'DATE';
  if (limits.maxSubmissions !== null && submissions >= limits.maxSubmissions) return 'FULL';
  return null;
}

export function formClosureMessage(closure: FormClosure, locale: BotLocale): string {
  return closure === 'DATE' ? m.y6_formclosure_date({}, { locale }) : m.y6_formclosure_full({}, { locale });
}

/** Vrai quand la fermeture vient de la date ou du nombre de réponses, pas du staff ni du recrutement. */
export function isFormClosure(reason: string | null): reason is FormClosure {
  return reason !== null && FORM_CLOSURES.includes(reason);
}

/**
 * Ouverture du formulaire d'après ses limites. Ce que le staff ou les plafonds
 * de recrutement ont fermé reste fermé : seule une fermeture posée ici se lève
 * ici, quand la date est repoussée ou le nombre relevé.
 */
export function decideFormClosure(
  state: FormLimits & { isActive: boolean; autoClosedReason: string | null },
  submissions: number,
  now: Date,
): { isActive: boolean; autoClosedReason: string | null } {
  if (!state.isActive && !isFormClosure(state.autoClosedReason)) {
    return { isActive: false, autoClosedReason: state.autoClosedReason };
  }
  const closure = formClosure(state, submissions, now);
  return { isActive: closure === null, autoClosedReason: closure };
}

/** Date reçue du dashboard : `undefined` = inchangée, vide = aucune. */
export function parseClosesAt(value: unknown): Date | null | undefined | 'invalid' {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const date = typeof value === 'string' ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : 'invalid';
}
