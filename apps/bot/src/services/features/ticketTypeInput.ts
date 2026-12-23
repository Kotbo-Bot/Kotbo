/**
 * Nettoyage d'un type de ticket venu de l'extérieur : le dashboard et l'API
 * REST appliquent les mêmes bornes.
 */
import { ticketTypeLook } from './ticketTypeLook.js';

export const roleIdList = (value: unknown): string[] => (Array.isArray(value)
  ? [...new Set(value.filter((id): id is string => typeof id === 'string' && /^\d{17,20}$/.test(id)))].slice(0, 25)
  : []);

export const limitedText = (value: unknown, max: number): string | null =>
  (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);

/**
 * Surcharge numerique d'un type de ticket. Absente ou invalide = `null`,
 * c'est-a-dire « suivre le serveur » - la meme convention que
 * `inheritedFlag` pour les booleens.
 */
export const inheritedNumber = (value: unknown, max: number): number | null => {
  const parsed = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(parsed)) return null;
  return Math.min(max, Math.max(1, Math.floor(parsed)));
};

/** Reglage tri-etat d'un type de ticket : `null` = suivre le serveur. */
export const inheritedFlag = (value: unknown): boolean | null => {
  if (value === true) return true;
  if (value === false) return false;
  return null;
};

/** `{ fieldId, equals }` valide, ou `null` : la question est alors posée à tous. */
const cleanShowIf = (value: unknown, answerableIds: Set<string>): { fieldId: string; equals: string[] } | null => {
  if (!value || typeof value !== 'object') return null;
  const { fieldId, equals } = value as Record<string, unknown>;
  if (typeof fieldId !== 'string' || !answerableIds.has(fieldId) || !Array.isArray(equals)) return null;
  const values = equals.map((v) => String(v ?? '').trim().slice(0, 100)).filter((v) => v.length > 0).slice(0, 25);
  return values.length > 0 ? { fieldId, equals: values } : null;
};

/**
 * Une question conditionnelle n'est posée que si la réponse donnée plus haut
 * figure parmi celles attendues. Une question sautée n'a pas de réponse : celles
 * qui en dépendent sont sautées à leur tour.
 */
export const fieldVisible = (field: { showIf?: unknown }, answers: Record<string, string>): boolean => {
  const condition = field.showIf as { fieldId?: unknown; equals?: unknown } | null | undefined;
  if (!condition || typeof condition.fieldId !== 'string' || !Array.isArray(condition.equals) || condition.equals.length === 0) return true;
  const answer = answers[condition.fieldId];
  return answer !== undefined && condition.equals.includes(answer);
};

/**
 * Questions personnalisees d'un type de ticket. Le dashboard envoie de la
 * saisie libre : on borne ici tout ce que Discord refuse a l'ouverture
 * (intitule vide, identifiant absent ou en double, style inconnu), sans
 * quoi un seul champ bancal fait echouer le formulaire entier cote bot.
 */
export const customFormFields = (value: unknown): Array<Record<string, unknown>> | null => {
  if (!Array.isArray(value)) return null;
  const usedIds = new Set<string>();
  // Seules les réponses à un menu ou à des boutons placés plus haut peuvent conditionner une question.
  const answerableIds = new Set<string>();
  return value
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    .map((item, index: number) => {
      const style = item.style === 'PARAGRAPH' || item.style === 'SELECT' || item.style === 'RADIO' || item.style === 'FILE'
        ? item.style
        : 'SHORT';
      // Les choix arrivent en tableau, ou en texte a virgules si le
      // dashboard n'a pas eu le temps de les decouper.
      const rawChoices = Array.isArray(item.choices)
        ? item.choices
        : typeof item.choicesString === 'string'
          ? item.choicesString.split(',')
          : [];
      const requestedId = typeof item.id === 'string' ? item.id.trim() : '';
      let id = requestedId || `field_${index + 1}`;
      while (usedIds.has(id)) id = `${id}_${index + 1}`;
      usedIds.add(id);
      const showIf = cleanShowIf(item.showIf, answerableIds);
      if (style === 'SELECT' || style === 'RADIO') answerableIds.add(id);
      return {
        id,
        showIf,
        label: typeof item.label === 'string' ? item.label.trim().slice(0, 45) : '',
        placeholder: typeof item.placeholder === 'string' ? item.placeholder.trim().slice(0, 100) : '',
        style,
        required: item.required !== false,
        // 25 options pour un menu deroulant, 5 boutons pour un radio.
        choices: rawChoices
          .map((choice: unknown) => String(choice ?? '').trim().slice(0, 100))
          .filter((choice: string) => choice.length > 0)
          .slice(0, style === 'RADIO' ? 5 : 25),
      };
    })
    .filter((field) => field.label.length > 0)
    .slice(0, 5);
};

export function sanitizeTicketType(item: Record<string, unknown>, index: number) {
  return {
    id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `ticket-type-${index + 1}`,
    label: typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 80) : `Ticket ${index + 1}`,
    description: typeof item.description === 'string' ? item.description.trim().slice(0, 200) : null,
    emoji: typeof item.emoji === 'string' ? item.emoji.trim().slice(0, 64) : null,
    categoryId: typeof item.categoryId === 'string' && item.categoryId.trim() ? item.categoryId.trim() : null,
    staffRoleId: typeof item.staffRoleId === 'string' && item.staffRoleId.trim() ? item.staffRoleId.trim() : null,
    staffRoleIds: roleIdList(item.staffRoleIds),
    supervisorRoleIds: roleIdList(item.supervisorRoleIds),
    pingRoleIds: roleIdList(item.pingRoleIds),
    openerRoleIds: roleIdList(item.openerRoleIds),
    welcomeTitle: limitedText(item.welcomeTitle, 256),
    welcomeDesc: limitedText(item.welcomeDesc, 4000),
    ...ticketTypeLook(item),
    panelChannelId: limitedText(item.panelChannelId, 20),
    panelTitle: limitedText(item.panelTitle, 256),
    panelDesc: limitedText(item.panelDesc, 4000),
    buttonStyle: item.buttonStyle === 'SECONDARY' || item.buttonStyle === 'SUCCESS' || item.buttonStyle === 'DANGER'
      ? item.buttonStyle
      : 'PRIMARY',
    mode: item.mode === 'CHANNEL' || item.mode === 'DM' || item.mode === 'THREAD' ? item.mode : null,
    anonymous: item.anonymous === true,
    staffServerRelay: item.staffServerRelay === true,
    staffServerChannel: item.staffServerChannel === true,
    staffServerCategoryId: typeof item.staffServerCategoryId === 'string' && item.staffServerCategoryId.trim() ? item.staffServerCategoryId.trim() : null,
    formEnabled: item.formEnabled !== false,
    webEnabled: item.webEnabled !== false,
    lockUntilClaim: inheritedFlag(item.lockUntilClaim),
    requireApproval: inheritedFlag(item.requireApproval),
    fields: Array.isArray(item.fields) ? item.fields : null,
    formCustomFields: customFormFields(item.formCustomFields),
    // Surcharges de quota : `null` = herite du serveur.
    quotaOpenMax: inheritedNumber(item.quotaOpenMax, 50),
    quotaCooldownMinutes: inheritedNumber(item.quotaCooldownMinutes, 10080),
    quotaPeriodMax: inheritedNumber(item.quotaPeriodMax, 500),
    quotaReopenMax: inheritedNumber(item.quotaReopenMax, 50),
  };
}
