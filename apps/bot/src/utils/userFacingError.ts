import type { BotLocale } from './i18n.js';

/**
 * Erreur dont le message est rédigé pour l'utilisateur final. Les erreurs de
 * domaine (« Solde insuffisant », « Ce donjon est fermé ») en dérivent, et
 * `publicErrorMessage` (utils/publicError.ts) les laisse passer telles quelles.
 *
 * Fichier sans dépendance : les modules de politique pure en héritent sans
 * tirer Prisma, le journal ni Sentry.
 */
export class UserFacingError extends Error {
  readonly expose = true;
}

/**
 * Erreur pour l'utilisateur traduite au moment de l'affichage, dans la langue de
 * celui qui la lit. `message` garde le français : c'est lui qu'écrivent les
 * journaux et que reçoivent le dashboard et les outils MCP.
 */
export class LocalizedError extends UserFacingError {
  constructor(readonly translate: (locale: BotLocale) => string) {
    super(translate('fr'));
  }
}
