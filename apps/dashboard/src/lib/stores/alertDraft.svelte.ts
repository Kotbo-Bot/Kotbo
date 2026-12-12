import type { AlertRuleInput } from '../api';

/** Une règle d'alerte à préremplir : le destinataire reste à choisir dans le formulaire. */
export type AlertDraft = Pick<AlertRuleInput, 'name' | 'metric' | 'condition' | 'threshold' | 'window' | 'channelId'>;

/**
 * Passe d'une question posée dans Analytics (Ctrl J) au formulaire des alertes :
 * le formulaire le lit à son ouverture et le vide aussitôt.
 */
class AlertDraftStore {
  draft = $state<AlertDraft | null>(null);
}

export const alertDraft = new AlertDraftStore();
