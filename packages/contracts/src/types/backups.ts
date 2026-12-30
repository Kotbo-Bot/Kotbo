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

/** Annulation ciblée : changements récents lus dans le journal d'audit Discord. */
export type RecentChangeKind =
  | 'channelCreate' | 'channelUpdate' | 'channelDelete'
  | 'overwriteCreate' | 'overwriteUpdate' | 'overwriteDelete'
  | 'roleCreate' | 'roleUpdate' | 'roleDelete'
  | 'memberRoles' | 'ban' | 'webhookCreate' | 'emojiCreate';

export type RecentChange = {
  /** Identifiant de l'entrée d'audit : la seule chose que le client renvoie. */
  id: string;
  kind: RecentChangeKind;
  at: string;
  authorId: string | null;
  targetName: string;
  /** Rôles ajoutés (« +Nom ») ou retirés (« -Nom »). */
  detail: string[];
};

export type RevertVerb =
  | 'unban' | 'delete_channel' | 'delete_role' | 'delete_webhook' | 'delete_emoji'
  | 'create_role' | 'create_channel' | 'update_role' | 'update_channel' | 'move_channel'
  | 'permissions' | 'add_role' | 'remove_role';

/** Ce qui reviendra incomplet (ou mérite d'être relu) après l'annulation. */
export type RevertGap = 'messages' | 'permissions' | 'parent' | 'position' | 'icon' | 'members' | 'channelPermissions' | 'duplicate';

/** Pourquoi Kotbo refuse une action au demandeur. */
export type RevertBlock = 'hierarchy' | 'permissions' | 'adminLock';

export type RevertPreviewLine = {
  verb: RevertVerb;
  name: string;
  /** Nombre de membres concernés par une ligne de rôle. */
  count: number;
  changes: RestoreChangeKey[];
  gaps: RevertGap[];
  blocked: RevertBlock | null;
};

export type RevertPreview = {
  lines: RevertPreviewLine[];
  /** Date de la sauvegarde qui a complété le journal d'audit, s'il a fallu. */
  backupDate: string | null;
  /** Entrées demandées mais introuvables ou hors de la fenêtre. */
  missing: number;
};

export type RevertJob = {
  running: boolean;
  total: number;
  done: number;
  failures: { verb: RevertVerb; name: string; message: string }[];
};

export type RecentChanges = {
  changes: RecentChange[];
  authors: { id: string; name: string }[];
  windowDays: number;
  /** Le journal était trop long pour être lu en entier sur la fenêtre. */
  truncated: boolean;
  canExecute: boolean;
  isOwner: boolean;
  adminsAllowed: boolean;
  job: RevertJob | null;
};
