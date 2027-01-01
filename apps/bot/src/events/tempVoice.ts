/**
 * Salons vocaux temporaires : création, panneau de gestion, nettoyage.
 *
 * Les règles de création viennent de `tempVoiceService` ; cet écouteur les
 * traduit en appels Discord. Deux invariants le portent :
 *
 * 1. Un salon n'est jamais plus ouvert que sa catégorie. Seule exception
 *    assumée, le mode de chat « ouvert », qui ne touche qu'à l'écriture et que
 *    `grantableBits` rattrape si la catégorie la refuse à @everyone.
 * 2. Ce que le bot annonce doit s'être produit : le résultat de chaque appel
 *    est vérifié avant la réponse.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  AuditLogEvent,
  Client,
  Events,
  VoiceState,
  ChannelType,
  EmbedBuilder,
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  Interaction,
  ModalBuilder,
  LabelBuilder,
  TextInputBuilder,
  TextInputStyle,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  MessageFlags,
  MessageFlagsBitField,
  OverwriteType,
  RoleSelectMenuBuilder,
  UserSelectMenuBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  GuildMember,
  SnowflakeUtil,
  type CategoryChannel,
  type Guild as DiscordGuild,
  type Message,
  type MessageActionRowComponentBuilder,
  type RepliableInteraction,
  type VoiceChannel,
} from 'discord.js';
import prisma from '../utils/db.js';
import { logger } from '../utils/logger.js';
import { kotboEventBus } from '@kotbo/core';
import { sendLogEmbed } from '../utils/logDispatch.js';
import { E } from '../utils/emojis.js';
import { RENAME_TIMEOUT_MS, settleWithin } from '../utils/discord.js';
import { fetchOrGone } from '../utils/fetchOrGone.js';
import { withLock } from '../utils/keyedLock.js';
import { cache, getCachedGuild } from '../utils/cache.js';
import { annoncerIntentionVocale } from '../services/moderation/voiceIntentRegistry.js';
import { mutesALever, noterMutes, oublierMutes } from '../services/features/tempVoiceMutes.js';
import { containsBannedWord, loadBannedWords } from '../services/moderation/bannedWordsService.js';
import { recordChannel } from '../services/analytics/channelRegistryService.js';
import {
  buildCreationOverwrites,
  CHANNEL_PATCHES,
  categoryOverwriteFor,
  requiredBotPermissions,
  restoreFromCategory,
  resolveReservationRoleId,
  categoryTrustPatch,
  MAX_USER_LIMIT,
  defaultTempVoicePolicy,
  TRUST_BIT_COUNT,
  ownerChatPatch,
  ownerPermissionPatch,
  ownerPowersFromBits,
  ownerRevokedPermissions,
  renderChannelName,
  resolveTempVoiceGenerators,
  toOverwriteDrafts,
  // ─── Refonte du panneau : tout le calcul vit dans le service ───
  MODES_ECRITURE,
  MODE_ECRITURE_PAR_DEFAUT,
  libelleModeEcriture,
  EMOJI_MODE_EVERYONE,
  normaliserModeEcriture,
  surchargesModeEcriture,
  quotaRenommage,
  enregistrerRenommage,
  libelleRenommer,
  RENOMMAGES_PAR_FENETRE,
  RegistreDemandesAcces,
  boutonDemanderAccesVisible,
  CONFIG_DEMANDES_PAR_DEFAUT,
  normaliserConfigDemandes,
  peutRepondreDemande,
  ordreNotification,
  RegistreOriginesSurcharge,
  membresAReduireAuSilence,
  REGLAGES_MODERATEUR,
  sujetReglage,
  type ReglageModerateur,
  normaliserHistoriqueRenommage,
  membresSansLeRole,
  planDebordement,
  normaliserConfigReservation,
  type ConfigReservation,
  type PlanDebordement,
  decisionEntreeVocal,
  decisionSortieVocal,
  decisionRetraitAutorisation,
  transitionModeEcriture,
  estModeEcriture,
  estChoixModeEcriture,
  MODE_HERITE,
  modeEcritureDepuisTextChat,
  nettoyagePresenceAuDemarrage,
  normaliserExceptionsEcriture,
  PATCH_PRESENCE_RETIREE,
  peutAgir,
  peutAgirSurCible,
  libelleActionMembre,
  normaliserReglagesAdmin,
  reglagesVerrouilles,
  raisonAdminsSeulement,
  // ─── Les cinq réglages de présentation, par serveur ───
  PRESENTATION_PAR_DEFAUT,
  normaliserReglagesPresentation,
  // ─── ... et leur héritage par générateur, derrière son interrupteur ───
  presentationParGenerateurActive,
  presentationPourGenerateur,
  dispositionNative,
  nomFichierEtat,
  planReservation,
  normaliserReglagesPropriete,
  lirePlacementMention,
  DEFAULT_NAME_TEMPLATE,
  type PlacementMention,
  type ReglagesPresentation,
  type PlanReservation,
  type ModeEcriture,
  type CanalNotification,
  type CibleMembre,
  type ConfigDemandesAcces,
  type SurchargeMembreLue,
  type ReglagesAdmin,
  type RoleAgissant,
  type ActionPanneau,
  type VerdictAction,
  type TempVoiceGenerator,
  type TempVoiceGuildConfig,
  type TempVoicePolicy,
} from '../services/features/tempVoiceService.js';
import { rendreEtatPng, type ValeurEtat } from '../services/features/tempVoicePanelImage.js';
import { estSansConversionV2, messageEstV2, sansConversionV2 } from '../utils/patchV2.js';
import { appliquerVisibilite, normaliserVisibilite, type Visibilite } from './tempVoiceVisibilite.js';
import {
  capturerReglages, embedRecapReglages, enregistrerReglagesPerso, lireReglagesPerso, oublierReglagesPerso,
  type ReglagesPerso,
} from './tempVoiceReglagesPerso.js';
import * as m from '../lib/paraglide/messages.js';
import { FALLBACK_LOCALE, resolveGuildLocale, type BotLocale } from '../utils/i18n.js';
import { TEMP_VOICE_OWNERSHIP_DEFAULTS, type TempVoiceOwnershipSettings } from '@kotbo/shared';

/**
 * Ce que le panneau doit savoir d'un salon et que Discord ne porte pas.
 *
 * `creatorId` reste seul obligatoire : le reste s'ajoute en cours de vie, et une
 * entrée écrite ailleurs (balayage, tests) doit continuer de tenir sans eux.
 */
export interface EntreeSalonTemporaire {
  creatorId: string;
  /** Message du panneau, retrouvé une fois puis mémorisé. */
  panneauId?: string;
  /** Mode d'écriture courant : seul « vocal » ne se déduit pas des surcharges. */
  modeEcriture?: ModeEcriture;
  /** Départ du propriétaire, pour dire « parti il y a 3 minutes » sans inventer. */
  departProprietaireA?: number;
  /**
   * Le générateur d'où vient ce salon, tel que `TempVoiceChannel.generatorChannelId`
   * le garde — posé à la création, repris de la base au démarrage.
   *
   * Il est ici et pas relu en base à chaque clic : le panneau public et ses
   * sous-panneaux éphémères doivent s'accorder sur la MÊME présentation, et une
   * lecture par interaction ne servirait qu'à répéter ce que la ligne dit déjà.
   *
   * `undefined` = salon créé avant la colonne : il hérite de la présentation du
   * serveur, ce qu'il affichait déjà.
   */
  generateurId?: string;
  /**
   * Exceptions d'écriture posées depuis la fiche d'un membre : `true` = peut
   * écrire, `false` = ne peut pas écrire, quel que soit le mode. Gardées en base
   * (`TempVoiceChannel.writeExceptions`) : une surcharge « peut écrire » a la
   * forme exacte d'une présence, et sans cette liste le démarrage l'effacerait.
   */
  exceptionsEcriture?: Record<string, boolean>;
  /** Visibilité choisie dans le panneau (`TempVoiceChannel.visibility`) ; absente = celle du générateur. */
  visibility?: Visibilite | null;
  /**
   * Réservé à des membres (« Réserver » sans rôle) : rien ne le distingue d'un verrou et
   * d'autorisations posés à la main, et les réglages enregistrés ne doivent pas le rouvrir.
   * shortcut: en mémoire seulement, un redémarrage l'oublie (le salon se lit alors comme verrouillé
   * à la main) ; colonne en base si ce cas compte.
   */
  reserveMembres?: boolean;
}

export const tempChannels = new Map<string, EntreeSalonTemporaire>();

/**
 * Sérialise les changements d'un salon : deux transferts simultanés liraient le
 * même propriétaire sortant et n'en révoqueraient qu'un.
 */
const ownershipQueue = new Map<string, Promise<unknown>>();

/** Le tour de file en cours. Une minuterie lancée pendant le tour en hérite : `actif` dit s'il dure encore. */
const tourDeFile = new AsyncLocalStorage<{ channelId: string; actif: boolean }>();

function serializeByChannel<T>(channelId: string, task: () => Promise<T>): Promise<T> {
  const tenu = tourDeFile.getStore();
  // Déjà dans la file de ce salon : attendre son tour serait attendre sa propre fin.
  if (tenu?.actif && tenu.channelId === channelId) return task();

  const tour = { channelId, actif: true };
  const run = () => tourDeFile.run(tour, task).finally(() => { tour.actif = false; });
  const previous = ownershipQueue.get(channelId) ?? Promise.resolve();
  const next = previous.then(run, run);
  // La file ne retient que l'ordre : une erreur ne doit pas la bloquer.
  const settled = next.then(() => undefined, () => undefined);
  ownershipQueue.set(channelId, settled);
  void settled.then(() => {
    if (ownershipQueue.get(channelId) === settled) ownershipQueue.delete(channelId);
  });
  return next;
}

/** Membres pour qui une création est en cours : sans quoi entrer et sortir du
 *  générateur en rafale créerait autant de salons que d'aller-retours. */
const creationInFlight = new Set<string>();

// ─────────────────────────────────────────────────────────────────────────────
// Icônes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Noms d'icônes du panneau → clés réelles du magasin d'emojis.
 *
 * `E` n'expose pas `check`, `cross`, `msg`, `warn` ni `mod` : ces images
 * s'appellent `success`, `error`, `messages`, `warning` et `moderation` dans
 * `emojis.ts`, et `E.check` rendrait une chaîne vide - un bouton sans icône,
 * sans la moindre erreur. La table nomme la traduction une fois pour toutes.
 */
const CLES_ICONES = {
  lock: 'lock',
  unlock: 'unlock',
  voice: 'voice',
  crown: 'crown',
  settings: 'settings',
  profile: 'profile',
  shield: 'shield',
  ban: 'ban',
  kick: 'kick',
  check: 'success',
  cross: 'error',
  msg: 'messages',
  mute: 'mute',
  warn: 'warning',
  mod: 'moderation',
  dot: 'dot',
} as const;

type NomIcone = keyof typeof CLES_ICONES;

/**
 * Jeu `ktb_`, lu à chaque accès : les emojis d'application ne sont chargés qu'au
 * `ClientReady`, bien après l'évaluation de ce module. Une table figée à
 * l'import ne servirait que des replis Unicode pour toute la durée du process.
 */
const I = new Proxy({} as Record<NomIcone, string>, {
  get(_cible, nom) {
    const cle = CLES_ICONES[String(nom) as NomIcone];
    return cle ? (E[cle] ?? '') : '';
  },
});

/**
 * Quatre icônes manquent au jeu `ktb_` : renommer, ajouter, récupérer et un
 * globe pour « tout le monde ». L'Unicode reste, plutôt que de détourner une
 * icône voisine qui mentirait sur l'action.
 */
const ICONES_ABSENTES = {
  renommer: '✏️',
  ajouter: '➕',
  recuperer: '🙋',
  globe: '🌍',
} as const;

/** Pose une icône seulement si elle en est une : `setEmoji('')` fait rejeter le message entier. */
function avecIcone<T extends { setEmoji(emoji: string): T }>(composant: T, icone: string): T {
  return icone ? composant.setEmoji(icone) : composant;
}

// ─────────────────────────────────────────────────────────────────────────────
// Couleurs de la carte d'état
// ─────────────────────────────────────────────────────────────────────────────

const COULEUR_OUVERT = 0x57f287;
const COULEUR_FERME = 0xed4245;
const COULEUR_NEUTRE = 0x949ba4;
const COULEUR_ACCENT = 0x5865f2;

// ─────────────────────────────────────────────────────────────────────────────
// Mécanismes portés par `tempVoiceService`
//
// Rien de ce qui suit ne recalcule une règle : les modes d'écriture, le quota de
// renommage, le registre des demandes, la matrice de permissions et l'origine
// des surcharges sont des fonctions pures, vérifiables sans client Discord, et
// vivent là-bas. Ici ne restent que l'état en mémoire qu'elles n'ont pas à
// porter (par salon, perdu au redémarrage comme le salon lui-même) et le
// câblage vers Discord.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Icône du champ « Écriture » de la carte d'état.
 *
 * La maquette n'y met pas la même image que dans le menu : la carte parle
 * d'écriture (`ktb_msg`), le menu désigne la portée (un globe). Les deux sont
 * repris tels quels plutôt qu'unifiés.
 */
function iconeModeCarte(mode: ModeEcriture): string {
  return mode === 'everyone' ? I.msg : iconeMode(mode);
}

/** Icône du menu « Qui peut écrire » : le service porte les libellés, pas le jeu `ktb_`. */
function iconeMode(mode: ModeEcriture): string {
  switch (mode) {
    // Le globe manque au jeu `ktb_` : le service fournit son repli Unicode.
    case 'everyone': return EMOJI_MODE_EVERYONE || ICONES_ABSENTES.globe;
    case 'inVoice': return I.voice;
    case 'ownerOnly': return I.crown;
    case 'nobody': return I.mute;
  }
}

/**
 * Qui porte quelle origine de surcharge, par salon.
 *
 * L'invariant « `presence` n'écrase jamais `autorisation` » tient dans le
 * registre, pas à chaque site d'appel : quitter le vocal ne doit pas effacer un
 * droit donné à la main par « Autoriser », les deux écrivant la même surcharge.
 */
const originesSurcharge = new RegistreOriginesSurcharge();

/** Trois garde-fous (une demande en attente, dix minutes de silence après un
 *  refus, expiration) — tous dans le registre, aucun ici. */
const registreDemandes = new RegistreDemandesAcces();

/**
 * Historique des renommages par salon. Le calcul est pur (`quotaRenommage`,
 * `enregistrerRenommage`) ; seul le stockage est local.
 */
const historiquesRenommage = new Map<string, number[]>();

function historiqueRenommage(salonId: string): number[] {
  return historiquesRenommage.get(salonId) ?? [];
}

function noterRenommage(salonId: string, maintenant = Date.now()): void {
  historiquesRenommage.set(salonId, enregistrerRenommage(historiqueRenommage(salonId), maintenant));
}

/**
 * Écrit en base ce que le panneau gardait en mémoire.
 *
 * Le quota de renommage et les demandes d'accès mouraient avec le processus :
 * le bouton réannonçait « 2/2 » alors que Discord comptait toujours, et un
 * silence de dix minutes après un refus s'évaporait au redémarrage.
 *
 * Une base indisponible ne doit jamais faire échouer le geste de l'utilisateur :
 * l'écriture est tentée, journalisée si elle rate, et on continue.
 */
async function persisterEtatSalon(guildId: string, salonId: string): Promise<void> {
  const maintenant = Date.now();
  const etat = registreDemandes.exporterSalon(guildId, salonId, maintenant);
  try {
    await prisma.tempVoiceChannel.update({
      where: { id: salonId },
      data: {
        renameHistory: historiqueRenommage(salonId),
        // Recompose en litteral : Prisma exige une valeur JSON, et une interface
        // nommee ne lui est pas assignable en TypeScript - une limite de typage,
        // pas une donnee qui ne conviendrait pas.
        accessRequests: {
          demandes: etat.demandes.map((d) => ({ ...d })),
          silences: etat.silences.map((v) => ({ ...v })),
        },
        ...(tempChannels.get(salonId)?.visibility ? { visibility: tempChannels.get(salonId)!.visibility } : {}),
      },
    });
  } catch (err) {
    logger.warn('TempVoice', `Etat du panneau non persiste pour ${salonId} :`, err);
  }
}

/** Un salon temporaire disparaît : ses demandes, ses marques d'origine et son
 *  historique de renommage aussi, sans laisser de ligne orpheline. */
function oublierSalon(guildId: string, salonId: string): void {
  clorePropriete(salonId);
  registreDemandes.oublierSalon(guildId, salonId);
  originesSurcharge.oublierSalon(guildId, salonId);
  historiquesRenommage.delete(salonId);
  v1ImpossibleSignale.delete(salonId);
  oublierSousPanneaux(salonId);
  for (const cle of questionsEcriture.keys()) if (cle.startsWith(`${salonId}:`)) questionsEcriture.delete(cle);
  const etat = rafraichissements.get(salonId);
  if (etat?.minuteur) clearTimeout(etat.minuteur);
  rafraichissements.delete(salonId);
}

/**
 * Réglages admin du serveur : ce que les modérateurs ont le droit de faire.
 *
 * `peutAgir` n'accepte pas de valeur par défaut à dessein - un appelant qui
 * l'oublie obtiendrait un panneau tout permis. Ils sont donc lus ici, une fois,
 * et passés explicitement.
 *
 * Aucune ligne en base vaut « tout autorisé » : c'est le comportement d'avant la
 * refonte, que rien ne doit changer tant qu'un administrateur n'a pas ouvert
 * l'onglet. Les defauts du schema, eux, ne s'appliquent qu'a la creation de la
 * ligne - les lire ici a la place d'une absence fermerait des portes que
 * personne n'a demande a fermer.
 */
interface ReglagesModule {
  reglages: ReglagesAdmin;
  /** Un seul éphémère réécrit sur place, plutôt qu'un de plus par action. */
  panneauCompact: boolean;
  /** Rôles proposés à la réservation, et sort de ceux qui restent. */
  reservation: ConfigReservation;
  /**
   * Les cinq réglages de présentation du serveur : mode du panneau, disposition
   * et teinte de la carte d'état, jeu de composants, repli de réservation.
   *
   * Aucune ligne, ou une lecture qui échoue, vaut `PRESENTATION_PAR_DEFAUT` —
   * lequel reproduit exactement le comportement livré : rien ne change pour un
   * serveur qui n'a jamais ouvert l'onglet.
   */
  presentation: ReglagesPresentation;
  /**
   * L'interrupteur de la personnalisation par générateur.
   *
   * Faux — et c'est le cas de tout serveur qui n'a rien réglé, comme d'une
   * lecture en panne — `presentation` ci-dessus vaut pour TOUS les salons et les
   * surcharges des générateurs ne sont pas même lues. Il voyage avec
   * `presentation` pour qu'aucun appelant ne puisse résoudre l'une sans l'autre ;
   * `presentationDuSalon` est le seul endroit qui les assemble.
   */
  presentationParGenerateur: boolean;
  /** Passation du salon quand le propriétaire part, et sort d'un salon vide. */
  propriete: TempVoiceOwnershipSettings;
  /** Où la mention du propriétaire notifie à la création du salon. */
  mentionProprietaire: PlacementMention;
}

async function lireReglagesAdmin(guildId: string): Promise<ReglagesModule> {
  // try/catch et non `.catch()` : un modele absent du client fait lever
  // `.findUnique` de maniere SYNCHRONE, avant meme qu'une promesse existe - le
  // `.catch()` ne l'aurait jamais vu.
  let ligne: Awaited<ReturnType<typeof prisma.tempVoiceModPermissionsConfig.findUnique>> = null;
  try {
    ligne = await prisma.tempVoiceModPermissionsConfig.findUnique({ where: { guildId } });
  } catch (err) {
    // Une lecture qui echoue n'est pas une absence de reglage : on retombe sur
    // le comportement d'avant la refonte pour ne pas priver le staff de ses
    // boutons pendant une panne, mais on le DIT - sans cette ligne, un panneau
    // tout permis pendant une coupure de base serait indiscernable d'un serveur
    // qui n'a jamais ouvert l'onglet.
    logger.warn('TempVoice', `Reglages moderateur illisibles pour ${guildId}, repli sur « tout autorise » :`, err);
    return {
      reglages: normaliserReglagesAdmin(undefined),
      panneauCompact: false,
      reservation: normaliserConfigReservation(undefined),
      // Une panne de base ne doit pas changer la tete du panneau : on rend le
      // comportement livre, et l'echec est deja dit juste au-dessus.
      presentation: { ...PRESENTATION_PAR_DEFAUT },
      // Interrupteur coupe : une lecture en panne ne doit surtout pas ALLUMER la
      // personnalisation par generateur. Le sens du repli va vers le
      // comportement actuel, jamais vers le nouveau.
      presentationParGenerateur: false,
      // Le repli « tout autorisé » vaut pour le panneau, pas pour la suppression :
      // un salon supprimé ne revient pas, une lecture en panne ne décide donc
      // jamais d'en supprimer un.
      propriete: { ...normaliserReglagesPropriete(undefined), deleteWhenEmpty: false },
      mentionProprietaire: lirePlacementMention(undefined),
    };
  }
  if (!ligne) {
    return {
      reglages: normaliserReglagesAdmin(undefined),
      panneauCompact: false,
      reservation: normaliserConfigReservation(undefined),
      presentation: { ...PRESENTATION_PAR_DEFAUT },
      // Aucune ligne = serveur qui n'a jamais ouvert l'onglet : rien de
      // personnalise, comme avant cette colonne.
      presentationParGenerateur: false,
      propriete: normaliserReglagesPropriete(undefined),
      mentionProprietaire: lirePlacementMention(undefined),
    };
  }

  return {
    reglages: normaliserReglagesAdmin({
      renommer: ligne.canRename,
      limite: ligne.canChangeLimit,
      verrouiller: ligne.canLock,
      modeEcriture: ligne.canChangeWriteMode,
      reserver: ligne.canReserve,
      expulserBannir: ligne.canKickOrBan,
      transferer: ligne.canTransfer,
    }),
    // Aucune ligne, ou une lecture qui échoue : le mode empilé, celui qui a été
    // livré. Personne n'a demandé qu'on lui change sa présentation.
    panneauCompact: ligne.panelCompactMode === true,
    reservation: normaliserConfigReservation(ligne),
    // La ligne Prisma porte les cinq colonnes sous leurs noms de base
    // (`panelMode`, `stateLayout`, ...) : le service sait lire les deux formes
    // et borne chaque champ a son enumeration, defaut compris.
    presentation: normaliserReglagesPresentation(ligne),
    // Lu sur la MEME ligne, par le meme service : `perGeneratorPresentation`.
    // Tout ce qui n'est pas exactement `true` vaut faux, colonne absente comprise
    // — le client Prisma peut precéder la migration sans que rien ne bascule.
    presentationParGenerateur: presentationParGenerateurActive(ligne),
    propriete: normaliserReglagesPropriete(ligne),
    mentionProprietaire: lirePlacementMention(ligne),
  };
}

/**
 * Configuration des demandes d'accès du serveur, écrite par le dashboard.
 *
 * Aucune ligne vaut `activees: false` : c'est le comportement d'avant la
 * refonte, aucun bouton nulle part. Les défauts du schéma, eux, ne valent qu'à
 * la création de la ligne - les appliquer à une absence poserait un bouton sur
 * tous les salons verrouillés de tous les serveurs dès le premier déploiement.
 */
async function lireConfigDemandes(guildId: string): Promise<ConfigDemandesAcces> {
  // try/catch et non `.catch()`, pour la même raison que `lireReglagesAdmin` :
  // un modèle absent du client fait lever `.findUnique` de manière SYNCHRONE.
  let ligne: Awaited<ReturnType<typeof prisma.tempVoiceAccessRequestConfig.findUnique>> = null;
  try {
    ligne = await prisma.tempVoiceAccessRequestConfig.findUnique({ where: { guildId } });
  } catch (err) {
    // Le repli est le même qu'une absence de ligne, mais il se dit : sinon une
    // coupure de base est indiscernable d'un serveur qui n'a jamais activé les
    // demandes, et le bouton disparaît sans que personne ne sache pourquoi.
    logger.warn('TempVoice', `Config des demandes d'accès illisible pour ${guildId}, repli sur « désactivées » :`, err);
    return { ...CONFIG_DEMANDES_PAR_DEFAUT };
  }
  if (!ligne) return { ...CONFIG_DEMANDES_PAR_DEFAUT };

  return normaliserConfigDemandes(ligne);
}

/** Qui clique, du point de vue de la matrice de permissions. */
async function roleAgissant(
  guildId: string,
  membre: GuildMember | null,
  proprietaireId: string,
): Promise<RoleAgissant> {
  if (membre && membre.id === proprietaireId) return 'proprietaire';
  if (membre?.permissions.has(PermissionFlagsBits.Administrator)) return 'admin';
  if (membre && membre.id === membre.guild.ownerId) return 'admin';
  return 'moderateur';
}

// ─────────────────────────────────────────────────────────────────────────────
// Réécriture du panneau, anti-rebond de 2 s par salon
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Espacement minimal entre deux reecritures d'un meme panneau.
 *
 * Discord plafonne les editions a cinq par tranche de cinq secondes et par
 * salon. Une seconde laisse donc quatre fois la marge, tout en restant
 * imperceptible : le premier changement s'affiche sans delai, et le suivant au
 * plus tard une seconde apres.
 */
const ESPACEMENT_REECRITURE_MS = 1_000;

interface EtatReecriture {
  /** Une reecriture est en cours : la suivante attend qu'elle finisse. */
  enCours: boolean;
  /** Un changement est arrive depuis : il faudra repasser. */
  sale: boolean;
  /** Fin de la derniere reecriture, pour tenir l'espacement. */
  dernierePassee: number;
  minuteur?: ReturnType<typeof setTimeout>;
}

const rafraichissements = new Map<string, EtatReecriture>();

function etatReecriture(salonId: string): EtatReecriture {
  const existant = rafraichissements.get(salonId);
  if (existant) return existant;
  const neuf: EtatReecriture = { enCours: false, sale: false, dernierePassee: 0 };
  rafraichissements.set(salonId, neuf);
  return neuf;
}

/**
 * Le panneau dit l'etat du salon : le laisser mentir une seconde de plus que
 * necessaire est le seul vrai defaut qu'il puisse avoir.
 *
 * Pas de fenetre fixe. Le premier changement part **immediatement** ; ceux qui
 * arrivent pendant une reecriture marquent le panneau « sale » et declenchent un
 * second passage des que le premier finit, en respectant l'espacement minimal.
 * Une rafale se replie donc toute seule, sans jamais faire attendre un
 * changement plus longtemps que cet espacement.
 *
 * L'ancienne fenetre de coalescence faisait patienter le DEUXIEME clic jusqu'a
 * sa fermeture : verrouiller puis deverrouiller laissait « Verrouille » affiche
 * une seconde et demie apres coup.
 */
export function planifierRafraichissementPanneau(channel: VoiceChannel): void {
  const etat = etatReecriture(channel.id);

  if (etat.enCours) {
    etat.sale = true;
    return;
  }
  if (etat.minuteur) return;

  const attente = Math.max(0, ESPACEMENT_REECRITURE_MS - (Date.now() - etat.dernierePassee));
  if (attente === 0) {
    void executerReecriture(channel, etat);
    return;
  }

  const minuteur = setTimeout(() => {
    etat.minuteur = undefined;
    void executerReecriture(channel, etat);
  }, attente);
  // Un minuteur en attente garderait le process en vie : le panneau n'est pas
  // une raison de ne pas s'arreter.
  (minuteur as unknown as { unref?: () => void }).unref?.();
  etat.minuteur = minuteur;
}

async function executerReecriture(channel: VoiceChannel, etat: EtatReecriture): Promise<void> {
  etat.enCours = true;
  etat.sale = false;
  try {
    await lancerReecriture(channel);
  } finally {
    etat.enCours = false;
    etat.dernierePassee = Date.now();
    // Un changement est arrive pendant la reecriture : il a droit a son passage,
    // au plus tot que l'espacement autorise.
    if (etat.sale) planifierRafraichissementPanneau(channel);
  }
}

function lancerReecriture(channel: VoiceChannel): Promise<void> {
  return reecrirePanneau(channel).catch((err: unknown) => {
    logger.warn('TempVoice', `Impossible de réécrire le panneau de ${channel.id} :`, err);
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Durées, rendues dans la langue du serveur comme tout le panneau
// ─────────────────────────────────────────────────────────────────────────────

function formaterDuree(ms: number, locale: BotLocale): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return m.panel_tempvoice_duration_min({ count: minutes }, { locale });
  const heures = Math.round(minutes / 60);
  if (heures < 24) return m.panel_tempvoice_duration_hour({ count: heures }, { locale });
  const jours = Math.round(heures / 24);
  if (jours < 31) {
    return jours > 1
      ? m.panel_tempvoice_duration_days({ count: jours }, { locale })
      : m.panel_tempvoice_duration_day({ count: jours }, { locale });
  }
  const mois = Math.round(jours / 30);
  if (mois < 12) {
    return mois > 1
      ? m.panel_tempvoice_duration_months({ count: mois }, { locale })
      : m.panel_tempvoice_duration_month({ count: mois }, { locale });
  }
  const annees = Math.round(mois / 12);
  return annees > 1
    ? m.panel_tempvoice_duration_years({ count: annees }, { locale })
    : m.panel_tempvoice_duration_year({ count: annees }, { locale });
}

/** Le nom lisible d'un droit Discord. La table ne porte que la CLÉ du message :
 *  le texte, lui, est rendu à l'appel, dans la langue du serveur. */
const CLES_PERMISSIONS: Readonly<Record<string, (inputs: Record<string, never>, options: { locale: BotLocale }) => string>> = {
  [String(PermissionFlagsBits.ManageChannels)]: m.panel_tempvoice_perm_managechannels,
  [String(PermissionFlagsBits.MoveMembers)]: m.panel_tempvoice_perm_movemembers,
  [String(PermissionFlagsBits.MuteMembers)]: m.panel_tempvoice_perm_mutemembers,
  [String(PermissionFlagsBits.DeafenMembers)]: m.panel_tempvoice_perm_deafenmembers,
  [String(PermissionFlagsBits.ManageMessages)]: m.panel_tempvoice_perm_managemessages,
  [String(PermissionFlagsBits.SendMessages)]: m.panel_tempvoice_perm_sendmessages,
  [String(PermissionFlagsBits.ReadMessageHistory)]: m.panel_tempvoice_perm_readmessagehistory,
  [String(PermissionFlagsBits.ManageRoles)]: m.panel_tempvoice_perm_manageroles,
  [String(PermissionFlagsBits.ViewChannel)]: m.panel_tempvoice_perm_viewchannel,
  [String(PermissionFlagsBits.Connect)]: m.panel_tempvoice_perm_connect,
  [String(PermissionFlagsBits.Speak)]: m.panel_tempvoice_perm_speak,
};

/** Droits manquants au bot : Discord refuse un salon dont une surcharge accorde
 *  un droit que le bot n'a pas lui-même, la liste suit donc les pouvoirs cochés. */
function missingBotPermissions(
  guild: DiscordGuild,
  policy: TempVoicePolicy,
  locale: BotLocale,
  parent?: CategoryChannel,
): string[] {
  const me = guild.members.me;
  // Membre bot non résolu : aucun droit ne peut être confirmé, donc tous sont
  // déclarés manquants - une vérification censée fermer la porte ne l'ouvre pas.
  const effective = me ? (parent ? parent.permissionsFor(me) : me.permissions) : null;

  return requiredBotPermissions(policy)
    .filter((permission) => !effective?.has(permission))
    .map((permission) => CLES_PERMISSIONS[String(permission)]?.({}, { locale }) ?? String(permission));
}

async function isStaff(guildId: string, member: GuildMember | null): Promise<boolean> {
  if (!member) return false;
  if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;
  if (member.id === member.guild.ownerId) return true;

  const guildConfig = await getCachedGuild(guildId);
  if (!guildConfig) return false;

  return Boolean(
    (guildConfig.baseStaffRoleId && member.roles.cache.has(guildConfig.baseStaffRoleId)) ||
    (guildConfig.moderatorRoleId && member.roles.cache.has(guildConfig.moderatorRoleId)) ||
    (guildConfig.testStaffRoleId && member.roles.cache.has(guildConfig.testStaffRoleId)),
  );
}

async function isProtectedTarget(guildId: string, target: GuildMember): Promise<boolean> {
  if (target.id === process.env.DISCORD_CLIENT_OWNER_ID) return true;
  return isStaff(guildId, target);
}

/** Vrai si le salon n'existe plus, y compris quand il avait déjà disparu. */
function supprimerSurDiscord(channel: VoiceChannel, reason: string): Promise<boolean> {
  return channel.delete(reason).then(() => true).catch((err: unknown) => {
    if ((err as { code?: unknown } | null)?.code === RESTJSONErrorCodes.UnknownChannel) return true;
    logger.warn('TempVoice', `Impossible de supprimer le salon ${channel.id} :`, err);
    return false;
  });
}

/**
 * Un salon temporaire a disparu : ses demandes en attente, ses marques
 * d'origine et son historique de renommage aussi, sans laisser de ligne
 * orpheline que plus rien ne référencerait.
 */
async function purgerSalon(channel: VoiceChannel): Promise<void> {
  oublierProprieteSalon(channel);
  tempChannels.delete(channel.id);
  await prisma.tempVoiceChannel.delete({ where: { id: channel.id } }).catch(() => null);
}

async function closeTempChannel(channel: VoiceChannel, reason: string, locale: BotLocale): Promise<boolean> {
  // Discord d'abord : l'état n'est purgé que si la suppression a abouti, sans
  // quoi un salon refusé survivrait sans que rien ne le référence - pas même le
  // balayage, qui lit la base.
  // Lu avant : `ChannelDelete` peut purger l'entrée pendant l'appel.
  const proprietaireId = tempChannels.get(channel.id)?.creatorId ?? null;
  if (!await supprimerSurDiscord(channel, reason)) return false;
  await purgerSalon(channel);
  // La raison d'audit donnée par l'appelant dit déjà pourquoi, dans la langue du serveur.
  await journaliserSuppression(channel.guild, channel.id, channel.parentId, proprietaireId, reason, locale);
  return true;
}

/** « Salon supprimé », acteur « Système » : motif, propriétaire, durée de vie. */
async function journaliserSuppression(
  guild: DiscordGuild,
  salonId: string,
  parentId: string | null | undefined,
  proprietaireId: string | null,
  motif: string,
  locale: BotLocale,
): Promise<void> {
  const L = { locale };
  const champs: ChampJournal[] = [{ name: m.log_tempvoice_field_reason({}, L), value: motif, inline: false }];
  if (proprietaireId) champs.push({ name: m.log_tempvoice_field_owner({}, L), value: `<@${proprietaireId}>`, inline: true });
  champs.push({
    name: m.log_tempvoice_field_lifetime({}, L),
    value: formaterDuree(Date.now() - SnowflakeUtil.timestampFrom(salonId), locale),
    inline: true,
  });
  await envoyerJournalVocal({ guild, locale, salonId, parentId, libelle: m.log_tempvoice_deleted({}, L), champs });
}

/**
 * Les surcharges de présence d'un salon repris au démarrage.
 *
 * @everyone, le propriétaire et le bot portent des surcharges de mode, pas de
 * présence : en `ownerOnly` le propriétaire a `SendMessages` sans `Connect`,
 * exactement la forme d'une marque de présence. Les compter ici lui retirerait
 * la parole chez lui.
 */
function surchargesMembresLues(channel: VoiceChannel, proprietaireId: string): SurchargeMembreLue[] {
  const everyoneId = channel.guild?.id ?? '';
  const botId = channel.guild?.members?.me?.id ?? '';
  const lues: SurchargeMembreLue[] = [];

  for (const [cibleId, surcharge] of channel.permissionOverwrites?.cache ?? []) {
    if (cibleId === everyoneId || cibleId === proprietaireId || cibleId === botId) continue;
    const type = (surcharge as { type?: number }).type;
    if (type !== undefined && type !== OverwriteType.Member) continue;
    lues.push({
      userId: cibleId,
      accordeEcriture: Boolean(surcharge.allow?.has(PermissionFlagsBits.SendMessages)),
      accordeConnexion: Boolean(surcharge.allow?.has(PermissionFlagsBits.Connect)),
    });
  }

  return lues;
}

/**
 * Le registre d'origines est en mémoire : après un redémarrage, les surcharges
 * de présence posées avant n'ont plus personne pour les retirer quand les gens
 * quittent le vocal. Le salon affiche « Personne » pendant que plusieurs
 * membres écrivent encore.
 */
async function reparerPresencesAuDemarrage(
  channel: VoiceChannel,
  guildId: string,
  entree: EntreeSalonTemporaire,
): Promise<void> {
  const exceptions = membresEnException(entree);
  const plan = nettoyagePresenceAuDemarrage(
    modeDuSalon(channel, entree),
    surchargesMembresLues(channel, entree.creatorId).filter((lue) => !exceptions.has(lue.userId)),
    presentsDuSalon(channel).filter((id) => !exceptions.has(id)),
  );

  for (const membreId of plan.aRetirer) {
    await poserSurcharge(channel, membreId, { ...PATCH_PRESENCE_RETIREE });
  }
  for (const membreId of plan.aMarquerPresence) {
    originesSurcharge.marquer(guildId, channel.id, membreId, 'presence');
  }
  // Entrés pendant l'arrêt : aucun `VoiceStateUpdate` ne les a vus passer.
  for (const membreId of plan.aPoser) {
    const ecritDeja = bitEcriture(channel.permissionOverwrites.cache.get(membreId)) === true;
    if (ecritDeja || await poserSurcharge(channel, membreId, { SendMessages: true })) {
      originesSurcharge.marquer(guildId, channel.id, membreId, 'presence');
    }
  }
}

type LigneSalon = NonNullable<Awaited<ReturnType<typeof prisma.tempVoiceChannel.findUnique>>>;

/**
 * L'entrée d'un salon telle que la base la garde.
 *
 * `writeMode` ne se déduit d'aucune surcharge en « ceux qui sont en vocal » ;
 * `null` = salon d'avant la colonne, le mode reste déduit. De même pour le
 * générateur d'origine : sans lui, le salon hérite de la présentation du serveur.
 */
export function entreeDepuisLigne(ligne: LigneSalon): EntreeSalonTemporaire {
  const exceptions = normaliserExceptionsEcriture(ligne.writeExceptions);
  return {
    creatorId: ligne.creatorId,
    ...(estModeEcriture(ligne.writeMode) ? { modeEcriture: ligne.writeMode } : {}),
    ...(typeof ligne.generatorChannelId === 'string' ? { generateurId: ligne.generatorChannelId } : {}),
    ...(Object.keys(exceptions).length > 0 ? { exceptionsEcriture: exceptions } : {}),
    ...(ligne.visibility ? { visibility: normaliserVisibilite(ligne.visibility) } : {}),
  };
}

/** Remet un salon en mémoire. Un clic a pu le reprendre avant le balayage : son entrée est gardée. */
function reprendreEntree(ligne: LigneSalon): EntreeSalonTemporaire {
  const connue = tempChannels.get(ligne.id);
  if (connue) return connue;
  const entree = entreeDepuisLigne(ligne);
  tempChannels.set(ligne.id, entree);

  // Ce qui a expiré pendant l'arrêt n'est pas rechargé : le temps a continué de passer.
  const maintenant = Date.now();
  const historique = normaliserHistoriqueRenommage(ligne.renameHistory, maintenant);
  if (historique.length > 0) historiquesRenommage.set(ligne.id, historique);
  registreDemandes.importerSalon(ligne.guildId, ligne.id, ligne.accessRequests, maintenant);
  return entree;
}

/** L'entrée du salon, relue en base si le bot vient de démarrer et ne l'a pas encore reprise. */
async function entreeDuSalon(salonId: string, guildId: string): Promise<EntreeSalonTemporaire | null> {
  const connue = tempChannels.get(salonId);
  if (connue) return connue;
  const ligne = await prisma.tempVoiceChannel.findUnique({ where: { id: salonId } }).catch(() => null);
  return ligne?.guildId === guildId ? reprendreEntree(ligne) : null;
}

async function sweepOrphanChannels(client: Client): Promise<void> {
  const guildIds = [...client.guilds.cache.keys()];
  if (guildIds.length === 0) return;

  const stored = await prisma.tempVoiceChannel
    .findMany({ where: { guildId: { in: guildIds } } })
    .catch((err: unknown) => {
      logger.error('TempVoice', 'Erreur lors de la lecture des salons temporaires :', err);
      return [];
    });

  let restored = 0;
  let removed = 0;

  let skipped = 0;

  for (const entry of stored) {
    const guild = client.guilds.cache.get(entry.guildId);

    // Un serveur indisponible (panne Discord) reste en cache, mais sans ses
    // salons : conclure « le salon n'existe plus » effacerait la ligne en base
    // alors que le salon, lui, existe toujours. Plus rien ne le référencerait,
    // et il ne serait jamais nettoyé.
    if (!guild || guild.available === false) {
      skipped += 1;
      continue;
    }

    const channel = guild.channels.cache.get(entry.id);

    if (!channel || channel.type !== ChannelType.GuildVoice) {
      tempChannels.delete(entry.id);
      oublierSalon(entry.guildId, entry.id);
      await prisma.tempVoiceChannel
        .delete({ where: { id: entry.id } })
        .catch((err: unknown) => logger.error('TempVoice', 'Impossible de supprimer la ligne du salon temporaire :', err));
      const locale = await resolveGuildLocale(guild.id, guild.preferredLocale ?? null);
      await journaliserSuppression(guild, entry.id, null, entry.creatorId, m.log_tempvoice_delete_gone({}, { locale }), locale);
      removed += 1;
      continue;
    }

    // Un salon vide n'est supprimé que si le serveur le veut ; gardé, il est
    // repris comme les autres et reste à récupérer.
    if (presentsDuSalon(channel).length === 0 && (await lireReglagesAdmin(entry.guildId)).propriete.deleteWhenEmpty) {
      const locale = await resolveGuildLocale(channel.guild?.id ?? '', channel.guild?.preferredLocale ?? null);
      // Relu après l'attente, comme à la sortie d'un membre : un salon rejoint
      // entre-temps est repris, pas supprimé.
      // Suppression refusée par Discord : il est repris aussi, sinon plus rien ne le gérerait.
      if (presentsDuSalon(channel).length === 0
        && await closeTempChannel(channel, m.panel_tempvoice_audit_empty_startup({}, { locale }), locale)) {
        removed += 1;
        continue;
      }
    }

    const entree = reprendreEntree(entry);
    await reparerPresencesAuDemarrage(channel, entry.guildId, entree);
    restored += 1;
  }

  logger.success(
    'TempVoice',
    `${restored} salon(s) temporaire(s) repris, ${removed} nettoyé(s) au démarrage`
      + (skipped > 0 ? `, ${skipped} laissé(s) de côté (serveur indisponible).` : '.'),
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Carte d'état
// ─────────────────────────────────────────────────────────────────────────────

interface EtatSalon {
  proprietaireId: string;
  proprietairePresent: boolean;
  verrouille: boolean;
  reserveRoleId: string | null;
  occupants: number;
  /** 0 = illimité, comme Discord. */
  limite: number;
  /** `null` quand il n'y a pas de limite : « complet » n'a alors pas de sens. */
  placesLibres: number | null;
  complet: boolean;
  modeEcriture: ModeEcriture;
  autorises: number;
  bannis: number;
  /** Effective : celle du salon, sinon celle du générateur. */
  visibilite: Visibilite;
}

/** Un salon tout juste créé n'a encore ni membres ni surcharges en cache : tout
 *  se lit en tolérant l'absence, sinon la première carte lèverait avant d'être postée. */
async function lireEtatSalon(channel: VoiceChannel, entree: EntreeSalonTemporaire): Promise<EtatSalon> {
  const proprietaireId = entree.creatorId;
  const everyoneId = channel.guild?.id ?? '';
  const botId = channel.guild?.members?.me?.id ?? '';

  const surcharges = channel.permissionOverwrites?.cache;
  const surchargeEveryone = everyoneId ? surcharges?.get(everyoneId) : undefined;
  const surchargeProprietaire = surcharges?.get(proprietaireId);

  const verrouille = Boolean(surchargeEveryone?.deny?.has(PermissionFlagsBits.Connect));

  let autorises = 0;
  let bannis = 0;
  for (const [cible, surcharge] of surcharges ?? []) {
    if (cible === everyoneId || cible === proprietaireId || cible === botId) continue;
    // Les tests posent des surcharges sans type ; Discord, lui, en donne
    // toujours un. Un type connu qui n'est pas « membre » sort du compte.
    const type = (surcharge as { type?: number }).type;
    if (type !== undefined && type !== OverwriteType.Member) continue;
    if (surcharge.deny?.has(PermissionFlagsBits.ViewChannel)) bannis += 1;
    else if (surcharge.allow?.has(PermissionFlagsBits.Connect)) autorises += 1;
  }

  const stocke = await prisma.tempVoiceChannel.findUnique({ where: { id: channel.id } }).catch(() => null);

  const limite = channel.userLimit ?? 0;
  const occupants = presentsDuSalon(channel).length;
  const placesLibres = limite > 0 ? Math.max(0, limite - occupants) : null;

  return {
    proprietaireId,
    proprietairePresent: channel.members?.has(proprietaireId) ?? false,
    verrouille,
    reserveRoleId: stocke?.roleId ?? null,
    occupants,
    limite,
    placesLibres,
    complet: placesLibres === 0,
    modeEcriture: entree.modeEcriture ?? deduireModeEcriture(
      surchargeEveryone,
      surchargeProprietaire,
      everyonePeutEcrire(channel),
    ),
    autorises,
    bannis,
    visibilite: await visibiliteDuSalon(channel.guild?.id ?? '', entree),
  };
}

/** Visibilité effective d'un salon : son choix, sinon le réglage de son générateur. */
async function visibiliteDuSalon(guildId: string, entree: EntreeSalonTemporaire): Promise<Visibilite> {
  if (entree.visibility) return entree.visibility;
  return normaliserVisibilite((await politiqueDuGenerateur(guildId, entree))?.visibilite);
}

function libelleVisibilite(v: Visibilite, locale: BotLocale): { libelle: string; description: string } {
  const L = { locale };
  if (v === 'acces') return { libelle: m.panel_tempvoice_visibility_acces({}, L), description: m.panel_tempvoice_visibility_acces_desc({}, L) };
  if (v === 'prive') return { libelle: m.panel_tempvoice_visibility_prive({}, L), description: m.panel_tempvoice_visibility_prive_desc({}, L) };
  return { libelle: m.panel_tempvoice_visibility_tous({}, L), description: m.panel_tempvoice_visibility_tous_desc({}, L) };
}

const ICONE_VISIBILITE: Readonly<Record<Visibilite, NomIcone>> = { tous: 'unlock', acces: 'shield', prive: 'lock' };

/** Le menu « Visibilité », à côté d'Ouvert/Verrouillé, gardé comme le verrou. */
function menuVisibilite(etat: EtatSalon, actif: boolean, locale: BotLocale): StringSelectMenuBuilder {
  return new StringSelectMenuBuilder()
    .setCustomId('tempvoice:visibility_select')
    .setPlaceholder(m.panel_tempvoice_visibility_placeholder({}, { locale }))
    .setDisabled(!actif)
    .addOptions((['tous', 'acces', 'prive'] as const).map((v) => {
      const libelle = libelleVisibilite(v, locale);
      return avecIcone(
        new StringSelectMenuOptionBuilder()
          .setLabel(libelle.libelle)
          .setDescription(libelle.description)
          .setValue(v)
          .setDefault(v === etat.visibilite),
        I[ICONE_VISIBILITE[v]],
      );
    }));
}

/** Applique la visibilité effective du salon (rôles d'office compris) ; un bloqué reste caché. */
async function reappliquerVisibilite(
  channel: VoiceChannel, guildId: string, entree: EntreeSalonTemporaire, acteurId?: string,
): Promise<void> {
  const visibilite = await visibiliteDuSalon(guildId, entree);
  // Avant de cacher : une fois @everyone sans la vue, le bot ne pourrait plus rien poser.
  if (visibilite !== 'tous') await assurerBotGardeLeSalon(channel);
  // Pas de relecture entre les trois : chacun écrit des cibles que les autres ne lisent ni ne réécrivent
  // (le bot ; @everyone et la vue des autres ; l'entrée du staff, qui pose la vue et la connexion d'un bloc).
  await appliquerVisibilite(channel, visibilite, {
    proprietaireId: entree.creatorId,
    rolesOffice: await rolesAutoriseDOffice(channel, guildId, entree),
  });
  if (visibilite === 'tous') return;
  // Caché à @everyone : le staff garde la vue et l'entrée, comme au verrou.
  await garderEntreeStaff(channel, acteurId);
}

/**
 * Le bot n'a pas de surcharge à lui : sa vue vient de @everyone, que « Privé »
 * refuse. Il se pose ce qu'il tient du serveur (ou de la catégorie), jamais plus :
 * Discord n'accepte d'accorder que ce que le bot y possède. Pas les droits du
 * salon : le verrou vient d'y refuser la connexion à @everyone, le bot compris.
 */
async function assurerBotGardeLeSalon(channel: VoiceChannel): Promise<void> {
  const moi = channel.guild?.members?.me;
  if (!moi?.id || moi.permissions?.has(PermissionFlagsBits.Administrator)) return;
  const effectives = channel.parent?.permissionsFor?.(moi) ?? moi.permissions;
  if (!effectives) return;
  const propre = channel.permissionOverwrites.cache.get(moi.id)?.allow;
  const patch: Record<string, true> = {};
  for (const nom of ['ViewChannel', 'Connect', 'ManageChannels'] as const) {
    if (effectives.has(PermissionFlagsBits[nom]) && !propre?.has(PermissionFlagsBits[nom])) patch[nom] = true;
  }
  if (Object.keys(patch).length > 0) await poserSurcharge(channel, moi.id, patch);
}

/** `permissionOverwrites.edit` fusionne avec le cache, que seul CHANNEL_UPDATE met à jour :
 *  deux écritures de suite sur une même cible se relisent entre elles. Pas `relireSalon` :
 *  une relecture partagée, partie avant l'écriture, rendrait l'état d'avant. */
function relireMaintenant(channel: VoiceChannel): Promise<unknown> {
  return Promise.resolve(channel.guild?.channels?.fetch(channel.id, { force: true })).catch(() => null);
}

const tronquer = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

const OPTIONS_REGLAGES_PERSO = [
  ['save', m.panel_tempvoice_saved_save, m.panel_tempvoice_saved_save_desc],
  ['apply', m.panel_tempvoice_saved_apply, m.panel_tempvoice_saved_apply_desc],
  ['forget', m.panel_tempvoice_saved_forget, m.panel_tempvoice_saved_forget_desc],
] as const;

/** Le menu « Mes réglages » de la section Propriété (les libellés portent leur emoji 💾 ♻️ 🗑️). */
function menuReglagesPerso(locale: BotLocale): StringSelectMenuBuilder {
  return new StringSelectMenuBuilder()
    .setCustomId('tempvoice:saved_select')
    .setPlaceholder(m.panel_tempvoice_saved_placeholder({}, { locale }))
    .addOptions(OPTIONS_REGLAGES_PERSO.map(([valeur, libelle, description]) => new StringSelectMenuOptionBuilder()
      .setLabel(libelle({}, { locale }))
      // Discord refuse une description de plus de 100 caractères (celle de « save » en fr en a 112).
      .setDescription(tronquer(description({}, { locale }), 100))
      .setValue(valeur)));
}

/**
 * Les membres connus parmi `ids` : le cache, puis un seul appel par paquet de 100 (plafond de Discord) pour le reste.
 * `illisibles` : les ids d'un paquet dont la lecture a échoué, qu'on ne peut ni juger ni dire partis.
 */
async function membresConnus(
  guild: DiscordGuild, ids: string[],
): Promise<{ connus: Map<string, GuildMember>; illisibles: Set<string> }> {
  const connus = new Map<string, GuildMember>();
  const illisibles = new Set<string>();
  const manquants: string[] = [];
  for (const id of ids) {
    const membre = guild.members.cache.get(id);
    if (membre) connus.set(id, membre);
    else manquants.push(id);
  }
  for (let i = 0; i < manquants.length; i += 100) {
    const paquet = manquants.slice(i, i + 100);
    const recus = await guild.members.fetch({ user: paquet, time: 5_000 }).catch(() => null);
    if (!recus) for (const id of paquet) illisibles.add(id);
    for (const [id, membre] of recus ?? []) connus.set(id, membre);
  }
  return { connus, illisibles };
}

interface CibleAdmise { id: string; membre: GuildMember | null }

/**
 * Ceux que « Bannir » (ou « Autoriser ») accepterait du propriétaire : pas un bot, pas un staff à bannir.
 * Un bloqué parti du serveur le reste, par son identifiant ; un id dont la lecture a échoué est sauté
 * (on ne sait pas si c'est un staff). Un autorisé introuvable est sauté : la catégorie se juge sur le membre.
 */
async function ciblesAdmises(
  guild: DiscordGuild, proprietaireId: string, ids: string[], action: 'bannir' | 'autoriser',
): Promise<CibleAdmise[]> {
  const { connus, illisibles } = await membresConnus(guild, ids);
  const admises: CibleAdmise[] = [];
  for (const id of ids) {
    if (illisibles.has(id)) continue;
    const membre = connus.get(id) ?? null;
    if (!membre) {
      if (action === 'bannir' && id !== proprietaireId) admises.push({ id, membre: null });
      continue;
    }
    if (membre.user?.bot) continue;
    const verdict = peutAgirSurCible('proprietaire', action, null, {
      estStaff: await isProtectedTarget(guild.id, membre),
      estProprietaire: id === proprietaireId,
      estSoiMeme: id === proprietaireId,
      dansLeSalon: false,
      autorise: false,
    }, FALLBACK_LOCALE);
    if (verdict.autorise) admises.push({ id, membre });
  }
  return admises;
}

/**
 * Pose des réglages enregistrés comme les boutons du panneau : d'abord ce qui
 * protège (bloqués, verrou, autorisés, visibilité), puis nom et limite. Une étape
 * refusée est journalisée sans arrêter les suivantes, une cible refusée sans
 * arrêter les autres ; le salon est relu après chaque étape qui a écrit une
 * surcharge (voir `relireMaintenant`). Sur un salon réservé (à un rôle ou à des
 * membres), ni le verrou ni la visibilité ne bougent : ils tiennent à la
 * réservation. Mode de chat et persistance : à l'appelant.
 */
async function poserReglagesEnregistres(
  channel: VoiceChannel, guildId: string, entree: EntreeSalonTemporaire, r: ReglagesPerso,
  /** Déjà calculés par la création, qui les a refusés dans son POST. */
  bloquesAdmis?: CibleAdmise[],
): Promise<boolean> {
  /** `fn` dit si elle a écrit une surcharge ; un échec a pu en laisser une à moitié. */
  const etape = async (nom: string, fn: () => Promise<boolean>) => {
    const ecrit = await fn().catch((err: unknown) => {
      logger.warn('TempVoice', `Réglage enregistré « ${nom} » non appliqué à ${channel.id} :`, err);
      return true;
    });
    if (ecrit) await relireMaintenant(channel);
  };
  const pourChaque = async (nom: string, cibles: CibleAdmise[], fn: (c: CibleAdmise) => Promise<boolean>) => {
    let ecrit = false;
    for (const cible of cibles) {
      ecrit = await fn(cible).catch((err: unknown) => {
        logger.warn('TempVoice', `Réglage enregistré « ${nom} » non appliqué à ${cible.id} sur ${channel.id} :`, err);
        return true;
      }) || ecrit;
    }
    return ecrit;
  };
  await relireMaintenant(channel);
  const reserve = entree.reserveMembres === true || await roleReserve(channel.id) !== null;

  await etape('bloqués', async () => pourChaque(
    'bloqués',
    bloquesAdmis ?? await ciblesAdmises(channel.guild, entree.creatorId, r.bloques, 'bannir'),
    async ({ id, membre }) => {
      const ecrit = !channel.permissionOverwrites.cache.get(id)?.deny?.has(PermissionFlagsBits.ViewChannel);
      // Par identifiant : un bloqué parti du serveur n'a pas de membre, et reste bloqué s'il revient.
      if (ecrit) await channel.permissionOverwrites.edit(id, CHANNEL_PATCHES.ban, { type: OverwriteType.Member });
      originesSurcharge.oublier(guildId, channel.id, id);
      // Comme « Bannir » : un bloqué déjà présent sort du salon.
      if (membre?.voice?.channelId === channel.id) await membre.voice.disconnect().catch(() => null);
      return ecrit;
    },
  ));

  await etape('verrou', async () => {
    if (reserve) return false;
    const verrouille = Boolean(channel.permissionOverwrites.cache.get(guildId)?.deny?.has(PermissionFlagsBits.Connect));
    if (r.verrouille && !verrouille) await verrouillerSalon(channel, entree);
    else if (!r.verrouille && verrouille) await deverrouillerSalon(channel, entree);
    else return false;
    return true;
  });

  await etape('autorisés', async () => pourChaque(
    'autorisés',
    await ciblesAdmises(channel.guild, entree.creatorId, r.autorises.filter((id) => !r.bloques.includes(id)), 'autoriser'),
    async ({ id, membre }) => {
      const patch = categoryTrustPatch(channel, membre);
      if (!patch) return false;
      // Marqué comme « Autoriser » : sinon quitter le vocal en « ceux en vocal » effacerait ce droit.
      if (await poserSurcharge(channel, id, patchAutorisation(patch, entree, id))) {
        originesSurcharge.marquer(guildId, channel.id, id, 'autorisation');
      }
      return true;
    },
  ));

  await etape('visibilité', async () => {
    if (reserve) return false;
    entree.visibility = r.visibilite;
    await reappliquerVisibilite(channel, guildId, entree);
    return true;
  });

  // Nom et limite : la réponse du PATCH remet le salon en cache, surcharges comprises.
  // Le renommage est limité par Discord : seulement si le nom change, et borné comme « Renommer ».
  await etape('nom', async () => {
    if (!r.nom || r.nom === channel.name) return false;
    noterRenommage(channel.id);
    // `pending` : la limite de débit le posera plus tard, sans retenir la file du salon.
    const renomme = await settleWithin(channel.setName(r.nom), RENAME_TIMEOUT_MS);
    if (renomme.status === 'failed') throw renomme.error;
    return false;
  });
  await etape('limite', async () => {
    if (r.limite !== channel.userLimit) await channel.setUserLimit(r.limite);
    return false;
  });
  return reserve;
}

/** Pose des réglages enregistrés sur un salon, puis le mode de chat, et persiste. */
async function appliquerReglagesEnregistres(
  channel: VoiceChannel, guildId: string, entree: EntreeSalonTemporaire, r: ReglagesPerso,
  /** Déjà dans `serializeByChannel` (transfert) : passer par la file attendrait sa propre fin. */
  dejaEnFile = false,
): Promise<{ reserve: boolean }> {
  const reserve = await poserReglagesEnregistres(channel, guildId, entree, r);
  if (r.modeEcriture) {
    await (dejaEnFile ? poserModeEcriture : appliquerModeEcriture)(channel, entree, r.modeEcriture)
      .catch((err: unknown) => logger.warn('TempVoice', `Mode d'écriture enregistré non appliqué à ${channel.id} :`, err));
  }
  await persisterEtatSalon(guildId, channel.id);
  return { reserve };
}

/** Droit effectif de @everyone, catégorie comprise ; `undefined` si Discord ne le dit pas. */
function everyonePeutEcrire(channel: VoiceChannel): boolean | undefined {
  const everyone = channel.guild?.roles?.everyone;
  return everyone ? channel.permissionsFor?.(everyone)?.has(PermissionFlagsBits.SendMessages) : undefined;
}

type SurchargeLue = { allow?: { has(bit: bigint): boolean }; deny?: { has(bit: bigint): boolean } } | undefined;

/**
 * Trois des quatre modes se lisent dans les surcharges. « Ceux qui sont en
 * vocal » n'en porte aucune trace : @everyone y est refusé et le propriétaire
 * n'a pas d'`allow` nommé, ce qui est exactement la forme de « Personne » — il
 * est donc rangé là. C'est `TempVoiceChannel.writeMode` qui le distingue, et
 * cette déduction ne sert plus qu'aux salons créés avant la colonne.
 */
export function deduireModeEcriture(
  everyone: SurchargeLue,
  proprietaire: SurchargeLue,
  everyonePeutEcrire?: boolean,
): ModeEcriture {
  const refuse = everyone?.deny?.has(PermissionFlagsBits.SendMessages) || everyonePeutEcrire === false;
  if (!refuse) return MODE_ECRITURE_PAR_DEFAUT;
  return proprietaire?.allow?.has(PermissionFlagsBits.SendMessages) ? 'ownerOnly' : 'nobody';
}

/** « 4 places libres », « complet », « places illimitées ». */
function resteEnClair(etat: EtatSalon, locale: BotLocale): string {
  if (etat.placesLibres === null) return m.panel_tempvoice_slots_unlimited({}, { locale });
  if (etat.placesLibres === 0) return m.panel_tempvoice_slots_full({}, { locale });
  return etat.placesLibres > 1
    ? m.panel_tempvoice_slots_free({ count: etat.placesLibres }, { locale })
    : m.panel_tempvoice_slots_free_one({ count: etat.placesLibres }, { locale });
}

/**
 * La carte d'etat, telle que la maquette la dessine : six champs en grille.
 *
 * ⚠️ Discord range les champs « inline » en trois colonnes sur ordinateur et les
 * empile, un par ligne, sur telephone. Ce n'est pas un reglage : il decide seul
 * selon la largeur. La grille est donc assumee — elle vaut pour ce qu'elle rend
 * sur ordinateur, ou le panneau est lu la plupart du temps.
 *
 * Tout mettre dans la description rendrait pareil des deux cotes, mais perdrait
 * la grille. Essaye et compare avant de rechanger : ca a deja ete fait, et la
 * grille a gagne.
 */
function carteEtat(etat: EtatSalon, locale: BotLocale): EmbedBuilder {
  const mode = libelleModeEcriture(etat.modeEcriture, locale);
  const etatEnClair = etat.verrouille
    ? m.panel_tempvoice_state_locked({}, { locale })
    : m.panel_tempvoice_state_open({}, { locale });

  return carteSansValeurs(etat, locale)
    .addFields(
      { name: m.panel_tempvoice_field_status({}, { locale }), value: `${etat.verrouille ? I.lock : I.unlock} ${etatEnClair}`, inline: true },
      { name: m.panel_tempvoice_field_slots({}, { locale }), value: `${I.profile} ${etat.occupants} / ${etat.limite > 0 ? etat.limite : '∞'}`, inline: true },
      { name: m.panel_tempvoice_field_visibility({}, { locale }), value: `${I[ICONE_VISIBILITE[etat.visibilite]]} ${libelleVisibilite(etat.visibilite, locale).libelle}`, inline: true },
      { name: m.panel_tempvoice_field_chat({}, { locale }), value: `${iconeModeCarte(etat.modeEcriture)} ${mode.libelle}`, inline: true },
      { name: m.panel_tempvoice_field_allowed({}, { locale }), value: `${I.check} ${etat.autorises}`, inline: true },
      { name: m.panel_tempvoice_field_blocked({}, { locale }), value: `${I.ban} ${etat.bannis}`, inline: true },
      {
        name: m.panel_tempvoice_field_reserved({}, { locale }),
        value: etat.reserveRoleId
          ? `${I.shield} <@&${etat.reserveRoleId}>`
          : `${I.shield} ${m.panel_tempvoice_reserved_no({}, { locale })}`,
        inline: true,
      },
    );
}

/** Le contour de la carte — titre, mention, couleur, pied — sans les six valeurs :
 *  les champs inline et l'image se posent dessus, à l'identique. */
function carteSansValeurs(etat: EtatSalon, locale: BotLocale): EmbedBuilder {
  const etatEnClair = etat.verrouille
    ? m.panel_tempvoice_state_locked({}, { locale })
    : m.panel_tempvoice_state_open({}, { locale });

  return new EmbedBuilder()
    .setTitle(`${etat.verrouille ? I.lock : I.unlock} ${etatEnClair} · ${resteEnClair(etat, locale)}`)
    // Le ping va ici, jamais dans le titre : Discord n'interprète les mentions
    // ni dans un titre ni dans une ligne d'auteur, elles s'y afficheraient en
    // brut. Seules la description et la valeur d'un champ les rendent cliquables.
    .setDescription(`${I.voice} ${m.panel_tempvoice_card_owner({ owner: etat.proprietaireId }, { locale })}`)
    .setColor(etat.verrouille ? COULEUR_FERME : COULEUR_OUVERT)
    .setFooter({ text: m.panel_tempvoice_card_footer({}, { locale }) })
    .setTimestamp();
}

/**
 * Le nom de FICHIER de l'icône du champ « Écriture », pour le rendu image.
 *
 * `iconeModeCarte` rend le markup `<:ktb_msg:123>` d'un emoji d'application :
 * le canevas, lui, ouvre un PNG sur disque. Les deux jeux disent la même chose
 * et ne se remplacent pas l'un l'autre.
 */
const FICHIER_ICONE_MODE: Readonly<Record<ModeEcriture, string>> = {
  everyone: 'ktb_msg',
  inVoice: 'ktb_voice',
  ownerOnly: 'ktb_crown',
  nobody: 'ktb_mute',
};

/** Les valeurs dans l'ordre de la carte en embed :
 *  État, Places, Visibilité, Écriture, Autorisés, Bannis, Réservé. */
function valeursEtat(etat: EtatSalon, nomRoleReserve: string | null, locale: BotLocale): ValeurEtat[] {
  return [
    {
      libelle: m.panel_tempvoice_field_status({}, { locale }),
      valeur: etat.verrouille
        ? m.panel_tempvoice_state_locked({}, { locale })
        : m.panel_tempvoice_state_open({}, { locale }),
      icone: etat.verrouille ? 'ktb_lock' : 'ktb_unlock',
    },
    { libelle: m.panel_tempvoice_field_slots({}, { locale }), valeur: `${etat.occupants} / ${etat.limite > 0 ? etat.limite : '∞'}`, icone: 'ktb_profile' },
    { libelle: m.panel_tempvoice_field_visibility({}, { locale }), valeur: libelleVisibilite(etat.visibilite, locale).libelle, icone: `ktb_${ICONE_VISIBILITE[etat.visibilite]}` },
    { libelle: m.panel_tempvoice_field_chat({}, { locale }), valeur: libelleModeEcriture(etat.modeEcriture, locale).libelle, icone: FICHIER_ICONE_MODE[etat.modeEcriture] },
    { libelle: m.panel_tempvoice_field_allowed({}, { locale }), valeur: String(etat.autorises), icone: 'ktb_check' },
    { libelle: m.panel_tempvoice_field_blocked({}, { locale }), valeur: String(etat.bannis), icone: 'ktb_ban' },
    // Jamais `<@&id>` ici : une image ne résout aucune mention, elle
    // afficherait la syntaxe brute. Le nom du rôle, sinon « Non ».
    {
      libelle: m.panel_tempvoice_field_reserved({}, { locale }),
      valeur: nomRoleReserve ?? m.panel_tempvoice_reserved_no({}, { locale }),
      icone: 'ktb_shield',
    },
  ];
}

/**
 * La carte d'état part-elle en embed à six champs inline, comme aujourd'hui ?
 *
 * `dispositionNative` ne reconnaît que GRID3 en V1, au motif que Discord n'a
 * aucun composant de colonnes en Components V2. C'est exact — mais le panneau
 * LIVRÉ est déjà servi en V2 (`patchV2` convertit tout, sans bascule) avec ces
 * six champs inline et sans aucune image. Le défaut de la base est donc
 * GRID3 + V2, et s'en remettre à `dispositionNative` seul ferait basculer en
 * PNG tous les serveurs déjà en service au simple déploiement — la présentation
 * changerait sans que personne ne l'ait demandé, et chaque réécriture de
 * panneau enverrait ~30 Ko d'image qui n'existaient pas.
 *
 * Règle retenue : l'image n'apparaît que lorsqu'un administrateur a réellement
 * choisi une disposition ou une teinte AUTRE que celle livrée. Les deux
 * comparaisons se font contre `PRESENTATION_PAR_DEFAUT` plutôt que contre des
 * littéraux, pour qu'un changement de défaut n'ait pas à être répercuté ici.
 */
function etatRenduNativement(presentation: ReglagesPresentation): boolean {
  return dispositionNative(presentation)
    || (presentation.disposition === PRESENTATION_PAR_DEFAUT.disposition
      && presentation.teinte === PRESENTATION_PAR_DEFAUT.teinte);
}

/**
 * La carte d'état rendue en image, pour toute disposition que Discord ne sait
 * pas ranger nativement (voir `etatRenduNativement`).
 *
 * ⚠️ Le nom du fichier est NEUF à chaque rendu (`nomFichierEtat` compte) :
 * Discord met les pièces jointes en cache par nom, et réutiliser le même nom
 * ressert l'ancienne image — le réglage paraît alors inopérant.
 */
async function carteEtatImage(
  channel: VoiceChannel,
  etat: EtatSalon,
  presentation: ReglagesPresentation,
  locale: BotLocale,
): Promise<{ embed: EmbedBuilder; piece: AttachmentBuilder }> {
  const nomRole = etat.reserveRoleId
    ? channel.guild?.roles?.cache?.get?.(etat.reserveRoleId)?.name
      ?? m.panel_tempvoice_role_unknown({}, { locale })
    : null;

  const valeurs = valeursEtat(etat, nomRole, locale);
  const png = await rendreEtatPng(valeurs, presentation.disposition, presentation.teinte);
  const nom = nomFichierEtat({
    salonId: channel.id,
    disposition: presentation.disposition,
    teinte: presentation.teinte,
  });

  return {
    embed: carteSansValeurs(etat, locale).setImage(`attachment://${nom}`),
    piece: new AttachmentBuilder(png, { name: nom }),
  };
}

/**
 * Trois portes pour tout le monde, plus une quatrième quand le salon est fermé.
 *
 * Un message Discord ne porte qu'un seul jeu de composants : le propriétaire,
 * un modérateur et un inconnu voient rigoureusement la même rangée. Ce qui
 * varie n'est donc pas la personne mais l'état du salon ; le tri entre les
 * personnes se fait au clic.
 */
function rangeePrincipale(
  etat: EtatSalon,
  demandes: ConfigDemandesAcces,
  locale: BotLocale,
): ActionRowBuilder<MessageActionRowComponentBuilder> {
  const boutons: ButtonBuilder[] = [
    avecIcone(new ButtonBuilder().setCustomId('tempvoice:salon').setLabel(m.panel_tempvoice_tab_channel({}, { locale })).setStyle(ButtonStyle.Secondary), I.settings),
    avecIcone(new ButtonBuilder().setCustomId('tempvoice:membres').setLabel(m.panel_tempvoice_tab_members({}, { locale })).setStyle(ButtonStyle.Secondary), I.profile),
    avecIcone(new ButtonBuilder().setCustomId('tempvoice:propriete').setLabel(m.panel_tempvoice_tab_ownership({}, { locale })).setStyle(ButtonStyle.Secondary), I.crown),
  ];

  // Sur un salon simplement *plein*, demander l'accès ne changerait rien :
  // c'est une place qui manque, pas une permission. Et le bouton n'existe pas
  // du tout tant qu'un administrateur ne l'a pas activé. La règle est dans le
  // service, pas recopiée ici.
  if (boutonDemanderAccesVisible({ verrouille: etat.verrouille, reserve: etat.reserveRoleId !== null }, demandes)) {
    boutons.push(
      avecIcone(
        new ButtonBuilder().setCustomId('tempvoice:demander').setLabel(m.panel_tempvoice_btn_request_access({}, { locale })).setStyle(ButtonStyle.Primary),
        I.unlock,
      ),
    );
  }

  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(...boutons);
}

function rangee(
  ...composants: MessageActionRowComponentBuilder[]
): ActionRowBuilder<MessageActionRowComponentBuilder> {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(...composants);
}

/**
 * Mode FLAT : le message PUBLIC porte tout, et rien ne s'ouvre pour agir.
 *
 * Contraintes de Discord qui dessinent la composition : cinq rangées au plus,
 * cinq boutons par rangée, et un menu occupe sa rangée entière — on ne mélange
 * pas boutons et menu. D'où quatre rangées :
 *
 *   1. les actions du salon : verrou, limite, renommer, réserver, et
 *      « Demander l'accès » quand le salon est fermé (cinq au maximum) ;
 *   2. « Propriété » et « Réglages », qui ouvrent les éphémères existants ;
 *   3. le menu du mode d'écriture ;
 *   4. le menu des membres PRÉSENTS en vocal, omis quand il n'y a personne —
 *      un menu sans option fait rejeter le message entier.
 *
 * ⚠️ AUCUN `UserSelectMenu` ici : pas de recherche dans le serveur, les actions
 * ne visent que les présents. Et le menu des réglages modérateur n'y est pas
 * non plus — il est réservé aux admins, alors que ce message est lu par tout le
 * monde ; le bouton « Réglages » ouvre l'éphémère qui le porte déjà.
 *
 * Les boutons ne sont pas grisés selon la personne : un message public ne porte
 * qu'un seul jeu de composants pour tout le serveur, et c'est le clic qui trie.
 */
function rangeesPlates(
  channel: VoiceChannel,
  etat: EtatSalon,
  demandes: ConfigDemandesAcces,
  locale: BotLocale,
): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  const maintenant = Date.now();
  const quota = quotaRenommage(historiqueRenommage(channel.id), maintenant);

  const actions: ButtonBuilder[] = [
    avecIcone(
      new ButtonBuilder()
        .setCustomId('tempvoice:bascule_verrou')
        .setLabel(etat.verrouille
          ? m.panel_tempvoice_state_locked({}, { locale })
          : m.panel_tempvoice_state_open({}, { locale }))
        .setStyle(etat.verrouille ? ButtonStyle.Danger : ButtonStyle.Success),
      etat.verrouille ? I.lock : I.unlock,
    ),
    avecIcone(
      new ButtonBuilder()
        .setCustomId('tempvoice:limit')
        .setLabel(m.panel_tempvoice_btn_limit({
          value: etat.limite > 0 ? etat.limite : m.panel_tempvoice_limit_unlimited({}, { locale }),
        }, { locale }))
        .setStyle(ButtonStyle.Primary),
      I.profile,
    ),
    // `libelleRenommer` porte déjà son ✏️ : l'icône « renommer » manque au jeu `ktb_`.
    new ButtonBuilder()
      .setCustomId('tempvoice:rename')
      .setLabel(libelleRenommer(quota, maintenant, locale))
      .setStyle(ButtonStyle.Primary)
      .setDisabled(quota.restants === 0),
    avecIcone(
      new ButtonBuilder()
        .setCustomId('tempvoice:reserve')
        .setLabel(libelleReserveGenerique(etat, locale))
        .setStyle(ButtonStyle.Secondary),
      I.shield,
    ),
  ];

  if (boutonDemanderAccesVisible({ verrouille: etat.verrouille, reserve: etat.reserveRoleId !== null }, demandes)) {
    actions.push(
      avecIcone(
        new ButtonBuilder().setCustomId('tempvoice:demander').setLabel(m.panel_tempvoice_btn_request_access({}, { locale })).setStyle(ButtonStyle.Primary),
        I.unlock,
      ),
    );
  }

  const rangees = [
    rangee(...actions),
    rangee(
      avecIcone(
        new ButtonBuilder().setCustomId('tempvoice:propriete').setLabel(m.panel_tempvoice_tab_ownership({}, { locale })).setStyle(ButtonStyle.Secondary),
        I.crown,
      ),
      boutonStatut(locale),
      avecIcone(
        new ButtonBuilder().setCustomId('tempvoice:reglages').setLabel(m.panel_tempvoice_btn_settings({}, { locale })).setStyle(ButtonStyle.Secondary),
        I.settings,
      ),
    ),
    rangee(menuModeEcriture(etat, true, locale)),
    rangee(menuVisibilite(etat, true, locale)),
  ];

  // Les bots occupent des places dans la liste sans qu'aucune action du panneau
  // ait de sens sur eux.
  const presents = [...(channel.members?.values() ?? [])].filter((membre) => !membre.user?.bot);
  if (presents.length > 0) {
    rangees.push(rangee(menuMembresPresents(presents.slice(0, MAX_OPTIONS_MENU), presents.length, locale)));
  }

  return rangees;
}

interface PanneauRendu {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
  /** La carte d'état en image, quand la disposition n'est pas rendue
   *  nativement par Discord. Absente dans le seul cas natif (GRID3 en V1). */
  files?: AttachmentBuilder[];
}

/**
 * Le panneau public, plus les réglages qui ont décidé de sa forme.
 *
 * La présentation ressort avec le rendu parce que les deux appelants en ont
 * besoin pour composer leur charge : le jeu de composants décide s'il faut
 * court-circuiter `patchV2`, et la présence d'une image décide s'il faut vider
 * les anciennes pièces jointes. La glisser dans le rendu lui-même la ferait
 * partir vers Discord comme un champ inconnu.
 */
interface PanneauPublic {
  charge: PanneauRendu;
  presentation: ReglagesPresentation;
  mention: PlacementMention;
}

/**
 * La charge du panneau public avec UNE mention du propriétaire, là où le serveur
 * la veut — à la création comme à chaque réécriture, pour que le panneau garde
 * la même forme.
 *
 * La ligne « Salon de @x » est la description de la carte. Discord ne notifie
 * jamais une mention d'embed : en V1, la notifier demande de la sortir dans le
 * `content`. En V2, `patchV2` la range dans un Text Display, qui notifie selon
 * `allowedMentions`. `message` la retire du panneau : elle est postée à part,
 * au-dessus, par la création.
 */
function chargeAvecMention(panneau: PanneauPublic, proprietaireId: string): Record<string, unknown> {
  const { charge, presentation, mention } = panneau;
  const carte = charge.embeds?.[0] as EmbedBuilder | undefined;
  const ligne = carte?.data.description ?? null;
  if (mention === 'message') carte?.setDescription(null);
  if (mention !== 'panel') return { ...charge, allowedMentions: { parse: [] } };
  if (presentation.composants === 'V1' && ligne) {
    carte?.setDescription(null);
    return { content: ligne, ...charge, allowedMentions: { users: [proprietaireId] } };
  }
  return { ...charge, allowedMentions: { users: [proprietaireId] } };
}

/**
 * LE seul chemin vers la présentation d'un salon donné — le panneau public comme
 * ses sous-panneaux éphémères passent par ici.
 *
 * La règle elle-même n'est pas ici : elle est dans `presentationPourGenerateur`,
 * côté service. Cette fonction ne fait que lui apporter le générateur du salon,
 * et retomber sur le réglage du serveur quand il n'y en a pas à apporter —
 * générateur disparu, configuration illisible, salon d'avant la colonne.
 */
async function presentationDuSalon(
  guildId: string,
  entree: EntreeSalonTemporaire,
  module: Pick<ReglagesModule, 'presentation' | 'presentationParGenerateur'>,
): Promise<ReglagesPresentation> {
  // Économie de lecture, PAS une deuxième règle : interrupteur coupé ou salon
  // sans générateur connu, il n'y a rien à aller chercher.
  // `presentationPourGenerateur` rendrait de toute façon le réglage du serveur
  // dans ces deux cas — ce test ne peut donc jamais changer le résultat.
  if (!module.presentationParGenerateur || !entree.generateurId) return module.presentation;

  const guildConfig = await getCachedGuild(guildId).catch(() => null);
  const generateurs = guildConfig
    ? resolveTempVoiceGenerators(guildConfig as unknown as TempVoiceGuildConfig, guildId)
    : [];

  // `find` peut ne rien rendre : le générateur a pu être retiré de la
  // configuration alors que ses salons vivent encore. L'héritage le traite comme
  // une absence de surcharge, donc le réglage du serveur, sans erreur.
  return presentationPourGenerateur(
    module.presentation,
    generateurs.find((candidat) => candidat.channelId === entree.generateurId),
    module.presentationParGenerateur,
  );
}

/**
 * Le panneau PUBLIC, dans la langue du serveur.
 *
 * C'est ici que la langue est résolue pour tout le rendu public : le salon donne
 * son serveur, donc la cascade `Guild.language` → locale Discord y est lisible.
 * Elle est ensuite passée EN PARAMÈTRE à chaque fonction de rendu — jamais
 * posée dans un état de module : deux serveurs de langues différentes rendent
 * leur panneau dans le même processus, et un état partagé donnerait à l'un la
 * langue de l'autre selon l'ordre des événements.
 */
async function construirePanneau(channel: VoiceChannel, entree: EntreeSalonTemporaire): Promise<PanneauPublic> {
  const guildId = channel.guild?.id ?? '';
  const locale = await resolveGuildLocale(guildId, channel.guild?.preferredLocale ?? null);
  const etat = await lireEtatSalon(channel, entree);
  const demandes = await lireConfigDemandes(guildId);
  const module = await lireReglagesAdmin(guildId);
  const presentation = await presentationDuSalon(guildId, entree, module);
  const mention = module.mentionProprietaire;

  // CLASSIC : les trois portes, exactement comme avant. FLAT : tout sur le
  // message public. Le tri entre les personnes se fait au clic, ici comme là —
  // un message Discord ne porte qu'un seul jeu de composants.
  const components = presentation.mode === 'FLAT'
    ? rangeesPlates(channel, etat, demandes, locale)
    : [rangeePrincipale(etat, demandes, locale)];

  // Le rendu livré (six champs inline) reste celui de tout serveur qui n'a rien
  // réglé : voir `etatRenduNativement`, qui dit pourquoi `dispositionNative` ne
  // suffit pas à le décider seul.
  if (etatRenduNativement(presentation)) {
    return { charge: { embeds: [carteEtat(etat, locale)], components }, presentation, mention };
  }

  try {
    const { embed, piece } = await carteEtatImage(channel, etat, presentation, locale);
    return { charge: { embeds: [embed], components, files: [piece] }, presentation, mention };
  } catch (err) {
    // Un rendu d'image qui échoue ne doit JAMAIS laisser le salon sans panneau :
    // les six champs inline restent lisibles partout, et l'échec se dit.
    logger.warn('TempVoice', `Carte d'état non rendue en image pour ${channel.id}, repli sur les six champs :`, err);
    return { charge: { embeds: [carteEtat(etat, locale)], components }, presentation, mention };
  }
}

/** Boutons des autres messages du bot dans le salon : récupération, demande d'accès, débordement, question d'écriture. */
const ACTIONS_HORS_PANNEAU = /^tempvoice:(reclamer|reclam_annuler|demande_|resa_|leader|ecr_)/;

/** Le composant, ou l'un de ceux qu'il contient (un conteneur V2 en imbrique), vient-il du panneau ? */
function porteLePanneau(composant: unknown): boolean {
  const { customId, components } = composant as { customId?: string | null; components?: unknown[] };
  if (customId?.startsWith('tempvoice:') && !ACTIONS_HORS_PANNEAU.test(customId)) return true;
  return components?.some(porteLePanneau) ?? false;
}

/**
 * Retrouve le message du panneau : l'identifiant mémorisé d'abord, sinon le
 * dernier message du bot qui porte un bouton `tempvoice:`.
 *
 * C'est aussi ce qui rattrape les panneaux déjà postés avant la refonte : ils
 * sont retrouvés à la même enseigne, puis réécrits au premier changement.
 */
async function retrouverPanneau(channel: VoiceChannel, entree: EntreeSalonTemporaire): Promise<Message | null> {
  if (entree.panneauId) {
    const connu = await channel.messages?.fetch(entree.panneauId).catch(() => null);
    if (connu) return connu;
    entree.panneauId = undefined;
  }

  const recents = await channel.messages?.fetch({ limit: 25 }).catch(() => null);
  if (!recents) return null;

  const moiId = channel.client?.user?.id;
  for (const [, message] of recents) {
    if (moiId && message.author?.id !== moiId) continue;
    if (message.components?.some(porteLePanneau)) {
      entree.panneauId = message.id;
      return message;
    }
  }
  return null;
}

/**
 * Le bot garde le droit d'écrire dans le salon, quel que soit le mode.
 *
 * Il n'a aucune surcharge à lui : son droit d'écrire vient de `@everyone`, que
 * trois des quatre modes refusent, et que le verrou refuse aussi. Le bot se
 * muselait donc lui-même, et ne pouvait plus poster ni panneau, ni avis, ni
 * carte de décision — dans un salon dont il est pourtant le seul à tenir
 * l'affichage.
 */
async function assurerBotPeutEcrire(channel: VoiceChannel): Promise<void> {
  const moi = channel.guild?.members?.me;
  if (!moi?.id) return;

  // On n'agit que sur un constat, jamais sur une supposition : sans lecture des
  // permissions effectives, poser une surcharge reviendrait a ecrire au hasard.
  const effectives = channel.permissionsFor?.(moi);
  if (!effectives || effectives.has(PermissionFlagsBits.SendMessages)) return;

  await poserSurcharge(channel, moi.id, { SendMessages: true });
}

/** La surcharge en cache ouvre déjà la vue et la connexion : l'écrire de nouveau serait un appel inutile. */
function entreeDejaOuverte(channel: VoiceChannel, id: string): boolean {
  const allow = channel.permissionOverwrites.cache.get(id)?.allow;
  return Boolean(allow?.has(PermissionFlagsBits.ViewChannel) && allow.has(PermissionFlagsBits.Connect));
}

/**
 * Le staff garde toujours l'entrée d'un salon fermé à @everyone : chaque rôle
 * staff configuré reçoit une surcharge d'entrée. L'acteur n'en reçoit une à son
 * nom que si ni un rôle staff ni le droit d'administrateur ne le fait déjà
 * entrer : sinon elle le compterait parmi les « autorisés » du salon.
 * Une surcharge qui ouvre déjà l'entrée est laissée telle quelle.
 * Rien n'est retiré au déverrouillage : l'entrée du staff ne gêne personne.
 */
async function garderEntreeStaff(channel: VoiceChannel, acteurId?: string | null): Promise<void> {
  const config = await getCachedGuild(channel.guild.id);
  const entree = { ViewChannel: true, Connect: true };
  const roles = new Set(
    [config?.baseStaffRoleId, config?.moderatorRoleId, config?.testStaffRoleId]
      .filter((id): id is string => Boolean(id) && id !== channel.guild.id),
  );

  for (const roleId of roles) {
    if (entreeDejaOuverte(channel, roleId)) continue;
    await channel.permissionOverwrites
      .edit(roleId, entree, { type: OverwriteType.Role })
      .catch((err: unknown) => logger.warn('TempVoice', `Entrée du staff refusée sur ${channel.id} pour ${roleId} :`, err));
  }

  if (!acteurId || acteurId === tempChannels.get(channel.id)?.creatorId || entreeDejaOuverte(channel, acteurId)) return;

  // Acteur introuvable : on pose, ne pas pouvoir prouver son entrée vaut mieux que de le laisser dehors.
  const acteur = channel.guild.members.cache.get(acteurId)
    ?? await channel.guild.members.fetch(acteurId).catch(() => null);
  const entreDeLuiMeme = acteur
    && (acteur.permissions.has(PermissionFlagsBits.Administrator) || [...roles].some((id) => acteur.roles.cache.has(id)));
  if (!entreDeLuiMeme) await poserSurcharge(channel, acteurId, entree);
}

/** Salons dont le panneau est déjà en V2 alors que le réglage demande V1 :
 *  signalé une fois, pas à chaque réécriture (le panneau se réécrit en rafale). */
const v1ImpossibleSignale = new Set<string>();

async function reecrirePanneau(channel: VoiceChannel): Promise<void> {
  const entree = tempChannels.get(channel.id);
  if (!entree) return;

  const message = await retrouverPanneau(channel, entree);
  if (!message) return;

  await relireSalon(channel);

  const panneau = await construirePanneau(channel, entree);
  const { presentation } = panneau;

  // Le panneau est posté une fois, à la création du salon, et **seulement mis à
  // jour** ensuite. Il n'est jamais supprimé ni reposté : une suppression suivie
  // d'un envoi qui échoue laisse le salon sans aucun panneau, et l'envoi échoue
  // précisément quand le chat est fermé. Éditer son propre message, lui,
  // n'exige aucune permission d'écriture — c'est le chemin qui tient toujours.
  //
  // La mention est replacée à chaque fois, au même endroit qu'à la création :
  // une édition remplace tout le message. Une édition ne notifie jamais.
  // ⚠️ `attachments: []` est indispensable, image ou non : sur une ÉDITION,
  // Discord CONSERVE les pièces jointes du message. Sans cette liste vide,
  // l'ANCIENNE image reste affichée à côté de la nouvelle carte — le panneau
  // montre alors deux états, dont un faux.
  const charge2: Record<string, unknown> = { ...chargeAvecMention(panneau, entree.creatorId), attachments: [] };

  if (presentation.composants === 'V1') {
    if (messageEstV2(message)) {
      // CONTRAINTE DURE de l'API Discord : le drapeau IsComponentsV2 ne se
      // RETIRE pas d'un message existant (voir `messageEstV2`). Le panneau se
      // réécrit en place et ne se repose jamais : tenter l'édition en V1 la
      // ferait refuser, et le panneau resterait figé sur un état périmé. On
      // garde donc V2 pour CE message — le réglage V1 prendra effet au
      // prochain panneau créé.
      if (!v1ImpossibleSignale.has(channel.id)) {
        v1ImpossibleSignale.add(channel.id);
        logger.warn('TempVoice', `Panneau de ${channel.id} déjà en Components V2 : le réglage V1 ne s'appliquera qu'au prochain salon (le drapeau IsComponentsV2 ne se retire pas).`);
      }
    } else {
      // La charge repart telle quelle : ni conversion, ni drapeau ajouté. La
      // marque ne vaut que pour CE message — aucune autre commande du bot ne
      // change de rendu.
      // Sans ligne de mention, l'ancienne resterait : une édition garde le `content` qu'on ne vide pas.
      charge2.content ??= null;
      sansConversionV2(charge2);
    }
  }

  await message.edit(charge2).catch((err: unknown) => {
    logger.warn('TempVoice', `Le panneau de ${channel.id} n'a pas pu être mis à jour :`, err);
  });
}


// ─────────────────────────────────────────────────────────────────────────────
// Mode d'écriture : application sur Discord
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Qui est connecté au salon, d'après les états vocaux. `channel.members` ne
 * garde que les membres déjà en cache : un absent du cache n'y figure pas, et
 * le mode « ceux qui sont en vocal » l'oubliait sans trace.
 */
function presentsDuSalon(channel: VoiceChannel): string[] {
  const etats = channel.guild?.voiceStates?.cache;
  const ids = etats ? [...etats.values()].filter((etat) => etat.channelId === channel.id).map((etat) => etat.id) : [];
  return [...new Set([...ids, ...(channel.members?.keys() ?? [])])];
}

/** Valeur de `SendMessages` portée par une surcharge : accordé, refusé ou non réglé. */
function bitEcriture(surcharge: { allow?: { has(bit: bigint): boolean }; deny?: { has(bit: bigint): boolean } } | undefined): boolean | null {
  if (surcharge?.deny?.has(PermissionFlagsBits.SendMessages)) return false;
  if (surcharge?.allow?.has(PermissionFlagsBits.SendMessages)) return true;
  return null;
}

/** Ce que la catégorie règle pour cette cible ; `null` si elle ne dit rien. */
function ecritureDeLaCategorie(channel: VoiceChannel, cibleId: string): boolean | null {
  return restoreFromCategory({ SendMessages: null }, categoryOverwriteFor(channel, cibleId)).SendMessages ?? null;
}

/** Les membres dont l'écriture est une exception de la fiche : aucun mode n'y touche. */
function membresEnException(entree: EntreeSalonTemporaire): Set<string> {
  return new Set(Object.keys(entree.exceptionsEcriture ?? {}));
}

/**
 * Rôles dont l'écriture suit la règle du salon : tous ceux que le salon ou sa
 * catégorie surchargent, sauf @everyone (réglé à part), les rôles qui ont
 * Administrateur (jamais touchés), les rôles gérés (bots) et `exclus` (rôles
 * autorisés d'office, rôle réservé : leur règle est ailleurs). Un rôle hors
 * cache n'est pas touché : rien ne dit qu'il n'est pas administrateur.
 */
function rolesSoumisALaRegle(channel: VoiceChannel, exclus: ReadonlySet<string>): string[] {
  const guild = channel.guild;
  const everyoneId = guild?.id ?? '';
  const ids = new Set<string>();
  for (const surcharges of [channel.permissionOverwrites?.cache, channel.parent?.permissionOverwrites?.cache]) {
    for (const [id, surcharge] of surcharges ?? []) {
      if ((surcharge as { type?: number }).type === OverwriteType.Role) ids.add(id);
    }
  }
  return [...ids].filter((id) => {
    if (id === everyoneId || exclus.has(id)) return false;
    const role = guild?.roles?.cache?.get(id);
    return Boolean(role) && !role!.managed && !role!.permissions.has(PermissionFlagsBits.Administrator);
  });
}

/** Rôles dont l'écriture ne suit pas la règle générale : autorisés d'office et rôle réservé. */
async function rolesHorsRegle(channel: VoiceChannel, guildId: string, entree: EntreeSalonTemporaire): Promise<Set<string>> {
  const exclus = new Set(await rolesAutoriseDOffice(channel, guildId, entree));
  const reserve = await roleReserve(channel.id);
  if (reserve) exclus.add(reserve);
  return exclus;
}

/**
 * Pose la règle d'écriture sur chaque rôle soumis : la valeur de la catégorie
 * en « Hérité » ; dans les autres modes, où @everyone dit seul si « les
 * membres » écrivent, l'accord d'un rôle est effacé mais son REFUS reste : il
 * peut être une sanction (« Muted »), que le bot ne lève jamais. Seul
 * `SendMessages` change, et seulement là où il diffère : l'entrée et la vue des
 * rôles restent intactes.
 * Renvoie ce qui a changé.
 */
async function reglerEcritureDesRoles(
  channel: VoiceChannel,
  roles: readonly string[],
  herite: boolean,
): Promise<ChangementEcriture[]> {
  const changes: ChangementEcriture[] = [];
  for (const roleId of roles) {
    const avant = bitEcriture(channel.permissionOverwrites.cache.get(roleId));
    const apres = herite ? ecritureDeLaCategorie(channel, roleId) : avant === false ? false : null;
    if (avant === apres) continue;
    const pose = await channel.permissionOverwrites
      .edit(roleId, { SendMessages: apres }, { type: OverwriteType.Role })
      .then(() => true)
      .catch((err: unknown) => {
        logger.warn('TempVoice', `Écriture du rôle ${roleId} non réglée sur ${channel.id} :`, err);
        return false;
      });
    if (pose) changes.push({ cibleId: roleId, avant, apres });
  }
  return changes;
}

interface ChangementEcriture { cibleId: string; avant: boolean | null; apres: boolean | null }

/** Le mode mémorisé, sinon celui que portent les surcharges. Aucune lecture de base :
 *  ce chemin est sur la route d'un `VoiceStateUpdate`, qui arrive en rafale. */
export function modeDuSalon(channel: VoiceChannel, entree: EntreeSalonTemporaire): ModeEcriture {
  if (entree.modeEcriture) return entree.modeEcriture;
  const surcharges = channel.permissionOverwrites?.cache;
  const everyoneId = channel.guild?.id ?? '';
  return deduireModeEcriture(
    everyoneId ? surcharges?.get(everyoneId) : undefined,
    surcharges?.get(entree.creatorId),
    everyonePeutEcrire(channel),
  );
}

/** Écrit une surcharge nominative, et ne marque l'origine que si Discord a accepté :
 *  marquer d'abord ferait croire à une surcharge qui n'existe pas. */
async function poserSurcharge(
  channel: VoiceChannel,
  membreId: string,
  patch: Record<string, boolean | null>,
): Promise<boolean> {
  return channel.permissionOverwrites
    .edit(membreId, patch, { type: OverwriteType.Member })
    .then(() => true)
    .catch((err: unknown) => {
      logger.warn('TempVoice', `Surcharge refusée sur ${channel.id} pour ${membreId} :`, err);
      return false;
    });
}

/**
 * Quelqu'un entre dans le salon.
 *
 * Toute la règle est dans `decisionEntreeVocal` : hors mode « ceux qui sont en
 * vocal », rien ne se passe ; et une autorisation explicite n'est jamais
 * rétrogradée en présence.
 */
async function appliquerEntreeVocale(channel: VoiceChannel, membreId: string): Promise<void> {
  const entree = tempChannels.get(channel.id);
  if (!entree) return;
  const guildId = channel.guild?.id ?? '';

  if (membreId === entree.creatorId) {
    entree.departProprietaireA = undefined;
    annulerPropriete(channel, 'retour');
  }

  // Décidé DANS la file du salon : un changement de mode en cours y passe
  // d'abord, et l'entrée se lit alors dans le mode qu'il vient de poser.
  await serializeByChannel(channel.id, async () => {
    if (entree.exceptionsEcriture?.[membreId] !== undefined) return;
    const decision = decisionEntreeVocal(
      modeDuSalon(channel, entree),
      originesSurcharge.origine(guildId, channel.id, membreId),
      bitEcriture(channel.permissionOverwrites?.cache?.get(membreId)) === true,
    );
    if (decision.action !== 'poser') return;
    const posee = await poserSurcharge(channel, membreId, decision.patch);
    if (posee) originesSurcharge.marquer(guildId, channel.id, membreId, decision.origine);
  });

  planifierRafraichissementPanneau(channel);
}

/**
 * Quelqu'un quitte le salon. C'est ici que l'origine paie : « Autoriser » écrit
 * exactement la même surcharge que la présence, et l'effacer au départ
 * supprimerait un droit donné à la main.
 */
async function appliquerSortieVocale(channel: VoiceChannel, membreId: string): Promise<void> {
  const entree = tempChannels.get(channel.id);
  if (!entree) return;
  const guildId = channel.guild?.id ?? '';

  if (membreId === entree.creatorId) entree.departProprietaireA = Date.now();
  oublierSousPanneaux(channel.id, membreId);

  await serializeByChannel(channel.id, async () => {
    if (entree.exceptionsEcriture?.[membreId] !== undefined) return;
    const decision = decisionSortieVocal(
      modeDuSalon(channel, entree),
      originesSurcharge.origine(guildId, channel.id, membreId),
    );
    if (decision.action !== 'retirer') return;
    const retiree = await poserSurcharge(channel, membreId, decision.patch);
    if (retiree && !decision.garderOrigine) originesSurcharge.oublier(guildId, channel.id, membreId);
  });

  if (membreId === entree.creatorId) {
    // La passation est un confort : son échec ne doit pas interrompre la sortie.
    await proposerPassation(channel, entree).catch((err: unknown) => {
      logger.warn('TempVoice', `Passation impossible sur ${channel.id} :`, err);
    });
  }

  planifierRafraichissementPanneau(channel);
}

/**
 * Une autorisation d'accès (Autoriser, demande acceptée, réservation à un rôle
 * ou à des membres) n'accorde l'écriture que si le mode mémorisé la laisse :
 * jamais en « Personne » ; en « Moi seul », seulement au propriétaire ; en
 * « ceux qui sont en vocal », la présence décide, et seul le propriétaire
 * connecté garde la sienne. Le patch perd alors `SendMessages`.
 * Copie, le patch d'origine reste lisible pour savoir s'il était complet.
 */
function sansEcritureSiChatReserve<T extends Record<string, unknown>>(
  patch: T,
  entree: EntreeSalonTemporaire,
  proprietaire = false,
  present = true,
): T {
  const reserve = entree.modeEcriture === 'nobody'
    || (entree.modeEcriture === 'ownerOnly' && !proprietaire)
    || (entree.modeEcriture === 'inVoice' && (!proprietaire || !present));
  if (!reserve) return patch;
  const copie = { ...patch };
  delete copie.SendMessages;
  return copie;
}

/**
 * Le patch d'« Autoriser » pour un membre : l'exception de sa fiche décide de
 * son écriture, sinon la règle du mode (`sansEcritureSiChatReserve`).
 */
function patchAutorisation<T extends Record<string, unknown>>(patch: T, entree: EntreeSalonTemporaire, membreId: string): T {
  const exception = entree.exceptionsEcriture?.[membreId];
  return exception === undefined ? sansEcritureSiChatReserve(patch, entree) : { ...patch, SendMessages: exception };
}

/** Rôles que le générateur du salon autorise d'office (repli : le générateur principal). */
async function politiqueDuGenerateur(guildId: string, entree: EntreeSalonTemporaire): Promise<TempVoicePolicy | null> {
  const config = guildId ? await getCachedGuild(guildId).catch(() => null) : null;
  if (!config) return null;
  const generateurs = resolveTempVoiceGenerators(config as unknown as TempVoiceGuildConfig, guildId);
  return (generateurs.find((candidat) => candidat.channelId === entree.generateurId)
    ?? generateurs.find((candidat) => candidat.primary))?.policy ?? null;
}

async function rolesAutoriseDOffice(channel: VoiceChannel, guildId: string, entree: EntreeSalonTemporaire): Promise<string[]> {
  const policy = await politiqueDuGenerateur(guildId, entree);
  // Seuls les rôles déjà surchargés sur le salon sont réglés : un rôle ajouté
  // depuis ou posé par un autre générateur ne reçoit pas de surcharge neuve.
  return (policy?.autoAllowRoleIds ?? [])
    .filter((id) => id !== guildId && channel.permissionOverwrites.cache.has(id));
}

/**
 * Surcharge du propriétaire pour un mode. En « ceux qui sont en vocal », le
 * propriétaire connecté écrit par sa présence : lui poser le refus du mode
 * l'écraserait, il reçoit l'écriture (hors refus nommé de la catégorie).
 */
function surchargeProprietaire(
  channel: VoiceChannel,
  entree: EntreeSalonTemporaire,
  mode: ModeEcriture,
  surcharges: ReturnType<typeof surchargesModeEcriture>,
): Record<string, boolean | null> {
  return mode === 'inVoice' && channel.members?.has(entree.creatorId)
    ? ownerChatPatch(true, categoryOverwriteFor(channel, entree.creatorId))
    : surcharges.proprietaire;
}

/**
 * Rétablit le mode mémorisé, quel qu'il soit, comme seule source des bits
 * d'écriture de @everyone et du propriétaire : le verrou coupe l'un et rend
 * l'autre écrivain, et sans ce retour le panneau affiche un mode que le salon
 * n'a plus. Sans mode mémorisé, rien n'est posé ici : la catégorie décide.
 * Renvoie `true` si posé.
 */
async function rendreEcritureAuMode(channel: VoiceChannel, entree: EntreeSalonTemporaire): Promise<boolean> {
  if (!entree.modeEcriture) return false;
  const guildId = channel.guild?.id ?? '';
  const surcharges = surchargesModeEcriture(
    entree.modeEcriture,
    categoryOverwriteFor(channel, guildId),
    categoryOverwriteFor(channel, entree.creatorId),
  );
  // Le propriétaire d'abord : dans l'ordre inverse, un appel refusé entre les deux le laisserait muet chez lui.
  await channel.permissionOverwrites.edit(
    entree.creatorId,
    surchargeProprietaire(channel, entree, entree.modeEcriture, surcharges),
  );
  await channel.permissionOverwrites.edit(guildId, surcharges.everyone);
  return true;
}

/** Le patch de réouverture de @everyone, sans `SendMessages` quand le mode mémorisé le pose juste après. */
function patchReouverture(
  patch: Readonly<Record<string, boolean | null>>,
  channel: VoiceChannel,
  entree: EntreeSalonTemporaire,
): Record<string, boolean | null> {
  const restaure = restoreFromCategory(patch, categoryOverwriteFor(channel, channel.guild?.id ?? ''));
  if (entree.modeEcriture) delete restaure.SendMessages;
  return restaure;
}

/**
 * Change le mode d'écriture.
 *
 * Deux surcharges seulement (@everyone et le propriétaire) suffisent à trois des
 * quatre modes ; le quatrième demande en plus de poser les présents ou de
 * retirer ce qui ne sert plus, ce que `transitionModeEcriture` énumère.
 */
function appliquerModeEcriture(
  channel: VoiceChannel,
  entree: EntreeSalonTemporaire,
  nouveau: ModeEcriture | typeof MODE_HERITE,
): Promise<void> {
  // Dans la file du salon : une entrée en vocal pendant la pose attend la fin,
  // puis se lit dans le nouveau mode. Sans elle, l'arrivant était lu dans
  // l'ancien mode et oublié par la liste des présents déjà prise.
  return serializeByChannel(channel.id, () => poserModeEcriture(channel, entree, nouveau));
}

async function poserModeEcriture(
  channel: VoiceChannel,
  entree: EntreeSalonTemporaire,
  nouveau: ModeEcriture | typeof MODE_HERITE,
): Promise<void> {
  const guildId = channel.guild?.id ?? '';
  const ancien = modeDuSalon(channel, entree);
  const herite = nouveau === MODE_HERITE;

  // Les surcharges nominatives decident de qui doit se taire : les lire perimees
  // laisserait ecrire quelqu'un qu'on vient tout juste d'autoriser.
  await relireSalon(channel);

  // « Hérité » recopie la règle de la catégorie : un salon créé avec ses propres
  // surcharges n'est plus synchronisé avec elle, et effacer le bit le rendait
  // aux droits du serveur, pas à la catégorie. Le verrou garde son refus.
  const verrouille = Boolean(channel.permissionOverwrites.cache.get(guildId)?.deny?.has(PermissionFlagsBits.Connect));
  const surcharges = herite
    ? {
        everyone: { SendMessages: verrouille ? false : ecritureDeLaCategorie(channel, guildId) },
        proprietaire: { SendMessages: ecritureDeLaCategorie(channel, entree.creatorId) },
      }
    : surchargesModeEcriture(
        nouveau,
        categoryOverwriteFor(channel, guildId),
        categoryOverwriteFor(channel, entree.creatorId),
      );
  const exceptions = membresEnException(entree);
  const presents = presentsDuSalon(channel).filter((id) => !exceptions.has(id));
  const ecrivent = new Set(
    [...(channel.permissionOverwrites?.cache ?? [])]
      // Le propriétaire se pose toujours : sa marque de présence le rend muet au départ.
      .filter(([id, surcharge]) => id !== entree.creatorId && bitEcriture(surcharge) === true)
      .map(([id]) => id),
  );
  const transition = transitionModeEcriture(
    ancien,
    herite ? 'everyone' : nouveau,
    presents,
    originesSurcharge.originesDuSalon(guildId, channel.id),
    ecrivent,
  );
  const surchargeDuProprietaire = herite
    ? surcharges.proprietaire
    : surchargeProprietaire(channel, entree, nouveau, surcharges as ReturnType<typeof surchargesModeEcriture>);

  // Le propriétaire d'abord, @everyone ensuite : dans l'ordre inverse, un appel
  // refusé entre les deux le laisserait muet chez lui.
  // Présent, le propriétaire reçoit son écriture de la transition (elle la marque
  // comme présence) : la poser deux fois doublerait l'appel.
  if (!(nouveau === 'inVoice' && transition.aPoser.includes(entree.creatorId))) {
    await channel.permissionOverwrites.edit(entree.creatorId, surchargeDuProprietaire);
  }
  await channel.permissionOverwrites.edit(guildId, surcharges.everyone);

  // Les rôles autorisés d'office suivent la même règle qu'à la création : ils
  // écrivent dans tous les modes sauf « Personne », hors refus nommé de la catégorie.
  const rolesOffice = await rolesAutoriseDOffice(channel, guildId, entree);
  for (const roleId of rolesOffice) {
    const ecriture = nouveau === 'nobody'
      ? false
      : ownerChatPatch(true, categoryOverwriteFor(channel, roleId)).SendMessages;
    await channel.permissionOverwrites
      .edit(roleId, { SendMessages: ecriture }, { type: OverwriteType.Role })
      .catch((err: unknown) => logger.warn('TempVoice', `Écriture du rôle ${roleId} non réglée sur ${channel.id} :`, err));
  }

  // Le rôle réservé a reçu `SendMessages` à la réservation (en « Tout le monde »).
  // Dans les modes qui refusent l'écriture à @everyone, il ne la garde pas, sauf
  // s'il est aussi autorisé d'office (réglé juste au-dessus) ; en « ceux qui sont
  // en vocal », la présence de ses membres décide. Le bit est effacé, pas refusé.
  const reserve = await roleReserve(channel.id);
  if (nouveau === 'ownerOnly' || nouveau === 'nobody' || nouveau === 'inVoice') {
    if (reserve && !rolesOffice.includes(reserve)) {
      await channel.permissionOverwrites
        .edit(reserve, { SendMessages: null }, { type: OverwriteType.Role })
        .catch((err: unknown) => logger.warn('TempVoice', `Écriture du rôle réservé ${reserve} non retirée sur ${channel.id} :`, err));
    }
  }

  // La règle se lit par rôle : @everyone dit si « les membres » écrivent, et les
  // autres rôles (hors administrateurs) n'y ajoutent aucun accord ; un refus de
  // rôle reste (sanction). En « Hérité », chacun reprend la valeur de la catégorie.
  await reglerEcritureDesRoles(
    channel,
    rolesSoumisALaRegle(channel, new Set([...rolesOffice, ...(reserve ? [reserve] : [])])),
    herite,
  );

  // « Moi seul », « Personne » et « ceux qui sont en vocal » refusent
  // `SendMessages` a @everyone - le bot compris, faute de surcharge a lui.
  await assurerBotPeutEcrire(channel);

  for (const membreId of transition.aPoser) {
    const posee = await poserSurcharge(channel, membreId, { SendMessages: true });
    if (posee) originesSurcharge.marquer(guildId, channel.id, membreId, 'presence');
  }
  for (const membreId of transition.aRetirer) {
    // Le propriétaire a reçu son écriture du patch ci-dessus (« Moi seul ») :
    // la lui retirer ici le rendrait muet. Seule sa marque de présence part.
    if (membreId === entree.creatorId) {
      originesSurcharge.oublier(guildId, channel.id, membreId);
      continue;
    }
    const retiree = await poserSurcharge(channel, membreId, { SendMessages: null });
    if (retiree) originesSurcharge.oublier(guildId, channel.id, membreId);
  }

  // Une surcharge nominative prime sur @everyone : sans ce passage, « Personne »
  // laissait ecrire tous ceux qui avaient ete autorises. Seul le bit d'ecriture
  // part - la personne reste autorisee a entrer.
  for (const membreId of herite ? [] : membresAReduireAuSilence(
    nouveau,
    surchargesMembresLues(channel, entree.creatorId).filter((lue) => !exceptions.has(lue.userId)),
    presents,
  )) {
    const retiree = await poserSurcharge(channel, membreId, { SendMessages: null });
    // La marque part avec le droit : sans cela, revenir en vocal ne reposerait
    // aucune surcharge - le registre croirait le droit deja accorde.
    if (retiree) originesSurcharge.oublier(guildId, channel.id, membreId);
  }

  if (herite) delete entree.modeEcriture;
  else entree.modeEcriture = nouveau;

  // La mémoire du salon meurt avec le process. Sans cette ligne, « ceux qui
  // sont en vocal » redevient au redémarrage un mode déduit - et les surcharges
  // de présence qu'il avait posées n'ont plus personne pour les retirer.
  // Une base indisponible ne doit pas faire échouer le clic : le mode est
  // appliqué sur Discord, c'est l'essentiel.
  try {
    await prisma.tempVoiceChannel.update({ where: { id: channel.id }, data: { writeMode: herite ? null : nouveau } });
  } catch (err) {
    logger.warn('TempVoice', `Mode d'écriture non persisté pour ${channel.id} :`, err);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// « Hérité » suit la catégorie
// ─────────────────────────────────────────────────────────────────────────────

/** Balayage de rattrapage : un changement de catégorie manqué (bot hors ligne, redémarrage). */
export const BALAYAGE_ECRITURE_MS = 5 * 60 * 1000;
let balayageEcriture: ReturnType<typeof setInterval> | null = null;

/**
 * Une seule réconciliation à la fois, tous serveurs confondus : quinze salons
 * dans une catégorie modifiée font quinze salons traités l'un après l'autre,
 * jamais quinze rafales d'appels simultanées.
 */
let fileReconciliation: Promise<unknown> = Promise.resolve();
function enFileReconciliation<T>(tache: () => Promise<T>): Promise<T> {
  const suivante = fileReconciliation.then(tache, tache);
  fileReconciliation = suivante.catch(() => undefined);
  return suivante;
}

/**
 * Recopie sur un salon « Hérité » la règle d'écriture de sa catégorie, pour
 * @everyone et pour les rôles soumis à la règle — `SendMessages` seulement, et
 * seulement là où le salon diffère. Un salon créé avec ses propres surcharges
 * n'est plus synchronisé avec sa catégorie : sans cette recopie, un changement
 * de la catégorie ne l'atteignait jamais. Un salon dont le mode est mémorisé,
 * ou verrouillé (le verrou refuse l'écriture), n'est pas touché pour @everyone.
 */
async function reconcilierEcritureHeritee(channel: VoiceChannel, entree: EntreeSalonTemporaire): Promise<ChangementEcriture[]> {
  if (entree.modeEcriture || !channel.parent) return [];
  const guildId = channel.guild?.id ?? '';
  const changes: ChangementEcriture[] = [];

  const surchargeEveryone = channel.permissionOverwrites.cache.get(guildId);
  if (!surchargeEveryone?.deny?.has(PermissionFlagsBits.Connect)) {
    const avant = bitEcriture(surchargeEveryone);
    const apres = ecritureDeLaCategorie(channel, guildId);
    if (avant !== apres) {
      const pose = await channel.permissionOverwrites
        .edit(guildId, { SendMessages: apres }, { type: OverwriteType.Role })
        .then(() => true)
        .catch((err: unknown) => {
          logger.warn('TempVoice', `Écriture de @everyone non réalignée sur ${channel.id} :`, err);
          return false;
        });
      if (pose) changes.push({ cibleId: guildId, avant, apres });
    }
  }

  const roles = rolesSoumisALaRegle(channel, await rolesHorsRegle(channel, guildId, entree));
  changes.push(...await reglerEcritureDesRoles(channel, roles, true));
  return changes;
}

/** `@everyone — peut écrire`, une ligne par cible. */
function lignesEcriture(changes: readonly ChangementEcriture[], guildId: string, cote: 'avant' | 'apres', locale: BotLocale): string {
  const L = { locale };
  const valeur = (v: boolean | null) => (v === true
    ? m.log_tempvoice_val_chat_allow({}, L)
    : v === false ? m.log_tempvoice_val_chat_deny({}, L) : m.log_tempvoice_val_chat_unset({}, L));
  return changes.map((c) => `**${c.cibleId === guildId ? '@everyone' : `<@&${c.cibleId}>`}** — ${valeur(c[cote])}`).join('\n');
}

/**
 * Une vague : chaque salon temporaire « Hérité » de la catégorie, l'un après
 * l'autre, dans sa propre file. Une seule ligne de journal pour la catégorie,
 * avec les salons ajustés et la règle avant → après (dédoublonnée par cible).
 */
async function reconcilierCategorie(guild: DiscordGuild, categorieId: string): Promise<number> {
  return enFileReconciliation(async () => {
    const salons = [...tempChannels.entries()]
      .map(([id, entree]) => ({ salon: guild.channels.cache.get(id), entree }))
      .filter((x): x is { salon: VoiceChannel; entree: EntreeSalonTemporaire } =>
        x.salon?.type === ChannelType.GuildVoice && x.salon.parentId === categorieId && !x.entree.modeEcriture);
    const ajustes: string[] = [];
    const parCible = new Map<string, ChangementEcriture>();
    for (const { salon, entree } of salons) {
      const changes = await serializeByChannel(salon.id, () => reconcilierEcritureHeritee(salon, entree))
        .catch((err: unknown) => {
          logger.warn('TempVoice', `Salon ${salon.id} non réaligné sur sa catégorie :`, err);
          return [] as ChangementEcriture[];
        });
      if (changes.length === 0) continue;
      ajustes.push(salon.id);
      for (const c of changes) if (!parCible.has(c.cibleId)) parCible.set(c.cibleId, c);
      planifierRafraichissementPanneau(salon);
    }
    if (ajustes.length === 0) return 0;

    const locale = await resolveGuildLocale(guild.id, guild.preferredLocale ?? null);
    const L = { locale };
    const changes = [...parCible.values()];
    await envoyerJournalVocal({
      guild,
      locale,
      salonId: categorieId,
      parentId: categorieId,
      acteur: null,
      libelle: m.log_tempvoice_category_resync({}, L),
      champs: [
        { name: m.log_tempvoice_field_reason({}, L), value: m.log_tempvoice_reason_category_changed({}, L), inline: true },
        { name: m.log_tempvoice_field_adjusted_channels({}, L), value: ajustes.map((id) => `<#${id}>`).join(', '), inline: false },
        { name: m.log_tempvoice_field_before({}, L), value: lignesEcriture(changes, guild.id, 'avant', locale), inline: false },
        { name: m.log_tempvoice_field_after({}, L), value: lignesEcriture(changes, guild.id, 'apres', locale), inline: false },
      ],
    });
    return ajustes.length;
  });
}

/** Les catégories des salons temporaires « Hérité » encore vivants, serveur par serveur. */
export async function balayerEcritureHeritee(client: Client): Promise<number> {
  let ajustes = 0;
  for (const guild of client.guilds.cache.values()) {
    if (guild.available === false) continue;
    const categories = new Set<string>();
    for (const [id, entree] of tempChannels) {
      const salon = guild.channels.cache.get(id);
      if (salon?.type === ChannelType.GuildVoice && salon.parentId && !entree.modeEcriture) categories.add(salon.parentId);
    }
    for (const categorieId of categories) ajustes += await reconcilierCategorie(guild, categorieId);
  }
  return ajustes;
}

/** Arrête le balayage périodique (arrêt du processus, fin des tests). */
export function arreterBalayageEcriture(): void {
  if (balayageEcriture) clearInterval(balayageEcriture);
  balayageEcriture = null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Sous-panneaux éphémères
// ─────────────────────────────────────────────────────────────────────────────

/** Actions ouvertes à qui n'est ni propriétaire ni staff. Les MP (écriture,
 *  passation) revoient eux-mêmes le propriétaire : un ancien y lit pourquoi rien ne change. */
const ACTIONS_OUVERTES = new Set(['claim', 'reclamer', 'demander', 'propriete', 'leader', 'ecr_appliquer', 'ecr_garder', 'ecr_jamais']);

interface ContextePanneau {
  role: RoleAgissant;
  reglages: ReglagesAdmin;
  /**
   * La langue du serveur, résolue une fois par interaction et descendue
   * explicitement jusqu'au rendu.
   *
   * Dans le contexte et non dans un état de module : deux serveurs de langues
   * différentes cliquent dans le même processus, et un état partagé rendrait
   * l'un dans la langue de l'autre selon l'ordre des événements.
   */
  locale: BotLocale;
  /** Réglage admin : un seul éphémère réécrit sur place, avec un bouton
   *  « Retour », plutôt qu'un message de plus à chaque action. */
  panneauCompact: boolean;
  /** Rôles proposés à la réservation, et sort de ceux qui restent sans le rôle. */
  reservation: ConfigReservation;
  /** Ce que le dashboard a réglé pour les demandes d'accès : qui répond, où, et
   *  avec quels délais. Membre du contexte pour qu'aucun appelant ne l'oublie. */
  demandes: ConfigDemandesAcces;
  /** Les cinq réglages de présentation du serveur, tels que la base les porte. */
  presentation: ReglagesPresentation;
  /**
   * Ce que « Réserver » doit faire pour la personne qui clique.
   *
   * Calculé une seule fois, par `planReservation` : aucune de ses règles n'est
   * recopiée ici. Il dépend de qui clique, donc il est dans le contexte de
   * l'interaction et jamais dans le panneau public, qui est le même pour tous.
   */
  plan: PlanReservation;
  /** `isStaff` de la personne qui clique, lu une fois : il décide qui réclame et qui tranche. */
  staff: boolean;
  propriete: TempVoiceOwnershipSettings;
}

/**
 * Le libellé du bouton « Réserver » dans le sous-panneau, qui est ÉPHÉMÈRE :
 * lui seul sait qui clique, donc lui seul peut nommer le rôle.
 *
 * Quand `planReservation` rend `role_unique`, le bouton est une bascule qui
 * nomme ce rôle. Dans tous les autres cas il ouvre un choix, et reste générique.
 * Le message PUBLIC (mode FLAT) garde le libellé générique en toutes
 * circonstances : il ne porte qu'un seul jeu de composants pour tout le serveur.
 */
function libelleReserver(channel: VoiceChannel, etat: EtatSalon, ctxp: ContextePanneau): string {
  if (ctxp.plan.type !== 'role_unique') return libelleReserveGenerique(etat, ctxp.locale);

  const nom = channel.guild?.roles?.cache?.get?.(ctxp.plan.roleId)?.name
    ?? m.panel_tempvoice_this_role({}, { locale: ctxp.locale });
  // Discord plafonne un libellé de bouton à quatre-vingts caractères ; un nom de
  // rôle peut aller jusqu'à cent.
  const pose = etat.reserveRoleId === ctxp.plan.roleId;
  const libelle = pose
    ? m.panel_tempvoice_btn_release_role({ role: nom }, { locale: ctxp.locale })
    : m.panel_tempvoice_btn_reserve_role({ role: nom }, { locale: ctxp.locale });
  return libelle.slice(0, 80);
}

/** Le libellé générique de « Réserver » : celui du message PUBLIC, qui ne porte
 *  qu'un seul jeu de composants et ne peut donc nommer aucun rôle en propre. */
function libelleReserveGenerique(etat: EtatSalon, locale: BotLocale): string {
  return m.panel_tempvoice_btn_reserved({
    value: etat.reserveRoleId
      ? m.panel_tempvoice_yes({}, { locale })
      : m.panel_tempvoice_no({}, { locale }),
  }, { locale });
}

function boutonStatut(locale: BotLocale): ButtonBuilder {
  return new ButtonBuilder()
    .setCustomId('tempvoice:status')
    .setLabel(m.panel_tempvoice_btn_status({}, { locale }))
    .setStyle(ButtonStyle.Secondary);
}

/** Grise un bouton et dit pourquoi : la maquette montre le motif *avant* le clic,
 *  au lieu de le faire découvrir après. */
function selonVerdict(bouton: ButtonBuilder, verdict: VerdictAction): ButtonBuilder {
  return verdict.autorise ? bouton : bouton.setDisabled(true);
}

/**
 * L'encart du modérateur : il sait qu'il n'est pas chez lui, et ce qu'un admin
 * lui a fermé. Un propriétaire et un admin n'en voient aucun.
 */
function encartRole(entree: EntreeSalonTemporaire, ctxp: ContextePanneau): EmbedBuilder[] {
  if (ctxp.role !== 'moderateur') return [];

  const lignes: string[] = [m.panel_tempvoice_mod_notice({ owner: entree.creatorId }, { locale: ctxp.locale })];
  const raison = raisonAdminsSeulement(reglagesVerrouilles(ctxp.reglages), ctxp.locale);
  if (raison) lignes.push(`${I.lock} ${raison}`);

  return [new EmbedBuilder().setColor(COULEUR_NEUTRE).setDescription(lignes.join('\n\n'))];
}

/**
 * ⚙️ Salon — chaque bouton porte son état dans son libellé *et* sa couleur ; un
 * clic bascule. Les paires verrouiller/déverrouiller et chat ouvert/fermé
 * disparaissent : l'un des deux était toujours sans effet.
 */
async function panneauSalon(
  channel: VoiceChannel,
  entree: EntreeSalonTemporaire,
  ctxp: ContextePanneau,
): Promise<PanneauRendu> {
  const etat = await lireEtatSalon(channel, entree);
  const locale = ctxp.locale;
  const maintenant = Date.now();
  const quota = quotaRenommage(historiqueRenommage(channel.id), maintenant);

  const verrou = peutAgir(ctxp.role, 'verrouiller', ctxp.reglages, ctxp.locale);
  const limite = peutAgir(ctxp.role, 'limite', ctxp.reglages, ctxp.locale);
  const renommer = peutAgir(ctxp.role, 'renommer', ctxp.reglages, ctxp.locale);
  const reserver = peutAgir(ctxp.role, 'reserver', ctxp.reglages, ctxp.locale);
  const modeEcriture = peutAgir(ctxp.role, 'modeEcriture', ctxp.reglages, ctxp.locale);

  const bascule = avecIcone(
    new ButtonBuilder()
      .setCustomId('tempvoice:bascule_verrou')
      .setLabel(etat.verrouille
        ? m.panel_tempvoice_state_locked({}, { locale })
        : m.panel_tempvoice_state_open({}, { locale }))
      .setStyle(etat.verrouille ? ButtonStyle.Danger : ButtonStyle.Success),
    etat.verrouille ? I.lock : I.unlock,
  );

  const rangeeBoutons = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    selonVerdict(bascule, verrou),
    selonVerdict(
      avecIcone(
        new ButtonBuilder()
          .setCustomId('tempvoice:limit')
          .setLabel(m.panel_tempvoice_btn_limit({
            value: etat.limite > 0 ? etat.limite : m.panel_tempvoice_limit_unlimited({}, { locale }),
          }, { locale }))
          .setStyle(ButtonStyle.Primary),
        I.profile,
      ),
      limite,
    ),
    // `libelleRenommer` porte déjà son ✏️ : l'icône « renommer » manque au jeu `ktb_`.
    selonVerdict(
      new ButtonBuilder()
        .setCustomId('tempvoice:rename')
        .setLabel(libelleRenommer(quota, maintenant, locale))
        .setStyle(ButtonStyle.Primary)
        .setDisabled(quota.restants === 0),
      renommer,
    ),
    selonVerdict(boutonStatut(locale), peutAgir(ctxp.role, 'statut', ctxp.reglages, locale)),
    selonVerdict(
      avecIcone(
        new ButtonBuilder()
          .setCustomId('tempvoice:reserve')
          .setLabel(libelleReserver(channel, etat, ctxp))
          .setStyle(ButtonStyle.Secondary),
        I.shield,
      ),
      reserver,
    ),
  );

  const rangees = [
    rangeeBoutons,
    rangee(menuModeEcriture(etat, modeEcriture.autorise, locale)),
    rangee(menuVisibilite(etat, verrou.autorise, locale)),
  ];

  // Les reglages admin vivaient uniquement dans le dashboard : un administrateur
  // voyait donc exactement le meme panneau qu'un membre. Ils sont ici, dans
  // « Salon », et nulle part ailleurs — pas un sous-menu de plus.
  const reglages = menuReglagesModerateur(ctxp);
  if (reglages) rangees.push(reglages);

  const embeds = encartRole(entree, ctxp);
  // Le réglage V1 ne peut pas s'appliquer à un panneau déjà servi en Components
  // V2 : Discord ne retire jamais ce drapeau d'un message existant. Le constat
  // n'allait qu'aux logs — côté serveur, personne ne voyait pourquoi le réglage
  // restait sans effet. `v1ImpossibleSignale` porte le fait MESURÉ par
  // `reecrirePanneau` ; il est dit ici, dans l'écran qui porte les réglages.
  if (ctxp.presentation.composants === 'V1' && v1ImpossibleSignale.has(channel.id)) {
    embeds.push(avis(`${I.warn} ${m.panel_tempvoice_v2_already({}, { locale })}`));
  }

  return { embeds, components: rangees };
}

/**
 * Le menu « Qui peut écrire », identique dans le sous-panneau « Salon » et sur
 * le message public en mode FLAT — seul son état actif/grisé change.
 */
function menuModeEcriture(etat: EtatSalon, actif: boolean, locale: BotLocale): StringSelectMenuBuilder {
  return new StringSelectMenuBuilder()
    .setCustomId('tempvoice:mode_select')
    .setPlaceholder(m.panel_tempvoice_mode_placeholder({
      mode: libelleModeEcriture(etat.modeEcriture, locale).libelle,
    }, { locale }))
    .setDisabled(!actif)
    .addOptions(
      MODES_ECRITURE.map((mode) => {
        const libelle = libelleModeEcriture(mode, locale);
        return avecIcone(
          new StringSelectMenuOptionBuilder()
            // Discord affiche le libellé de l'option active à la place du texte
            // d'invite : sans ce préfixe, le menu replié n'annonce que « Moi
            // seul » et ne dit nulle part de quoi il parle.
            .setLabel(m.panel_tempvoice_mode_option({ mode: libelle.libelle }, { locale }))
            .setDescription(libelle.description)
            .setValue(mode)
            .setDefault(mode === etat.modeEcriture),
          iconeMode(mode),
        );
      }).concat([
        avecIcone(
          new StringSelectMenuOptionBuilder()
            .setLabel(m.panel_tempvoice_mode_option({ mode: m.panel_tempvoice_mode_inherit_label({}, { locale }) }, { locale }))
            .setDescription(m.panel_tempvoice_mode_inherit_desc({}, { locale }))
            .setValue(MODE_HERITE),
          I.settings,
        ),
      ]),
    );
}

/**
 * Ce qu'un moderateur a le droit de faire, reglable par un admin depuis le
 * panneau.
 *
 * Un seul menu a choix multiple plutot que sept interrupteurs : sept boutons
 * prendraient deux rangees sur les cinq que Discord accorde, et le panneau en
 * compte deja deux. Ce qui est coche est permis ; tout decocher ne laisse au
 * moderateur que ce qu'aucun reglage ne gouverne.
 */
function menuReglagesModerateur(
  ctxp: ContextePanneau,
): ActionRowBuilder<MessageActionRowComponentBuilder> | null {
  if (ctxp.role !== 'admin') return null;

  const ouverts = REGLAGES_MODERATEUR.filter((reglage) => ctxp.reglages[reglage] !== 'adminsSeulement');

  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('tempvoice:reglages_mod')
      .setPlaceholder((ouverts.length > 1 ? m.panel_tempvoice_mod_placeholder_many : m.panel_tempvoice_mod_placeholder_one)(
        { open: ouverts.length, total: REGLAGES_MODERATEUR.length },
        { locale: ctxp.locale },
      ))
      // Zero minimum : tout fermer est un reglage valide, pas une erreur.
      .setMinValues(0)
      .setMaxValues(REGLAGES_MODERATEUR.length)
      .addOptions(REGLAGES_MODERATEUR.map((reglage) => new StringSelectMenuOptionBuilder()
        .setLabel(majusculeInitiale(sujetReglage(reglage, ctxp.locale)))
        .setDescription(ouverts.includes(reglage)
          ? m.panel_tempvoice_mod_allowed({}, { locale: ctxp.locale })
          : m.panel_tempvoice_mod_admins_only({}, { locale: ctxp.locale }))
        .setValue(reglage)
        .setDefault(ouverts.includes(reglage)))),
  );
}

function majusculeInitiale(texte: string): string {
  return texte.charAt(0).toUpperCase() + texte.slice(1);
}

/**
 * Enregistre les sept lignes d'un coup.
 *
 * L'absence de ligne en base vaut « tout permis » : le premier enregistrement
 * doit donc ecrire les sept, sinon celles qu'on vient de fermer resteraient
 * ouvertes faute d'exister.
 */
async function enregistrerReglagesModerateur(guildId: string, permis: readonly string[]): Promise<boolean> {
  const coche = (reglage: ReglageModerateur) => permis.includes(reglage);
  const donnees = {
    canRename: coche('renommer'),
    canChangeLimit: coche('limite'),
    canLock: coche('verrouiller'),
    canChangeWriteMode: coche('modeEcriture'),
    canReserve: coche('reserver'),
    canKickOrBan: coche('expulserBannir'),
    canTransfer: coche('transferer'),
  };

  try {
    await prisma.tempVoiceModPermissionsConfig.upsert({
      where: { guildId },
      create: { guildId, ...donnees },
      update: donnees,
    });
  } catch (err) {
    logger.error('TempVoice', `Reglages moderateur non enregistres pour ${guildId} :`, err);
    return false;
  }

  // Le dashboard sert ces memes reglages depuis un cache : sans cette purge, il
  // afficherait l'etat d'avant pendant une minute.
  await cache.invalidateGuild(guildId).catch((err: unknown) => {
    logger.warn('TempVoice', `Cache non purge pour ${guildId} :`, err);
  });
  return true;
}

/** 👥 Membres — une porte au lieu de quatre : on choisit d'abord la personne. */
/** Discord n'accepte pas plus de vingt-cinq options dans un menu. */
const MAX_OPTIONS_MENU = 25;

/** Même plafond pour un `UserSelectMenu` : vingt-cinq personnes au plus. */
const MAX_UTILISATEURS_MENU = 25;

/**
 * Le menu des personnes présentes dans le salon, partagé par le sous-panneau
 * « Membres » et par le message public en mode FLAT. Il mène à la même fiche.
 */
function menuMembresPresents(
  listes: readonly GuildMember[],
  total: number,
  locale: BotLocale,
  customId = 'tempvoice:membre_ici',
): StringSelectMenuBuilder {
  return new StringSelectMenuBuilder()
    .setCustomId(customId)
    .setPlaceholder((total > 1 ? m.panel_tempvoice_members_placeholder_many : m.panel_tempvoice_members_placeholder_one)(
      { count: total },
      { locale },
    ))
    .addOptions(
      listes.map((membre) => new StringSelectMenuOptionBuilder()
        // Discord plafonne un libellé à cent caractères, et un pseudo
        // Discord peut aller au-delà une fois décoré.
        .setLabel(membre.displayName.slice(0, 100))
        .setValue(membre.id)),
    );
}

/**
 * Le sous-panneau « Membres », avec deux portes plutôt qu'une.
 *
 * Chercher dans tout le serveur pour agir sur quelqu'un qui est déjà dans le
 * salon est le cas le plus fréquent, et c'était le plus laborieux : il fallait
 * taper un nom qu'on avait sous les yeux. La liste des présents règle celui-là ;
 * la recherche reste pour tous les autres.
 *
 * Au-delà de vingt-cinq personnes, la liste est tronquée plutôt qu'omise — et
 * elle le dit, sans quoi quelqu'un chercherait longtemps un nom absent.
 */
async function panneauMembres(
  channel: VoiceChannel,
  entree: EntreeSalonTemporaire,
  ctxp: ContextePanneau,
): Promise<PanneauRendu> {
  // La liste des presents est le coeur de ce sous-panneau : la batir sur un
  // cache incomplet afficherait moins de monde qu'il n'y en a.
  await relireSalon(channel);
  // Les bots occupent des places dans la liste sans qu'aucune action du panneau
  // ait de sens sur eux.
  const presents = [...(channel.members?.values() ?? [])].filter((membre) => !membre.user?.bot);
  const listes = presents.slice(0, MAX_OPTIONS_MENU);
  const tronquee = presents.length > listes.length;

  // ⚠️ La racine du « trou FLAT » est ICI, pas dans le dessin du panneau : un
  // panneau plat n'affiche plus le bouton « Membres », mais un ANCIEN panneau
  // resté dans le salon le porte encore, et son clic aboutit dans cette
  // fonction. La recherche serveur est donc refusée au niveau du gestionnaire,
  // là où tous les chemins passent — pas au niveau du bouton.
  const rechercheServeur = ctxp.presentation.mode !== 'FLAT';
  const locale = ctxp.locale;

  const invite = new EmbedBuilder()
    .setColor(COULEUR_NEUTRE)
    .setTitle(m.panel_tempvoice_who_title({}, { locale }))
    .setDescription(presents.length === 0
      ? rechercheServeur
        ? m.panel_tempvoice_who_empty_search({}, { locale })
        : m.panel_tempvoice_who_empty_flat({}, { locale })
      : tronquee
        ? m.panel_tempvoice_who_truncated({
          count: listes.length,
          suffix: rechercheServeur ? m.panel_tempvoice_who_or_search_dash({}, { locale }) : '',
        }, { locale })
        : m.panel_tempvoice_who_pick({
          suffix: rechercheServeur ? m.panel_tempvoice_who_or_search_comma({}, { locale }) : '',
        }, { locale }));

  const rangees: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];

  // Un menu sans option fait rejeter le message entier par Discord : la rangée
  // n'existe que lorsqu'il y a quelqu'un à y mettre.
  if (listes.length > 0) {
    rangees.push(rangee(menuMembresPresents(listes, presents.length, locale)));
  }

  if (rechercheServeur) {
    rangees.push(
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId('tempvoice:membre_select')
          .setPlaceholder(m.panel_tempvoice_search_placeholder({}, { locale }))
          .setMinValues(1)
          .setMaxValues(1),
      ),
    );
  }

  return { embeds: [...encartRole(entree, ctxp), invite], components: rangees };
}

/** Une autorisation nominative se lit sur la surcharge, pas sur une intention. */
function estAutorise(channel: VoiceChannel, membreId: string): boolean {
  const surcharge = channel.permissionOverwrites?.cache?.get(membreId);
  if (!surcharge) return false;
  if (surcharge.deny?.has(PermissionFlagsBits.ViewChannel)) return false;
  return Boolean(surcharge.allow?.has(PermissionFlagsBits.Connect));
}

function estBanni(channel: VoiceChannel, membreId: string): boolean {
  return Boolean(channel.permissionOverwrites?.cache?.get(membreId)?.deny?.has(PermissionFlagsBits.ViewChannel));
}

/** La fiche d'une personne : ce qui est possible sur elle, et pourquoi le reste ne l'est pas. */
async function ficheMembre(
  channel: VoiceChannel,
  entree: EntreeSalonTemporaire,
  cibleMembre: GuildMember,
  acteurId: string,
  ctxp: ContextePanneau,
): Promise<PanneauRendu> {
  // « Accès » et « Présence » se lisent dans les surcharges : les relire avant
  // de les afficher est ce qui sépare une fiche d'un souvenir.
  await relireSalon(channel);
  const guildId = channel.guild?.id ?? '';
  const dansLeSalon = estDansLeSalon(channel, cibleMembre);
  const autorise = estAutorise(channel, cibleMembre.id);
  const banni = estBanni(channel, cibleMembre.id);

  const cible: CibleMembre = {
    nom: cibleMembre.displayName,
    estStaff: await isProtectedTarget(guildId, cibleMembre),
    estProprietaire: cibleMembre.id === entree.creatorId,
    estSoiMeme: cibleMembre.id === acteurId,
    dansLeSalon,
    autorise,
  };

  const expulser = peutAgirSurCible(ctxp.role, 'expulser', ctxp.reglages, cible, ctxp.locale);
  const bannir = peutAgirSurCible(ctxp.role, 'bannir', ctxp.reglages, cible, ctxp.locale);
  const autoriser = peutAgirSurCible(ctxp.role, 'autoriser', ctxp.reglages, cible, ctxp.locale);
  const transferer = peutAgirSurCible(ctxp.role, 'transferer', ctxp.reglages, cible, ctxp.locale);

  const locale = ctxp.locale;
  const acces = banni
    ? `${I.ban} ${m.panel_tempvoice_access_banned({}, { locale })}`
    : autorise
      ? `${I.check} ${m.panel_tempvoice_access_allowed({}, { locale })}`
      : `${I.dot} ${m.panel_tempvoice_access_not_allowed({}, { locale })}`;
  const roleAffiche = cibleMembre.roles?.highest?.name && cibleMembre.roles.highest.name !== '@everyone'
    ? cibleMembre.roles.highest.name
    : m.panel_tempvoice_role_member({}, { locale });

  const fiche = new EmbedBuilder()
    .setColor(COULEUR_NEUTRE)
    .setTitle(cibleMembre.displayName)
    .addFields(
      {
        name: m.panel_tempvoice_field_presence({}, { locale }),
        value: dansLeSalon
          ? `${I.voice} ${m.panel_tempvoice_presence_in({}, { locale })}`
          : `${I.dot} ${m.panel_tempvoice_presence_out({}, { locale })}`,
        inline: true,
      },
      { name: m.panel_tempvoice_field_access({}, { locale }), value: acces, inline: true },
      { name: m.panel_tempvoice_field_role({}, { locale }), value: roleAffiche, inline: true },
    );

  // Une seule ligne d'alerte, comme la maquette : le premier motif qui ferme une
  // porte l'explique, plutôt qu'un message par bouton grisé.
  const motif = [expulser, bannir, autoriser, transferer].find((verdict) => !verdict.autorise);
  if (motif && !motif.autorise) {
    fiche.addFields({ name: '​', value: `${I.warn} ${motif.raison}`, inline: false });
  }

  const rangeeActions = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    selonVerdict(
      avecIcone(
        new ButtonBuilder()
          .setCustomId(`tempvoice:m_kick:${cibleMembre.id}`)
          .setLabel(libelleActionMembre('expulser', cible, locale))
          .setStyle(ButtonStyle.Danger),
        I.kick,
      ),
      expulser,
    ),
    selonVerdict(
      avecIcone(
        new ButtonBuilder()
          .setCustomId(`tempvoice:m_ban:${cibleMembre.id}`)
          .setLabel(libelleActionMembre('bannir', cible, locale))
          .setStyle(ButtonStyle.Danger),
        I.ban,
      ),
      bannir,
    ),
    selonVerdict(
      avecIcone(
        new ButtonBuilder()
          .setCustomId(`tempvoice:${autorise ? 'm_untrust' : 'm_trust'}:${cibleMembre.id}`)
          .setLabel(libelleActionMembre('autoriser', cible, locale))
          .setStyle(ButtonStyle.Success),
        autorise ? I.cross : I.check,
      ),
      autoriser,
    ),
  );

  const rangeeTransfert = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    selonVerdict(
      avecIcone(
        new ButtonBuilder()
          .setCustomId(`tempvoice:m_transfer:${cibleMembre.id}`)
          .setLabel(libelleActionMembre('transferer', cible, locale))
          .setStyle(ButtonStyle.Primary),
        I.crown,
      ),
      transferer,
    ),
  );

  // « Ne plus demander », choisi par le propriétaire pour ce membre : il le lève ici.
  if (acteurId === entree.creatorId && !cible.estProprietaire
    && (await lireNePlusDemander(guildId, entree.creatorId).catch((): string[] => [])).includes(cibleMembre.id)) {
    rangeeTransfert.addComponents(avecIcone(
      new ButtonBuilder()
        .setCustomId(`tempvoice:m_redemander:${cibleMembre.id}`)
        .setLabel(m.panel_tempvoice_chat_ask_reset({}, { locale }))
        .setStyle(ButtonStyle.Secondary),
      I.msg,
    ));
  }

  // L'exception d'écriture : elle ne vise que ce membre, aucun mode n'y touche.
  // Le propriétaire n'en a pas : son écriture suit le mode du salon.
  const rangees = [rangeeActions, rangeeTransfert];
  if (!cible.estProprietaire && !cibleMembre.user?.bot) {
    const actuel = choixExceptionEcriture(entree.exceptionsEcriture?.[cibleMembre.id]);
    rangees.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tempvoice:m_ecrire:${cibleMembre.id}`)
        .setPlaceholder(m.panel_tempvoice_chat_exception_placeholder({}, { locale }))
        .setDisabled(!autoriser.autorise)
        .addOptions(CHOIX_EXCEPTION_ECRITURE.map((choix) => new StringSelectMenuOptionBuilder()
          .setValue(choix)
          .setLabel(libelleExceptionEcriture(choix, locale))
          .setDefault(choix === actuel))),
    ));
  }

  return { embeds: [fiche], components: rangees };
}

/** Les trois choix de la fiche : suivre le salon, ou une exception dans un sens. */
const CHOIX_EXCEPTION_ECRITURE = ['follow', 'allow', 'deny'] as const;
type ChoixExceptionEcriture = (typeof CHOIX_EXCEPTION_ECRITURE)[number];

function choixExceptionEcriture(exception: boolean | undefined): ChoixExceptionEcriture {
  return exception === true ? 'allow' : exception === false ? 'deny' : 'follow';
}

function libelleExceptionEcriture(choix: ChoixExceptionEcriture, locale: BotLocale): string {
  if (choix === 'allow') return m.panel_tempvoice_chat_exception_allow({}, { locale });
  if (choix === 'deny') return m.panel_tempvoice_chat_exception_deny({}, { locale });
  return m.panel_tempvoice_chat_exception_follow({}, { locale });
}

/**
 * Pose (ou lève, `null`) l'exception d'écriture d'un membre, puis la garde en
 * base. Seul `SendMessages` de ce membre change. Lever l'exception lui rend ce
 * que le mode donne : en « ceux qui sont en vocal », un présent écrit.
 * À appeler dans `serializeByChannel`. Faux si Discord a refusé : rien n'est alors mémorisé.
 */
async function poserExceptionEcriture(
  channel: VoiceChannel,
  entree: EntreeSalonTemporaire,
  membreId: string,
  valeur: boolean | null,
): Promise<boolean> {
  const guildId = channel.guild?.id ?? '';
  await relireSalon(channel);
  const exceptions = { ...(entree.exceptionsEcriture ?? {}) };
  if (valeur === null) {
    delete exceptions[membreId];
    const parPresence = modeDuSalon(channel, entree) === 'inVoice' && presentsDuSalon(channel).includes(membreId);
    if (!await poserSurcharge(channel, membreId, { SendMessages: parPresence ? true : null })) return false;
    if (parPresence) originesSurcharge.marquer(guildId, channel.id, membreId, 'presence');
  } else {
    exceptions[membreId] = valeur;
    if (!await poserSurcharge(channel, membreId, { SendMessages: valeur })) return false;
    // La présence ne gère plus ce membre : sa marque partirait avec lui au départ.
    if (originesSurcharge.origine(guildId, channel.id, membreId) === 'presence') originesSurcharge.oublier(guildId, channel.id, membreId);
  }
  await enregistrerExceptions(channel.id, entree, exceptions);
  return true;
}

async function enregistrerExceptions(salonId: string, entree: EntreeSalonTemporaire, exceptions: Record<string, boolean>): Promise<void> {
  if (Object.keys(exceptions).length > 0) entree.exceptionsEcriture = exceptions;
  else delete entree.exceptionsEcriture;
  await prisma.tempVoiceChannel
    .update({ where: { id: salonId }, data: { writeExceptions: exceptions } })
    .catch((err: unknown) => logger.warn('TempVoice', `Exceptions d'écriture non enregistrées pour ${salonId} :`, err));
}

// ─── Changement de mode : le propriétaire décide pour chaque exception présente ───

/** Le MP en attente, clé `${salonId}:${proprietaireId}:${membreId}` : un nouveau changement le réécrit. */
const questionsEcriture = new Map<string, Message>();

/** Ce que le mode donne à un présent qui suit le salon (les refus de rôle mis à part). */
function ecritureDuMode(channel: VoiceChannel, mode: ModeEcriture | typeof MODE_HERITE, membreId: string): boolean {
  if (mode === 'everyone' || mode === 'inVoice') return true;
  if (mode !== MODE_HERITE) return false;
  const effectives = channel.parent?.permissionsFor(membreId) ?? channel.guild?.members?.cache?.get(membreId)?.permissions;
  return effectives?.has(PermissionFlagsBits.SendMessages) ?? true;
}

/** Les membres pour lesquels ce propriétaire a choisi « Ne plus demander » (profil du membre, tous ses salons). */
async function lireNePlusDemander(guildId: string, proprietaireId: string): Promise<string[]> {
  const ligne = await prisma.memberProfile.findUnique({
    where: { guildId_userId: { guildId, userId: proprietaireId } },
    select: { tempVoiceWriteNoAsk: true },
  });
  const ids = ligne?.tempVoiceWriteNoAsk;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
}

/** Faux si rien n'a été enregistré. Une lecture ratée arrête tout : écrire par-dessus effacerait la liste. */
function reglerNePlusDemander(guildId: string, proprietaireId: string, membreId: string, jamais: boolean): Promise<boolean> {
  // Un propriétaire a une seule liste pour tous ses salons : la file d'un salon ne suffit pas.
  return withLock(`tempvoice-noask:${guildId}:${proprietaireId}`, async () => {
    try {
      const avant = await lireNePlusDemander(guildId, proprietaireId);
      const ids = jamais ? [...new Set([...avant, membreId])] : avant.filter((id) => id !== membreId);
      await prisma.memberProfile.upsert({
        where: { guildId_userId: { guildId, userId: proprietaireId } },
        create: { guildId, userId: proprietaireId, tempVoiceWriteNoAsk: ids },
        update: { tempVoiceWriteNoAsk: ids },
      });
      return true;
    } catch (err) {
      logger.warn('TempVoice', `« Ne plus demander » non enregistré pour ${proprietaireId} :`, err);
      return false;
    }
  });
}

/** Les trois boutons du MP ; désactivés une fois la question tranchée. */
function rangeeQuestionEcriture(membreId: string, salonId: string, locale: BotLocale, desactive = false): ActionRowBuilder<ButtonBuilder> {
  const bouton = (action: string, libelle: string, style: ButtonStyle) => new ButtonBuilder()
    .setCustomId(`tempvoice:${action}:${membreId}:${salonId}`)
    .setLabel(libelle)
    .setStyle(style)
    .setDisabled(desactive);
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    bouton('ecr_appliquer', m.panel_tempvoice_chat_ask_apply({}, { locale }), ButtonStyle.Primary),
    bouton('ecr_garder', m.panel_tempvoice_chat_ask_keep({}, { locale }), ButtonStyle.Secondary),
    bouton('ecr_jamais', m.panel_tempvoice_chat_ask_never({}, { locale }), ButtonStyle.Secondary),
  );
}

/**
 * Après un changement de mode par le propriétaire : un MP par membre présent
 * dont l'exception contredit le nouveau mode, sauf « Ne plus demander ». Un MP
 * encore en attente pour ce membre est réécrit, jamais doublé. MP fermés : un
 * avertissement au journal, rien d'autre.
 */
async function demanderPourLesExceptions(
  ctx: ActionContext,
  ancien: ModeEcriture | typeof MODE_HERITE,
  nouveau: ModeEcriture | typeof MODE_HERITE,
): Promise<void> {
  const { interaction, channel, cache, guild, guildId, ctxp } = ctx;
  const proprietaireId = cache.creatorId;
  if (interaction.user.id !== proprietaireId || ancien === nouveau) return;
  const exceptions = cache.exceptionsEcriture ?? {};
  const concernes = presentsDuSalon(channel)
    .filter((id) => exceptions[id] !== undefined && exceptions[id] !== ecritureDuMode(channel, nouveau, id));
  if (concernes.length === 0) return;
  const jamais = new Set(await lireNePlusDemander(guildId, proprietaireId).catch(() => []));
  const locale = ctxp.locale;
  const mode = nouveau === MODE_HERITE ? m.panel_tempvoice_mode_inherit_label({}, { locale }) : libelleModeEcriture(nouveau, locale).libelle;

  for (const membreId of concernes) {
    if (jamais.has(membreId)) continue;
    const membre = guild.members.cache.get(membreId) ?? await guild.members.fetch(membreId).catch(() => null);
    const charge = {
      embeds: [avis(`${I.msg} ${m.panel_tempvoice_chat_ask({
        name: membre?.displayName ?? membreId,
        exception: libelleExceptionEcriture(exceptions[membreId] ? 'allow' : 'deny', locale),
        mode,
        channel: channel.name,
      }, { locale })}`)],
      components: [rangeeQuestionEcriture(membreId, channel.id, locale)],
    };
    if (ctxp.presentation.composants === 'V1') sansConversionV2(charge);

    const cle = `${channel.id}:${proprietaireId}:${membreId}`;
    const precedent = questionsEcriture.get(cle);
    if (precedent) {
      if (await precedent.edit(charge).then(() => true).catch(() => false)) continue;
      // V1 ↔ V2 changé entre-temps, MP supprimé : le remplacer plutôt que l'empiler.
      await precedent.delete().catch(() => null);
      questionsEcriture.delete(cle);
    }
    const envoye = await interaction.user.send(charge).catch((err: unknown) => {
      logger.warn('TempVoice', `MP d'écriture non remis à ${proprietaireId} (${(err as { code?: number } | null)?.code ?? '?'}) :`, err);
      return null;
    });
    if (envoye) questionsEcriture.set(cle, envoye);
  }
}

/**
 * Un clic sur le MP. Tout est revu au clic : propriétaire, présence, exception.
 * Un seul acquittement (`deferUpdate`), puis le MP réécrit avec le verdict et
 * ses boutons désactivés.
 */
async function repondreQuestionEcriture(ctx: ActionContext): Promise<void> {
  const { interaction, channel, cache, guild, guildId, ctxp, action } = ctx;
  const locale = ctxp.locale;
  const membreId = interaction.customId.split(':')[2] ?? '';
  questionsEcriture.delete(`${channel.id}:${interaction.user.id}:${membreId}`);
  // Acquitté avant la file du salon : une pose lente y passerait les trois secondes.
  if (interaction.isMessageComponent()) await acquitter(() => interaction.deferUpdate());
  const name = guild.members.cache.get(membreId)?.displayName ?? membreId;

  const verdict = await serializeByChannel(channel.id, async (): Promise<{ texte: string; refus?: true }> => {
    if (interaction.user.id !== cache.creatorId) return { texte: m.panel_tempvoice_chat_ask_not_owner({}, { locale }), refus: true };
    if (!presentsDuSalon(channel).includes(membreId)) return { texte: m.panel_tempvoice_chat_ask_gone({ name }, { locale }), refus: true };
    if (cache.exceptionsEcriture?.[membreId] === undefined) return { texte: m.panel_tempvoice_chat_ask_no_exception({ name }, { locale }) };
    if (action === 'ecr_appliquer') {
      if (!await poserExceptionEcriture(channel, cache, membreId, null)) return { texte: m.panel_tempvoice_err_action_failed({}, { locale }), refus: true };
      return { texte: m.panel_tempvoice_chat_ask_applied({ name }, { locale }) };
    }
    if (action === 'ecr_jamais') {
      if (!await reglerNePlusDemander(guildId, cache.creatorId, membreId, true)) return { texte: m.panel_tempvoice_err_action_failed({}, { locale }), refus: true };
      return { texte: m.panel_tempvoice_chat_ask_never_done({ name }, { locale }) };
    }
    return { texte: m.panel_tempvoice_chat_ask_kept({ name }, { locale }) };
  });

  if (verdict.refus) ctx.issue = 'Refusée';
  await fermerQuestionEcriture(interaction, `${verdict.refus ? I.warn : I.msg} ${verdict.texte}`, locale);
  if (action === 'ecr_appliquer' && !verdict.refus) planifierRafraichissementPanneau(channel);
}

/** Le MP réécrit : le verdict, et les mêmes boutons désactivés. Acquitte l'interaction si ce n'est déjà fait. */
async function fermerQuestionEcriture(interaction: RepliableInteraction & { customId: string }, texte: string, locale: BotLocale): Promise<void> {
  const [, , membreId = '', salonId = ''] = interaction.customId.split(':');
  const charge = { embeds: [avis(texte)], components: [rangeeQuestionEcriture(membreId, salonId, locale, true)] };
  if (interaction.isMessageComponent() && !messageEstV2(interaction.message)) sansConversionV2(charge);
  await (interaction.isMessageComponent() && !interaction.deferred && !interaction.replied
    ? interaction.update(charge)
    : interaction.editReply(charge)).catch(() => null);
}

/** 👑 Propriété — jamais un bouton mort : transférer *ou* récupérer, jamais les deux. */
function panneauPropriete(
  channel: VoiceChannel,
  entree: EntreeSalonTemporaire,
  ctxp: ContextePanneau,
  /** « Mes réglages » : seulement pour le propriétaire, et si le générateur ne l'a pas coupé. */
  reglagesPerso = false,
): PanneauRendu {
  const present = channel.members?.has(entree.creatorId) ?? false;

  if (present) {
    // « Propriété » est ouvert aux présents pour qu'ils puissent réclamer : un
    // membre sans pouvoir ne voit pas de bouton « Transférer » qui le refuserait.
    if (ctxp.role === 'moderateur' && !ctxp.staff) {
      return { embeds: [avis(m.panel_tempvoice_claim_owner_here({}, { locale: ctxp.locale }))], components: [] };
    }
    return {
      embeds: encartRole(entree, ctxp),
      components: [
        new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
          selonVerdict(
            avecIcone(
              new ButtonBuilder()
                .setCustomId('tempvoice:transfer')
                .setLabel(m.panel_tempvoice_btn_transfer({}, { locale: ctxp.locale }))
                .setStyle(ButtonStyle.Primary),
              I.crown,
            ),
            peutAgir(ctxp.role, 'transferer', ctxp.reglages, ctxp.locale),
          ),
        ),
        ...(reglagesPerso ? [rangee(menuReglagesPerso(ctxp.locale))] : []),
      ],
    };
  }

  const locale = ctxp.locale;
  const depuis = entree.departProprietaireA
    ? m.panel_tempvoice_since_ago({
      duration: formaterDuree(Date.now() - entree.departProprietaireA, locale),
    }, { locale })
    : '';

  // Le bouton dit d'avance pourquoi il attend : passation en cours,
  // récupération réservée au staff, ou propriétaire qui regarde son salon.
  const verdict = peutAgir(ctxp.role, 'recuperer', ctxp.reglages, locale);
  const raison = verdict.autorise ? raisonRecuperation(channel, ctxp) : verdict.raison;

  const description = m.panel_tempvoice_no_owner_desc({ owner: entree.creatorId, since: depuis }, { locale });
  const abandon = new EmbedBuilder()
    .setColor(COULEUR_NEUTRE)
    .setTitle(`${I.crown} ${m.panel_tempvoice_no_owner_title({}, { locale })}`)
    .setDescription(raison ? `${description}\n\n${raison}` : description);

  return {
    embeds: [abandon],
    components: [
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        // L'icône « récupérer » manque au jeu `ktb_` : l'Unicode reste.
        new ButtonBuilder()
          .setCustomId('tempvoice:claim')
          .setLabel(`${ICONES_ABSENTES.recuperer} ${m.panel_tempvoice_btn_claim({}, { locale })}`)
          .setStyle(ButtonStyle.Success)
          .setDisabled(Boolean(raison)),
      ),
    ],
  };
}

/**
 * Les boutons de la carte de décision portent le salon visé.
 *
 * La carte ne part plus forcément dans le salon vocal : en MP ou dans un salon
 * dédié, `interaction.channel` ne désigne plus le salon temporaire, et le
 * gestionnaire n'aurait plus rien à piloter. Budget : `tempvoice:demande_ban:`
 * (22) + deux snowflakes de 20 chiffres au plus, séparateur compris (41) = 63,
 * sous la limite de 100 caractères d'un `custom_id`.
 */
function identifiantDecision(verdict: 'ok' | 'non' | 'ban', demandeurId: string, salonId: string): string {
  return `tempvoice:demande_${verdict}:${demandeurId}:${salonId}`;
}

/** Ce que reçoit le propriétaire : de quoi décider sans quitter le salon. */
function carteDecision(
  demandeur: GuildMember,
  salonId: string,
  dejaRefuse: boolean,
  expireA: number,
  locale: BotLocale,
): PanneauRendu {
  const anciennete = demandeur.joinedTimestamp
    ? m.panel_tempvoice_since_for({
      duration: formaterDuree(Date.now() - demandeur.joinedTimestamp, locale),
    }, { locale })
    : m.panel_tempvoice_date_unknown({}, { locale });
  const roleAffiche = demandeur.roles?.highest?.name && demandeur.roles.highest.name !== '@everyone'
    ? demandeur.roles.highest.name
    : m.panel_tempvoice_role_member({}, { locale });

  const carte = new EmbedBuilder()
    .setColor(COULEUR_ACCENT)
    .setTitle(`${I.profile} ${m.panel_tempvoice_request_title({ name: demandeur.displayName }, { locale })}`)
    .addFields(
      { name: m.panel_tempvoice_field_in_server({}, { locale }), value: anciennete, inline: true },
      { name: m.panel_tempvoice_field_role({}, { locale }), value: roleAffiche, inline: true },
      {
        name: m.panel_tempvoice_field_already_denied({}, { locale }),
        value: dejaRefuse
          ? `${I.cross} ${m.panel_tempvoice_yes_cap({}, { locale })}`
          : `${I.dot} ${m.panel_tempvoice_no_cap({}, { locale })}`,
        inline: true,
      },
    )
    .setFooter({
      text: m.panel_tempvoice_request_expires({
        duration: formaterDuree(Math.max(0, expireA - Date.now()), locale),
      }, { locale }),
    });

  return {
    embeds: [carte],
    components: [
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        avecIcone(
          new ButtonBuilder()
            .setCustomId(identifiantDecision('ok', demandeur.id, salonId))
            .setLabel(m.panel_tempvoice_action_trust({}, { locale }))
            .setStyle(ButtonStyle.Success),
          I.check,
        ),
        avecIcone(
          new ButtonBuilder()
            .setCustomId(identifiantDecision('non', demandeur.id, salonId))
            .setLabel(m.panel_tempvoice_btn_deny({}, { locale }))
            .setStyle(ButtonStyle.Danger),
          I.cross,
        ),
        avecIcone(
          new ButtonBuilder()
            .setCustomId(identifiantDecision('ban', demandeur.id, salonId))
            .setLabel(m.panel_tempvoice_btn_deny_ban({}, { locale }))
            .setStyle(ButtonStyle.Secondary),
          I.ban,
        ),
      ),
    ],
  };
}

/**
 * Un modèle de nom resté au défaut (ou vide) suit la langue du serveur. Le
 * défaut enregistré est celui de la langue de qui a ouvert le dashboard (ou
 * `DEFAULT_NAME_TEMPLATE`) : sans cela, un serveur passé en anglais garde des
 * « Salon de … ».
 */
function modeleDeNom(modele: string | null | undefined, locale: BotLocale): string {
  const defaut = (l: BotLocale) => m.setup_template_voice_name({ user: '{user}' }, { locale: l });
  const brut = (modele ?? '').trim();
  return !brut || brut === DEFAULT_NAME_TEMPLATE || brut === defaut('fr') || brut === defaut('en') ? defaut(locale) : (modele as string);
}

async function createTempChannel(
  state: VoiceState,
  member: GuildMember,
  generator: TempVoiceGenerator,
): Promise<void> {
  const guild = member.guild;
  // La langue du serveur est résolue ICI, où la guilde est connue, et passée
  // explicitement à tout ce qui produit du texte visible : messages privés et
  // raisons d'audit Discord comprises.
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale ?? null);

  const policy = generator.policy;

  // La catégorie configurée peut avoir été supprimée ou recréée autrement :
  // sans parent, il n'y a rien à hériter.
  const parent = generator.categoryId ? guild.channels.cache.get(generator.categoryId) : undefined;
  const parentCategory = parent?.type === ChannelType.GuildCategory ? parent : undefined;

  const missing = missingBotPermissions(guild, policy, locale, parentCategory);
  if (missing.length > 0) {
    logger.warn('TempVoice', `Droits manquants sur ${guild.name} (${guild.id}) : ${missing.join(', ')}`);
    const droits = missing.join(m.panel_tempvoice_perm_sep({}, { locale }));
    await envoyerJournalVocal({
      guild,
      locale,
      salonId: generator.channelId,
      parentId: generator.categoryId,
      libelle: m.log_tempvoice_create_refused({}, { locale }),
      champs: [
        { name: m.log_tempvoice_field_trigger({}, { locale }), value: `<@${member.id}>`, inline: true },
        { name: m.log_tempvoice_field_missing_perms({}, { locale }), value: droits, inline: false },
      ],
      enErreur: true,
    });
    await member
      .send((missing.length > 1 ? m.panel_tempvoice_dm_missing_perms_many : m.panel_tempvoice_dm_missing_perms_one)(
        { guild: guild.name, perms: droits },
        { locale },
      ))
      .catch(() => null);
    return;
  }

  const inherited = parentCategory
    ? toOverwriteDrafts(parentCategory.permissionOverwrites.cache.values())
    : [];

  // Réglages enregistrés du créateur : ses bloqués sont refusés DÈS la création,
  // pour qu'ils ne voient ni ne rejoignent jamais le salon, même un instant.
  const reglages = policy.reglagesPerso !== false
    ? await lireReglagesPerso(guild.id, member.id).catch(() => null)
    : null;
  const bloquesAdmis = reglages ? await ciblesAdmises(guild, member.id, reglages.bloques, 'bannir') : [];
  // Seuls les membres présents vont dans le POST : un refus de Discord sur un absent ferait échouer la création
  // entière. Les absents sont posés juste après, par l'étape « bloqués ».
  const bloquesDOffice = bloquesAdmis.filter((b) => b.membre).map((b) => b.id);
  const surchargesCreation = buildCreationOverwrites({
    everyoneRoleId: guild.id,
    ownerId: member.id,
    inherited,
    policy: generator.policy,
  }).filter((o) => !bloquesDOffice.includes(String((o as { id?: unknown }).id)));
  for (const id of bloquesDOffice) {
    surchargesCreation.push({ id, type: OverwriteType.Member, deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.SendMessages] });
  }

  const tempChannel = await guild.channels
    .create({
      name: renderChannelName(modeleDeNom(generator.nameTemplate, locale), member.displayName || member.user.username),
      type: ChannelType.GuildVoice,
      // La catégorie vérifiée plus haut, pas l'identifiant brut : Discord refuse
      // un parent disparu, et le générateur cesserait de créer quoi que ce soit.
      parent: parentCategory?.id,
      userLimit: generator.policy.userLimit,
      permissionOverwrites: surchargesCreation,
      reason: m.panel_tempvoice_audit_create({ user: member.user.tag }, { locale }),
    })
    .catch((err: unknown) => {
      logger.error('TempVoice', `Impossible de créer le salon temporaire sur ${guild.id} :`, err);
      return null;
    });

  if (!tempChannel) return;

  // Le générateur est à portée ICI et nulle part ailleurs : c'est le seul moment
  // où l'on sait par quel salon générateur on est passé. Ne pas le noter
  // maintenant, c'est ne plus jamais pouvoir le deviner.
  // Le mode du panneau suit le réglage du générateur (table unique du service).
  // « En vocal » est mémorisé AVANT sa pose, comme en base : si la pose échoue,
  // le salon reste « en vocal » (les entrées le posent) au lieu d'être lu « Hérité ».
  const modeInitial = modeEcritureDepuisTextChat(policy.textChat);
  const entree: EntreeSalonTemporaire = {
    creatorId: member.id,
    generateurId: generator.channelId,
    ...(modeInitial ? { modeEcriture: modeInitial } : {}),
    visibility: reglages?.visibilite ?? normaliserVisibilite(policy.visibilite),
  };

  // Le reste des réglages (verrou, autorisés, visibilité, nom, limite) AVANT
  // d'y déplacer le créateur ; le mode de chat suit, une fois l'entrée connue.
  if (reglages) {
    await poserReglagesEnregistres(tempChannel, guild.id, entree, reglages, bloquesAdmis);
  } else if (entree.visibility !== 'tous') {
    await reappliquerVisibilite(tempChannel, guild.id, entree)
      .catch((err: unknown) => logger.warn('TempVoice', `Visibilité du générateur non appliquée à ${tempChannel.id} :`, err));
  }

  // Connu AVANT le déplacement : un départ immédiat ou un arrêt du bot
  // laisserait sinon un salon que rien ne supprimerait.
  tempChannels.set(tempChannel.id, entree);
  await prisma.tempVoiceChannel
    .create({
      data: {
        id: tempChannel.id,
        guildId: guild.id,
        creatorId: member.id,
        generatorChannelId: generator.channelId,
        writeMode: modeInitial,
        visibility: entree.visibility,
      },
    })
    .catch((err: unknown) => logger.error('TempVoice', "Erreur lors de l'enregistrement du salon temporaire :", err));

  // Le déplacement échoue si le membre a déjà quitté le vocal. La suppression
  // n'étant déclenchée que par le départ d'un occupant, un salon que personne
  // n'a rejoint ne serait jamais nettoyé.
  // Annonce AVANT l'appel : l'ecouteur peut recevoir VOICE_STATE_UPDATE avant
  // que l'`await` ne rende la main. L'oubli est appele si l'appel echoue —
  // aucun etat vocal n'a alors change, et l'annonce serait attribuee au premier
  // deplacement sans rapport survenu avant peremption.
  const oublierDeplacement = annoncerIntentionVocale(guild.id, member.id, 'move', {
    libelle: m.log_tempvoice_author_system({}, { locale }),
  });
  const moved = await state.setChannel(tempChannel).then(() => true).catch(() => {
    oublierDeplacement();
    return false;
  });
  if (!moved) {
    // Suppression refusée : le salon reste connu, le prochain démarrage le reprendra.
    if (await supprimerSurDiscord(tempChannel, m.panel_tempvoice_audit_move_failed({}, { locale }))) await purgerSalon(tempChannel);
    logger.warn('TempVoice', `Déplacement impossible pour ${member.user.tag}, salon temporaire annulé.`);
    return;
  }

  // Mémoire des salons : le propriétaire survit à la suppression du vocal.
  await recordChannel(tempChannel, { id: member.id, name: member.displayName });
  kotboEventBus.publish('tempvoice:created', {
    guildId: guild.id, channelId: tempChannel.id, userId: member.id, timestamp: Date.now(),
  });

  if (reglages) {
    if (reglages.modeEcriture) {
      await appliquerModeEcriture(tempChannel, entree, reglages.modeEcriture).catch((err: unknown) =>
        logger.warn('TempVoice', `Mode d'écriture enregistré non appliqué pour ${tempChannel.id} :`, err));
    }
    await persisterEtatSalon(guild.id, tempChannel.id);
    await envoyerJournalVocal({
      guild,
      locale,
      salonId: tempChannel.id,
      parentId: tempChannel.parentId,
      libelle: m.log_tempvoice_saved_applied_creation({ name: member.user.tag }, { locale }),
      champs: [{ name: m.log_tempvoice_field_owner({}, { locale }), value: `<@${member.id}>`, inline: true }],
    });
  }
  // « Ceux en vocal » : poser la présence des occupants, comme le fait le panneau.
  if (modeInitial === 'inVoice' && !reglages?.modeEcriture) {
    await appliquerModeEcriture(tempChannel, entree, 'inVoice').catch((err: unknown) =>
      logger.warn('TempVoice', `Mode d'écriture initial non appliqué pour ${tempChannel.id} :`, err));
  }
  const panneau = await construirePanneau(tempChannel, entree);

  // Une categorie qui refuse `SendMessages` a @everyone prive aussi le bot, qui
  // n'a pas de surcharge a lui : le panneau ne serait jamais poste, et le salon
  // naitrait sans aucune commande.
  await assurerBotPeutEcrire(tempChannel);
  if (policy.lockOnCreate) await garderEntreeStaff(tempChannel);

  // Pas d'`attachments: []` ici : un message qui naît n'a aucune pièce jointe à
  // vider, et cette liste n'a de sens qu'en édition.
  const aPoster = chargeAvecMention(panneau, member.id);
  // Un message neuf ne peut pas déjà porter IsComponentsV2 : le réglage V1
  // s'applique donc toujours ici, contrairement à l'édition.
  if (panneau.presentation.composants === 'V1') sansConversionV2(aPoster);
  // `message` : la seule mention qui notifie, juste au-dessus du panneau.
  if (panneau.mention === 'message') {
    await tempChannel
      .send({ content: `<@${member.id}>`, allowedMentions: { users: [member.id] } })
      .catch((err: unknown) => logger.warn('TempVoice', `Mention du propriétaire non postée dans ${tempChannel.id} :`, err));
  }

  const poste = await tempChannel
    .send(aPoster)
    .catch((err: unknown) => {
      logger.warn('TempVoice', `Le panneau de ${tempChannel.id} n'a pas pu etre poste :`, err);
      return null;
    });
  if (poste?.id) entree.panneauId = poste.id;

  logger.info('TempVoice', `Salon créé : ${tempChannel.name} (${tempChannel.id})`);
  const L = { locale };
  await envoyerJournalVocal({
    guild,
    locale,
    salonId: tempChannel.id,
    parentId: tempChannel.parentId,
    libelle: m.log_tempvoice_created({}, L),
    champs: [
      { name: m.log_tempvoice_field_trigger({}, L), value: `<@${member.id}>`, inline: true },
      { name: m.log_tempvoice_field_owner({}, L), value: `<@${entree.creatorId}>`, inline: true },
      { name: m.log_tempvoice_field_generator({}, L), value: `<#${generator.channelId}>`, inline: true },
      {
        name: m.log_tempvoice_field_category({}, L),
        value: generator.categoryId ? `<#${generator.categoryId}>` : m.log_tempvoice_val_none({}, L),
        inline: true,
      },
      { name: m.log_tempvoice_field_initial_mode({}, L), value: libelleModeEcriture(modeDuSalon(tempChannel, entree), locale).libelle, inline: true },
    ],
  });
}

/**
 * Le salon temporaire que l'interaction pilote.
 *
 * Une carte de décision postée en MP ou dans un salon dédié n'a plus le salon
 * vocal sous la main : son identifiant de bouton le porte en quatrième partie,
 * et c'est lui qui fait foi. Les cartes postées avant ce changement n'en ont
 * pas - elles retombent sur le salon de l'interaction, comme avant.
 */
async function resoudreSalonVise(interaction: Interaction & { customId: string }): Promise<VoiceChannel | null> {
  const estSalonVocal = (candidat: unknown): candidat is VoiceChannel =>
    Boolean(candidat) && (candidat as { type?: number }).type === ChannelType.GuildVoice;

  const courant = interaction.channel;
  const vise = interaction.customId.split(':')[3];

  if (!vise) return estSalonVocal(courant) ? courant : null;
  if (estSalonVocal(courant) && courant.id === vise) return courant;

  const trouve = await interaction.client?.channels?.fetch(vise).catch(() => null);
  return estSalonVocal(trouve) ? trouve : null;
}

/** Sans ce balayage, un salon disparu sans passer par `oublierSalon` laisserait
 *  ses demandes et ses silences en mémoire jusqu'à l'arrêt du bot. */
const PURGE_DEMANDES_MS = 5 * 60 * 1000;

/** Un seul minuteur pour le process : `registerTempVoiceListener` est rappelé
 *  par chaque test, et autant d'intervalles s'accumuleraient. */
let purgeDemandes: ReturnType<typeof setInterval> | null = null;

// ─── Journal du panneau ───
// Tout composant `tempvoice:` passe par l'écouteur d'interactions, qui journalise
// une fois le traitement terminé : ajouter un bouton sans l'inscrire ici ne le
// rend pas muet, il apparaît sous son identifiant brut.

type MessageSimple = (inputs: Record<string, never>, options: { locale: BotLocale }) => string;

/** Action lisible de chaque composant du panneau (identifiant sans le préfixe ni les
 *  paramètres), rendue dans la langue du serveur. */
export const LIBELLES_ACTIONS_PANNEAU: Readonly<Record<string, MessageSimple>> = {
  salon: m.log_tempvoice_action_salon,
  membres: m.log_tempvoice_action_membres,
  propriete: m.log_tempvoice_action_propriete,
  reglages: m.log_tempvoice_action_reglages,
  demander: m.log_tempvoice_action_demander,
  bascule_verrou: m.log_tempvoice_action_bascule_verrou,
  limit: m.log_tempvoice_action_limit,
  limit_modal: m.log_tempvoice_action_limit_modal,
  rename: m.log_tempvoice_action_rename,
  rename_modal: m.log_tempvoice_action_rename_modal,
  status: m.log_tempvoice_action_status,
  status_modal: m.log_tempvoice_action_status_modal,
  reserve: m.log_tempvoice_action_reserve,
  reserve_select: m.log_tempvoice_action_reserve_select,
  reserve_membres: m.log_tempvoice_action_reserve_membres,
  mode_select: m.log_tempvoice_action_mode_select,
  visibility_select: m.log_tempvoice_action_visibility_select,
  saved_select: m.log_tempvoice_action_saved_select,
  reglages_mod: m.log_tempvoice_action_reglages_mod,
  membre_ici: m.log_tempvoice_action_membre_ici,
  membre_select: m.log_tempvoice_action_membre_select,
  m_kick: m.log_tempvoice_action_m_kick,
  m_ban: m.log_tempvoice_action_m_ban,
  m_trust: m.log_tempvoice_action_m_trust,
  m_untrust: m.log_tempvoice_action_m_untrust,
  m_transfer: m.log_tempvoice_action_m_transfer,
  m_ecrire: m.log_tempvoice_action_m_ecrire,
  m_redemander: m.log_tempvoice_action_m_redemander,
  ecr_appliquer: m.log_tempvoice_action_ecr_appliquer,
  ecr_garder: m.log_tempvoice_action_ecr_garder,
  ecr_jamais: m.log_tempvoice_action_ecr_jamais,
  claim: m.log_tempvoice_action_claim,
  reclamer: m.log_tempvoice_action_reclamer,
  reclam_annuler: m.log_tempvoice_action_reclam_annuler,
  leader: m.log_tempvoice_action_leader,
  resa_rien: m.log_tempvoice_action_resa_rien,
  resa_deplacer: m.log_tempvoice_action_resa_deplacer,
  resa_deconnecter: m.log_tempvoice_action_resa_deconnecter,
  demande_ok: m.log_tempvoice_action_demande_ok,
  demande_non: m.log_tempvoice_action_demande_non,
  demande_ban: m.log_tempvoice_action_demande_ban,
  transfer_select: m.log_tempvoice_action_transfer_select,
  trust_select: m.log_tempvoice_action_trust_select,
  kick_select: m.log_tempvoice_action_kick_select,
  ban_select: m.log_tempvoice_action_ban_select,
  // Identifiants d'un ancien panneau, encore acceptés.
  lock: m.log_tempvoice_action_lock,
  unlock: m.log_tempvoice_action_unlock,
  chat: m.log_tempvoice_action_chat,
  kick: m.log_tempvoice_action_kick,
  ban: m.log_tempvoice_action_ban,
  trust: m.log_tempvoice_action_trust,
  transfer: m.log_tempvoice_action_transfer,
};

/** Ces actions répondent par un panneau entier : sa description n'est pas un résultat. */
const ACTIONS_SANS_TEXTE_DE_REPONSE = new Set([
  'salon', 'membres', 'propriete', 'reglages', 'membre_ici', 'membre_select',
]);

/** Ouvrir un onglet, une fiche, une saisie ou un sélecteur : journalisé, sans Avant/Après. */
const ACTIONS_NAVIGATION = new Set([
  'salon', 'membres', 'propriete', 'reglages', 'membre_ici', 'membre_select',
  'limit', 'rename', 'status', 'kick', 'ban', 'trust', 'transfer',
]);

/**
 * Actions faites pour changer le salon ou une personne : quand rien n'a changé
 * entre avant et après, l'issue est « Sans effet ». C'est ce qui couvre les refus
 * des traitements (droit modérateur fermé, cible protégée, catégorie qui refuse…)
 * sans toucher à chacun.
 */
const ACTIONS_A_EFFET = new Set([
  'bascule_verrou', 'limit_modal', 'rename_modal', 'reserve_select', 'reserve_membres',
  'mode_select', 'visibility_select', 'saved_select', 'reglages_mod', 'm_kick', 'm_ban', 'm_trust', 'm_untrust', 'm_transfer', 'm_ecrire',
  'm_redemander', 'ecr_appliquer', 'ecr_jamais',
  'claim', 'reclamer', 'leader', 'resa_deplacer', 'resa_deconnecter', 'demande_ok', 'demande_ban',
  'transfer_select', 'trust_select', 'kick_select', 'ban_select', 'lock', 'unlock', 'chat',
]);

/** Texte lisible d'une réponse (chaîne, `content` ou description du premier embed). */
function texteDeReponse(charge: unknown): string | null {
  if (typeof charge === 'string') return charge;
  const o = charge as {
    content?: unknown;
    embeds?: Array<{ data?: { description?: string }; toJSON?: () => { description?: string } }>;
  } | null;
  if (typeof o?.content === 'string' && o.content) return o.content;
  const embed = o?.embeds?.[0];
  return embed?.data?.description ?? embed?.toJSON?.().description ?? null;
}

/** Réponses qui ne sont pas un verdict (la proposition de débordement) : le
 *  journal garde le verdict qui les précède. */
const horsVerdict = new WeakSet<object>();

/**
 * Mandataire de l'interaction qui retient le dernier texte répondu et si une
 * réponse a abouti : l'objet d'origine reste intact.
 *
 * `repondu` ne se lit pas sur `replied` : `followUp` après un `deferReply` ou un
 * `deferUpdate` répond sans jamais le passer à vrai.
 */
function espionnerReponses<T extends Interaction>(interaction: T): { texte: string | null; repondu: boolean; vue: T } {
  const etat = { texte: null as string | null, repondu: false };
  const vue = new Proxy(interaction, {
    get(cible, nom) {
      const valeur = Reflect.get(cible, nom, cible) as unknown;
      if (typeof valeur !== 'function') return valeur;
      const lie = (valeur as (...a: unknown[]) => unknown).bind(cible);
      if (!['reply', 'followUp', 'editReply', 'update', 'showModal'].includes(String(nom))) return lie;
      return (...args: unknown[]) => {
        const charge = args[0];
        if (!(charge && typeof charge === 'object' && horsVerdict.has(charge))) etat.texte = texteDeReponse(charge) ?? etat.texte;
        return Promise.resolve(lie(...args)).then((retour) => {
          etat.repondu = true;
          return retour;
        });
      };
    },
  });
  return { get texte() { return etat.texte; }, get repondu() { return etat.repondu; }, vue };
}

/** Valeur choisie dans un menu ou saisie dans une fenêtre, et personne visée, en clair. */
function decrireChoix(
  interaction: Interaction & { customId: string },
  action: string,
  locale: BotLocale,
): { valeur: string | null; cible: string | null } {
  const paramCible = interaction.customId.split(':')[2];
  let cible = paramCible && /^\d+$/.test(paramCible) ? `<@${paramCible}>` : null;
  const valeurs = 'values' in interaction ? (interaction.values as string[]) : null;
  let valeur: string | null = null;

  if (action === 'mode_select' && valeurs) {
    const mode = estChoixModeEcriture(valeurs[0]) ? valeurs[0] : normaliserModeEcriture(valeurs[0]);
    valeur = mode === MODE_HERITE
      ? m.panel_tempvoice_mode_inherit_label({}, { locale })
      : libelleModeEcriture(mode, locale).libelle;
  } else if (action === 'visibility_select' && valeurs) {
    valeur = libelleVisibilite(normaliserVisibilite(valeurs[0]), locale).libelle;
  } else if (action === 'saved_select' && valeurs) {
    const option = OPTIONS_REGLAGES_PERSO.find(([v]) => v === valeurs[0]);
    valeur = option ? option[1]({}, { locale }) : valeurs[0] ?? null;
  } else if (action === 'reglages_mod' && valeurs) {
    valeur = valeurs.length
      ? valeurs.map((r) => majusculeInitiale(sujetReglage(r as ReglageModerateur, locale))).join(', ')
      : m.log_tempvoice_no_mod_action({}, { locale });
  } else if (action === 'reserve_select' && valeurs) {
    valeur = valeurs[0] ? `<@&${valeurs[0]}>` : m.log_tempvoice_no_role({}, { locale });
  } else if (action === 'm_ecrire' && valeurs) {
    valeur = libelleExceptionEcriture((CHOIX_EXCEPTION_ECRITURE as readonly string[]).includes(valeurs[0] ?? '')
      ? valeurs[0] as ChoixExceptionEcriture
      : 'follow', locale);
  } else if (valeurs) {
    cible = valeurs.map((id) => `<@${id}>`).join(', ') || cible;
  } else if (interaction.isModalSubmit()) {
    try { valeur = interaction.fields.getTextInputValue('value').trim() || null; } catch { valeur = null; }
  }
  return { valeur, cible };
}

/** La personne sur qui porte l'action : paramètre de l'identifiant, ou choix d'un ancien sélecteur. */
function cibleDuClic(interaction: Interaction & { customId: string }, action: string): string | null {
  const param = interaction.customId.split(':')[2];
  if (param && /^\d+$/.test(param)) return param;
  const valeurs = 'values' in interaction ? (interaction.values as string[]) : [];
  return ['transfer_select', 'trust_select', 'kick_select', 'ban_select'].includes(action) ? valeurs[0] ?? null : null;
}

/** Ce que l'action peut changer, en clair : libellé → valeur, dans l'ordre d'affichage. */
type Instantane = Map<string, string>;

/**
 * L'état du salon à cet instant, copié en texte : l'action modifie en place les
 * objets discord.js, une référence relue après coup dirait déjà l'état d'après.
 * Discord est lu à l'appel. La réservation, en base, part une micro-tâche plus
 * tard : l'acquittement de l'action est alors déjà envoyé, et aucune écriture
 * ne peut encore avoir eu lieu (elles attendent toutes cet acquittement).
 */
async function photographierSalon(p: {
  channel: VoiceChannel;
  cache: EntreeSalonTemporaire;
  locale: BotLocale;
  cibleId: string | null;
  /** Réglages modérateur, seulement pour l'action qui les change. */
  reglages: ReglagesAdmin | null;
  /** Déconnectés par l'action, absents quoi que dise encore le cache. */
  sortis?: string[];
  /** L'action touche à la question en MP : son état pour la cible est photographié. */
  question?: boolean;
}): Promise<Instantane> {
  const { channel, cache, cibleId } = p;
  const L = { locale: p.locale };
  const aucun = m.log_tempvoice_val_none({}, L);
  const ouiNon = (v: boolean) => (v ? m.log_tempvoice_val_yes({}, L) : m.log_tempvoice_val_no({}, L));
  const everyone = channel.permissionOverwrites?.cache?.get(channel.guild?.id ?? '');
  const role = Promise.resolve().then(() => roleReserve(channel.id));

  const photo: Instantane = new Map();
  photo.set(m.log_tempvoice_state_name({}, L), channel.name ?? aucun);
  photo.set(m.log_tempvoice_state_limit({}, L), channel.userLimit ? String(channel.userLimit) : m.log_tempvoice_val_unlimited({}, L));
  photo.set(m.log_tempvoice_state_mode({}, L), libelleModeEcriture(modeDuSalon(channel, cache), p.locale).libelle);
  photo.set(m.log_tempvoice_state_lock({}, L), everyone?.deny?.has(PermissionFlagsBits.Connect)
    ? m.log_tempvoice_val_locked({}, L)
    : m.log_tempvoice_val_open({}, L));
  photo.set(m.panel_tempvoice_field_visibility({}, L), libelleVisibilite(await visibiliteDuSalon(channel.guild?.id ?? '', cache), p.locale).libelle);
  const cleReserve = m.log_tempvoice_state_reserved({}, L);
  photo.set(cleReserve, aucun);
  photo.set(m.log_tempvoice_state_owner({}, L), `<@${cache.creatorId}>`);
  if (p.reglages) {
    const ouverts = REGLAGES_MODERATEUR.filter((r) => p.reglages![r] === 'autorise');
    photo.set(m.log_tempvoice_state_mods({}, L), ouverts.map((r) => majusculeInitiale(sujetReglage(r, p.locale))).join(', ') || aucun);
  }
  if (cibleId) {
    const qui = { target: `<@${cibleId}>` };
    const present = !p.sortis?.includes(cibleId) && (channel.guild?.voiceStates?.cache?.get(cibleId)?.channelId === channel.id
      || Boolean(channel.members?.has(cibleId)));
    photo.set(m.log_tempvoice_state_present(qui, L), ouiNon(present));
    photo.set(m.log_tempvoice_state_allowed(qui, L), ouiNon(estAutorise(channel, cibleId)));
    photo.set(m.log_tempvoice_state_banned(qui, L), ouiNon(estBanni(channel, cibleId)));
    const exception = cache.exceptionsEcriture?.[cibleId];
    photo.set(m.log_tempvoice_state_chat(qui, L), exception === true
      ? m.log_tempvoice_val_chat_allow({}, L)
      : exception === false ? m.log_tempvoice_val_chat_deny({}, L) : m.log_tempvoice_val_chat_follow({}, L));
    if (p.question) {
      const jamais = await lireNePlusDemander(channel.guild?.id ?? '', cache.creatorId).catch((): string[] => []);
      photo.set(m.log_tempvoice_state_chat_ask(qui, L), ouiNon(!jamais.includes(cibleId)));
    }
  }
  const reserve = await role.catch(() => null);
  if (reserve) photo.set(cleReserve, `<@&${reserve}>`);
  return photo;
}

/** Les seules lignes qui ont changé, avant et après ; `null` si rien n'a changé. */
function ecartInstantanes(avant: Instantane, apres: Instantane): { avant: string; apres: string } | null {
  const cles = [...new Set([...avant.keys(), ...apres.keys()])].filter((cle) => avant.get(cle) !== apres.get(cle));
  if (cles.length === 0) return null;
  const lister = (photo: Instantane) => cles.map((cle) => `**${cle}** — ${photo.get(cle) ?? '—'}`).join('\n');
  return { avant: lister(avant), apres: lister(apres) };
}

interface ChampJournal { name: string; value: string; inline?: boolean }

/**
 * Le seul envoi des logs `voice_panel`, par le chemin commun des logs
 * (interrupteur et salon du type, salons ignorés) : même titre, mêmes trois
 * premiers champs, même pied, tout dans la langue du serveur. `acteur` absent
 * = « Système ». La catégorie du salon accompagne le salon dans les sources :
 * un salon temporaire n'a pas d'identifiant fixe, l'ignorer n'a de sens que par
 * sa catégorie. Un échec d'envoi ne remonte jamais.
 */
async function envoyerJournalVocal(p: {
  guild: DiscordGuild;
  locale: BotLocale;
  salonId: string;
  parentId?: string | null;
  acteur?: { id: string; tag: string } | null;
  libelle: string;
  champs: ChampJournal[];
  enErreur?: boolean;
}): Promise<void> {
  try {
    const L = { locale: p.locale };
    const systeme = m.log_tempvoice_system({}, L);
    const tag = p.acteur?.tag ?? systeme;
    const coupe = (s: string) => (s.length > 1000 ? `${s.slice(0, 997)}...` : s);
    const champs: ChampJournal[] = [
      {
        name: m.log_tempvoice_field_member({}, L),
        value: p.acteur ? `<@${p.acteur.id}>\n${p.acteur.tag}\n\`${p.acteur.id}\`` : systeme,
        inline: true,
      },
      { name: m.log_tempvoice_field_channel({}, L), value: `<#${p.salonId}>\n\`${p.salonId}\``, inline: true },
      { name: m.log_tempvoice_field_action({}, L), value: p.libelle, inline: false },
      ...p.champs.map((c) => ({ ...c, value: coupe(c.value) })),
    ];

    const embed = new EmbedBuilder()
      .setColor(p.enErreur ? 0xe63946 : 0x457b9d)
      .setTitle(m.log_tempvoice_title({}, L))
      .setDescription(`${p.acteur ? `<@${p.acteur.id}> (${p.acteur.tag})` : systeme} — ${p.libelle}`)
      .addFields(champs)
      .setFooter({ text: m.log_tempvoice_footer({ tag }, L) })
      .setTimestamp();

    // L'audit en base garde tous les champs : son résumé par défaut s'arrête aux quatre premiers.
    const details = champs.map((c) => `${c.name}: ${c.value.replace(/\s*\n\s*/g, ' ')}`).join(' | ').slice(0, 2000);
    const sources = [p.salonId, p.parentId].filter((id): id is string => Boolean(id));
    await sendLogEmbed(p.guild as never, embed, 'voice_panel', undefined, tag, sources, { details, channelId: p.salonId });
  } catch (err) {
    logger.warn('TempVoice', `Journal vocal non envoyé (« ${p.libelle} ») :`, err);
  }
}

type IssueJournal = 'refusee' | 'erreur';

/**
 * Une ligne de journal par clic sur le panneau. Avant/Après ne listent que ce
 * qui a changé ; une action à effet qui n'a rien changé est « Sans effet ».
 */
async function journaliserActionPanneau(p: {
  interaction: Interaction & { customId: string };
  guild: DiscordGuild;
  channel: VoiceChannel;
  action: string;
  locale: BotLocale;
  reponse: string | null;
  issue?: IssueJournal;
  /** L'action a changé le propriétaire : avant → après. */
  proprietaire?: { avant: string; apres: string };
  avant?: Instantane | null;
  apres?: Instantane | null;
  /** Membres déplacés ou déconnectés par la réservation, et le salon de repli. */
  debordement?: { membres: string[]; salon: string | null };
}): Promise<void> {
  try {
    const { interaction, channel, action, locale } = p;
    const L = { locale };
    const ecart = p.avant && p.apres ? ecartInstantanes(p.avant, p.apres) : null;
    const sansEffet = !p.issue && Boolean(p.avant && p.apres) && !ecart
      && ACTIONS_A_EFFET.has(action) && !p.debordement?.membres.length;
    const issue = p.issue === 'refusee'
      ? m.log_tempvoice_outcome_refused({}, L)
      : p.issue === 'erreur'
        ? m.log_tempvoice_outcome_error({}, L)
        : sansEffet ? m.log_tempvoice_outcome_no_effect({}, L) : null;
    const texte = issue || !ACTIONS_SANS_TEXTE_DE_REPONSE.has(action) ? p.reponse : null;
    const { valeur, cible } = decrireChoix(interaction, action, locale);
    const type = interaction.isButton()
      ? m.log_tempvoice_kind_button({}, L)
      : interaction.isModalSubmit() ? m.log_tempvoice_kind_modal({}, L) : m.log_tempvoice_kind_menu({}, L);

    const champs: ChampJournal[] = [
      { name: m.log_tempvoice_field_component({}, L), value: `${type} \`${interaction.customId}\``, inline: false },
    ];
    if (valeur) champs.push({ name: m.log_tempvoice_field_value({}, L), value: valeur, inline: true });
    if (cible) champs.push({ name: m.log_tempvoice_field_target({}, L), value: cible, inline: true });
    if (issue) champs.push({ name: m.log_tempvoice_field_outcome({}, L), value: issue, inline: true });
    if (p.proprietaire) {
      champs.push({ name: m.log_tempvoice_field_owner({}, L), value: `<@${p.proprietaire.avant}> → <@${p.proprietaire.apres}>`, inline: true });
    }
    if (ecart) {
      champs.push(
        { name: m.log_tempvoice_field_before({}, L), value: ecart.avant, inline: true },
        { name: m.log_tempvoice_field_after({}, L), value: ecart.apres, inline: true },
      );
    }
    if (p.debordement?.membres.length) {
      champs.push({ name: m.log_tempvoice_field_affected({}, L), value: p.debordement.membres.map((id) => `<@${id}>`).join(', '), inline: false });
      if (p.debordement.salon) champs.push({ name: m.log_tempvoice_field_fallback({}, L), value: `<#${p.debordement.salon}>`, inline: true });
    }
    if (texte) champs.push({ name: issue ? m.log_tempvoice_field_reason({}, L) : m.log_tempvoice_field_reply({}, L), value: texte, inline: false });

    await envoyerJournalVocal({
      guild: p.guild,
      locale,
      salonId: channel.id,
      parentId: channel.parentId,
      acteur: { id: interaction.user.id, tag: interaction.user.tag },
      libelle: LIBELLES_ACTIONS_PANNEAU[action]?.({}, L) ?? action,
      champs,
      enErreur: Boolean(issue),
    });
  } catch (err) {
    logger.warn('TempVoice', `Journal du panneau non envoyé (action « ${p.action} ») :`, err);
  }
}

export function registerTempVoiceListener(client: Client): void {
  const realignerEcriture = () => balayerEcritureHeritee(client).catch((err: unknown) => {
    logger.error('TempVoice', 'Erreur lors du réalignement des salons « Hérité » :', err);
  });

  const scheduleSweep = () => {
    // Au démarrage, une fois les salons repris : un changement de catégorie fait
    // pendant l'arrêt n'a été vu par personne.
    void sweepOrphanChannels(client)
      .catch((err: unknown) => {
        logger.error('TempVoice', 'Erreur lors du balayage des salons temporaires :', err);
      })
      .then(realignerEcriture);

    arreterBalayageEcriture();
    balayageEcriture = setInterval(() => void realignerEcriture(), BALAYAGE_ECRITURE_MS);
    balayageEcriture.unref?.();

    if (purgeDemandes) clearInterval(purgeDemandes);
    purgeDemandes = setInterval(() => registreDemandes.purger(Date.now()), PURGE_DEMANDES_MS);
    // Un minuteur vivant empêche le process de se terminer : la suite de tests
    // ne rendrait jamais la main. `unref` n'existe pas sur le minuteur des
    // navigateurs, d'où l'appel optionnel.
    purgeDemandes.unref?.();
  };

  if (client.isReady()) scheduleSweep();
  else client.once(Events.ClientReady, scheduleSweep);

  client.on(Events.VoiceStateUpdate, async (oldState: VoiceState, newState: VoiceState) => {
    const { member, guild } = newState;
    const humain = member && !member.user.bot ? member : null;
    // Un bot, ou un membre absent du cache, n'ouvre rien ; mais il peut être le dernier à sortir.
    const quitteUnSalon = oldState.channelId && oldState.channelId !== newState.channelId && tempChannels.has(oldState.channelId);
    if (!humain && !quitteUnSalon) return;

    try {
      // Avant le test d'activation : couper le module ne doit laisser personne muet.
      const aLever = humain ? mutesALever(guild.id, humain.id, newState.channelId) : null;
      if (humain && aLever) {
        await newState
          .edit(aLever)
          .then(() => oublierMutes(guild.id, humain.id))
          .catch((err: unknown) => {
            logger.warn('TempVoice', `Mute non levé pour ${humain.id} :`, err);
          });
      }

      const guildConfig = await getCachedGuild(guild.id);
      if (!guildConfig || !guildConfig.tempVoiceEnabled) return;

      if (humain && newState.channelId) {
        const generators = resolveTempVoiceGenerators(guildConfig as unknown as TempVoiceGuildConfig, guild.id);
        const generator = generators.find((entry) => entry.channelId === newState.channelId);

        // Pas de `return` ici : un membre venu d'un salon temporaire passe encore
        // par la sortie plus bas, qui supprime ce salon s'il est resté vide.
        if (generator) {
          const inFlightKey = `${guild.id}:${humain.id}`;
          if (generator.requiredRoleId && !humain.roles.cache.has(generator.requiredRoleId)) {
            const locale = await resolveGuildLocale(guild.id, guild.preferredLocale ?? null);
            const oublierRefus = annoncerIntentionVocale(guild.id, humain.id, 'disconnect', {
              libelle: m.log_tempvoice_author_missing_role({}, { locale }),
            });
            await newState
              .disconnect(m.panel_tempvoice_audit_generator_restricted({}, { locale }))
              .catch(() => oublierRefus());
            await humain
              .send(m.panel_tempvoice_dm_missing_role({ guild: guild.name }, { locale }))
              .catch(() => null);
          } else if (!creationInFlight.has(inFlightKey)) {
            creationInFlight.add(inFlightKey);
            try {
              await createTempChannel(newState, humain, generator);
            } finally {
              creationInFlight.delete(inFlightKey);
            }
          }
        }
      }

      // Une entrée dans un salon temporaire : en mode « ceux qui sont en
      // vocal », la parole suit la présence.
      if (humain && newState.channelId && newState.channelId !== oldState.channelId) {
        const salon = newState.channel;
        if (salon && salon.type === ChannelType.GuildVoice && tempChannels.has(salon.id)) {
          await appliquerEntreeVocale(salon, humain.id);
        }
      }

      if (oldState.channelId && oldState.channelId !== newState.channelId) {
        const oldChannel = oldState.channel;
        if (
          oldChannel &&
          oldChannel.type === ChannelType.GuildVoice &&
          tempChannels.has(oldChannel.id) &&
          presentsDuSalon(oldChannel).length === 0
        ) {
          const locale = await resolveGuildLocale(guild.id, guild.preferredLocale ?? null);
          // Un serveur peut garder ses salons vides : la sortie se traite alors
          // comme celle d'un salon vivant, et le salon reste à récupérer.
          const supprimer = (await lireReglagesAdmin(guild.id)).propriete.deleteWhenEmpty;
          // Relu après l'attente : quelqu'un a pu entrer pendant la résolution de
          // la langue, et `closeTempChannel` supprimerait le salon avec lui dedans.
          // S'il n'est plus vide, la sortie se traite comme celle d'un salon vivant.
          if (supprimer && presentsDuSalon(oldChannel).length === 0) {
            const closed = await closeTempChannel(oldChannel, m.panel_tempvoice_audit_empty({}, { locale }), locale);
            if (closed) {
              logger.info('TempVoice', `Salon supprimé car vide : ${oldChannel.name} (${oldChannel.id})`);
            }
            return;
          }
        }

        // Le salon vit encore : la sortie doit être traitée, et elle seule sait
        // distinguer une surcharge de présence d'une autorisation explicite.
        if (oldChannel && oldChannel.type === ChannelType.GuildVoice && tempChannels.has(oldChannel.id) && !member?.user.bot) {
          await appliquerSortieVocale(oldChannel, member?.id ?? newState.id);
        }
      }
    } catch (err) {
      logger.error('TempVoice', 'Erreur lors de la gestion voiceStateUpdate :', err);
    }
  });

  client.on(Events.GuildAuditLogEntryCreate, (entry, guild) => {
    if (entry.action !== AuditLogEvent.MemberUpdate || !entry.targetId) return;
    const salon = guild.voiceStates.cache.get(entry.targetId)?.channelId ?? null;
    const duProprietaire = salon !== null && tempChannels.get(salon)?.creatorId === entry.executorId;
    noterMutes(guild.id, entry.targetId, entry.changes, duProprietaire ? salon : null);
  });

  // La catégorie d'un salon « Hérité » change ses droits : le salon suit.
  // L'ancien état ne dit rien : discord.js partage le gestionnaire de surcharges
  // entre l'ancienne et la nouvelle catégorie. La réconciliation compare donc
  // chaque salon à la catégorie, et ne PUT que ce qui diffère.
  client.on(Events.ChannelUpdate, async (_ancien, nouveau) => {
    if (nouveau.type !== ChannelType.GuildCategory) return;
    await reconcilierCategorie(nouveau.guild, nouveau.id).catch((err: unknown) => {
      logger.warn('TempVoice', `Salons de la catégorie ${nouveau.id} non réalignés :`, err);
    });
  });

  // Un salon supprimé à la main : tout ce qu'on savait de lui part avec lui.
  client.on(Events.ChannelDelete, async (supprime) => {
    if (supprime.type === ChannelType.GuildVoice && tempChannels.has(supprime.id)) await purgerSalon(supprime as VoiceChannel);
  });

  client.on(Events.InteractionCreate, async (interaction: Interaction) => {
    if (
      !interaction.isButton() &&
      !interaction.isModalSubmit() &&
      !interaction.isRoleSelectMenu() &&
      !interaction.isUserSelectMenu() &&
      !interaction.isStringSelectMenu()
    ) return;
    if (!interaction.customId.startsWith('tempvoice:')) return;

    const user = interaction.user;
    const channel = await resoudreSalonVise(interaction);
    // Le MP porte la carte mais pas le serveur : c'est le salon retrouvé qui le
    // donne. Dans le salon vocal, les deux désignent le même.
    const guild = interaction.guild ?? channel?.guild ?? null;
    // Le MP d'écriture d'un salon disparu : verdict sur le MP, boutons désactivés.
    const questionEcriture = interaction.isButton() && interaction.customId.startsWith('tempvoice:ecr_');
    if (!channel || !guild) {
      // Carte d'un salon supprimé depuis (MP, ancien message) : se taire laisserait
      // Discord afficher « Cette interaction a échoué » au bout de trois secondes.
      const langue = await resolveGuildLocale(interaction.guildId, interaction.guildLocale ?? interaction.locale ?? null);
      if (questionEcriture) return fermerQuestionEcriture(interaction, m.panel_tempvoice_err_not_temp({}, { locale: langue }), langue);
      await interaction
        .reply({
          embeds: [avis(m.panel_tempvoice_err_not_temp({}, { locale: langue }))],
          flags: [MessageFlags.Ephemeral],
        })
        .catch(() => null);
      return;
    }
    const guildId = guild.id;
    // Le salon visé par un identifiant de bouton doit être celui du serveur où
    // l'on clique : un identifiant porté d'un serveur à l'autre ne pilote rien.
    if (interaction.guildId && channel.guild?.id !== interaction.guildId) {
      const langue = await resolveGuildLocale(interaction.guildId, interaction.guildLocale ?? interaction.locale ?? null);
      await interaction
        .reply({
          embeds: [avis(m.panel_tempvoice_claim_stale({}, { locale: langue }))],
          flags: [MessageFlags.Ephemeral],
        })
        .catch(() => null);
      return;
    }
    // Résolue avant le premier refus : les deux gardes ci-dessous répondent déjà
    // du texte, et elles passent avant que `ctxp` n'existe.
    const locale = await resolveGuildLocale(guildId, interaction.guildLocale ?? guild.preferredLocale ?? null);

    const cache = await entreeDuSalon(channel.id, guildId);
    if (!cache) {
      if (questionEcriture) return fermerQuestionEcriture(interaction, m.panel_tempvoice_err_not_temp({}, { locale }), locale);
      await interaction
        .reply({
          embeds: [avis(m.panel_tempvoice_err_not_temp({}, { locale }))],
          flags: [MessageFlags.Ephemeral],
        })
        .catch(() => null);
      return;
    }

    const action = interaction.customId.split(':')[1] ?? '';
    const reponses = espionnerReponses(brancherSurSousPanneau(interaction, channel.id, ONGLET_DORIGINE[action] ?? null, locale));
    const actingMember = interaction.member instanceof GuildMember
      ? interaction.member
      : await guild.members.fetch(user.id).catch(() => null);

    // Un message Discord ne porte qu'un seul jeu de composants : tout le monde
    // voit la même rangée, le tri se fait ici, au clic. `claim` rend un salon
    // dont le propriétaire est parti ; `demander` s'adresse justement à qui est
    // dehors. Les deux sont donc ouvertes à autrui.
    const staff = await isStaff(guildId, actingMember);
    if (!ACTIONS_OUVERTES.has(action) && cache.creatorId !== user.id && !staff) {
      await reponses.vue
        .reply({
          embeds: [avis(m.panel_tempvoice_err_owner_only({}, { locale }))],
          flags: [MessageFlags.Ephemeral],
        })
        .catch(() => null);
      await journaliserActionPanneau({ interaction, guild, channel, action, locale, reponse: reponses.texte, issue: 'refusee' });
      return;
    }

    // Le rôle et les réglages sont lus une fois, ici : `peutAgir` refuse toute
    // valeur par défaut, un appelant qui les oublierait obtiendrait un panneau
    // tout permis.
    const module = await lireReglagesAdmin(guildId);
    // La MÊME résolution que le panneau public : les sous-panneaux éphémères
    // proposeraient sinon les actions d'un mode (recherche serveur en CLASSIC)
    // que le message public ne montre pas, et le repli de réservation ne serait
    // pas celui que le générateur a réglé.
    const presentation = await presentationDuSalon(guildId, cache, module);
    const ctxp: ContextePanneau = {
      role: await roleAgissant(guildId, actingMember, cache.creatorId),
      locale,
      ...module,
      // Après l'étalement : `module.presentation` est le réglage du SERVEUR, et
      // c'est la présentation résolue pour ce salon qui doit faire foi.
      presentation,
      demandes: await lireConfigDemandes(guildId),
      // Les rôles de la personne qui clique, les rôles réservables du serveur et
      // le repli réglé : la décision appartient à `planReservation`.
      // `keys?.()` et non `keys()` : c'est la forme déjà retenue partout dans ce
      // fichier (voir `traiterDebordementReservation`) — le gestionnaire reçoit
      // aussi des membres dont `roles.cache` n'est pas une Collection complète,
      // et un `keys()` sec y lève au lieu de rendre « aucun rôle ».
      plan: planReservation(
        [...(actingMember?.roles?.cache?.keys?.() ?? [])],
        module.reservation.rolesReservables,
        presentation.repliReservation,
      ),
      staff,
    };

    // ⚠️ Aucun redessin ici. Il y en avait un, hérité de l'époque où
    // l'anti-rebond n'avait pas de front montant : la réécriture arrivait deux
    // secondes plus tard, donc après l'action, et lire l'état avant ne coûtait
    // rien.
    //
    // Avec le front montant, ce même appel consomme la fenêtre sur l'état
    // d'AVANT le clic — le panneau se redessinait identique, puis attendait la
    // fermeture de la fenêtre pour dire la vérité. Verrouiller laissait donc
    // « Ouvert » affiché.
    //
    // Chaque action qui change quelque chose appelle `planifierRafraichissement`
    // une fois son travail fait : c'est là que le redessin a un sens.
    // L'état d'avant, copié avant que l'action ne touche à rien. La navigation
    // ne change rien : elle est journalisée sans Avant/Après.
    const photo = (reglages: ReglagesAdmin, sortis?: string[]) => photographierSalon({
      channel, cache, locale, cibleId: cibleDuClic(interaction, action), reglages: action === 'reglages_mod' ? reglages : null, sortis,
      question: action.startsWith('ecr_') || action === 'm_redemander',
    }).catch(() => null);
    const photoAvant = ACTIONS_NAVIGATION.has(action) ? null : photo(ctxp.reglages);

    let erreur = false;
    let expiree = false;
    const contexte: ActionContext = { interaction: reponses.vue, action, channel, cache, guild, guildId, actingMember, ctxp };
    try {
      await agirSurLeSalon(contexte);
    } catch (err) {
      erreur = true;
      expiree = estInteractionExpiree(err);
      if (expiree) {
        // Discord a déjà affiché l'échec : toute réponse prendrait 10062 à son tour.
        logger.warn('TempVoice', `Interaction expirée : action « ${action} » abandonnée sur ${channel.id}.`);
      } else {
        logger.error('TempVoice', `Erreur lors de l'action « ${action} » :`, err);
      }
    }
    if (erreur && !expiree) {
      const message = {
        embeds: [avis(m.panel_tempvoice_err_action_failed({}, { locale }))],
        flags: [MessageFlags.Ephemeral] as const,
      };
      await (interaction.isRepliable() && (interaction.replied || interaction.deferred)
        ? reponses.vue.followUp(message).catch(() => null)
        : reponses.vue.reply(message).catch(() => null));
    }
    // Un identifiant périmé (ancienne fenêtre de saisie, bouton retiré) ne
    // correspond à aucune branche du répartiteur : sans réponse, Discord affiche
    // « Cette interaction a échoué », ou laisse « réfléchit… » si elle a été
    // acquittée. Le contrôle est ici, au point où tous les chemins passent.
    if (!erreur && !reponses.repondu) {
      const inconnue = { embeds: [avis(m.panel_tempvoice_err_action_failed({}, { locale }))] };
      await (interaction.isRepliable() && interaction.deferred
        ? reponses.vue.editReply(inconnue)
        : reponses.vue.reply({ ...inconnue, flags: [MessageFlags.Ephemeral] })).catch(() => null);
    }
    // L'état d'après, relu sur Discord : le cache ne voit pas les surcharges
    // qu'on vient d'écrire. Une interaction expirée n'a rien appliqué.
    let avant: Instantane | null = null;
    let apres: Instantane | null = null;
    if (photoAvant && !expiree) {
      avant = await photoAvant;
      await relireSalon(channel).catch(() => null);
      apres = await photo(contexte.ctxp.reglages, contexte.sortis);
    }
    // Après le traitement, pour que la réponse faite au membre soit connue.
    await journaliserActionPanneau({
      interaction, guild, channel, action, locale,
      reponse: expiree ? m.log_tempvoice_expired({}, { locale }) : reponses.texte,
      issue: erreur ? 'erreur' : contexte.issue ? 'refusee' : undefined,
      proprietaire: contexte.proprietaire,
      avant,
      apres,
      debordement: contexte.debordement,
    });
  });

  logger.success('TempVoice', 'Écouteur Vocal Temporaire enregistré');
}

/**
 * Discord ferme une interaction non acquittée au bout de trois secondes : toute
 * action qui touche Discord ou la base passe par ici avant son premier appel.
 *
 * `showModal` et les réponses à composants font exception, l'API les exigeant
 * sur une interaction non acquittée.
 */
/**
 * Le composant cliqué vit-il sur un message éphémère, c'est-à-dire sur un
 * sous-panneau que personne d'autre ne voit ?
 *
 * C'est la seule question qui distingue les deux comportements attendus : un
 * bouton du panneau public doit ouvrir un éphémère à côté — l'éditer effacerait
 * le panneau pour tout le serveur — alors qu'un bouton d'un sous-panneau doit
 * remplacer ce sous-panneau, sinon les réponses s'empilent.
 */
function surMessageEphemere(interaction: RepliableInteraction): boolean {
  if (!interaction.isMessageComponent?.()) return false;
  const drapeaux = (interaction as { message?: { flags?: { has?: (f: number) => boolean } } }).message?.flags;
  return Boolean(drapeaux?.has?.(MessageFlags.Ephemeral));
}

/** Discord a fermé l'interaction (reçue après 3 s) : toute réponse est vouée à 10062. */
function estInteractionExpiree(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === 10062;
}

/**
 * Rend vrai si l'interaction est acquittée. Sur 10062, l'erreur remonte : Discord
 * a déjà affiché l'échec à la personne, qui recliquera — l'action ne doit donc pas
 * s'appliquer, et l'écouteur l'abandonne sans retenter de réponse.
 */
function acquitter(envoi: () => Promise<unknown>): Promise<boolean> {
  return envoi().then(() => true, (err: unknown) => {
    if (estInteractionExpiree(err)) throw err;
    return false;
  });
}

async function deferIfNeeded(interaction: RepliableInteraction, compact = false): Promise<boolean> {
  if (interaction.deferred || interaction.replied) return true;

  // `deferReply` crée un message de plus ; `deferUpdate` reprend celui qui porte
  // le composant. En mode compact, les trois éphémères d'une réservation — le
  // menu, le choix, le verdict — n'en font plus qu'un.
  if (compact && surMessageEphemere(interaction)) {
    return acquitter(() => (interaction as unknown as { deferUpdate: () => Promise<unknown> }).deferUpdate());
  }
  return acquitter(() => interaction.deferReply({ flags: [MessageFlags.Ephemeral] }));
}

/** Les trois portes du panneau, vers lesquelles « Retour » sait ramener. */
const ONGLETS_PANNEAU = ['salon', 'membres', 'propriete'] as const;
type OngletPanneau = (typeof ONGLETS_PANNEAU)[number];

/**
 * De quel sous-panneau vient cette action.
 *
 * En mode compact, le verdict remplace le menu qui l'a provoqué : sans chemin
 * de retour, la personne se retrouve devant une phrase et plus aucun bouton.
 * La table est explicite plutôt que déduite d'un préfixe — un identifiant mal
 * rangé enverrait vers la mauvaise porte sans rien casser, c'est-à-dire sans
 * que personne le voie.
 */
const ONGLET_DORIGINE: Readonly<Record<string, OngletPanneau>> = {
  bascule_verrou: 'salon',
  mode_select: 'salon',
  visibility_select: 'salon',
  saved_select: 'propriete',
  reserve: 'salon',
  reserve_select: 'salon',
  reserve_membres: 'salon',
  reglages: 'salon',
  reglages_mod: 'salon',
  rename: 'salon',
  rename_modal: 'salon',
  status: 'salon',
  status_modal: 'salon',
  limit: 'salon',
  limit_modal: 'salon',
  resa_rien: 'salon',
  resa_deplacer: 'salon',
  resa_deconnecter: 'salon',
  trust_select: 'membres',
  kick_select: 'membres',
  ban_select: 'membres',
  transfer_select: 'propriete',
  lock: 'salon',
  unlock: 'salon',
  chat: 'salon',
  membre_select: 'membres',
  membre_ici: 'membres',
  m_kick: 'membres',
  m_ban: 'membres',
  m_trust: 'membres',
  m_untrust: 'membres',
  m_ecrire: 'membres',
  m_redemander: 'membres',
  kick: 'membres',
  ban: 'membres',
  trust: 'membres',
  m_transfer: 'propriete',
  transfer: 'propriete',
  claim: 'propriete',
};

const LIBELLES_ONGLETS: Readonly<Record<OngletPanneau, (inputs: Record<string, never>, options: { locale: BotLocale }) => string>> = {
  salon: m.panel_tempvoice_tab_channel,
  membres: m.panel_tempvoice_tab_members,
  propriete: m.panel_tempvoice_tab_ownership,
};

function rangeeRetour(onglet: OngletPanneau, locale: BotLocale): ActionRowBuilder<MessageActionRowComponentBuilder> {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`tempvoice:${onglet}`)
      .setLabel(m.panel_tempvoice_btn_back({ tab: LIBELLES_ONGLETS[onglet]({}, { locale }) }, { locale }))
      .setEmoji('◀️')
      .setStyle(ButtonStyle.Secondary),
  );
}

// ─── Un seul sous-panneau par membre ───

/** Un jeton d'interaction vaut 15 minutes : le sous-panneau est lâché un peu avant. */
export const DUREE_SOUS_PANNEAU_MS = 14 * 60 * 1000;

/** Le dernier sous-panneau éphémère de chaque membre, clé `${salonId}:${membreId}`. */
const sousPanneaux = new Map<string, { interaction: RepliableInteraction; messageId: string; expireA: number }>();
/** Les rendus des trois portes : ils sont eux-mêmes la destination de « Retour ». */
const rendusDePorte = new WeakSet<object>();

function memoriserSousPanneau(cle: string, interaction: RepliableInteraction, messageId: string): void {
  const maintenant = Date.now();
  for (const [k, s] of sousPanneaux) if (s.expireA <= maintenant) sousPanneaux.delete(k);
  sousPanneaux.set(cle, { interaction, messageId, expireA: maintenant + DUREE_SOUS_PANNEAU_MS });
}

function oublierSousPanneaux(salonId: string, membreId?: string): void {
  if (membreId) {
    sousPanneaux.delete(`${salonId}:${membreId}`);
    return;
  }
  for (const cle of sousPanneaux.keys()) if (cle.startsWith(`${salonId}:`)) sousPanneaux.delete(cle);
}

/**
 * La charge telle qu'elle s'écrit dans le sous-panneau.
 *
 * `nouveau` : la charge était faite pour un message neuf (reply, followUp) ;
 * sans `components`, elle effacerait donc les menus du sous-panneau qu'elle
 * remplace. Une charge qui remplace un niveau reçoit « Retour » vers sa porte,
 * sauf si elle est la porte elle-même ou le porte déjà.
 */
function chargeSousPanneau(
  brute: unknown,
  options: { onglet: OngletPanneau | null; locale: BotLocale; ephemere: boolean; nouveau: boolean; message?: string },
): Record<string, unknown> {
  const source = (typeof brute === 'string' ? { content: brute } : brute ?? {}) as Record<string, unknown>;
  const copie: Record<string, unknown> = { ...source, ...(options.message ? { message: options.message } : {}) };
  const drapeaux = new MessageFlagsBitField((source.flags ?? 0) as number);
  if (options.ephemere) drapeaux.add(MessageFlags.Ephemeral);
  else drapeaux.remove(MessageFlags.Ephemeral);
  if (drapeaux.bitfield) copie.flags = drapeaux.bitfield;
  else delete copie.flags;
  const composants = Array.isArray(source.components) ? source.components : options.nouveau ? [] : null;
  if (composants) copie.components = composants;
  if (
    options.onglet && composants && composants.length < 5 && !rendusDePorte.has(source)
    && !JSON.stringify(composants).includes(`"tempvoice:${options.onglet}"`)
  ) {
    copie.components = [...composants, rangeeRetour(options.onglet, options.locale)];
  }
  // La marque V1 ne suit pas un étalement : elle est reposée sur la copie.
  return estSansConversionV2(source) ? sansConversionV2(copie) : copie;
}

type Methode = (charge?: unknown) => Promise<unknown>;

/**
 * Au plus deux messages par navigation : le panneau public et UN sous-panneau
 * éphémère par membre.
 *
 * - Clic dans un sous-panneau : toute réponse le remplace (deferUpdate, update,
 *   editReply), y compris confirmations et refus.
 * - Clic sur le panneau public : acquitté sans le toucher (deferUpdate), puis un
 *   éphémère neuf s'ouvre et l'ancien sous-panneau est supprimé. Le réécrire ne
 *   suffit pas : « Ignorer ce message » ne se voit pas côté API, l'édition
 *   réussit sur un message que la personne ne voit plus, et l'aide est perdue.
 *
 * Hors du salon (MP, carte postée ailleurs) l'interaction passe telle quelle.
 */
function brancherSurSousPanneau<T extends RepliableInteraction>(
  interaction: T,
  salonId: string,
  onglet: OngletPanneau | null,
  locale: BotLocale,
): T {
  const porteur = (interaction as { message?: Message | null }).message ?? null;
  if (!porteur || interaction.channelId !== salonId) return interaction;
  const cle = `${salonId}:${interaction.user.id}`;
  const i = interaction as unknown as Record<'deferUpdate' | 'update' | 'editReply' | 'followUp', Methode>;
  const acquittee = () => interaction.deferred || interaction.replied;
  const forme = (charge: unknown, ephemere: boolean, nouveau: boolean, message?: string) =>
    chargeSousPanneau(charge, { onglet, locale, ephemere, nouveau, message });
  let remplacements: Record<string, Methode>;

  if (porteur.flags?.has(MessageFlags.Ephemeral)) {
    // Mémorisé seulement une fois le sous-panneau acquitté : un clic qui ouvre
    // une fenêtre (`showModal`) n'a pas d'« @original », et l'éditer plus tard
    // depuis une porte publique ouvrait un second sous-panneau.
    const surLeSousPanneau = (appel: Promise<unknown>) => appel.then((r) => {
      memoriserSousPanneau(cle, interaction, '@original');
      return r;
    });
    const update: Methode = (charge) => surLeSousPanneau(i.update(charge));
    const deferUpdate: Methode = () => surLeSousPanneau(i.deferUpdate());
    // `deferReply` ouvrait un message neuf : l'édition qui suit le remplit.
    let differeConverti = false;
    const remplacer = (charge: unknown) => {
      const c = forme(charge, false, true);
      return acquittee() ? i.editReply(c) : update(c);
    };
    remplacements = {
      deferReply: () => {
        differeConverti = true;
        return deferUpdate();
      },
      reply: remplacer,
      followUp: remplacer,
      editReply: (charge) => i.editReply(forme(charge, false, differeConverti)),
      update,
      deferUpdate,
    };
  } else {
    // Le traitement a réécrit lui-même le message public (carte de décision) :
    // ses éditions suivantes le visent.
    let publicTouche = false;
    const afficher = async (charge: unknown): Promise<unknown> => {
      if (!acquittee()) await i.deferUpdate();
      const memo = sousPanneaux.get(cle);
      sousPanneaux.delete(cle);
      const message = (await i.followUp(forme(charge, true, true))) as Message;
      memoriserSousPanneau(cle, interaction, message.id);
      // Après l'envoi du neuf : jamais un instant sans sous-panneau. Déjà fermé ou jeton mort : rien à faire.
      if (memo && memo.expireA > Date.now()) {
        await (memo.interaction as unknown as { deleteReply: (m: string) => Promise<unknown> })
          .deleteReply(memo.messageId).catch(() => null);
      }
      return message;
    };
    remplacements = {
      deferReply: () => (acquittee() ? Promise.resolve() : i.deferUpdate()),
      reply: afficher,
      followUp: afficher,
      editReply: (charge) => (publicTouche ? i.editReply(charge) : afficher(charge)),
      update: (charge) => {
        publicTouche = true;
        return i.update(charge);
      },
      deferUpdate: () => {
        publicTouche = true;
        return i.deferUpdate();
      },
    };
  }

  return new Proxy(interaction, {
    get(cible, nom) {
      if (typeof nom === 'string' && Object.hasOwn(remplacements, nom)) return remplacements[nom];
      const valeur = Reflect.get(cible, nom, cible) as unknown;
      return typeof valeur === 'function' ? (valeur as (...a: unknown[]) => unknown).bind(cible) : valeur;
    },
  });
}

/**
 * Un éphémère de ce module, toujours sous la même forme.
 *
 * **Règle : jamais de `content` brut.** `patchV2` ne convertit une charge en
 * composants V2 que si elle porte des embeds. Un message posté en `content` naît
 * donc *legacy*, et la première édition qui, elle, portera un embed tentera de
 * le convertir en V2 — ce que Discord refuse tant que le `content` est là
 * (`MESSAGE_CANNOT_USE_LEGACY_FIELDS_WITH_COMPONENTS_V2`, HTTP 400).
 *
 * Tout passer par un embed met chaque message du module dans le même monde dès
 * sa naissance, et rend toutes les éditions suivantes possibles.
 */
function avis(texte: string, couleur = COULEUR_NEUTRE): EmbedBuilder {
  return new EmbedBuilder().setColor(couleur).setDescription(texte);
}

async function respond(
  interaction: RepliableInteraction,
  content: string,
  retour?: { onglet: OngletPanneau; locale: BotLocale } | null,
): Promise<void> {
  if (interaction.deferred || interaction.replied) {
    // ⚠️ Le verdict part en EMBED, jamais en `content` brut.
    //
    // `editReply` n'est pas converti en composants V2 par `patchV2` : il ne
    // connait pas le message cible et ne convertit que si la charge porte des
    // embeds. Or ce message-la EST en V2 des qu'un sous-panneau l'a occupe, et
    // Discord refuse alors tout `content`
    // (`MESSAGE_CANNOT_USE_LEGACY_FIELDS_WITH_COMPONENTS_V2`, HTTP 400).
    //
    // Passer par un embed remet la charge sur le chemin qui la convertit : le
    // texte devient un `TextDisplay`, le `content` disparait, et l'edition est
    // acceptee.
    const charge = {
      embeds: [new EmbedBuilder().setColor(COULEUR_NEUTRE).setDescription(content)],
      // Le menu qui a provoque le verdict est retire : un selecteur deja
      // consomme ne doit pas rester cliquable.
      components: retour ? [rangeeRetour(retour.onglet, retour.locale)] : [],
    };
    await interaction.editReply(charge).catch(() => null);
    return;
  }
  // Un embed, pas un `content` : voir la règle sur `avis`.
  await interaction.reply({ embeds: [avis(content)], flags: [MessageFlags.Ephemeral] }).catch(() => null);
}

interface ActionContext {
  interaction: RepliableInteraction & { customId: string };
  action: string;
  channel: VoiceChannel;
  cache: EntreeSalonTemporaire;
  guild: DiscordGuild;
  guildId: string;
  actingMember: GuildMember | null;
  /** Qui clique et ce que les modérateurs ont le droit de faire sur ce serveur :
   *  lus une fois, passés explicitement — `peutAgir` n'a pas de défaut. */
  ctxp: ContextePanneau;
  /** Un traitement qui refuse l'action le dit au journal, même sans passer par la garde. */
  issue?: 'Refusée';
  /** Posé par `changerProprietaire` quand CETTE action a changé le propriétaire : avant → après. */
  proprietaire?: { avant: string; apres: string };
  /** Posé par `appliquerDebordement` : qui a été déplacé ou déconnecté, et vers où. */
  debordement?: { membres: string[]; salon: string | null };
  /** Déconnectés par cette action : Discord l'a accepté, mais la passerelle peut
   *  annoncer leur départ après la relecture qui sert au journal. */
  sortis?: string[];
}

/** Plafond Discord du statut d'un salon vocal. */
const MAX_VOICE_STATUS_LENGTH = 500;

function textModal(customId: string, title: string, label: string, placeholder: string, maxLength: number, required = true) {
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title)
    .addLabelComponents(
      new LabelBuilder().setLabel(label).setTextInputComponent(new TextInputBuilder()
        .setCustomId('value')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder(placeholder)
        .setMaxLength(maxLength)
        .setRequired(required)),
    );
}

/**
 * Le sélecteur de personnes, dans la forme que le mode du panneau autorise.
 *
 * Le mode FLAT promet « les actions ne visent que les membres présents en
 * vocal, sans recherche » (`cm_tv_panel_mode_flat_hint`). Un `UserSelectMenu`
 * cherche dans TOUT le serveur : l'ouvrir depuis un panneau plat rendait la
 * promesse fausse en deux clics. En FLAT, le menu des PRÉSENTS prend sa place —
 * sous le MÊME `custom_id`, exactement comme `reserve_select` sert déjà tantôt
 * un menu de rôles imposés, tantôt le sélecteur libre de Discord.
 *
 * Rend `null` quand le mode FLAT ne laisse personne à proposer : un menu sans
 * option fait rejeter le message entier par Discord.
 */
async function selecteurPersonnes(
  channel: VoiceChannel,
  ctxp: ContextePanneau,
  customId: string,
  placeholder: string,
  options: { maxValues?: number; exclureId?: string } = {},
): Promise<ActionRowBuilder<MessageActionRowComponentBuilder> | null> {
  const maxValues = options.maxValues ?? 1;

  if (ctxp.presentation.mode !== 'FLAT') {
    return rangee(
      new UserSelectMenuBuilder()
        .setCustomId(customId)
        .setPlaceholder(placeholder)
        .setMinValues(1)
        .setMaxValues(maxValues),
    );
  }

  // La liste des présents est tout le propos du mode : la bâtir sur un cache
  // incomplet proposerait moins de monde qu'il n'y en a.
  await relireSalon(channel);
  const presents = [...(channel.members?.values() ?? [])]
    .filter((membre) => !membre.user?.bot && membre.id !== options.exclureId);
  if (presents.length === 0) return null;

  const listes = presents.slice(0, MAX_OPTIONS_MENU);
  return rangee(
    menuMembresPresents(listes, presents.length, ctxp.locale, customId)
      .setPlaceholder(placeholder)
      .setMinValues(1)
      .setMaxValues(Math.min(maxValues, listes.length)),
  );
}


// ─────────────────────────────────────────────────────────────────────────────
// Actions de la refonte
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Acquitte une interaction de composant sans consommer la réponse : `deferUpdate`
 * garde la main sur le message éphémère, qu'un `editReply` réécrira ensuite.
 */
async function acquitterMiseAJour(interaction: RepliableInteraction): Promise<boolean> {
  if (interaction.deferred || interaction.replied) return true;
  // ⚠️ `deferUpdate` ne vaut que sur un message ÉPHÉMÈRE. En mode FLAT, les
  // mêmes composants vivent sur le message PUBLIC : le `editReply` qui suit
  // remplacerait alors le panneau du salon par la fiche d'un membre, pour tout
  // le serveur. Sur un message public, on ouvre donc un éphémère à côté —
  // exactement ce que fait `ouvrirPorte` pour les trois portes.
  if (interaction.isMessageComponent() && surMessageEphemere(interaction)) {
    return acquitter(() => interaction.deferUpdate());
  }
  return deferIfNeeded(interaction);
}

/** Une réponse qui ne remplace pas le sous-panneau ouvert : elle s'ajoute à côté. */
async function reponseSupplementaire(interaction: RepliableInteraction, texte: string): Promise<void> {
  // Un embed, pas un `content` : voir la regle sur `avis`.
  const message = { embeds: [avis(texte)], flags: [MessageFlags.Ephemeral] as const };
  if (interaction.deferred || interaction.replied) {
    await interaction.followUp(message).catch(() => null);
    return;
  }
  await interaction.reply(message).catch(() => null);
}

/** Réécrit le sous-panneau « Salon » en place, pour que la bascule montre son nouvel état. */
/** Relectures en vol, par salon. */
const relectures = new Map<string, Promise<unknown>>();

/**
 * Relit le salon depuis Discord avant d'en montrer quoi que ce soit.
 *
 * `PermissionOverwriteManager.upsert` fait l'appel REST et rend le salon tel
 * quel : ce qu'on vient d'écrire n'est lisible qu'après un `CHANNEL_UPDATE` ou
 * une relecture forcée. Sans elle, un panneau redessiné juste après une action
 * affiche l'état d'avant — le défaut même que cette refonte corrige.
 *
 * Les appels simultanés partagent la même relecture : une action déclenche à la
 * fois la réécriture du panneau public et celle du sous-panneau, et rien ne
 * justifie deux allers-retours pour la même vérité.
 */
function relireSalon(channel: VoiceChannel): Promise<unknown> {
  const enCours = relectures.get(channel.id);
  if (enCours) return enCours;

  const relecture = Promise.resolve(
    channel.guild?.channels?.fetch(channel.id, { force: true }),
  )
    .catch(() => null)
    .then(() => hydraterMembresPresents(channel))
    .finally(() => relectures.delete(channel.id));

  relectures.set(channel.id, relecture);
  return relecture;
}

/**
 * Met en cache les membres présents qui n'y sont pas encore.
 *
 * `channel.members` de discord.js n'est pas la liste des personnes connectées :
 * c'est la liste des états vocaux **dont le membre est déjà en cache**. Un
 * membre absent du cache disparaît purement et simplement — du décompte
 * d'occupants, de la liste du sous-panneau, des autorisations d'écriture en
 * mode « ceux qui sont en vocal » et du décalage de réservation. Sans erreur,
 * sans trace, et d'autant plus souvent que le serveur est grand.
 *
 * Les états vocaux, eux, sont tenus à jour par l'intention `GuildVoiceStates` :
 * ils font foi sur qui est là. On part donc d'eux, et on récupère en une seule
 * fois les membres qui manquent.
 */
async function hydraterMembresPresents(channel: VoiceChannel): Promise<void> {
  const etats = channel.guild?.voiceStates?.cache;
  const membres = channel.guild?.members;
  if (!etats || !membres?.cache) return;

  const manquants = [...etats.values()]
    .filter((etat) => etat.channelId === channel.id && !membres.cache.has(etat.id))
    .map((etat) => etat.id);

  if (manquants.length === 0) return;
  await membres.fetch({ user: manquants }).catch((err: unknown) => {
    logger.warn('TempVoice', `Membres presents non recuperes pour ${channel.id} :`, err);
    return null;
  });
}

async function rafraichirSousPanneauSalon(ctx: ActionContext): Promise<void> {
  await relireSalon(ctx.channel);
  const rendu = await panneauSalon(ctx.channel, ctx.cache, ctx.ctxp);
  rendusDePorte.add(rendu);
  await ctx.interaction.editReply(rendu).catch(() => null);
}

/**
 * La fiche d'un membre, redessinée sur les vraies données après une action.
 *
 * Elle ne l'était pas : « Autoriser » écrivait la surcharge, postait son
 * message, et laissait la fiche annoncer « Non autorisé » — la personne lisait
 * le contraire de ce qu'elle venait de faire.
 */
async function rafraichirFicheMembre(ctx: ActionContext, cible: GuildMember): Promise<void> {
  // Pas de relecture ici : `ficheMembre` la fait elle-même, et une seconde
  // n'apprendrait rien de plus.
  const rendu = await ficheMembre(ctx.channel, ctx.cache, cible, ctx.interaction.user.id, ctx.ctxp);
  await ctx.interaction.editReply(rendu).catch(() => null);
}

/** Verrouiller et déverrouiller ne sont plus deux boutons dont l'un est toujours
 *  sans effet : c'est une bascule, et l'état courant décide du sens. */
async function basculerVerrou(ctx: ActionContext): Promise<string> {
  const { channel, cache, guildId } = ctx;
  const locale = ctx.ctxp.locale;

  // L'état doit être relu : `upsert` ne met pas le cache à jour, seul
  // `CHANNEL_UPDATE` le fait. Sans cette relecture, la bascule se décide sur un
  // état que la passerelle n'a pas encore rattrapé.
  await ctx.guild.channels.fetch(channel.id, { force: true }).catch(() => null);

  const verrouille = Boolean(
    channel.permissionOverwrites?.cache?.get(guildId)?.deny?.has(PermissionFlagsBits.Connect),
  );

  if (verrouille) {
    await deverrouillerSalon(channel, cache);
    await suivreAccesSiVisibilite(channel, guildId, cache);
    return `${I.unlock} ${m.panel_tempvoice_unlocked({}, { locale })}`;
  }

  await verrouillerSalon(channel, cache, ctx.interaction.user.id);
  await suivreAccesSiVisibilite(channel, guildId, cache);
  return `${I.lock} ${m.panel_tempvoice_locked({}, { locale })}`;
}

/** Le verrou de « Verrouiller », partagé par tout ce qui ferme le salon à @everyone. */
async function verrouillerSalon(channel: VoiceChannel, cache: EntreeSalonTemporaire, acteurId?: string): Promise<void> {
  // En « Personne » le propriétaire reste muet, en « ceux qui sont en vocal » sa
  // présence décide : le verrou ne lui pose le bit d'écriture dans aucun des deux.
  if (cache.modeEcriture !== 'nobody' && cache.modeEcriture !== 'inVoice') {
    await channel.permissionOverwrites.edit(
      cache.creatorId,
      ownerChatPatch(true, categoryOverwriteFor(channel, cache.creatorId)),
    );
  }
  await garderEntreeStaff(channel, acteurId);
  await channel.permissionOverwrites.edit(channel.guild.id, CHANNEL_PATCHES.lock);
  // Le verrou coupe `SendMessages` a @everyone - le bot compris, tant
  // qu'il n'a pas de surcharge a lui. Sans cela il ne peut plus mettre a
  // jour le panneau ni poster le moindre avis dans le salon.
  await relireMaintenant(channel);
  await assurerBotPeutEcrire(channel);
}

/** La réouverture de « Déverrouiller » : @everyone rendu à la catégorie, écriture rendue au mode. */
async function deverrouillerSalon(channel: VoiceChannel, cache: EntreeSalonTemporaire): Promise<void> {
  delete cache.reserveMembres;
  await channel.permissionOverwrites.edit(channel.guild.id, patchReouverture(CHANNEL_PATCHES.unlock, channel, cache));
  // Le mode réécrit @everyone : sans relecture, il reposerait le refus de connexion du cache.
  await relireMaintenant(channel);
  if (!await rendreEcritureAuMode(channel, cache)) {
    await channel.permissionOverwrites.edit(
      cache.creatorId,
      ownerChatPatch(false, categoryOverwriteFor(channel, cache.creatorId)),
    );
  }
}

/** « Suit l'accès » : verrouillé = caché, ouvert = visible. À appeler après tout changement de l'entrée de @everyone. */
export async function suivreAccesSiVisibilite(channel: VoiceChannel, guildId: string, cache: EntreeSalonTemporaire): Promise<void> {
  if (await visibiliteDuSalon(guildId, cache) !== 'acces') return;
  await relireMaintenant(channel);
  await reappliquerVisibilite(channel, guildId, cache);
}

/**
 * Retire une demande à laquelle personne n'aura l'occasion de répondre.
 *
 * Elle est résolue en « acceptée » parce que c'est la seule décision qui ne
 * pose pas de silence : personne n'a tranché, et le demandeur doit pouvoir
 * réessayer dès que la cause est levée.
 */
async function annulerDemande(guildId: string, salonId: string, demandeurId: string, maintenant: number): Promise<void> {
  registreDemandes.resoudre(guildId, salonId, demandeurId, 'acceptee', maintenant);
  await persisterEtatSalon(guildId, salonId);
}

/**
 * Prévient le propriétaire, en essayant chaque canal jusqu'à ce qu'un aboutisse.
 *
 * Aucun canal n'est sûr : les MP se ferment sans que Discord offre de le
 * vérifier avant l'envoi, et un salon dédié peut avoir été supprimé ou fermé au
 * bot depuis que le dashboard l'a choisi. `ordreNotification` donne l'ordre et
 * garde toujours une issue derrière le premier choix.
 *
 * La mention accompagne la carte : c'est elle qui notifie, un embed n'en
 * produisant aucune.
 */
async function transmettreCarteDecision(
  channel: VoiceChannel,
  guild: DiscordGuild,
  carte: PanneauRendu,
  canaux: readonly CanalNotification[],
  options: {
    /** Qui est mentionné, et le seul qu'un MP peut joindre. */
    destinataireId?: string | null;
    canalId?: string | null;
    /** Le serveur a réglé V1 : la carte part sans conversion en Components V2. */
    v1?: boolean;
  } = {},
): Promise<{ canal: CanalNotification; message: Message | null } | null> {
  const { destinataireId = null, canalId = null } = options;
  const mention = destinataireId ? `<@${destinataireId}>` : '';
  // La marque V1 est une clé non énumérable : elle se pose sur la charge
  // finale, qu'un étalement aurait perdue.
  const charge = <T extends object>(p: T): T => (options.v1 ? sansConversionV2(p) : p);
  const publique = () => charge({
    ...(mention ? { content: mention } : {}),
    ...carte,
    allowedMentions: { users: destinataireId ? [destinataireId] : [] },
  });
  let destinataire: GuildMember | null | undefined;

  for (const canal of canaux) {
    if (canal === 'VOICE') {
      const poste = await channel.send(publique()).catch((err: unknown) => {
        logger.warn('TempVoice', `La carte de décision n'a pas pu être postée dans ${channel.id} :`, err);
        return null;
      });
      if (poste) return { canal: 'VOICE', message: poste };
      continue;
    }

    if (canal === 'DM') {
      if (!destinataireId) continue;
      if (destinataire === undefined) destinataire = await guild.members.fetch(destinataireId).catch(() => null);
      // Un MP fermé rejette l'envoi : seul un envoi résolu vaut remise.
      const envoi = destinataire
        ? await destinataire.send(charge({ ...carte })).then((message) => ({ message: message ?? null })).catch(() => null)
        : null;
      if (envoi) return { canal: 'DM', message: envoi.message };
      continue;
    }

    if (!canalId) continue;
    const dedie = await guild.channels.fetch(canalId).catch(() => null);
    if (!dedie?.isTextBased()) continue;
    // Un salon où le bot ne peut pas écrire n'est pas un canal : l'essayer
    // quand même coûterait un aller-retour pour un refus certain.
    const moi = guild.members.me;
    if (moi && !dedie.permissionsFor(moi)?.has(PermissionFlagsBits.SendMessages)) continue;
    const poste = await dedie.send(publique()).catch((err: unknown) => {
      logger.warn('TempVoice', `La carte de décision n'a pas pu être postée dans ${canalId} :`, err);
      return null;
    });
    if (poste) return { canal: 'CHANNEL', message: poste };
  }

  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Passation d'un salon dont le propriétaire est parti
//
// Trois étapes, en mémoire seulement, une au plus par salon :
//   - passation : le propriétaire parti a reçu en MP le menu des présents ;
//     seuls son choix et le staff changent la propriété jusqu'au délai ;
//   - attente : le message « Récupérer le salon » est posté, le premier membre
//     présent qui clique l'obtient ;
//   - reclame : un membre l'a obtenu, le staff peut annuler pendant dix minutes.
// Un redémarrage les perd. L'absence d'étape vaut « récupération ouverte » :
// le propriétaire reste celui que la base porte, le bouton du panneau marche,
// et un ancien message cliqué fait une réclamation ordinaire.
// ─────────────────────────────────────────────────────────────────────────────

interface EtapePassation {
  etape: 'passation';
  proprietaireId: string;
  expireA: number;
  /** `null` tant que le MP n'est pas parti : l'étape est posée avant la première lecture. */
  minuteur: ReturnType<typeof setTimeout> | null;
  locale: BotLocale;
  /** Le MP envoyé, refermé quand la passation se termine ; `null` avant l'envoi. */
  mp: Message | null;
}

interface EtapeAttente {
  etape: 'attente';
  /** Le propriétaire parti, nommé dans le message. */
  ancienId: string;
  message: Message;
  minuteur: null;
  locale: BotLocale;
  /** Le message dit que seuls les modérateurs peuvent récupérer. */
  moderateurs: boolean;
}

interface EtapeReclame {
  etape: 'reclame';
  reclamantId: string;
  ancienId: string;
  message: Message;
  minuteur: ReturnType<typeof setTimeout>;
  locale: BotLocale;
  moderateurs: boolean;
}

type EtapePropriete = EtapePassation | EtapeAttente | EtapeReclame;

const proprietes = new Map<string, EtapePropriete>();

/** Le bouton « Annuler la réclamation » expire au bout de ce délai. */
const DUREE_ANNULATION_MS = 10 * 60 * 1000;

/** Termine l'étape en cours : minuterie coupée, état retiré. */
function clorePropriete(salonId: string): EtapePropriete | undefined {
  const etape = proprietes.get(salonId);
  if (!etape) return undefined;
  if (etape.minuteur) clearTimeout(etape.minuteur);
  proprietes.delete(salonId);
  return etape;
}

/** Réécrit un message de passation ; un échec (message supprimé, MP fermé) n'arrête rien. */
function editerMessage(message: Message | null | undefined, charge: PanneauRendu): void {
  // Un message posté en V1 reste en V1 : converti en V2 à l'édition, il garderait son embed et Discord refuserait.
  if (message && !messageEstV2(message)) sansConversionV2(charge);
  void Promise.resolve().then(() => message?.edit(charge)).catch(() => null);
}

function fermerCarte(message: Message | null | undefined, texte: string): void {
  editerMessage(message, { embeds: [avis(texte)], components: [] });
}

/** L'échéance passe dans la file du salon, après tout changement de propriétaire en cours. */
function minuteriePropriete(channel: VoiceChannel, delaiMs: number, tache: () => Promise<void>): ReturnType<typeof setTimeout> {
  const minuteur = setTimeout(() => {
    void serializeByChannel(channel.id, tache).catch((err: unknown) => {
      logger.warn('TempVoice', `Échéance de passation non traitée sur ${channel.id} :`, err);
    });
  }, delaiMs);
  (minuteur as unknown as { unref?: () => void }).unref?.();
  return minuteur;
}

/** Les secondes comptent ici : « 1 min » pour trente secondes serait faux. */
function formaterDelai(ms: number, locale: BotLocale): string {
  return ms < 60_000
    ? m.panel_tempvoice_duration_sec({ count: Math.max(1, Math.round(ms / 1000)) }, { locale })
    : formaterDuree(ms, locale);
}

/**
 * Pourquoi ce membre ne peut pas récupérer le salon maintenant, `null` s'il le
 * peut. Le staff passe toujours ; un membre attend la fin de la passation.
 */
function raisonRecuperation(channel: VoiceChannel, ctxp: ContextePanneau): string | null {
  if (ctxp.staff) return null;
  const locale = ctxp.locale;
  if (ctxp.propriete.claimWho === 'moderators') return m.panel_tempvoice_claim_moderators_only({}, { locale });
  const etape = proprietes.get(channel.id);
  if (etape?.etape !== 'passation') return null;
  const secondes = Math.max(1, Math.ceil((etape.expireA - Date.now()) / 1000));
  return m.panel_tempvoice_claim_wait_handover({ seconds: secondes }, { locale });
}

/**
 * Une ligne `voice_panel` pour ce qui arrive sans clic (départ, échéance,
 * annulation) : même forme que `journaliserActionPanneau`, acteur « Système ».
 */
async function journaliserPropriete(
  channel: VoiceChannel,
  locale: BotLocale,
  libelle: string,
  details: { canal?: string; avant?: string; apres?: string; motif?: string } = {},
): Promise<void> {
  const L = { locale };
  const champs: ChampJournal[] = [];
  if (details.canal) champs.push({ name: m.log_tempvoice_field_via({}, L), value: details.canal, inline: true });
  if (details.avant && details.apres) {
    champs.push({ name: m.log_tempvoice_field_owner({}, L), value: `<@${details.avant}> → <@${details.apres}>`, inline: true });
  }
  if (details.motif) champs.push({ name: m.log_tempvoice_field_reason({}, L), value: details.motif, inline: false });
  await envoyerJournalVocal({ guild: channel.guild, locale, salonId: channel.id, parentId: channel.parentId, libelle, champs });
}

/** Le MP du propriétaire qui part : le menu des présents, rien d'autre. */
function carteDesignation(
  channel: VoiceChannel,
  proprietaireId: string,
  presents: GuildMember[],
  delaiMs: number,
  locale: BotLocale,
): PanneauRendu {
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(COULEUR_ACCENT)
        .setTitle(`${I.crown} ${m.panel_tempvoice_handover_title({}, { locale })}`)
        .setDescription(m.panel_tempvoice_handover_desc({ channel: channel.name, duration: formaterDelai(delaiMs, locale) }, { locale })),
    ],
    components: [
      rangee(
        // Identifiant `leader:<propriétaire>:<salon>` : le MP n'a pas le salon sous la main.
        menuMembresPresents(presents.slice(0, MAX_OPTIONS_MENU), presents.length, locale, `tempvoice:leader:${proprietaireId}:${channel.id}`)
          .setPlaceholder(m.panel_tempvoice_handover_placeholder({}, { locale })),
      ),
    ],
  };
}

/**
 * Le message « Récupérer le salon » du chat du salon. Une fois le salon pris,
 * le bouton reste, grisé, sous « Récupéré par X » ; l'annulation n'apparaît
 * que pour la réclamation d'un membre, et seul le staff peut s'en servir.
 */
function messageReclamation(
  salonId: string,
  ancienId: string,
  locale: BotLocale,
  prise?: { par: string; annulable: boolean },
  moderateurs = false,
): PanneauRendu {
  const description = moderateurs
    ? m.panel_tempvoice_claim_embed_desc_moderators({ owner: ancienId }, { locale })
    : m.panel_tempvoice_claim_embed_desc({ owner: ancienId }, { locale });
  const boutons = [
    // L'icône « récupérer » manque au jeu `ktb_` : l'Unicode reste.
    new ButtonBuilder()
      .setCustomId('tempvoice:reclamer')
      .setLabel(`${ICONES_ABSENTES.recuperer} ${m.panel_tempvoice_btn_claim({}, { locale })}`)
      .setStyle(ButtonStyle.Success)
      .setDisabled(Boolean(prise)),
  ];
  if (prise?.annulable) {
    boutons.push(
      new ButtonBuilder()
        .setCustomId(`tempvoice:reclam_annuler:${prise.par}:${salonId}`)
        .setLabel(m.panel_tempvoice_btn_cancel_claim({}, { locale }))
        .setStyle(ButtonStyle.Danger),
    );
  }
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(prise ? COULEUR_NEUTRE : COULEUR_ACCENT)
        .setTitle(`${I.crown} ${m.panel_tempvoice_claim_embed_title({}, { locale })}`)
        .setDescription(prise ? `${description}\n\n${m.panel_tempvoice_claim_embed_taken({ user: prise.par }, { locale })}` : description),
    ],
    components: [rangee(...boutons)],
  };
}

/** La propriété est passée à `nouveauId` par un autre chemin : l'étape en cours le dit. */
function remplacerEtape(salonId: string, etape: EtapePropriete | undefined, nouveauId: string): void {
  if (!etape) return;
  if (etape.etape === 'passation') {
    fermerCarte(etape.mp, `${I.check} ${m.panel_tempvoice_handover_taken({ user: nouveauId }, { locale: etape.locale })}`);
    return;
  }
  editerMessage(etape.message, messageReclamation(salonId, etape.ancienId, etape.locale, { par: nouveauId, annulable: false }, etape.moderateurs));
}

interface OptionsPassation {
  reglages: TempVoiceOwnershipSettings;
  v1: boolean;
  locale: BotLocale;
}

/** Sans choix du propriétaire : le message « Récupérer le salon », si le serveur le veut. */
async function posterReclamation(
  channel: VoiceChannel,
  entree: EntreeSalonTemporaire,
  options: OptionsPassation,
  motif: string,
): Promise<void> {
  planifierRafraichissementPanneau(channel);
  if (!options.reglages.claimEmbedEnabled) {
    await journaliserPropriete(channel, options.locale, m.log_tempvoice_own_claim_open({}, { locale: options.locale }), { motif });
    return;
  }

  const ancienId = entree.creatorId;
  const moderateurs = options.reglages.claimWho === 'moderators';
  const rendu = messageReclamation(channel.id, ancienId, options.locale, undefined, moderateurs);
  const poste = await channel.send(options.v1 ? sansConversionV2({ ...rendu }) : rendu).catch((err: unknown) => {
    logger.warn('TempVoice', `Le message de récupération n'a pas pu être posté dans ${channel.id} :`, err);
    return null;
  });
  if (!poste) {
    await journaliserPropriete(channel, options.locale, m.log_tempvoice_own_claim_post_failed({}, { locale: options.locale }), { motif });
    return;
  }

  // Revenu, salon repris ou supprimé pendant l'envoi : le message n'a plus d'objet.
  if (channel.members?.has(ancienId) || tempChannels.get(channel.id) !== entree
    || entree.creatorId !== ancienId || proprietes.has(channel.id)) {
    void Promise.resolve().then(() => poste.delete()).catch(() => null);
    return;
  }
  proprietes.set(channel.id, { etape: 'attente', ancienId, message: poste, minuteur: null, locale: options.locale, moderateurs });
  await journaliserPropriete(channel, options.locale, m.log_tempvoice_own_claim_posted({}, { locale: options.locale }), { motif });
}

/**
 * Le propriétaire quitte son salon : s'il reste du monde, il reçoit en MP le
 * menu des présents ; sinon, ou sans MP possible, le salon est à récupérer.
 */
async function proposerPassation(channel: VoiceChannel, entree: EntreeSalonTemporaire): Promise<void> {
  try {
    await deroulerPassation(channel, entree);
  } catch (err) {
    // Une étape restée sans minuterie rendrait le salon impossible à récupérer.
    const etape = proprietes.get(channel.id);
    if (etape?.etape === 'passation' && !etape.minuteur) clorePropriete(channel.id);
    logger.warn('TempVoice', `Passation interrompue sur ${channel.id} :`, err);
  }
}

async function deroulerPassation(channel: VoiceChannel, entree: EntreeSalonTemporaire): Promise<void> {
  const guild = channel.guild;
  const proprietaireId = entree.creatorId;

  // L'étape est posée avant la première lecture : pendant les lectures et
  // l'envoi du MP, un membre qui clique « Récupérer » trouve déjà la passation
  // en cours. Un départ remplace l'étape précédente : l'annulation d'une
  // réclamation d'avant expire avec ce nouveau message.
  const etape: EtapePassation = {
    etape: 'passation',
    proprietaireId,
    expireA: Date.now() + TEMP_VOICE_OWNERSHIP_DEFAULTS.handoverDelaySeconds * 1000,
    locale: FALLBACK_LOCALE,
    mp: null,
    minuteur: null,
  };
  remplacerEtape(channel.id, clorePropriete(channel.id), proprietaireId);
  proprietes.set(channel.id, etape);
  const enCours = () => proprietes.get(channel.id) === etape;

  const module = await lireReglagesAdmin(guild.id);
  const options: OptionsPassation = {
    reglages: module.propriete,
    v1: (await presentationDuSalon(guild.id, entree, module)).composants === 'V1',
    locale: await resolveGuildLocale(guild.id, guild.preferredLocale ?? null),
  };
  const { locale } = options;
  etape.locale = locale;
  if (!enCours()) return;

  const presents = [...(channel.members?.values() ?? [])].filter((membre) => !membre.user?.bot);
  if (presents.length === 0 || !module.propriete.handoverDmEnabled) {
    clorePropriete(channel.id);
    await posterReclamation(channel, entree, options, presents.length === 0
      ? m.log_tempvoice_own_motif_empty({}, { locale })
      : m.log_tempvoice_own_motif_dm_off({}, { locale }));
    return;
  }

  const delaiMs = module.propriete.handoverDelaySeconds * 1000;
  etape.expireA = Date.now() + delaiMs;
  const envoi = await transmettreCarteDecision(
    channel,
    guild,
    carteDesignation(channel, proprietaireId, presents, delaiMs, locale),
    ['DM'],
    { destinataireId: proprietaireId, v1: options.v1 },
  );

  if (channel.members?.has(proprietaireId) || tempChannels.get(channel.id) !== entree
    || entree.creatorId !== proprietaireId || !enCours()) {
    // L'étape a été close ou remplacée pendant l'envoi : le MP n'a plus d'objet.
    if (enCours()) clorePropriete(channel.id);
    const supprime = tempChannels.get(channel.id) !== entree;
    fermerCarte(envoi?.message, entree.creatorId !== proprietaireId && !supprime
      ? `${I.check} ${m.panel_tempvoice_handover_taken({ user: entree.creatorId }, { locale })}`
      : `${I.warn} ${supprime ? m.panel_tempvoice_handover_channel_deleted({}, { locale }) : m.panel_tempvoice_handover_owner_back({}, { locale })}`);
    return;
  }
  if (!envoi) {
    clorePropriete(channel.id);
    await posterReclamation(channel, entree, options, m.log_tempvoice_own_motif_dm_closed({}, { locale }));
    return;
  }

  etape.mp = envoi.message;
  etape.expireA = Date.now() + delaiMs;
  etape.minuteur = minuteriePropriete(channel, delaiMs, async () => {
    if (!enCours()) return;
    clorePropriete(channel.id);
    fermerCarte(etape.mp, `${I.warn} ${m.panel_tempvoice_handover_expired({}, { locale })}`);
    await journaliserPropriete(channel, locale, m.log_tempvoice_own_handover_timeout({}, { locale }));
    await posterReclamation(channel, entree, options, m.log_tempvoice_own_motif_timeout({}, { locale }));
  });
  await journaliserPropriete(channel, locale, m.log_tempvoice_own_handover_sent({}, { locale }), {
    canal: m.log_tempvoice_own_dm({}, { locale }),
    motif: m.log_tempvoice_own_delay({ seconds: module.propriete.handoverDelaySeconds }, { locale }),
  });
}

/**
 * Un salon supprimé hors du chemin habituel (dashboard, suppression à la main) :
 * son étape de passation est annulée et son état en mémoire oublié, sans
 * minuterie qui survive au salon.
 */
export function oublierProprieteSalon(channel: VoiceChannel): void {
  annulerPropriete(channel, 'suppression');
  oublierSalon(channel.guild?.id ?? '', channel.id);
}

/** Le propriétaire revient, le salon disparaît : l'étape en cours s'arrête là. */
function annulerPropriete(channel: VoiceChannel, motif: 'retour' | 'suppression'): void {
  // Le retour qui compte est celui du propriétaire absent : après une
  // réclamation, le propriétaire est le réclamant, déjà présent.
  if (motif === 'retour' && proprietes.get(channel.id)?.etape === 'reclame') return;
  const etape = clorePropriete(channel.id);
  if (!etape) return;
  const L = { locale: etape.locale };
  const pourquoi = motif === 'retour' ? m.log_tempvoice_own_why_back({}, L) : m.log_tempvoice_own_why_deleted({}, L);

  if (etape.etape === 'passation') {
    // Avant l'envoi du MP, rien n'a été annoncé : `proposerPassation` referme
    // la carte et ne journalise pas une annulation sans départ.
    if (etape.mp) {
      fermerCarte(etape.mp, `${I.warn} ${motif === 'retour'
        ? m.panel_tempvoice_handover_owner_back({}, { locale: etape.locale })
        : m.panel_tempvoice_handover_channel_deleted({}, { locale: etape.locale })}`);
      void journaliserPropriete(channel, etape.locale, m.log_tempvoice_own_handover_cancelled({ why: pourquoi }, L));
    }
  } else {
    // Le message vit dans le salon : il part avec lui, ou au retour du propriétaire.
    if (motif === 'retour') void Promise.resolve().then(() => etape.message.delete()).catch(() => null);
    void journaliserPropriete(channel, etape.locale, m.log_tempvoice_own_claim_removed({ why: pourquoi }, L));
  }
  // Un salon supprimé n'a plus de panneau à redessiner.
  if (motif === 'retour') planifierRafraichissementPanneau(channel);
}

/**
 * Le choix du propriétaire parti, depuis son MP. L'étape est revue dans la
 * file du salon : un retour, l'échéance ou un modérateur passés entre-temps
 * rendent le MP périmé. Un membre choisi qui a quitté le vocal est refusé, et
 * le MP reste valable jusqu'au délai.
 */
async function designerLeader(ctx: ActionContext, cibleId: string): Promise<void> {
  const { interaction, channel, cache, guild, ctxp } = ctx;
  const locale = ctxp.locale;
  const proprietaireId = interaction.customId.split(':')[2] ?? '';

  const issue = await serializeByChannel(channel.id, async (): Promise<'perimee' | 'parti' | GuildMember> => {
    const etape = proprietes.get(channel.id);
    if (etape?.etape !== 'passation' || etape.proprietaireId !== proprietaireId
      || interaction.user.id !== proprietaireId || cache.creatorId !== proprietaireId) return 'perimee';
    const cible = channel.members?.get(cibleId)
      ?? (presentsDuSalon(channel).includes(cibleId) ? await fetchOrGone(guild.members.fetch(cibleId)) : null);
    if (!cible || cible.user?.bot) return 'parti';
    // L'étape n'est close qu'après : si Discord refuse, le choix reste possible.
    await changerProprietaire(channel, cache, guild, cible, ctx);
    clorePropriete(channel.id);
    return cible;
  });

  if (issue === 'perimee') {
    const texte = `${I.warn} ${m.panel_tempvoice_handover_stale({}, { locale })}`;
    // La carte n'appartient qu'au propriétaire parti : un autre clic ne la referme pas.
    if (interaction.user.id === proprietaireId) await cloreCarteDecision(interaction, texte);
    await respond(interaction, texte);
    return;
  }
  if (issue === 'parti') {
    ctx.issue = 'Refusée';
    const nom = guild.members.cache?.get(cibleId)?.displayName ?? cibleId;
    await respond(interaction, `${I.warn} ${m.panel_tempvoice_handover_gone({ name: nom }, { locale })}`);
    return;
  }

  const texte = m.panel_tempvoice_handover_named({ name: issue.displayName, owner: proprietaireId }, { locale });
  await cloreCarteDecision(interaction, texte);
  await respond(interaction, texte);
  await channel.send({ content: texte, allowedMentions: { parse: [] } }).catch(() => null);
  planifierRafraichissementPanneau(channel);
}

/**
 * « Récupérer le salon », depuis le panneau (`claim`) ou depuis le message du
 * chat (`reclamer`). Le premier clic valide gagne : la prise est revue dans la
 * file du salon, et les suivants trouvent un propriétaire présent.
 */
async function reclamerSalon(ctx: ActionContext, reply: (texte: string) => Promise<void>): Promise<void> {
  const { interaction, channel, cache, guild, ctxp } = ctx;
  const locale = ctxp.locale;
  const demandeurId = interaction.user.id;
  const refuser = async (texte: string): Promise<void> => {
    ctx.issue = 'Refusée';
    await reply(texte);
  };

  const verdict = peutAgir(ctxp.role, 'recuperer', ctxp.reglages, locale);
  if (!verdict.autorise) return refuser(`${I.crown} ${verdict.raison}`);
  if (channel.members.has(cache.creatorId)) return refuser(`${I.crown} ${m.panel_tempvoice_claim_taken({ user: cache.creatorId }, { locale })}`);
  // On ne récupère que le salon où l'on se trouve : le panneau reste lisible
  // depuis l'extérieur.
  if (!channel.members.has(demandeurId)) return refuser(m.panel_tempvoice_err_join_before_claim({}, { locale }));
  const demandeur = ctx.actingMember;
  if (!demandeur) return refuser(m.panel_tempvoice_err_profile_unreadable_formal({}, { locale }));
  const raison = raisonRecuperation(channel, ctxp);
  if (raison) return refuser(`${I.lock} ${raison}`);

  // La règle est revue dans la file : une passation ouverte pendant les
  // lectures ci-dessus (départ du propriétaire) ferme la porte à un membre.
  const prise = await serializeByChannel(channel.id, async () => {
    if (channel.members.has(cache.creatorId)) return null;
    const attente = raisonRecuperation(channel, ctxp);
    if (attente) return attente;
    const avant = cache.creatorId;
    await changerProprietaire(channel, cache, guild, demandeur, ctx);
    return { precedente: clorePropriete(channel.id), avant };
  });
  if (!prise) return refuser(`${I.crown} ${m.panel_tempvoice_claim_taken({ user: cache.creatorId }, { locale })}`);
  if (typeof prise === 'string') return refuser(`${I.lock} ${prise}`);

  const { precedente, avant } = prise;
  // Le message à mettre à jour : celui de l'étape, ou celui qu'on vient de
  // cliquer quand l'étape a été perdue (redémarrage).
  const message = precedente && precedente.etape !== 'passation'
    ? precedente.message
    : ctx.action === 'reclamer' && interaction.isMessageComponent() ? interaction.message : null;
  if (precedente?.etape === 'passation') remplacerEtape(channel.id, precedente, demandeurId);

  const annulable = Boolean(message) && !ctxp.staff && ctxp.propriete.moderatorClaimOverride;
  const moderateurs = ctxp.propriete.claimWho === 'moderators';
  if (message) editerMessage(message, messageReclamation(channel.id, avant, locale, { par: demandeurId, annulable }, moderateurs));
  if (message && annulable) {
    const etape: EtapeReclame = {
      etape: 'reclame',
      reclamantId: demandeurId,
      ancienId: avant,
      message,
      locale,
      moderateurs,
      minuteur: minuteriePropriete(channel, DUREE_ANNULATION_MS, async () => {
        if (proprietes.get(channel.id) !== etape) return;
        clorePropriete(channel.id);
        editerMessage(message, messageReclamation(channel.id, avant, locale, { par: demandeurId, annulable: false }, moderateurs));
        await journaliserPropriete(channel, locale, m.log_tempvoice_own_claim_cancel_end({}, { locale }));
      }),
    };
    proprietes.set(channel.id, etape);
  }

  const annonce = m.panel_tempvoice_claimed({ name: demandeur.displayName }, { locale });
  await reply(annonce);
  // Le message mis à jour annonce déjà la récupération dans le salon.
  if (!message) await channel.send({ content: annonce, allowedMentions: { parse: [] } }).catch(() => null);
  planifierRafraichissementPanneau(channel);
}

/**
 * Un modérateur annule la réclamation d'un membre : le réclamant perd la
 * propriété, qui revient nominalement au propriétaire parti — absent, donc le
 * salon est de nouveau à récupérer, et il retrouve son salon s'il revient.
 */
async function annulerReclamation(ctx: ActionContext): Promise<void> {
  const { interaction, channel, cache, guild, ctxp } = ctx;
  const locale = ctxp.locale;
  if (!ctxp.staff) {
    ctx.issue = 'Refusée';
    await respond(interaction, `${I.lock} ${m.panel_tempvoice_claim_staff_only({}, { locale })}`);
    return;
  }
  // Le bouton posté avant la désactivation du réglage reste cliquable : le
  // refus se dit ici, sur le réglage lu à ce clic.
  if (!ctxp.propriete.moderatorClaimOverride) {
    ctx.issue = 'Refusée';
    await respond(interaction, `${I.warn} ${m.panel_tempvoice_claim_stale({}, { locale })}`);
    return;
  }
  const reclamantId = interaction.customId.split(':')[2] ?? '';
  const valide = () => {
    const etape = proprietes.get(channel.id);
    return etape?.etape === 'reclame' && etape.reclamantId === reclamantId && cache.creatorId === reclamantId ? etape : null;
  };

  const lue = valide();
  const ancien = lue ? await fetchOrGone(guild.members.fetch(lue.ancienId)) : null;
  if (lue && !ancien) {
    ctx.issue = 'Refusée';
    await respond(interaction, `${I.warn} ${m.panel_tempvoice_claim_previous_owner_gone({}, { locale })}`);
    return;
  }

  const etape = ancien && await serializeByChannel(channel.id, async () => {
    const encore = valide();
    if (!encore) return null;
    await changerProprietaire(channel, cache, guild, ancien, ctx);
    clorePropriete(channel.id);
    return encore;
  });
  if (!etape || !ancien) {
    await respond(interaction, `${I.warn} ${m.panel_tempvoice_claim_stale({}, { locale })}`);
    return;
  }

  const texte = `${I.cross} ${m.panel_tempvoice_claim_cancelled_by({ user: reclamantId, mod: interaction.user.id }, { locale })}`;
  fermerCarte(etape.message, texte);
  await respond(interaction, texte);
  if (!channel.members.has(ancien.id)) {
    await posterReclamation(channel, cache, {
      reglages: ctxp.propriete,
      v1: ctxp.presentation.composants === 'V1',
      locale,
    }, m.log_tempvoice_own_motif_claim_cancelled({ claimant: reclamantId, moderator: interaction.user.id }, { locale }));
  }
  planifierRafraichissementPanneau(channel);
}

/**
 * « Demander l'accès » : le bouton de celui qui est dehors.
 *
 * Rien n'est écrit dans le salon par le demandeur — sa demande ne doit pas
 * devenir du bruit. Les trois garde-fous sont dans le registre.
 */
async function traiterDemandeAcces(ctx: ActionContext): Promise<void> {
  const { interaction, channel, cache, guild, guildId, ctxp } = ctx;
  const demandeurId = interaction.user.id;
  const maintenant = Date.now();
  const locale = ctxp.locale;

  const verdict = peutAgir(ctxp.role, 'demanderAcces', ctxp.reglages, ctxp.locale);
  if (!verdict.autorise) {
    await respond(interaction, `${I.crown} ${verdict.raison}`);
    return;
  }

  // Un panneau posté avant qu'un administrateur ne désactive les demandes porte
  // encore le bouton : le refus se dit ici, le bouton grisé ne suffit pas.
  if (!ctxp.demandes.activees) {
    await respond(interaction, `${I.lock} ${m.panel_tempvoice_requests_disabled({}, { locale })}`);
    return;
  }

  const etat = await lireEtatSalon(channel, cache);
  if (!boutonDemanderAccesVisible({ verrouille: etat.verrouille, reserve: etat.reserveRoleId !== null }, ctxp.demandes)) {
    await respond(interaction, `${I.unlock} ${m.panel_tempvoice_channel_open_just_join({}, { locale })}`);
    return;
  }

  const resultat = registreDemandes.demander(guildId, channel.id, demandeurId, maintenant, {
    expirationMs: ctxp.demandes.expirationMs,
    silenceMs: ctxp.demandes.silenceMs,
  });
  if (resultat.statut === 'enregistree') await persisterEtatSalon(guildId, channel.id);

  if (resultat.statut === 'silence') {
    await respond(
      interaction,
      `${I.cross} ${m.panel_tempvoice_request_cooldown({ duration: formaterDuree(resultat.resteMs, locale) }, { locale })}`,
    );
    return;
  }

  if (resultat.statut === 'dejaEnAttente') {
    await respond(
      interaction,
      `${I.warn} ${m.panel_tempvoice_request_pending({ duration: formaterDuree(resultat.resteMs, locale) }, { locale })}`,
    );
    return;
  }

  const demandeur = await guild.members.fetch(demandeurId).catch(() => null);
  if (!demandeur) {
    await annulerDemande(guildId, channel.id, demandeurId, maintenant);
    await respond(interaction, m.panel_tempvoice_err_profile_unreadable({}, { locale }));
    return;
  }

  const carte = carteDecision(
    demandeur,
    channel.id,
    registreDemandes.estEnSilence(guildId, channel.id, demandeurId, maintenant),
    resultat.demande.expireA,
    locale,
  );
  const voie = await transmettreCarteDecision(channel, guild, carte, ordreNotification(ctxp.demandes), {
    destinataireId: cache.creatorId,
    canalId: ctxp.demandes.canalId,
  });

  if (!voie) {
    // Aucun canal n'a abouti : laisser la demande en attente ferait patienter
    // le demandeur devant une réponse que personne ne peut lui donner.
    await annulerDemande(guildId, channel.id, demandeurId, maintenant);
    await respond(interaction, m.panel_tempvoice_err_request_undelivered({}, { locale }));
    return;
  }

  await interaction
    .editReply({
      embeds: [
        new EmbedBuilder()
          .setColor(COULEUR_NEUTRE)
          .setTitle(`${I.check} ${m.panel_tempvoice_request_sent_title({}, { locale })}`)
          .setDescription(m.panel_tempvoice_request_sent_desc({ owner: cache.creatorId }, { locale })),
      ],
    })
    .catch(() => null);
}

/**
 * Ce qu'il advient de ceux qui sont déjà là sans avoir le rôle.
 *
 * Réserver ne déplaçait personne : les gens restaient dans un salon qu'ils
 * n'auraient plus eu le droit de rejoindre, et le propriétaire n'avait aucun
 * moyen de le régler depuis le panneau.
 */
async function traiterDebordementReservation(ctx: ActionContext, roleId: string): Promise<void> {
  const { channel, cache, ctxp } = ctx;

  // Deplacer ou deconnecter sur une liste incomplete laisserait sur place
  // exactement les gens que le cache a oublies.
  await relireSalon(channel);

  const presents = [...(channel.members?.values() ?? [])].map((membre) => ({
    id: membre.id,
    estBot: Boolean(membre.user?.bot),
    roles: new Set<string>(membre.roles?.cache?.keys?.() ?? []),
  }));

  const plan = planDebordement(
    ctxp.reservation,
    membresSansLeRole(presents, roleId, cache.creatorId),
  );

  if (plan.action === 'aucune') return;
  if (plan.action === 'demander') {
    await proposerDebordement(ctx, plan);
    return;
  }
  await appliquerDebordement(ctx, plan);
}

/** Les trois issues, posées au propriétaire plutôt que décidées pour lui. */
async function proposerDebordement(ctx: ActionContext, plan: PlanDebordement): Promise<void> {
  const locale = ctx.ctxp.locale;
  const noms = plan.membres.map((id) => `<@${id}>`).join(', ');
  const plusieurs = plan.membres.length > 1;
  const embed = new EmbedBuilder()
    .setColor(COULEUR_ACCENT)
    .setTitle(`${I.warn} ${(plusieurs ? m.panel_tempvoice_overflow_title_many : m.panel_tempvoice_overflow_title_one)({ count: plan.membres.length }, { locale })}`)
    .setDescription((plusieurs ? m.panel_tempvoice_overflow_desc_many : m.panel_tempvoice_overflow_desc_one)({ names: noms }, { locale }));

  const rangee = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('tempvoice:resa_rien')
      .setLabel(m.panel_tempvoice_btn_leave_them({}, { locale }))
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('tempvoice:resa_deplacer')
      .setLabel(ctx.ctxp.reservation.salonDeRepli
        ? m.panel_tempvoice_btn_move_them({}, { locale })
        : m.panel_tempvoice_btn_move_them_none({}, { locale }))
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('tempvoice:resa_deconnecter')
      .setLabel(m.panel_tempvoice_btn_disconnect_them({}, { locale }))
      .setStyle(ButtonStyle.Danger),
  );

  // Une question, pas un verdict : « Réponse au membre » garde la réservation faite.
  const proposition = { embeds: [embed], components: [rangee], allowedMentions: { parse: [] }, flags: [MessageFlags.Ephemeral] as const };
  horsVerdict.add(proposition);
  await ctx.interaction.followUp(proposition).catch(() => null);
}

/** Déplacer ou déconnecter, en annonçant l'intention au journal de modération. */
async function appliquerDebordement(ctx: ActionContext, plan: PlanDebordement): Promise<void> {
  const { channel, guild, guildId, interaction } = ctx;
  const locale = ctx.ctxp.locale;
  const raisonAudit = m.panel_tempvoice_audit_reserved_role({}, { locale });

  const accueil = plan.action === 'deplacer' && plan.salon
    ? await guild.channels.fetch(plan.salon).catch(() => null)
    : null;

  // Un salon d'accueil disparu depuis le réglage ne doit pas laisser les gens
  // en place sans le dire : on déconnecte, et le message l'annonce.
  const deplace = Boolean(accueil && accueil.type === ChannelType.GuildVoice);
  const touches: string[] = [];

  for (const membreId of plan.membres) {
    const membre = channel.members?.get(membreId)
      ?? await guild.members.fetch(membreId).catch(() => null);
    if (!membre || membre.voice?.channelId !== channel.id) continue;

    const oubli = annoncerIntentionVocale(guildId, membreId, deplace ? 'move' : 'disconnect', {
      libelle: m.log_tempvoice_author_reserved({ tag: interaction.user.tag }, { locale }),
    });

    const fait = deplace
      ? await membre.voice.setChannel(accueil as never, raisonAudit).then(() => true).catch(() => { oubli(); return false; })
      : await membre.voice.disconnect(raisonAudit).then(() => true).catch(() => { oubli(); return false; });

    if (fait) touches.push(membreId);
  }

  const traites = touches.length;
  if (traites === 0) return;
  ctx.debordement = { membres: touches, salon: deplace && accueil ? accueil.id : null };

  const ou = deplace && accueil
    ? m.panel_tempvoice_overflow_to({ channel: accueil.id }, { locale })
    : '';
  const motif = plan.repliSurDeconnexion ? m.panel_tempvoice_overflow_no_fallback({}, { locale }) : '';
  const phrase = deplace
    ? (traites > 1 ? m.panel_tempvoice_overflow_moved_many : m.panel_tempvoice_overflow_moved_one)
    : (traites > 1 ? m.panel_tempvoice_overflow_disconnected_many : m.panel_tempvoice_overflow_disconnected_one);
  await reponseSupplementaire(
    interaction,
    `${I.voice} ${phrase({ count: traites, where: ou, why: motif }, { locale })}`,
  );
}

/** Referme la proposition : ses boutons ne doivent pas rester cliquables. */
async function cloreProposition(interaction: RepliableInteraction, verdict: string): Promise<void> {
  if (!interaction.isMessageComponent()) return;
  const charge = { embeds: [avis(verdict)], components: [] };
  // Déjà acquittée (lecture longue avant le verdict) : `update` lèverait.
  await (interaction.deferred || interaction.replied ? interaction.editReply(charge) : interaction.update(charge))
    .catch(() => null);
}

/**
 * La réponse du propriétaire à la proposition.
 *
 * Les personnes concernées sont **recalculées** au clic plutôt que mémorisées :
 * entre la proposition et la réponse, quelqu'un a pu partir, arriver, ou
 * recevoir le rôle. Agir sur une liste figée déplacerait des gens qui n'ont
 * plus rien à voir avec la question posée.
 */
async function repondreDebordement(ctx: ActionContext, choix: 'deplacer' | 'deconnecter'): Promise<void> {
  const { channel, cache, ctxp, interaction } = ctx;
  const locale = ctxp.locale;

  const verdict = peutAgir(ctxp.role, 'reserver', ctxp.reglages, ctxp.locale);
  if (!verdict.autorise) {
    await respond(interaction, `${I.lock} ${verdict.raison}`);
    return;
  }

  // La base et la relecture du salon passent avant le verdict : acquitter d'abord.
  await acquitterMiseAJour(interaction);

  const roleId = await prisma.tempVoiceChannel
    .findUnique({ where: { id: channel.id } })
    .then((ligne) => ligne?.roleId ?? null);

  if (!roleId) {
    await cloreProposition(interaction, `${I.unlock} ${m.panel_tempvoice_overflow_nothing_left({}, { locale })}`);
    return;
  }

  await relireSalon(channel);
  const presents = [...(channel.members?.values() ?? [])].map((membre) => ({
    id: membre.id,
    estBot: Boolean(membre.user?.bot),
    roles: new Set<string>(membre.roles?.cache?.keys?.() ?? []),
  }));
  const concernes = membresSansLeRole(presents, roleId, cache.creatorId);

  if (concernes.length === 0) {
    await cloreProposition(interaction, `${I.check} ${m.panel_tempvoice_overflow_nobody_affected({}, { locale })}`);
    return;
  }

  const salon = choix === 'deplacer' ? ctxp.reservation.salonDeRepli : null;
  await cloreProposition(interaction, `${I.voice} ${m.panel_tempvoice_overflow_working({}, { locale })}`);
  await appliquerDebordement(ctx, {
    action: salon ? 'deplacer' : 'deconnecter',
    salon,
    membres: concernes,
    repliSurDeconnexion: choix === 'deplacer' && !salon,
  });
}

/** Referme la carte de décision : ses boutons ne doivent pas rester cliquables. */
async function cloreCarteDecision(interaction: RepliableInteraction, verdictAffiche: string): Promise<void> {
  if (!interaction.isMessageComponent()) return;
  const charge = { components: [], embeds: [avis(verdictAffiche)] };
  if (!messageEstV2(interaction.message)) sansConversionV2(charge);
  await interaction.message.edit(charge).catch(() => null);
}

/** Le refus reste privé : l'écrire dans un salon que tout le monde lit
 *  transformerait un réglage de confort en humiliation. */
async function prevenirDemandeur(
  channel: VoiceChannel,
  demandeur: GuildMember,
  acceptee: boolean,
  silenceMs: number,
  locale: BotLocale,
): Promise<void> {
  const embed = acceptee
    ? new EmbedBuilder()
      .setColor(COULEUR_OUVERT)
      .setTitle(`${I.check} ${m.panel_tempvoice_req_accepted_title({}, { locale })}`)
      .setDescription(m.panel_tempvoice_req_accepted_desc({ channel: channel.name }, { locale }))
    : new EmbedBuilder()
      .setColor(COULEUR_NEUTRE)
      .setTitle(`${I.cross} ${m.panel_tempvoice_req_denied_title({}, { locale })}`)
      // Le délai du serveur, et non celui du registre : un seul registre sert
      // tous les serveurs, annoncer son défaut donnerait un chiffre faux dès
      // qu'un administrateur règle le sien.
      .setDescription(m.panel_tempvoice_req_denied_desc({ duration: formaterDuree(silenceMs, locale) }, { locale }));

  const envoye = await demandeur.send({ embeds: [embed] }).then(() => true).catch(() => false);

  // Les MP fermés font échouer l'envoi en silence. L'acceptation peut se dire
  // dans le salon — la personne y entre de toute façon ; le refus, non.
  if (!envoye && acceptee) {
    await channel
      .send({ content: `${I.check} ${m.panel_tempvoice_req_allowed_public({ user: demandeur.id }, { locale })}` })
      .catch(() => null);
  }
}

/** Réponse du propriétaire à une demande d'accès. */
async function traiterDecisionDemande(ctx: ActionContext, decision: 'ok' | 'non' | 'ban'): Promise<void> {
  const { interaction, channel, cache, guild, guildId, ctxp } = ctx;
  const maintenant = Date.now();
  const locale = ctxp.locale;

  // `peutAgir` ne sait rien de cette action : aucune ligne des réglages
  // modérateur ne la gouverne, c'est la colonne `responders` qui tranche.
  const verdict = peutRepondreDemande(ctxp.role, ctxp.demandes.repondeurs, locale);
  if (!verdict.autorise) {
    await respond(interaction, `${I.lock} ${verdict.raison}`);
    return;
  }

  const demandeurId = interaction.customId.split(':')[2] ?? '';
  const demandeur = demandeurId ? await fetchOrGone(guild.members.fetch(demandeurId)) : null;
  if (!demandeur) {
    await respond(interaction, m.panel_tempvoice_err_member_not_found_server({}, { locale }));
    return;
  }

  // Une carte reste cliquable après l'expiration de la demande : sans cette
  // vérification, « Autoriser » accordait encore l'accès des heures plus tard,
  // sur une demande que le registre avait déjà oubliée.
  if (!registreDemandes.demandeEnAttente(guildId, channel.id, demandeurId, maintenant)) {
    await cloreCarteDecision(interaction, `${I.warn} ${m.panel_tempvoice_request_expired_card({ name: demandeur.displayName }, { locale })}`);
    await respond(interaction, `${I.warn} ${m.panel_tempvoice_request_expired_reply({ name: demandeur.displayName }, { locale })}`);
    return;
  }

  // Bannir depuis la carte est un bannissement comme un autre : il passait
  // jusqu'ici sans réglage ni protection de cible, alors que le même geste sur
  // la fiche du membre en exige deux.
  if (decision === 'ban') {
    const verdictBan = peutAgirSurCible(ctxp.role, 'bannir', ctxp.reglages, {
      nom: demandeur.displayName,
      estStaff: await isProtectedTarget(guildId, demandeur),
      estProprietaire: demandeur.id === cache.creatorId,
      estSoiMeme: demandeur.id === interaction.user.id,
      dansLeSalon: demandeur.voice.channelId === channel.id,
      autorise: false,
    }, ctxp.locale);
    if (!verdictBan.autorise) {
      // La demande reste en attente : le refus porte sur le bannissement, pas
      // sur la demande, qu'un autre bouton peut encore trancher.
      await respond(interaction, `${I.warn} ${verdictBan.raison}`);
      return;
    }
  }

  // Appelé une fois l'accès vraiment posé : refusé par Discord ou par la
  // catégorie, la demande reste ouverte et la carte peut encore servir.
  const resoudre = async (): Promise<void> => {
    registreDemandes.resoudre(
      guildId,
      channel.id,
      demandeurId,
      decision === 'ok' ? 'acceptee' : 'refusee',
      maintenant,
      { silenceMs: ctxp.demandes.silenceMs },
    );
    // Le silence apres un refus est la moitie utile du garde-fou : le perdre au
    // redemarrage laissait redemander aussitot.
    await persisterEtatSalon(guildId, channel.id);
  };

  if (decision === 'ok') {
    const patch = categoryTrustPatch(channel, demandeur);
    if (!patch) {
      await respond(interaction, m.panel_tempvoice_err_category_denies({ name: demandeur.displayName }, { locale }));
      return;
    }
    await channel.permissionOverwrites.edit(demandeur.id, patchAutorisation(patch, cache, demandeur.id));
    // Marquée comme donnée à la main : un départ du vocal ne doit jamais
    // l'effacer, alors que « Autoriser » et la présence écrivent le même bit.
    originesSurcharge.marquer(guildId, channel.id, demandeur.id, 'autorisation');
    await resoudre();
    await cloreCarteDecision(interaction, `${I.check} ${m.panel_tempvoice_allowed_in({ name: demandeur.displayName }, { locale })}`);
    await prevenirDemandeur(channel, demandeur, true, ctxp.demandes.silenceMs, locale);
    await respond(interaction, `${I.check} ${m.panel_tempvoice_allowed_to_join({ name: demandeur.displayName }, { locale })}`);
    planifierRafraichissementPanneau(channel);
    return;
  }

  if (decision === 'ban') {
    await channel.permissionOverwrites.edit(demandeur.id, CHANNEL_PATCHES.ban);
    originesSurcharge.oublier(guildId, channel.id, demandeur.id);
    await resoudre();
    if (demandeur.voice.channelId === channel.id) {
      const oubli = annoncerIntentionVocale(guildId, demandeur.id, 'disconnect', {
        libelle: m.log_tempvoice_author_request_denied({ tag: interaction.user.tag }, { locale }),
      });
      await demandeur.voice
        .disconnect(m.panel_tempvoice_audit_request_denied_ban({}, { locale }))
        .catch(() => oubli());
    }
    await cloreCarteDecision(interaction, `${I.ban} ${m.panel_tempvoice_denied_banned_card({ name: demandeur.displayName }, { locale })}`);
    await prevenirDemandeur(channel, demandeur, false, ctxp.demandes.silenceMs, locale);
    await respond(interaction, `${I.ban} ${m.panel_tempvoice_denied_banned_reply({ name: demandeur.displayName }, { locale })}`);
    planifierRafraichissementPanneau(channel);
    return;
  }

  await resoudre();
  await cloreCarteDecision(interaction, `${I.cross} ${m.panel_tempvoice_denied({ name: demandeur.displayName }, { locale })}`);
  await prevenirDemandeur(channel, demandeur, false, ctxp.demandes.silenceMs, locale);
  await respond(interaction, `${I.cross} ${m.panel_tempvoice_denied({ name: demandeur.displayName }, { locale })}`);
}

/**
 * Présence dans le salon : l'état vocal du membre fait foi, le cache des
 * occupants sert de second témoin. Les deux disent la même chose en
 * production ; n'en lire qu'un laisse passer le cas où il n'est pas à jour.
 */
function estDansLeSalon(channel: VoiceChannel, membre: GuildMember): boolean {
  if (membre.voice?.channelId === channel.id) return true;
  return channel.members?.has(membre.id) ?? false;
}

/**
 * Ce que la matrice a besoin de savoir d'une cible.
 *
 * `isProtectedTarget` reste la définition du staff : elle n'est pas réinventée
 * ici, elle est appelée.
 */
async function decrireCible(ctx: ActionContext, target: GuildMember): Promise<CibleMembre> {
  return {
    nom: target.displayName,
    estStaff: await isProtectedTarget(ctx.guildId, target),
    estProprietaire: target.id === ctx.cache.creatorId,
    estSoiMeme: target.id === ctx.interaction.user.id,
    dansLeSalon: estDansLeSalon(ctx.channel, target),
    autorise: estAutorise(ctx.channel, target.id),
  };
}

/**
 * Déconnecte un membre ; faux s'il n'est déjà plus en vocal (40032, double clic
 * sur « Expulser »). Toute autre erreur remonte. L'intention annoncée est oubliée
 * dès que l'appel échoue : aucun état vocal n'a changé.
 */
async function deconnecterOuAbsent(target: GuildMember, raison: string, oubli: () => void): Promise<boolean> {
  return target.voice.disconnect(raison).then(() => true, (error: unknown) => {
    oubli();
    if ((error as { code?: unknown } | null)?.code === 40032) return false;
    throw error;
  });
}

/**
 * Actions de la fiche d'un membre.
 *
 * Chaque site d'appel repasse par `peutAgirSurCible` : le bouton grisé dit la
 * règle, il ne l'applique pas — un identifiant de composant se rejoue.
 */
async function traiterActionMembre(
  ctx: ActionContext,
  action: 'expulser' | 'bannir' | 'autoriser' | 'retirer',
): Promise<void> {
  const { interaction, channel, cache, guild, guildId, ctxp } = ctx;
  const locale = ctxp.locale;

  const cibleId = interaction.customId.split(':')[2] ?? '';
  const target = cibleId ? await guild.members.fetch(cibleId).catch(() => null) : null;
  if (!target) {
    await reponseSupplementaire(interaction, m.panel_tempvoice_err_member_not_found({}, { locale }));
    return;
  }

  // Le bot doit garder l'accès au salon : banni, il ne pourrait plus le
  // supprimer quand il se vide.
  if (target.user.bot) {
    await reponseSupplementaire(interaction, m.panel_tempvoice_err_bot_target({}, { locale }));
    return;
  }

  const cible = await decrireCible(ctx, target);

  const verdict = peutAgirSurCible(
    ctxp.role,
    action === 'retirer' ? 'autoriser' : action,
    ctxp.reglages,
    cible,
    ctxp.locale,
  );
  if (!verdict.autorise) {
    await reponseSupplementaire(interaction, `${I.warn} ${verdict.raison}`);
    return;
  }

  switch (action) {
    case 'expulser': {
      const oubli = annoncerIntentionVocale(guildId, target.id, 'disconnect', {
        libelle: m.log_tempvoice_author_panel({ tag: interaction.user.tag }, { locale }),
      });
      const expulse = await deconnecterOuAbsent(target, m.panel_tempvoice_audit_kick_panel({}, { locale }), oubli);
      if (expulse) ctx.sortis = [target.id];
      await reponseSupplementaire(interaction, expulse
        ? `${I.kick} ${m.panel_tempvoice_kicked({ name: target.displayName }, { locale })}`
        : m.panel_tempvoice_err_target_not_in_voice({ name: target.displayName }, { locale }));
      break;
    }

    case 'bannir': {
      await channel.permissionOverwrites.edit(target.id, CHANNEL_PATCHES.ban);
      originesSurcharge.oublier(guildId, channel.id, target.id);
      if (target.voice.channelId === channel.id) {
        const oubli = annoncerIntentionVocale(guildId, target.id, 'disconnect', {
          libelle: m.log_tempvoice_author_panel({ tag: interaction.user.tag }, { locale }),
        });
        await target.voice
          .disconnect(m.panel_tempvoice_audit_ban_panel({}, { locale }))
          .catch(() => oubli());
      }
      await reponseSupplementaire(interaction, `${I.ban} ${m.panel_tempvoice_banned({ name: target.displayName }, { locale })}`);
      break;
    }

    case 'autoriser': {
      if (channel.parentId && !channel.parent) {
        await reponseSupplementaire(interaction, m.panel_tempvoice_err_category_missing({}, { locale }));
        return;
      }
      const patch = categoryTrustPatch(channel, target);
      if (!patch) {
        await reponseSupplementaire(interaction, m.panel_tempvoice_err_category_denies({ name: target.displayName }, { locale }));
        return;
      }
      await channel.permissionOverwrites.edit(target.id, patchAutorisation(patch, cache, target.id));
      // Le marquage est la moitié utile de « Autoriser » : sans lui, quitter le
      // vocal en mode « ceux qui sont en vocal » effacerait ce droit.
      originesSurcharge.marquer(guildId, channel.id, target.id, 'autorisation');
      const complet = Object.keys(patch).length === TRUST_BIT_COUNT;
      await reponseSupplementaire(interaction, complet
        ? `${I.check} ${m.panel_tempvoice_allowed_to_join({ name: target.displayName }, { locale })}`
        : `${I.warn} ${m.panel_tempvoice_partial_access({ name: target.displayName }, { locale })}`);
      break;
    }

    case 'retirer': {
      // Un vieux bouton ne lève pas un bannissement posé depuis.
      await relireSalon(channel);
      if (estBanni(channel, target.id)) {
        ctx.issue = 'Refusée';
        await reponseSupplementaire(interaction, m.panel_tempvoice_err_untrust_banned({ name: target.displayName }, { locale }));
        break;
      }
      // Encore présent en mode « ceux qui sont en vocal » : la surcharge reste,
      // mais redevient de la présence et partira avec lui. La retirer ici le
      // rendrait muet alors qu'il est là, ce que le mode promet le contraire.
      const exception = cache.exceptionsEcriture?.[target.id];
      const decision = decisionRetraitAutorisation(modeDuSalon(channel, cache), cible.dansLeSalon, exception);
      let retire = false;

      if (decision.action === 'poser') {
        retire = await poserSurcharge(channel, target.id, decision.patch);
        if (retire) {
          // Le registre refuse de dégrader `autorisation` en `presence` : c'est
          // son invariant. Ici la dégradation est précisément ce qu'on demande,
          // la marque est donc effacée avant d'être reposée.
          originesSurcharge.oublier(guildId, channel.id, target.id);
          if (exception === undefined) originesSurcharge.marquer(guildId, channel.id, target.id, decision.origine);
        }
      } else if (decision.action === 'retirer') {
        retire = await channel.permissionOverwrites
          .delete(target.id, m.panel_tempvoice_audit_untrust({}, { locale }))
          .then(() => true)
          .catch(() => poserSurcharge(channel, target.id, decision.patch));
        if (retire) {
          originesSurcharge.oublier(guildId, channel.id, target.id);
          if (exception !== undefined) await poserSurcharge(channel, target.id, { SendMessages: exception });
        }
      }
      if (!retire) {
        ctx.issue = 'Refusée';
        await reponseSupplementaire(interaction, m.panel_tempvoice_err_action_failed({}, { locale }));
        break;
      }

      await reponseSupplementaire(interaction, `${I.cross} ${m.panel_tempvoice_access_revoked({ name: target.displayName }, { locale })}`);
      break;
    }
  }

  // La fiche reste sous les yeux de qui vient d'agir : la redessiner sur les
  // vraies données est la moitié visible de l'action. Un seul point plutôt que
  // quatre — expulser, bannir, autoriser et retirer changent tous ce qu'elle
  // affiche.
  await rafraichirFicheMembre(ctx, target);
  planifierRafraichissementPanneau(channel);
}

/**
 * Les surcharges d'une réservation (`roleId`) ou de sa levée (`null`), pour le
 * panneau comme pour le dashboard. `null` si la catégorie refuse ce rôle ;
 * `levee` est faux quand l'ancien rôle réservé garde son accès.
 */
export function poserReservation(
  channel: VoiceChannel,
  cache: EntreeSalonTemporaire,
  roleId: string | null,
  precedentId: string | null,
  o: { acteurId?: string; raison?: string; raisonLevee: string },
): Promise<{ levee: boolean } | null> {
  return serializeByChannel(channel.id, async () => {
    const { guild } = channel;
    const options: [] | [{ reason: string }] = o.raison ? [{ reason: o.raison }] : [];

    // Réserver accorde, donc la catégorie fait foi ici aussi : une réservation
    // ouvrirait sinon à un rôle qu'elle refuse. Le refus est constaté avant
    // toute écriture, sans quoi le verrou resterait posé sur un salon que plus
    // personne ne peut rejoindre.
    const rolePatchComplet = roleId ? categoryTrustPatch(channel, guild.roles.cache.get(roleId) ?? null) : null;
    const rolePatch = rolePatchComplet && sansEcritureSiChatReserve(rolePatchComplet, cache);
    if (roleId && !rolePatch) return null;
    delete cache.reserveMembres;

    // Sans ce retrait, le salon porte au bout de quelques changements la liste
    // de tous les rôles réservés depuis sa création.
    const levee = !precedentId || precedentId === roleId || await channel.permissionOverwrites
      .delete(precedentId, o.raisonLevee)
      .then(() => true)
      .catch((err: unknown) => {
        logger.warn('TempVoice', `Impossible de lever la réservation précédente sur ${channel.id} :`, err);
        return false;
      });

    if (roleId && rolePatch) {
      const owner = guild.members.cache.get(cache.creatorId)
        ?? await guild.members.fetch(cache.creatorId).catch(() => null);
      const ownerPatchComplet = categoryTrustPatch(channel, owner);
      // En « Personne » le propriétaire reste muet : la réservation ne lui rend pas l'écriture.
      const ownerPatch = ownerPatchComplet && sansEcritureSiChatReserve(ownerPatchComplet, cache, true, presentsDuSalon(channel).includes(cache.creatorId));

      // Les autorisations d'abord, le verrou ensuite : dans l'ordre inverse, un
      // appel refusé entre les deux laisse un salon fermé à tout le monde et
      // sans réservation, que rien ne vient rouvrir.
      if (ownerPatch && owner) await channel.permissionOverwrites.edit(owner, ownerPatch, ...options);
      await channel.permissionOverwrites.edit(roleId, rolePatch, ...options);
      await garderEntreeStaff(channel, o.acteurId);
      await channel.permissionOverwrites.edit(guild.id, CHANNEL_PATCHES.lock, ...options);
      // Le verrou coupe `SendMessages` a @everyone - le bot compris, tant
      // qu'il n'a pas de surcharge a lui. Sans cela il ne peut plus mettre a
      // jour le panneau ni poster le moindre avis dans le salon.
      await relireMaintenant(channel);
      await assurerBotPeutEcrire(channel);
    } else {
      await channel.permissionOverwrites.edit(guild.id, patchReouverture(CHANNEL_PATCHES.clearReservation, channel, cache), ...options);
      await relireMaintenant(channel);
      await rendreEcritureAuMode(channel, cache);
    }
    // Après coup : la réservation tient déjà, son enregistrement ne doit pas en dépendre.
    await suivreAccesSiVisibilite(channel, guild.id, cache).catch((err: unknown) =>
      logger.warn('TempVoice', `Visibilité non suivie sur ${channel.id} :`, err));
    return { levee };
  });
}

/** Renommage fait hors du panneau (dashboard) : il compte dans le quota que le bouton annonce. */
export async function compterRenommage(guildId: string, salonId: string): Promise<void> {
  noterRenommage(salonId);
  await persisterEtatSalon(guildId, salonId);
}

/**
 * Pose ou lève la réservation du salon, quelle que soit la porte empruntée.
 *
 * Le menu de rôles, la bascule d'un rôle unique et toute autre entrée passent
 * TOUTES par ici : les règles d'accès (la catégorie fait foi, la surcharge
 * précédente se lève, le verrou vient après les autorisations) ne sont écrites
 * qu'une fois. `selectedRoleId` à `null` lève la réservation.
 */
async function appliquerReservation(
  ctx: ActionContext,
  selectedRoleId: string | null,
  reply: (texte: string) => Promise<void>,
): Promise<void> {
  const { channel, cache } = ctx;
  const locale = ctx.ctxp.locale;
  // Une lecture ratée arrête tout : lue « aucune », l'ancienne réservation ne serait jamais levée.
  const stored = await prisma.tempVoiceChannel.findUnique({ where: { id: channel.id } });

  const posee = await poserReservation(channel, cache, selectedRoleId, stored?.roleId ?? null, {
    acteurId: ctx.interaction.user.id,
    raisonLevee: m.panel_tempvoice_audit_prev_reservation({}, { locale }),
  });
  if (!posee) {
    await reply(m.panel_tempvoice_err_role_denied({}, { locale }));
    return;
  }

  const saved = await prisma.tempVoiceChannel
    .update({ where: { id: channel.id }, data: { roleId: selectedRoleId } })
    .then(() => true)
    .catch((err: unknown) => {
      logger.error('TempVoice', "Erreur lors de l'enregistrement de la réservation :", err);
      return false;
    });

  if (selectedRoleId) {
    // Sans la ligne en base, le prochain changement ne saura pas quelle
    // surcharge lever : elles s'accumuleraient sans que personne ne le voie.
    await reply(posee.levee && saved
      ? `${I.shield} ${m.panel_tempvoice_reserved_ok({ role: selectedRoleId }, { locale })}`
      : `${I.shield} ${m.panel_tempvoice_reserved_partial({ role: selectedRoleId }, { locale })}`);
    // Réserver ne déplaçait personne : ceux qui étaient déjà là restaient dans
    // un salon qu'ils n'auraient plus eu le droit de rejoindre.
    await traiterDebordementReservation(ctx, selectedRoleId);
  } else {
    await reply(!saved
      ? `${I.warn} ${m.panel_tempvoice_reservation_cleared_unsaved({}, { locale })}`
      : posee.levee
        ? `${I.unlock} ${m.panel_tempvoice_reservation_cleared({}, { locale })}`
        : `${I.unlock} ${m.panel_tempvoice_reservation_cleared_partial({}, { locale })}`);
  }
  planifierRafraichissementPanneau(channel);
}

/** Le rôle auquel le salon est réservé, ou `null` — lu en base, qui fait foi. */
async function roleReserve(salonId: string): Promise<string | null> {
  return prisma.tempVoiceChannel
    .findUnique({ where: { id: salonId } })
    .then((ligne) => ligne?.roleId ?? null)
    .catch(() => null);
}

/**
 * Repli « MEMBERS » du plan de réservation : verrouiller le salon et y autoriser
 * nommément les personnes choisies.
 *
 * Aucune règle de réservation n'est décidée ici — `planReservation` a déjà
 * tranché que c'est ce chemin-là. La catégorie fait foi pour chaque personne,
 * comme pour « Autoriser », et le verrou ne tombe qu'une fois qu'au moins une
 * autorisation a été accordée : sinon le salon se fermerait sur personne.
 */
async function reserverPourDesMembres(
  ctx: ActionContext,
  idsChoisis: readonly string[],
  reply: (texte: string) => Promise<void>,
): Promise<void> {
  const { channel, guild, guildId, cache } = ctx;
  const locale = ctx.ctxp.locale;

  if (idsChoisis.length === 0) {
    await reply(m.panel_tempvoice_err_nobody_selected_reserve({}, { locale }));
    return;
  }

  const autorises: string[] = [];
  const refuses: string[] = [];

  for (const membreId of idsChoisis) {
    const membre = guild.members.cache.get(membreId) ?? await guild.members.fetch(membreId).catch(() => null);
    // Un bot banni du salon ne pourrait plus le supprimer quand il se vide.
    if (!membre || membre.user?.bot) {
      refuses.push(membreId);
      continue;
    }
    const patch = categoryTrustPatch(channel, membre);
    if (!patch) {
      refuses.push(membre.displayName);
      continue;
    }
    const posee = await poserSurcharge(channel, membre.id, patchAutorisation(patch, cache, membre.id));
    if (!posee) {
      refuses.push(membre.displayName);
      continue;
    }
    // Sans ce marquage, quitter le vocal en mode « ceux qui sont en vocal »
    // effacerait ce droit : les deux écrivent la même surcharge.
    originesSurcharge.marquer(guildId, channel.id, membre.id, 'autorisation');
    autorises.push(membre.displayName);
  }

  if (autorises.length === 0) {
    await reply(m.panel_tempvoice_err_nobody_allowed({}, { locale }));
    return;
  }

  // Le propriétaire garde son accès, comme pour une réservation à un rôle.
  const owner = guild.members.cache.get(cache.creatorId)
    ?? await guild.members.fetch(cache.creatorId).catch(() => null);
  // En « Personne » le propriétaire reste muet : la réservation ne lui rend pas l'écriture.
  const ownerPatch = categoryTrustPatch(channel, owner);
  if (owner && ownerPatch) await channel.permissionOverwrites.edit(owner, sansEcritureSiChatReserve(ownerPatch, cache, true, presentsDuSalon(channel).includes(cache.creatorId)));

  await garderEntreeStaff(channel, ctx.interaction.user.id);
  await channel.permissionOverwrites.edit(guildId, CHANNEL_PATCHES.lock);
  cache.reserveMembres = true;
  // Le verrou coupe `SendMessages` a @everyone - le bot compris, tant qu'il n'a
  // pas de surcharge a lui : sans cela, plus de panneau ni d'avis.
  await relireMaintenant(channel);
  await assurerBotPeutEcrire(channel);
  await suivreAccesSiVisibilite(channel, guildId, cache);

  const reste = refuses.length > 0
    ? (refuses.length > 1 ? m.panel_tempvoice_reserve_refused_many : m.panel_tempvoice_reserve_refused_one)(
      { count: refuses.length },
      { locale },
    )
    : '';
  const phrase = autorises.length > 1
    ? m.panel_tempvoice_reserved_members_many
    : m.panel_tempvoice_reserved_members_one;
  await reply(`${I.lock} ${phrase({ count: autorises.length, names: autorises.join(', '), rest: reste }, { locale })}`);
  planifierRafraichissementPanneau(channel);
}


/** Pourquoi ce clic ne vaut plus, une fois son tour venu : les droits lus avant l'attente ont pu changer. */
async function refusPerime(ctx: ActionContext): Promise<string | null> {
  const { channel, cache, ctxp, guildId, interaction, actingMember } = ctx;
  if (tempChannels.get(channel.id) !== cache) return m.panel_tempvoice_err_not_temp({}, { locale: ctxp.locale });
  if (!ctxp.staff && cache.creatorId !== interaction.user.id) return m.panel_tempvoice_err_owner_only({}, { locale: ctxp.locale });
  ctxp.role = await roleAgissant(guildId, actingMember, cache.creatorId);
  return null;
}

/** Joue `tache` dans la file du salon, droits revus à ce moment. L'interaction doit déjà être acquittée. */
function dansLaFile(ctx: ActionContext, repondre: (texte: string) => Promise<void>, tache: () => Promise<void>): Promise<void> {
  return serializeByChannel(ctx.channel.id, async () => {
    const refus = await refusPerime(ctx);
    if (!refus) return tache();
    ctx.issue = 'Refusée';
    await repondre(refus);
  });
}

/** Actions qui changent les accès du salon : une à la fois. Celles-ci reprennent le sous-panneau. */
const ACTIONS_EN_FILE_SUR_PLACE = new Set([
  'mode_select', 'visibility_select', 'saved_select', 'm_ecrire', 'bascule_verrou', 'm_kick', 'm_ban', 'm_trust', 'm_untrust',
]);
/** Celles-là ouvrent une réponse. */
const ACTIONS_EN_FILE = new Set([
  'lock', 'unlock', 'chat', 'reserve_select', 'reserve_membres', 'trust_select', 'kick_select', 'ban_select',
  'demande_ok', 'demande_non', 'demande_ban',
]);

async function agirSurLeSalon(ctx: ActionContext): Promise<void> {
  const { interaction, action } = ctx;
  const surPlace = ACTIONS_EN_FILE_SUR_PLACE.has(action);
  if (!surPlace && !ACTIONS_EN_FILE.has(action)) return handleTempVoiceAction(ctx);

  // Acquitté avant la file : l'attente y passerait les trois secondes de Discord.
  if (surPlace) await acquitterMiseAJour(interaction);
  else await deferIfNeeded(interaction, interaction.isButton() && ctx.ctxp.panneauCompact);
  await dansLaFile(
    ctx,
    (texte) => (surPlace ? reponseSupplementaire(interaction, texte) : respond(interaction, texte)),
    () => handleTempVoiceAction(ctx),
  );
}

async function handleTempVoiceAction(ctx: ActionContext): Promise<void> {
  const { interaction, action, channel, cache, guild, guildId } = ctx;
  const user = interaction.user;
  const locale = ctx.ctxp.locale;

  // En mode compact, la réponse remplace le sous-panneau : elle doit donc
  // porter de quoi y revenir. En mode empilé elle ouvre un message de plus, et
  // le sous-panneau est toujours là derrière — aucun bouton à ajouter.
  const ongletRetour = ctx.ctxp.panneauCompact ? ONGLET_DORIGINE[action] ?? null : null;
  const retourVers = ongletRetour ? { onglet: ongletRetour, locale } : null;
  const reply = (content: string) => respond(interaction, content, retourVers);

  /**
   * Ouvre une des trois portes du panneau.
   *
   * Depuis le panneau public, un ephemere s'ouvre a cote. Depuis un
   * sous-panneau - c'est le cas du bouton « Retour » - il faut reprendre le
   * message existant : sinon le mode compact, dont toute la promesse est de
   * n'avoir qu'un seul ephemere, en empilait un de plus a chaque retour.
   */
  const ouvrirPorte = async (rendre: () => Promise<PanneauRendu>): Promise<void> => {
    // Acquitté avant le rendu : il lit la base et Discord, et trois secondes
    // passées l'interaction est morte. `acquitterMiseAJour` reprend le
    // sous-panneau éphémère, ou ouvre un éphémère à côté depuis le panneau public.
    await acquitterMiseAJour(interaction);
    const rendu = await rendre();
    rendusDePorte.add(rendu);
    await interaction.editReply(rendu).catch(() => null);
  };

  // ─── Menu « Qui peut écrire » ───
  // L'action est comparée avant le type : un `switch` sur le type d'interaction
  // coûterait un appel de plus à chaque clic, pour un identifiant qui dit déjà
  // lequel est attendu.
  if (action === 'mode_select' && interaction.isStringSelectMenu()) {
    await acquitterMiseAJour(interaction);

    const verdict = peutAgir(ctx.ctxp.role, 'modeEcriture', ctx.ctxp.reglages, ctx.ctxp.locale);
    if (!verdict.autorise) {
      await reponseSupplementaire(interaction, `${I.lock} ${verdict.raison}`);
      return;
    }

    const valeur = interaction.values[0];
    const mode = estChoixModeEcriture(valeur) ? valeur : normaliserModeEcriture(valeur);
    const ancien = cache.modeEcriture ?? MODE_HERITE;
    await appliquerModeEcriture(channel, cache, mode);
    await rafraichirSousPanneauSalon(ctx);
    await reponseSupplementaire(
      interaction,
      `${mode === MODE_HERITE ? I.settings : iconeMode(mode)} ${m.panel_tempvoice_mode_applied({ mode: mode === MODE_HERITE ? m.panel_tempvoice_mode_inherit_label({}, { locale }) : libelleModeEcriture(mode, locale).libelle }, { locale })}`,
    );
    planifierRafraichissementPanneau(channel);
    await demanderPourLesExceptions(ctx, ancien, mode);
    return;
  }

  // ─── Menu « Visibilité » : gardé comme le verrou ───
  if (action === 'visibility_select' && interaction.isStringSelectMenu()) {
    await acquitterMiseAJour(interaction);
    const verdict = peutAgir(ctx.ctxp.role, 'verrouiller', ctx.ctxp.reglages, ctx.ctxp.locale);
    if (!verdict.autorise) {
      await reponseSupplementaire(interaction, `${I.lock} ${verdict.raison}`);
      return;
    }
    const visibilite = normaliserVisibilite(interaction.values[0]);
    const ancienne = cache.visibility;
    cache.visibility = visibilite;
    await guild.channels.fetch(channel.id, { force: true }).catch(() => null);
    try {
      await reappliquerVisibilite(channel, guildId, cache, interaction.user.id);
    } catch (err) {
      // Refusée par Discord : le panneau garde celle d'avant, et l'échec se dit.
      cache.visibility = ancienne;
      throw err;
    }
    await persisterEtatSalon(guildId, channel.id);
    await rafraichirSousPanneauSalon(ctx);
    await reponseSupplementaire(
      interaction,
      `${I[ICONE_VISIBILITE[visibilite]]} ${m.panel_tempvoice_visibility_changed({ value: libelleVisibilite(visibilite, locale).libelle }, { locale })}`,
    );
    planifierRafraichissementPanneau(channel);
    return;
  }

  // ─── Menu « Mes réglages » : réservé au propriétaire ───
  if (action === 'saved_select' && interaction.isStringSelectMenu()) {
    await acquitterMiseAJour(interaction);
    if (user.id !== cache.creatorId) {
      await reponseSupplementaire(interaction, m.panel_tempvoice_err_owner_only({}, { locale }));
      return;
    }
    // Relu : le menu a pu être affiché avant que le serveur ne coupe la fonction.
    if ((await politiqueDuGenerateur(guildId, cache))?.reglagesPerso === false) {
      await reponseSupplementaire(interaction, m.panel_tempvoice_saved_disabled({}, { locale }));
      return;
    }
    const choix = interaction.values[0];
    if (choix === 'save') {
      await relireMaintenant(channel);
      const r = capturerReglages(channel, cache.creatorId, await visibiliteDuSalon(guildId, cache), modeDuSalon(channel, cache));
      // L'entrée que `garderEntreeStaff` pose à un staff n'est pas une autorisation du propriétaire ;
      // un staff qu'il a autorisé lui-même (marque « autorisation ») en est une.
      const staff = new Set<string>();
      const { connus } = await membresConnus(guild, r.autorises);
      for (const id of r.autorises) {
        if (originesSurcharge.origine(guildId, channel.id, id) === 'autorisation') continue;
        const membre = connus.get(id);
        if (membre && await isProtectedTarget(guildId, membre)) staff.add(id);
      }
      r.autorises = r.autorises.filter((id) => !staff.has(id));
      await enregistrerReglagesPerso(guildId, user.id, r);
      await interaction.followUp({
        embeds: [avis(`${I.check} ${m.panel_tempvoice_saved_done_save({}, { locale })}`), embedRecapReglages(r, locale)],
        flags: [MessageFlags.Ephemeral],
      }).catch(() => null);
    } else if (choix === 'apply') {
      const r = await lireReglagesPerso(guildId, user.id);
      if (!r) {
        await reponseSupplementaire(interaction, m.panel_tempvoice_saved_none({}, { locale }));
        return;
      }
      const { reserve } = await appliquerReglagesEnregistres(channel, guildId, cache, r);
      const fait = reserve ? m.panel_tempvoice_saved_done_apply_reserved : m.panel_tempvoice_saved_done_apply;
      await reponseSupplementaire(interaction, `${I.check} ${fait({}, { locale })}`);
      planifierRafraichissementPanneau(channel);
    } else if (choix === 'forget') {
      await oublierReglagesPerso(guildId, user.id);
      await reponseSupplementaire(interaction, `${I.check} ${m.panel_tempvoice_saved_done_forget({}, { locale })}`);
    }
    return;
  }

  // ─── MP de passation : le menu des présents ───
  if (action === 'leader' && interaction.isStringSelectMenu()) {
    await deferIfNeeded(interaction);
    await designerLeader(ctx, interaction.values[0] ?? '');
    return;
  }

  // ─── Fiche d'un membre : choisir la personne, puis voir ce qui est possible ───
  // Deux portes, une seule fiche : la liste des présents et la recherche dans le
  // serveur mènent au même endroit.
  // ─── Reglages admin, depuis « Salon » ───
  if (action === 'reglages_mod' && interaction.isStringSelectMenu()) {
    if (ctx.ctxp.role !== 'admin') {
      await reponseSupplementaire(interaction, `${I.lock} ${m.panel_tempvoice_err_admin_only_settings({}, { locale })}`);
      return;
    }
    await acquitterMiseAJour(interaction);

    const enregistre = await enregistrerReglagesModerateur(guildId, interaction.values);
    if (!enregistre) {
      await reponseSupplementaire(interaction, m.panel_tempvoice_err_settings_not_saved({}, { locale }));
      return;
    }

    // Relire plutot que deduire : le panneau doit montrer ce que la base porte.
    ctx.ctxp.reglages = (await lireReglagesAdmin(guildId)).reglages;
    await rafraichirSousPanneauSalon(ctx);
    return;
  }

  // ─── MP au propriétaire : appliquer le nouveau mode à une exception ? ───
  if ((action === 'ecr_appliquer' || action === 'ecr_garder' || action === 'ecr_jamais') && interaction.isButton()) {
    await repondreQuestionEcriture(ctx);
    return;
  }

  // ─── Fiche d'un membre : annuler « Ne plus demander » ───
  if (action === 'm_redemander' && interaction.isButton()) {
    await acquitterMiseAJour(interaction);
    const target = await guild.members.fetch(interaction.customId.split(':')[2] ?? '').catch(() => null);
    if (!target) {
      await reponseSupplementaire(interaction, m.panel_tempvoice_err_member_not_found({}, { locale }));
      return;
    }
    // Le choix appartient au propriétaire : un modérateur ne le lève pas pour lui.
    if (user.id !== cache.creatorId) {
      ctx.issue = 'Refusée';
      await reponseSupplementaire(interaction, `${I.lock} ${m.panel_tempvoice_err_owner_only({}, { locale })}`);
      return;
    }
    if (!await reglerNePlusDemander(guildId, cache.creatorId, target.id, false)) {
      ctx.issue = 'Refusée';
      await reponseSupplementaire(interaction, m.panel_tempvoice_err_action_failed({}, { locale }));
      return;
    }
    await interaction.editReply(await ficheMembre(channel, cache, target, user.id, ctx.ctxp)).catch(() => null);
    await reponseSupplementaire(interaction, `${I.msg} ${m.panel_tempvoice_chat_ask_reset_done({ name: target.displayName }, { locale })}`);
    return;
  }

  // ─── Fiche d'un membre : son exception d'écriture ───
  if (action === 'm_ecrire' && interaction.isStringSelectMenu()) {
    await acquitterMiseAJour(interaction);

    const cibleId = interaction.customId.split(':')[2] ?? '';
    const target = cibleId ? await guild.members.fetch(cibleId).catch(() => null) : null;
    if (!target || target.user.bot) {
      await reponseSupplementaire(interaction, m.panel_tempvoice_err_member_not_found({}, { locale }));
      return;
    }
    const cible = await decrireCible(ctx, target);
    if (cible.estProprietaire) {
      await reponseSupplementaire(interaction, `${I.warn} ${m.panel_tempvoice_chat_exception_owner({}, { locale })}`);
      return;
    }
    // Même règle que « Autoriser » : le menu grisé la dit, l'identifiant se rejoue.
    const verdict = peutAgirSurCible(ctx.ctxp.role, 'autoriser', ctx.ctxp.reglages, cible, locale);
    if (!verdict.autorise) {
      await reponseSupplementaire(interaction, `${I.warn} ${verdict.raison}`);
      return;
    }

    const valeur = interaction.values[0] ?? '';
    const choix: ChoixExceptionEcriture = (CHOIX_EXCEPTION_ECRITURE as readonly string[]).includes(valeur)
      ? valeur as ChoixExceptionEcriture
      : 'follow';
    if (!await poserExceptionEcriture(channel, cache, target.id, choix === 'allow' ? true : choix === 'deny' ? false : null)) {
      ctx.issue = 'Refusée';
      await reponseSupplementaire(interaction, m.panel_tempvoice_err_action_failed({}, { locale }));
      return;
    }
    await interaction.editReply(await ficheMembre(channel, cache, target, user.id, ctx.ctxp)).catch(() => null);
    await reponseSupplementaire(
      interaction,
      `${I.msg} ${m.panel_tempvoice_chat_exception_done({ name: target.displayName, choice: libelleExceptionEcriture(choix, locale) }, { locale })}`,
    );
    planifierRafraichissementPanneau(channel);
    return;
  }

  if (action === 'membre_ici' && interaction.isStringSelectMenu()) {
    await acquitterMiseAJour(interaction);

    const cibleId = interaction.values[0];
    const target = cibleId ? await guild.members.fetch(cibleId).catch(() => null) : null;
    if (!target) {
      await reponseSupplementaire(interaction, m.panel_tempvoice_err_member_left({}, { locale }));
      return;
    }

    const fiche = await ficheMembre(channel, cache, target, user.id, ctx.ctxp);
    await interaction.editReply(fiche).catch(() => null);
    return;
  }

  if (action === 'membre_select' && interaction.isUserSelectMenu()) {
    await acquitterMiseAJour(interaction);

    const cibleId = interaction.values[0];
    const target = cibleId ? await guild.members.fetch(cibleId).catch(() => null) : null;
    if (!target) {
      await reponseSupplementaire(interaction, m.panel_tempvoice_err_member_not_found({}, { locale }));
      return;
    }
    // « Tout sur le panneau » ne vise que les présents : un menu d'avant ce réglage reste cliquable.
    if (ctx.ctxp.presentation.mode === 'FLAT' && !presentsDuSalon(channel).includes(target.id)) {
      await reponseSupplementaire(interaction, m.panel_tempvoice_err_target_not_in_voice({ name: target.displayName }, { locale }));
      return;
    }

    const fiche = await ficheMembre(channel, cache, target, user.id, ctx.ctxp);
    await interaction.editReply(fiche).catch(() => null);
    return;
  }

  if (interaction.isButton()) {
    // `showModal` et les réponses à composants exigent une interaction non
    // acquittée ; les autres touchent Discord avant de répondre.
    const ACKNOWLEDGE_FIRST = new Set([
      'lock', 'unlock', 'chat', 'claim', 'demander',
      // La carte de décision est un message public : la réponse au propriétaire
      // reste éphémère, et c'est `cloreCarteDecision` qui referme la carte.
      'demande_ok', 'demande_non', 'demande_ban',
      // Même règle pour le message « Récupérer le salon » du chat.
      'reclamer', 'reclam_annuler',
    ]);
    const ACQUITTER_EN_PLACE = new Set([
      'bascule_verrou',
      'm_kick',
      'm_ban',
      'm_trust',
      'm_untrust',
    ]);
    if (ACKNOWLEDGE_FIRST.has(action)) await deferIfNeeded(interaction, ctx.ctxp.panneauCompact);
    else if (ACQUITTER_EN_PLACE.has(action)) await acquitterMiseAJour(interaction);

    switch (action) {
      // ─── Les trois portes du panneau, plus la quatrième ───
      case 'salon': {
        await ouvrirPorte(() => panneauSalon(channel, cache, ctx.ctxp));
        return;
      }

      case 'membres': {
        await ouvrirPorte(() => panneauMembres(channel, cache, ctx.ctxp));
        return;
      }

      case 'propriete': {
        await ouvrirPorte(async () => panneauPropriete(channel, cache, ctx.ctxp,
          user.id === cache.creatorId && (await politiqueDuGenerateur(guildId, cache))?.reglagesPerso !== false));
        return;
      }

      // ─── Mode FLAT : la porte des réglages modérateur ───
      // Le menu des réglages ne peut pas vivre sur le message public, qui est lu
      // par tout le monde. Ce bouton ouvre l'éphémère « Salon », qui le porte
      // déjà pour les seuls admins — donc aucun écran de plus à maintenir.
      case 'reglages': {
        if (ctx.ctxp.role !== 'admin') {
          await reply(`${I.lock} ${m.panel_tempvoice_admins_only_settings({}, { locale })}`);
          return;
        }
        await ouvrirPorte(() => panneauSalon(channel, cache, ctx.ctxp));
        return;
      }

      case 'demander': {
        await traiterDemandeAcces(ctx);
        return;
      }

      // ─── Sous-panneau « Salon » ───
      case 'bascule_verrou': {
        const verdict = peutAgir(ctx.ctxp.role, 'verrouiller', ctx.ctxp.reglages, ctx.ctxp.locale);
        if (!verdict.autorise) {
          await reponseSupplementaire(interaction, `${I.lock} ${verdict.raison}`);
          return;
        }
        const message = await basculerVerrou(ctx);
        await rafraichirSousPanneauSalon(ctx);
        await reponseSupplementaire(interaction, message);
        planifierRafraichissementPanneau(channel);
        return;
      }

      // ─── Sous-panneau « Membres » ───
      case 'm_kick': {
        await traiterActionMembre(ctx, 'expulser');
        return;
      }
      case 'm_ban': {
        await traiterActionMembre(ctx, 'bannir');
        return;
      }
      case 'm_trust': {
        await traiterActionMembre(ctx, 'autoriser');
        return;
      }
      case 'm_untrust': {
        await traiterActionMembre(ctx, 'retirer');
        return;
      }
      case 'm_transfer': {
        const verdict = peutAgir(ctx.ctxp.role, 'transferer', ctx.ctxp.reglages, ctx.ctxp.locale);
        if (!verdict.autorise) {
          await reponseSupplementaire(interaction, `${I.crown} ${verdict.raison}`);
          return;
        }
        await deferIfNeeded(interaction);
        const cibleId = interaction.customId.split(':')[2] ?? '';
        const target = cibleId ? await guild.members.fetch(cibleId).catch(() => null) : null;
        if (!target) {
          await reply(m.panel_tempvoice_err_member_not_found({}, { locale }));
          return;
        }
        await transferOwnership(ctx, target);
        planifierRafraichissementPanneau(channel);
        return;
      }

      // ─── Suite d'une réservation : que faire de ceux qui restent ───
      case 'resa_rien': {
        await cloreProposition(interaction, `${I.check} ${m.panel_tempvoice_overflow_nobody_moved({}, { locale })}`);
        return;
      }
      case 'resa_deplacer': {
        await repondreDebordement(ctx, 'deplacer');
        return;
      }
      case 'resa_deconnecter': {
        await repondreDebordement(ctx, 'deconnecter');
        return;
      }

      // ─── Carte de décision d'une demande d'accès ───
      case 'demande_ok': {
        await traiterDecisionDemande(ctx, 'ok');
        return;
      }
      case 'demande_non': {
        await traiterDecisionDemande(ctx, 'non');
        return;
      }
      case 'demande_ban': {
        await traiterDecisionDemande(ctx, 'ban');
        return;
      }
      // ─── Identifiants des panneaux posés avant la refonte ───
      // Ils restent acceptés : un salon vivant porte peut-être encore un panneau
      // d'avant, et son propriétaire ne doit pas se retrouver sans boutons. Ce
      // panneau-là se redessine à la première interaction (voir l'écouteur), mais
      // les règles qui s'y appliquent sont exactement celles de la refonte.
      case 'lock': {
        const verrouAutorise = peutAgir(ctx.ctxp.role, 'verrouiller', ctx.ctxp.reglages, ctx.ctxp.locale);
        if (!verrouAutorise.autorise) {
          await reply(`${I.lock} ${verrouAutorise.raison}`);
          return;
        }
        await verrouillerSalon(channel, cache, ctx.interaction.user.id);
        await suivreAccesSiVisibilite(channel, guildId, cache);
        await reply(`${I.lock} ${m.panel_tempvoice_locked_legacy({}, { locale })}`);
        planifierRafraichissementPanneau(channel);
        return;
      }

      case 'unlock': {
        const ouvertureAutorisee = peutAgir(ctx.ctxp.role, 'verrouiller', ctx.ctxp.reglages, ctx.ctxp.locale);
        if (!ouvertureAutorisee.autorise) {
          await reply(`${I.lock} ${ouvertureAutorisee.raison}`);
          return;
        }
        await deverrouillerSalon(channel, cache);
        await suivreAccesSiVisibilite(channel, guildId, cache);
        await reply(`${I.unlock} ${m.panel_tempvoice_unlocked_legacy({}, { locale })}`);
        planifierRafraichissementPanneau(channel);
        return;
      }

      case 'chat': {
        const ecritureAutorisee = peutAgir(ctx.ctxp.role, 'modeEcriture', ctx.ctxp.reglages, ctx.ctxp.locale);
        if (!ecritureAutorisee.autorise) {
          await reply(`${I.lock} ${ecritureAutorisee.raison}`);
          return;
        }
        // L'état courant décide du sens de la bascule. Il faut le relire :
        // `PermissionOverwriteManager.upsert` ne met pas `permissionOverwrites`
        // à jour, seul `CHANNEL_UPDATE` le fait.
        await guild.channels.fetch(channel.id, { force: true }).catch(() => null);

        const everyoneOverwrite = channel.permissionOverwrites.cache.get(guildId);
        const chatIsOpen = !everyoneOverwrite?.deny.has(PermissionFlagsBits.SendMessages);

        // Le bouton passe par le mode d'écriture : le mode mémorisé suit le chat.
        const ancienMode = cache.modeEcriture ?? MODE_HERITE;
        const nouveauMode = chatIsOpen ? 'ownerOnly' : 'everyone';
        await appliquerModeEcriture(channel, cache, nouveauMode);
        await reply(chatIsOpen
          ? `💬 ${m.panel_tempvoice_chat_closed({}, { locale })}`
          : `${I.msg} ${m.panel_tempvoice_chat_open({}, { locale })}`);
        planifierRafraichissementPanneau(channel);
        await demanderPourLesExceptions(ctx, ancienMode, nouveauMode);
        return;
      }

      case 'claim':
      case 'reclamer': {
        await reclamerSalon(ctx, reply);
        return;
      }
      case 'reclam_annuler': {
        await annulerReclamation(ctx);
        return;
      }

      case 'limit': {
        const limiteAutorisee = peutAgir(ctx.ctxp.role, 'limite', ctx.ctxp.reglages, ctx.ctxp.locale);
        if (!limiteAutorisee.autorise) {
          await reply(`${I.lock} ${limiteAutorisee.raison}`);
          return;
        }
        await interaction.showModal(
          textModal(
            'tempvoice:limit_modal',
            m.panel_tempvoice_modal_limit_title({}, { locale }),
            m.panel_tempvoice_modal_limit_label({ max: MAX_USER_LIMIT }, { locale }),
            m.panel_tempvoice_modal_limit_placeholder({}, { locale }),
            2,
          ),
        );
        return;
      }

      case 'rename': {
        const renommageAutorise = peutAgir(ctx.ctxp.role, 'renommer', ctx.ctxp.reglages, ctx.ctxp.locale);
        if (!renommageAutorise.autorise) {
          await reply(`${I.lock} ${renommageAutorise.raison}`);
          return;
        }
        // Le bouton se grise avec son décompte, mais un identifiant de composant
        // se rejoue : la fenêtre de saisie ne s'ouvre pas si le quota est épuisé.
        const quotaCourant = quotaRenommage(historiqueRenommage(channel.id), Date.now());
        if (quotaCourant.restants === 0) {
          await reply(
            `${I.warn} ${m.panel_tempvoice_rename_quota({
              max: RENOMMAGES_PAR_FENETRE,
              duration: formaterDuree((quotaCourant.libereA ?? Date.now()) - Date.now(), locale),
            }, { locale })}`,
          );
          return;
        }
        await interaction.showModal(
          textModal(
            'tempvoice:rename_modal',
            m.panel_tempvoice_modal_rename_title({}, { locale }),
            m.panel_tempvoice_modal_rename_label({}, { locale }),
            m.panel_tempvoice_modal_rename_placeholder({}, { locale }),
            50,
          ),
        );
        return;
      }

      case 'status': {
        const statutAutorise = peutAgir(ctx.ctxp.role, 'statut', ctx.ctxp.reglages, ctx.ctxp.locale);
        if (!statutAutorise.autorise) {
          await reply(`${I.lock} ${statutAutorise.raison}`);
          return;
        }
        await interaction.showModal(
          textModal(
            'tempvoice:status_modal',
            m.panel_tempvoice_modal_status_title({}, { locale }),
            m.panel_tempvoice_modal_status_label({}, { locale }),
            m.panel_tempvoice_modal_status_placeholder({}, { locale }),
            MAX_VOICE_STATUS_LENGTH,
            false,
          ),
        );
        return;
      }

      case 'kick':
      case 'ban':
      case 'trust':
      case 'transfer': {
        const labels: Record<string, string> = {
          kick: m.panel_tempvoice_pick_kick({}, { locale }),
          ban: m.panel_tempvoice_pick_ban({}, { locale }),
          trust: m.panel_tempvoice_pick_trust({}, { locale }),
          transfer: m.panel_tempvoice_pick_transfer({}, { locale }),
        };
        const ACTION_LEGACY: Readonly<Record<string, ActionPanneau>> = {
          kick: 'expulser', ban: 'bannir', trust: 'autoriser', transfer: 'transferer',
        };
        const cibleeAutorisee = peutAgir(ctx.ctxp.role, ACTION_LEGACY[action] ?? 'autoriser', ctx.ctxp.reglages, ctx.ctxp.locale);
        if (!cibleeAutorisee.autorise) {
          await reply(`${I.lock} ${cibleeAutorisee.raison}`);
          return;
        }
        // Le sélecteur suit le mode du panneau : serveur entier en CLASSIC, les
        // seuls présents en FLAT. Transférer au propriétaire actuel ne ferait
        // rien, l'option n'est donc pas proposée.
        // En FLAT, le sélecteur relit le salon : acquitter avant.
        await deferIfNeeded(interaction);
        const selecteur = await selecteurPersonnes(channel, ctx.ctxp, `tempvoice:${action}_select`, m.panel_tempvoice_pick_member_placeholder({}, { locale }), {
          exclureId: action === 'transfer' ? cache.creatorId : undefined,
        });
        if (!selecteur) {
          await reply(`${I.warn} ${m.panel_tempvoice_err_nobody_to_act_on({}, { locale })}`);
          return;
        }
        await interaction.editReply({
          embeds: [avis(labels[action] ?? m.panel_tempvoice_pick_member({}, { locale }))],
          components: [selecteur],
        });
        return;
      }

      case 'reserve': {
        const reservationAutorisee = peutAgir(ctx.ctxp.role, 'reserver', ctx.ctxp.reglages, ctx.ctxp.locale);
        if (!reservationAutorisee.autorise) {
          await reply(`${I.lock} ${reservationAutorisee.raison}`);
          return;
        }
        // ─── Ce que « Réserver » fait ici est décidé par `planReservation` ───
        // Aucune de ses règles n'est recopiée : le plan a été calculé une fois,
        // avec les rôles de la personne qui clique, les rôles réservables du
        // serveur et le repli réglé par l'administration.
        const plan = ctx.ctxp.plan;

        if (plan.type === 'interdit') {
          await reply(`${I.lock} ${m.panel_tempvoice_err_reserve_no_role({}, { locale })}`);
          return;
        }

        // Lecture de la base (et du salon en FLAT) avant toute réponse : acquitter
        // d'abord. Seule la bascule d'un rôle unique reprend le sous-panneau en
        // mode compact ; les menus s'ouvrent à côté.
        await deferIfNeeded(interaction, ctx.ctxp.panneauCompact && plan.type === 'role_unique');

        if (plan.type === 'membres') {
          // Repli « MEMBERS » : pas de rôle à choisir, des personnes. Plusieurs
          // à la fois, parce que réserver à une seule n'a pas de sens.
          // Même règle que le transfert : en FLAT, on ne cherche personne dans
          // le serveur, on choisit parmi les présents.
          const qui = await selecteurPersonnes(channel, ctx.ctxp, 'tempvoice:reserve_membres', m.panel_tempvoice_reserve_members_placeholder({}, { locale }), {
            maxValues: MAX_UTILISATEURS_MENU,
          });
          if (!qui) {
            await reply(`${I.warn} ${m.panel_tempvoice_err_nobody_to_reserve_for({}, { locale })}`);
            return;
          }
          await interaction.editReply({
            embeds: [avis(`${I.profile} ${m.panel_tempvoice_reserve_members_hint({}, { locale })}`)],
            components: [qui],
          });
          return;
        }

        // La reservation en cours est preselectionnee : on voit ce qui est pose,
        // et la retirer devient un clic dans le menu plutot qu'un acte de foi.
        // `setMinValues(0)` est ce qui autorise a tout decocher.
        const reservationPosee = await roleReserve(channel.id);

        if (plan.type === 'role_unique') {
          // Un seul rôle réservable possédé : le bouton est une bascule, pas un
          // menu à une option. Un clic pose la réservation, le suivant la lève.
          await dansLaFile(ctx, reply, () => appliquerReservation(ctx, reservationPosee === plan.roleId ? null : plan.roleId, reply));
          return;
        }

        // `menu_roles` : seulement CES rôles-là — ceux que la personne porte et
        // que l'administration a prévus. `tous_roles` : le menu libre de Discord.
        // Un rôle supprimé depuis le réglage ne doit pas occuper une option morte.
        const rolesPrevus = (plan.type === 'menu_roles' ? plan.roleIds : [])
          .map((id) => guild.roles.cache.get(id))
          .filter((role): role is NonNullable<typeof role> => Boolean(role))
          .slice(0, MAX_OPTIONS_MENU);

        const invite = reservationPosee
          ? m.panel_tempvoice_reserve_role_untick({}, { locale })
          : m.panel_tempvoice_reserve_role_pick({}, { locale });

        // Liste imposee des que le plan en donne une qui tient debout. Si tous
        // les roles prevus ont disparu, mieux vaut le menu libre qu'un menu
        // vide, que Discord refuserait en bloc.
        const menuRole = rolesPrevus.length > 0
          ? new StringSelectMenuBuilder()
            .setCustomId('tempvoice:reserve_select')
            .setPlaceholder(invite)
            .setMinValues(0)
            .setMaxValues(1)
            .addOptions(rolesPrevus.map((role) => new StringSelectMenuOptionBuilder()
              .setLabel(role.name.slice(0, 100))
              .setValue(role.id)
              .setDefault(role.id === reservationPosee)))
          : new RoleSelectMenuBuilder()
            .setCustomId('tempvoice:reserve_select')
            .setPlaceholder(invite)
            .setMinValues(0)
            .setMaxValues(1);

        // Un role supprime depuis la reservation ferait rejeter le message
        // entier : la preselection ne vaut que si le role existe encore.
        if (
          menuRole instanceof RoleSelectMenuBuilder
          && reservationPosee
          && guild.roles.cache.has(reservationPosee)
        ) {
          menuRole.setDefaultRoles(reservationPosee);
        }

        await interaction.editReply({
          embeds: [avis(reservationPosee
            ? m.panel_tempvoice_reserve_role_hint_set({ role: reservationPosee }, { locale })
            : m.panel_tempvoice_reserve_role_hint({}, { locale }))],
          components: [new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(menuRole)],
          allowedMentions: { parse: [] },
        });
        return;
      }

      default:
        return;
    }
  }

  // Deux formes de menu pour la meme decision : liste imposee par
  // l'administration, ou choix libre parmi les roles du serveur.
  if ((interaction.isRoleSelectMenu() || interaction.isStringSelectMenu()) && action === 'reserve_select') {
    await deferIfNeeded(interaction);

    const reservationAutorisee = peutAgir(ctx.ctxp.role, 'reserver', ctx.ctxp.reglages, ctx.ctxp.locale);
    if (!reservationAutorisee.autorise) {
      await reply(`${I.lock} ${reservationAutorisee.raison}`);
      return;
    }

    // Le menu de Discord ne propose pas @everyone, mais la valeur reçue reste
    // une donnée du client : elle est vérifiée comme celle de la route.
    const chosen = interaction.values[0] ?? null;
    const selectedRoleId = chosen
      ? resolveReservationRoleId(chosen, guildId, new Set(guild.roles.cache.keys()))
      : null;

    // Le menu a pu être ouvert avant que la personne ne perde le rôle.
    const { plan } = ctx.ctxp;
    const permis = plan.type === 'tous_roles'
      || (plan.type === 'role_unique' && plan.roleId === chosen)
      || (plan.type === 'menu_roles' && plan.roleIds.includes(chosen ?? ''));
    if (chosen && (!selectedRoleId || !permis)) {
      await reply(m.panel_tempvoice_err_role_not_usable({}, { locale }));
      return;
    }
    await appliquerReservation(ctx, selectedRoleId, reply);
    return;
  }

  // ─── Repli « MEMBERS » : réserver à des personnes, pas à un rôle ───
  // Le plan vient de `planReservation` ; ici on ne fait qu'appliquer ce qu'il a
  // décidé : verrouiller le salon, puis autoriser nommément les gens choisis.
  // En FLAT, le même `custom_id` arrive en menu de PRÉSENTS (`StringSelect`) au
  // lieu du sélecteur serveur — voir `selecteurPersonnes`. Les deux formes ne
  // portent que des identifiants de membres.
  if ((interaction.isUserSelectMenu() || interaction.isStringSelectMenu()) && action === 'reserve_membres') {
    await deferIfNeeded(interaction);

    const verdictMembres = peutAgir(ctx.ctxp.role, 'reserver', ctx.ctxp.reglages, ctx.ctxp.locale);
    if (!verdictMembres.autorise) {
      await reply(`${I.lock} ${verdictMembres.raison}`);
      return;
    }
    await reserverPourDesMembres(ctx, interaction.values, reply);
    return;
  }

  // Les `*_select` (kick, ban, trust, transfer) arrivent en sélecteur serveur en
  // CLASSIC et en menu de PRÉSENTS en FLAT : dans les deux cas une liste
  // d'identifiants de membres, et les gardes qui suivent valent pour les deux.
  // Tous les autres menus déroulants du module sont traités plus haut et ne
  // parviennent jamais ici.
  if (interaction.isUserSelectMenu() || interaction.isStringSelectMenu()) {
    await deferIfNeeded(interaction);

    const targetId = interaction.values[0];
    if (!targetId) {
      await reply(m.panel_tempvoice_err_no_member_selected({}, { locale }));
      return;
    }

    const target = await guild.members.fetch(targetId).catch(() => null);
    if (!target) {
      await reply(m.panel_tempvoice_err_member_not_found({}, { locale }));
      return;
    }

    // Le bot doit garder l'accès au salon : banni, il ne pourrait plus le
    // supprimer quand il se vide, et le salon resterait ouvert indéfiniment.
    if (target.user.bot) {
      await reply(m.panel_tempvoice_err_bot_target({}, { locale }));
      return;
    }

    // Le propriétaire est protégé de ses propres invités, pas du staff : le
    // salon renommé en insulte est précisément le cas où la modération doit
    // pouvoir agir sur lui.
    const actingAsStaff = await isStaff(guildId, ctx.actingMember);
    if (target.id === cache.creatorId && !actingAsStaff) {
      await reply(m.panel_tempvoice_err_owner_target({}, { locale }));
      return;
    }

    switch (action) {
      case 'transfer_select': {
        const transfertAutorise = peutAgir(ctx.ctxp.role, 'transferer', ctx.ctxp.reglages, ctx.ctxp.locale);
        if (!transfertAutorise.autorise) {
          await reply(`${I.crown} ${transfertAutorise.raison}`);
          return;
        }
        await transferOwnership(ctx, target);
        planifierRafraichissementPanneau(channel);
        return;
      }

      case 'trust_select': {
        const verdictAutorisation = peutAgirSurCible(
          ctx.ctxp.role,
          'autoriser',
          ctx.ctxp.reglages,
          await decrireCible(ctx, target),
          ctx.ctxp.locale,
        );
        if (!verdictAutorisation.autorise) {
          await reply(`${I.warn} ${verdictAutorisation.raison}`);
          return;
        }
        // On lit les droits *effectifs* de la cible : une catégorie restreinte
        // se configure par un refus à @everyone et une autorisation à un rôle,
        // que personne ne porte nommément.
        // Catégorie configurée mais introuvable : le dire, plutôt que de laisser
        // le refus générique ci-dessous parler d'un accès refusé.
        if (channel.parentId && !channel.parent) {
          await reply(m.panel_tempvoice_err_category_missing({}, { locale }));
          return;
        }

        const patch = categoryTrustPatch(channel, target);
        if (!patch) {
          await reply(m.panel_tempvoice_err_category_denies({ name: target.displayName }, { locale }));
          return;
        }

        await channel.permissionOverwrites.edit(target.id, patchAutorisation(patch, cache, target.id));

        // La moitié utile de « Autoriser » : sans ce marquage, quitter le vocal en
        // mode « ceux qui sont en vocal » effacerait ce droit, les deux écrivant
        // exactement la même surcharge.
        originesSurcharge.marquer(guildId, channel.id, target.id, 'autorisation');

        // Un patch partiel n'est pas un accès : le dire plutôt que d'annoncer
        // une réussite que la catégorie contredit.
        const fullAccess = Object.keys(patch).length === TRUST_BIT_COUNT;
        await reply(fullAccess
          ? `${ICONES_ABSENTES.ajouter} ${m.panel_tempvoice_allowed_to_join({ name: target.displayName }, { locale })}`
          : `${I.warn} ${m.panel_tempvoice_partial_access({ name: target.displayName }, { locale })}`);
        planifierRafraichissementPanneau(channel);
        return;
      }

      case 'kick_select': {
        const verdictExpulsion = peutAgirSurCible(
          ctx.ctxp.role,
          'expulser',
          ctx.ctxp.reglages,
          await decrireCible(ctx, target),
          ctx.ctxp.locale,
        );
        if (!verdictExpulsion.autorise) {
          await reply(`${I.warn} ${verdictExpulsion.raison}`);
          return;
        }
        const oublierExpulsion = annoncerIntentionVocale(guildId, target.id, 'disconnect', {
          libelle: m.log_tempvoice_author_panel({ tag: user.tag }, { locale }),
        });
        const expulse = await deconnecterOuAbsent(target, m.panel_tempvoice_audit_kick_owner({}, { locale }), oublierExpulsion);
        if (expulse) ctx.sortis = [target.id];
        await reply(expulse
          ? `${I.kick} ${m.panel_tempvoice_kicked({ name: target.displayName }, { locale })}`
          : m.panel_tempvoice_err_target_not_in_voice({ name: target.displayName }, { locale }));
        planifierRafraichissementPanneau(channel);
        return;
      }

      case 'ban_select': {
        const verdictBannissement = peutAgirSurCible(
          ctx.ctxp.role,
          'bannir',
          ctx.ctxp.reglages,
          await decrireCible(ctx, target),
          ctx.ctxp.locale,
        );
        if (!verdictBannissement.autorise) {
          await reply(`${I.warn} ${verdictBannissement.raison}`);
          return;
        }
        await channel.permissionOverwrites.edit(target.id, CHANNEL_PATCHES.ban);
        if (target.voice.channelId === channel.id) {
          const oublierBannissement = annoncerIntentionVocale(guildId, target.id, 'disconnect', {
            libelle: m.log_tempvoice_author_panel({ tag: user.tag }, { locale }),
          });
          await target.voice
            .disconnect(m.panel_tempvoice_audit_ban_owner({}, { locale }))
            .catch(() => oublierBannissement());
        }
        originesSurcharge.oublier(guildId, channel.id, target.id);
        await reply(`${I.ban} ${m.panel_tempvoice_banned({ name: target.displayName }, { locale })}`);
        planifierRafraichissementPanneau(channel);
        return;
      }

      default:
        return;
    }
  }

  if (interaction.isModalSubmit()) {
    await deferIfNeeded(interaction);

    // Le droit a pu être retiré pendant la saisie.
    const droit = ({ limit_modal: 'limite', rename_modal: 'renommer', status_modal: 'statut' } as const)[action];
    const verdict = droit ? peutAgir(ctx.ctxp.role, droit, ctx.ctxp.reglages, locale) : null;
    if (verdict && !verdict.autorise) {
      ctx.issue = 'Refusée';
      await reply(`${I.lock} ${verdict.raison}`);
      return;
    }

    const value = interaction.fields.getTextInputValue('value').trim();

    if (action === 'limit_modal') {
      // La borne est celle de la politique : l'écrire ici la figerait au jour
      // où elle a été écrite, comme le nombre de droits d'un accès complet.
      const limit = Number.parseInt(value, 10);
      if (!Number.isFinite(limit) || limit < 0 || limit > MAX_USER_LIMIT) {
        await reply(m.panel_tempvoice_err_invalid_number({ max: MAX_USER_LIMIT }, { locale }));
        return;
      }
      await channel.setUserLimit(limit);
      await reply(limit === 0
        ? `${I.profile} ${m.panel_tempvoice_limit_removed({}, { locale })}`
        : `${I.profile} ${m.panel_tempvoice_limit_set({ limit }, { locale })}`);
      planifierRafraichissementPanneau(channel);
      return;
    }

    // Nom et statut sont du texte libre visible de tous : mêmes mots interdits que le reste du serveur.
    if ((action === 'rename_modal' || action === 'status_modal')
      && containsBannedWord(value, await loadBannedWords(guildId))) {
      await reply(m.panel_tempvoice_err_banned_word({}, { locale }));
      return;
    }

    if (action === 'status_modal') {
      // Champ vide = statut effacé. Borné comme le renommage : `rest` attend la
      // fin d'une limite de débit au lieu de rejeter.
      const pose = await settleWithin(channel.setStatus(value.slice(0, MAX_VOICE_STATUS_LENGTH)), RENAME_TIMEOUT_MS);
      if (pose.status === 'failed') {
        logger.warn('TempVoice', `Impossible de poser le statut du salon ${channel.id} :`, pose.error);
        const code = (pose.error as { code?: unknown } | null)?.code;
        await reply(code === 10003
          ? m.panel_tempvoice_err_channel_gone({}, { locale })
          : code === 50013
            ? `${I.warn} ${m.panel_tempvoice_err_status_permission({}, { locale })}`
            : m.panel_tempvoice_err_status_rejected({}, { locale }));
        return;
      }
      await reply(pose.status === 'pending'
        ? m.panel_tempvoice_status_unconfirmed({}, { locale })
        : value ? m.panel_tempvoice_status_set({}, { locale }) : m.panel_tempvoice_status_cleared({}, { locale }));
      return;
    }

    if (action === 'rename_modal') {
      if (!value) {
        await reply(m.panel_tempvoice_err_name_empty({}, { locale }));
        return;
      }

      // Discord n'accepte que deux renommages par tranche de dix minutes, et
      // `@discordjs/rest` ne rejette pas au-delà : il attend la fin de la
      // fenêtre puis rejoue la requête. Un `.catch` ne voit donc jamais ce cas.
      // On borne l'attente pour pouvoir répondre - la requête, elle, suit son
      // cours, d'où la formulation : « pas confirmé », et non « échoue ».
      const newName = value.slice(0, 100);
      // Le quota se consomme à l'envoi, pas à la confirmation : Discord compte la
      // requête même quand il la met en attente, et c'est justement ce cas que le
      // bouton doit annoncer.
      noterRenommage(channel.id);
      await persisterEtatSalon(guildId, channel.id);
      const renamed = await settleWithin(channel.setName(newName), RENAME_TIMEOUT_MS);

      if (renamed.status === 'failed') {
        // Un vrai refus : nom invalide, salon disparu, droits perdus. Annoncer
        // une attente serait faux - il ne s'appliquera jamais.
        logger.warn('TempVoice', `Impossible de renommer le salon ${channel.id} :`, renamed.error);
        // 10003 : le salon a disparu pendant la saisie, le nom n'y est pour rien.
        await reply((renamed.error as { code?: unknown } | null)?.code === 10003
          ? m.panel_tempvoice_err_channel_gone({}, { locale })
          : m.panel_tempvoice_err_name_rejected({}, { locale }));
        return;
      }

      planifierRafraichissementPanneau(channel);
      await reply(
        renamed.status === 'done'
          ? `${ICONES_ABSENTES.renommer} ${m.panel_tempvoice_renamed({ name: newName }, { locale })}`
          : m.panel_tempvoice_rename_unconfirmed({}, { locale }),
      );
      return;
    }
  }
}

/** Passe la propriété d'un salon : le nouveau est écrit en base, sans quoi un
 *  redémarrage rendrait le salon à son créateur d'origine. */
function transferOwnership(ctx: ActionContext, target: GuildMember | null): Promise<void> {
  return serializeByChannel(ctx.channel.id, () => applyOwnershipTransfer(ctx, target));
}

async function applyOwnershipTransfer(ctx: ActionContext, target: GuildMember | null): Promise<void> {
  if (!target) return;
  const L = { locale: ctx.ctxp.locale };
  // Une vieille fiche propose encore un bot, ou celui qui est devenu propriétaire entre-temps.
  const refus = await refusPerime(ctx)
    ?? (target.user?.bot ? m.panel_tempvoice_err_bot_target({}, L) : null)
    ?? (target.id === ctx.cache.creatorId ? m.panel_tempvoice_err_already_owner({ name: target.displayName }, L) : null);
  if (refus) {
    ctx.issue = 'Refusée';
    await respond(ctx.interaction, refus);
    return;
  }
  await changerProprietaire(ctx.channel, ctx.cache, ctx.guild, target, ctx);
  remplacerEtape(ctx.channel.id, clorePropriete(ctx.channel.id), target.id);
  await respond(ctx.interaction, m.panel_tempvoice_transferred({ name: target.displayName }, { locale: ctx.ctxp.locale }));
}

/**
 * Le changement de propriétaire lui-même, sans interaction : transfert,
 * désignation d'un leader et réclamation accordée passent tous par ici. À
 * appeler dans `serializeByChannel`.
 */
async function changerProprietaire(
  channel: VoiceChannel,
  cache: EntreeSalonTemporaire,
  guild: DiscordGuild,
  target: GuildMember,
  /** L'action qui en est la cause, pour le journal. */
  action?: Pick<ActionContext, 'proprietaire'>,
): Promise<void> {
  const guildId = guild.id;
  // Relu ici, et non avant la mise en file : un transfert précédent a pu changer
  // le propriétaire pendant l'attente.
  const previousOwnerId = cache.creatorId;

  // Les pouvoirs suivent le salon, pas la configuration courante : la politique
  // du générateur a pu changer depuis, ou le générateur disparaître.
  //
  // Le salon est relu avant : une surcharge que nous venons d'écrire n'est pas
  // dans le cache, `PermissionOverwriteManager.upsert` n'y touchant pas. Deux
  // transferts qui se suivent liraient sinon une absence, et le nouveau
  // propriétaire recevrait la politique du générateur au lieu des pouvoirs que
  // le salon portait réellement.
  await guild.channels.fetch(channel.id, { force: true }).catch(() => null);

  const previousOverwrite = channel.permissionOverwrites.cache.get(previousOwnerId);
  let powers = previousOverwrite ? ownerPowersFromBits(previousOverwrite.allow.bitfield) : [];

  if (!previousOverwrite) {
    // Repli quand la surcharge a été effacée à la main : seul le générateur
    // principal fait autorité, sinon la politique par défaut. Un additionnel ne
    // régit que ses propres salons.
    const guildConfig = await getCachedGuild(guildId);
    const generators = guildConfig
      ? resolveTempVoiceGenerators(guildConfig as unknown as TempVoiceGuildConfig, guildId)
      : [];
    const mainGenerator = generators.find((entry) => entry.primary);
    powers = mainGenerator?.policy.ownerPowers ?? defaultTempVoicePolicy().ownerPowers;
  }

  const patchNouveau = ownerPermissionPatch(powers, categoryOverwriteFor(channel, target.id));
  const patchAncien = ownerRevokedPermissions(categoryOverwriteFor(channel, previousOwnerId));

  // Le droit d'écrire obéit au mode du salon, pas à la propriété : le mode se
  // lit ici, avant que `creatorId` change, car sa déduction part du propriétaire.
  // « Moi seul » : le droit passe de l'un à l'autre (patchs tels quels).
  // « Personne » : le nouveau propriétaire n'écrit pas non plus.
  // Les autres modes (présence en vocal, tout le monde, hérité) ne dépendent pas
  // du propriétaire : le bit n'est écrit pour personne, sinon l'ancien perdrait
  // une écriture que sa présence ou @everyone lui donne.
  // Un salon verrouillé fait écrire son propriétaire (le verrou lui pose le bit,
  // sauf en « Personne » et en « ceux qui sont en vocal ») : le droit passe alors
  // aussi, sauf en « Personne ». En « ceux qui sont en vocal », la présence
  // décide : le nouveau n'a pas de bit nominatif, l'ancien ne garde le sien que
  // s'il est encore connecté. Seul un « Personne » mémorisé
  // coupe le nouveau : déduit d'une catégorie, il ne touche à rien.
  const mode = modeDuSalon(channel, cache);
  const verrouille = Boolean(channel.permissionOverwrites.cache.get(guildId)?.deny?.has(PermissionFlagsBits.Connect));
  if (cache.modeEcriture === 'nobody') {
    patchNouveau.SendMessages = false;
  } else if (mode === 'inVoice' && verrouille) {
    // La présence décide : le nouveau n'a pas de bit nominatif, et l'ancien ne
    // garde le sien que s'il est encore en vocal (absent, il n'écrit plus).
    delete patchNouveau.SendMessages;
    if (channel.members.has(previousOwnerId)) delete patchAncien.SendMessages;
  } else if (mode !== 'ownerOnly' && !(verrouille && mode !== 'nobody')) {
    delete patchNouveau.SendMessages;
    delete patchAncien.SendMessages;
  }

  // Devenu propriétaire, il suit le mode comme tout propriétaire : son
  // exception part, et le bit qu'elle avait posé avec elle.
  const avaitException = cache.exceptionsEcriture?.[target.id] !== undefined;
  if (avaitException && !('SendMessages' in patchNouveau)) {
    patchNouveau.SendMessages = mode === 'inVoice' && presentsDuSalon(channel).includes(target.id) ? true : null;
  }

  // La base d'abord : un transfert qu'elle ne garde pas serait annoncé, puis
  // perdu au redémarrage. Discord refuse ensuite ? Elle revient en arrière.
  const enregistrer = (creatorId: string) => prisma.tempVoiceChannel.update({ where: { id: channel.id }, data: { creatorId } });
  await enregistrer(target.id);
  try {
    await channel.permissionOverwrites.edit(target.id, patchNouveau);
  } catch (err) {
    await enregistrer(previousOwnerId).catch((e: unknown) => logger.error('TempVoice', `Propriétaire de ${channel.id} non rétabli en base :`, e));
    throw err;
  }
  if (avaitException) {
    const reste = { ...cache.exceptionsEcriture };
    delete reste[target.id];
    await enregistrerExceptions(channel.id, cache, reste);
  }

  if (previousOwnerId !== target.id) {
    // Type explicite : sans lui, `upsert` cherche la cible dans `roles.cache`
    // puis `users.cache` et lève avant tout appel réseau si aucun ne la connaît.
    // Un ancien propriétaire hors cache garderait ses pouvoirs.
    await channel.permissionOverwrites
      .edit(previousOwnerId, patchAncien, { type: OverwriteType.Member })
      .catch((err: unknown) => logger.warn('TempVoice', `Impossible de retirer les pouvoirs de l'ancien propriétaire sur ${channel.id} :`, err));
  }

  cache.creatorId = target.id;
  // L'heure de départ était celle du propriétaire précédent.
  if (previousOwnerId !== target.id) cache.departProprietaireA = undefined;
  if (action && previousOwnerId !== target.id) action.proprietaire = { avant: previousOwnerId, apres: target.id };

  // Le nouveau propriétaire a ses réglages : le salon les prend. Sans réglages,
  // le salon garde ceux du précédent (rien n'est touché).
  if (previousOwnerId === target.id) return;
  if ((await politiqueDuGenerateur(guildId, cache))?.reglagesPerso === false) return;
  const reglages = await lireReglagesPerso(guildId, target.id).catch(() => null);
  if (!reglages) return;
  await appliquerReglagesEnregistres(channel, guildId, cache, reglages, true)
    .catch((err: unknown) => logger.warn('TempVoice', `Réglages de ${target.id} non appliqués au transfert de ${channel.id} :`, err));
  const locale = await resolveGuildLocale(guildId, guild.preferredLocale ?? null);
  await envoyerJournalVocal({
    guild,
    locale,
    salonId: channel.id,
    parentId: channel.parentId,
    libelle: m.log_tempvoice_saved_applied_transfer({ name: target.user.tag }, { locale }),
    champs: [{ name: m.log_tempvoice_field_owner({}, { locale }), value: `<@${previousOwnerId}> → <@${target.id}>`, inline: true }],
  });
}
