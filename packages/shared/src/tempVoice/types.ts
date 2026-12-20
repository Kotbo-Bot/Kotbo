/**
 * Politique de création des salons vocaux temporaires.
 *
 * Le bot construit les surcharges de permissions à partir de cette forme, et
 * le dashboard édite la même forme dans son formulaire de configuration : un
 * seul contrat évite que les deux dérivent l'un de l'autre.
 */

/** Pouvoir accordé au propriétaire sur son salon, au-delà d'y parler. */
export type TempVoiceOwnerPower = 'mute' | 'deafen' | 'move' | 'manageChannel' | 'manageMessages';

/**
 * Sort du chat texte intégré au salon vocal.
 *
 * - `inherit` : la catégorie décide, le module ne pose rien.
 * - `open` : tout le monde peut écrire, même contre la catégorie.
 * - `inVoice` : seuls les membres connectés au salon écrivent.
 * - `locked` : seuls écrivent le propriétaire et les rôles autorisés d'office
 *   (pas les membres autorisés).
 * - `nobody` : personne n'écrit, ni le propriétaire, ni les modérateurs, ni les
 *   membres autorisés ; les administrateurs Discord passent outre.
 */
export type TempVoiceTextChatMode = 'inherit' | 'open' | 'inVoice' | 'locked' | 'nobody';

/**
 * Qui voit le salon dans la liste des salons.
 * - `tous` : visible par tous ;
 * - `acces` : suit l'accès, verrouillé => caché sauf aux autorisés ;
 * - `prive` : seuls le propriétaire, les autorisés et les rôles d'office le voient.
 */
export const TEMP_VOICE_VISIBILITES = ['tous', 'acces', 'prive'] as const;
export type TempVoiceVisibilite = (typeof TEMP_VOICE_VISIBILITES)[number];

export interface TempVoicePolicy {
  /** Places du salon à la création ; 0 laisse le salon sans limite. */
  userLimit: number;
  /** Crée le salon verrouillé : seuls le propriétaire et les rôles autorisés entrent. */
  lockOnCreate: boolean;
  /** Rôles qui reçoivent l'accès sans que le propriétaire ait à les ajouter. */
  autoAllowRoleIds: string[];
  textChat: TempVoiceTextChatMode;
  ownerPowers: TempVoiceOwnerPower[];
  visibilite: TempVoiceVisibilite;
  /** Permet aux membres d'enregistrer et d'appliquer leurs réglages. */
  reglagesPerso: boolean;
}

/**
 * Passation d'un salon dont le propriétaire part.
 *
 * Mêmes noms que les colonnes de `TempVoiceModPermissionsConfig` : le bot, la
 * route du dashboard et la page lisent cette seule définition.
 */
export const TEMP_VOICE_CLAIM_WHO = ['present', 'moderators'] as const;
/** `present` : tout membre en vocal, modérateurs compris ; `moderators` : le staff seul. */
export type TempVoiceClaimWho = (typeof TEMP_VOICE_CLAIM_WHO)[number];

export interface TempVoiceOwnershipSettings {
  /** Le propriétaire qui part reçoit en MP le menu des présents pour choisir son successeur. */
  handoverDmEnabled: boolean;
  /** Durée de validité de ce MP, en secondes : seuls son choix et le staff changent la propriété pendant ce temps. */
  handoverDelaySeconds: number;
  /** Sans choix, un message « Récupérer le salon » est posté dans le chat du salon. */
  claimEmbedEnabled: boolean;
  claimWho: TempVoiceClaimWho;
  /** Le staff peut annuler la réclamation d'un membre (bouton « Annuler la réclamation »). */
  moderatorClaimOverride: boolean;
  /** Un salon vide est supprimé ; sinon il reste, et le premier qui entre peut le récupérer. */
  deleteWhenEmpty: boolean;
}

export const TEMP_VOICE_OWNERSHIP_DEFAULTS: TempVoiceOwnershipSettings = {
  handoverDmEnabled: true,
  handoverDelaySeconds: 30,
  claimEmbedEnabled: true,
  claimWho: 'present',
  moderatorClaimOverride: true,
  deleteWhenEmpty: true,
};

/** Bornes du délai de passation, en secondes, incluses. */
export const TEMP_VOICE_HANDOVER_DELAY_BOUNDS = { min: 10, max: 300 } as const;

/**
 * Où se trouve la mention qui notifie le propriétaire à la création du salon.
 *
 * - `panel` : dans le panneau de gestion lui-même (comportement d'origine).
 * - `message` : dans un message distinct au-dessus du panneau.
 * - `none` : aucune mention, le propriétaire n'est pas notifié.
 *
 * Lu par le bot dans la même ligne que `panelMode`/`panelComponents`
 * (`TempVoiceModPermissionsConfig.ownerMentionPlacement`).
 */
export const TEMP_VOICE_OWNER_MENTION_PLACEMENTS = ['panel', 'message', 'none'] as const;
export type TempVoiceOwnerMentionPlacement = (typeof TEMP_VOICE_OWNER_MENTION_PLACEMENTS)[number];
export const TEMP_VOICE_OWNER_MENTION_DEFAULT: TempVoiceOwnerMentionPlacement = 'panel';

/** Réponse de `GET /channels-management/temp-voice/stats`. */
export interface TempVoiceStats {
  days: number;
  created: number;
  creators: number;
  /** Durée de vie moyenne des salons fermés ; `null` s'il n'y en a aucun. */
  avgMinutes: number | null;
  voiceMinutes: number;
  perDay: Array<{ date: string; count: number }>;
  topCreators: Array<{ id: string; name: string | null; count: number }>;
  categories: Array<{ name: string | null; count: number }>;
}
