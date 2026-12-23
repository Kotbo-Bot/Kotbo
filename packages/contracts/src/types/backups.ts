/**
 * Aperçu d'une restauration : ce que la sauvegarde changerait sur le serveur,
 * calculé par l'API sans rien appliquer et affiché avant la confirmation.
 *
 * Les libellés vivent côté dashboard (traduits) : l'API n'envoie que des clés de
 * réglage, des clés de module et des noms Discord.
 */

/** Réglages d'un rôle ou d'un salon qu'une restauration peut modifier. */
export type RestoreChangeKey =
  | 'name' | 'color' | 'hoist' | 'position' | 'permissions' | 'mentionable' | 'icon' | 'unicodeEmoji'
  | 'topic' | 'nsfw' | 'rateLimitPerUser' | 'bitrate' | 'userLimit' | 'parent';

export type RestoreItemUpdate = {
  /** Nom actuel sur le serveur. */
  name: string;
  /** Nom remis par la sauvegarde, s'il diffère. */
  restoredName?: string;
  changes: RestoreChangeKey[];
};

export type RestoreItemsPreview = {
  created: string[];
  updated: RestoreItemUpdate[];
};

export type RestoreModulePreview = {
  /** Clé du module (`mod_<clé>_name` côté dashboard). */
  module: string;
  /** Réglages qui changeraient de valeur. */
  settings: number;
  /** Éléments (formulaires, paliers, réponses…) recréés. */
  created: number;
  /** Éléments existants modifiés. */
  updated: number;
};

export type RestorePreview = {
  roles: RestoreItemsPreview;
  channels: RestoreItemsPreview;
  /** Emojis et stickers absents du serveur, donc recréés. Les autres ne bougent pas. */
  emojis: string[];
  stickers: string[];
  /** Membres sauvegardés, dont les rôles et le pseudo seraient remis s'ils sont encore là. */
  members: number;
  /** Messages que le bot renverrait dans les salons. */
  messages: number;
  modules: RestoreModulePreview[];
};
