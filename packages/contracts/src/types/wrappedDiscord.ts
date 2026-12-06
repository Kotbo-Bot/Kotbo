/**
 * « Envoyer sur Discord » du Kotbo Wrapped : trois voies (salon d'un serveur où Kotbo est présent, webhook
 * OAuth vers n'importe quel serveur, MP). Routes : `/api/user/wrapped/share/discord/*`.
 * Le message posté contient le LIEN de la page `/w/...` : Discord le déplie avec l'aperçu Open Graph.
 */
import type { WrappedKind } from './wrapped.js';

/** Quel Wrapped envoyer : `member` = mon Wrapped sur `guildId`, `server` = le Wrapped public de `guildId`. */
export type WrappedDiscordKind = Extract<WrappedKind, 'member' | 'server'>;

export const WRAPPED_DISCORD_MESSAGE_MAX = 200;

/** Codes stables (champ `code` des réponses d'erreur). */
export type WrappedDiscordErrorCode =
  | 'wrapped_locked'          // 403 : verrou de publication fermé
  | 'confirm_public_required' // 409 : Wrapped membre pas encore partagé, renvoyer avec `confirmPublic: true`
  | 'server_not_public'       // 403 : Wrapped serveur dont la version publique n'est pas activée
  | 'wrapped_unavailable'     // 409 : pas de Wrapped (petit serveur, jamais ouvert)
  | 'target_forbidden'        // 403 : salon/serveur non autorisé pour l'utilisateur ou pour le bot
  | 'duplicate'               // 409 : même lien déjà envoyé dans ce salon il y a moins de 10 minutes
  | 'rate_limited'            // 429
  | 'dm_closed'               // 409 : MP fermés
  | 'webhook_disabled'        // 404 : voie OAuth désactivée (WRAPPED_DISCORD_WEBHOOK_ENABLED)
  | 'invalid_request';        // 400

export interface WrappedDiscordError {
  error: string;
  code?: WrappedDiscordErrorCode;
}

export interface WrappedDiscordChannel {
  id: string;
  name: string;
  /** Salon d'annonces : le message n'est pas publié automatiquement chez les abonnés. */
  announcement: boolean;
}

export interface WrappedDiscordTargetGuild {
  id: string;
  name: string;
  iconUrl: string | null;
  channels: WrappedDiscordChannel[];
}

/** GET /share/discord/targets : serveurs avec Kotbo où je suis membre, salons où JE peux écrire et le bot aussi. */
export interface WrappedDiscordTargetsResponse {
  guilds: WrappedDiscordTargetGuild[];
  /** La voie OAuth (n'importe quel serveur, sans Kotbo) est activée. */
  webhookEnabled: boolean;
}

/** POST /share/discord/send */
export interface WrappedDiscordSendBody {
  kind: WrappedDiscordKind;
  /** Wrapped à envoyer : le serveur du Wrapped (membre : mon Wrapped dessus ; serveur : son Wrapped). */
  guildId: string;
  targetGuildId: string;
  channelId: string;
  /** Mot facultatif, 200 caractères au plus, mentions neutralisées. */
  message?: string;
  /** Obligatoire pour un Wrapped membre pas encore partagé : l'envoi le rend public par lien. */
  confirmPublic?: boolean;
}

export interface WrappedDiscordSendResponse {
  ok: true;
  messageUrl: string;
}

/** POST /share/discord/dm */
export interface WrappedDiscordDmBody {
  kind: WrappedDiscordKind;
  guildId: string;
  confirmPublic?: boolean;
}

export interface WrappedDiscordDmResponse {
  ok: true;
}

/** GET /share/discord/webhook/start?kind=&guildId=&message=&confirmPublic=1 : l'URL d'autorisation Discord à ouvrir. */
export interface WrappedDiscordWebhookStartResponse {
  url: string;
}

/**
 * Retour de la voie OAuth : redirection vers `<dashboard>/wrapped?guild=<guildId>&sent=1`
 * ou `&sent=0&reason=<WrappedDiscordWebhookReason>`.
 */
export type WrappedDiscordWebhookReason =
  | 'cancelled' | 'invalid_state' | 'expired' | 'locked' | 'not_shareable' | 'duplicate' | 'failed';
