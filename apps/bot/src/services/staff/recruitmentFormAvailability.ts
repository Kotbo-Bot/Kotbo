/**
 * Ouverture d'un poste de recrutement d'apres ses compteurs. Regle pure :
 * testee sans base ni client Discord.
 */

import { isFormClosure } from '../features/formClosure.js';

export type AutoCloseReason = 'PENDING' | 'ACCEPTED';

/**
 * Un poste ferme a la main (`autoClosedReason` vide) reste ferme : seul ce que
 * le bot a ferme lui-meme peut se rouvrir tout seul. Une fermeture par date ou
 * par nombre de reponses n'est pas du ressort de ces plafonds.
 */
export function decideFormAvailability(state: {
  isActive: boolean;
  autoClosedReason: string | null;
  pending: number;
  accepted: number;
  maxPending: number | null;
  maxAccepted: number | null;
}): { isActive: boolean; autoClosedReason: string | null } {
  if (!state.isActive && (!state.autoClosedReason || isFormClosure(state.autoClosedReason))) {
    return { isActive: false, autoClosedReason: state.autoClosedReason };
  }

  // Le plafond d'acceptes passe avant : il ne se leve pas en tranchant des candidatures.
  if (state.maxAccepted !== null && state.accepted >= state.maxAccepted) return { isActive: false, autoClosedReason: 'ACCEPTED' };
  if (state.maxPending !== null && state.pending >= state.maxPending) return { isActive: false, autoClosedReason: 'PENDING' };
  return { isActive: true, autoClosedReason: null };
}
