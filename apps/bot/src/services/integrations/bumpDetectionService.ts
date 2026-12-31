/**
 * Rappel de bump - détection automatique.
 *
 * Kotbo n'a rien à configurer pour savoir qu'un bump a eu lieu : il écoute les
 * réponses publiques des bots de bump connus déclenchées par la commande
 * `/bump`, et en tient l'état à jour tout seul (`BumpState`, une ligne par
 * serveur et par fournisseur). Le reste (rappel envoyé au bon moment, badge Pulse, lecture par
 * l'IA) se branche sur cet état sans logique de détection dupliquée ailleurs.
 *
 * Reconnaissance à deux niveaux, volontairement redondants :
 *  - le nom d'utilisateur du bot (normalisé, insensible aux emoji/accents),
 *    pour savoir QUI a répondu ;
 *  - le nom de la commande d'interaction à l'origine du message
 *    (`message.interaction?.commandName === 'bump'`), pour savoir à QUOI il
 *    répond. Un bot de bump peut aussi poster d'autres messages (top serveurs,
 *    pub) qu'on ne veut surtout pas confondre avec un bump.
 *
 * Un bot de bump refuse en général un `/bump` prématuré par une réponse
 * éphémère (visible seulement par qui a tapé la commande) : ce message
 * n'atteint jamais la gateway comme un message de salon normal, donc ce
 * service ne le voit jamais. Une réponse publique qui coche les deux critères
 * ci-dessus est donc, en pratique, un bump réussi.
 *
 * Les cooldowns ci-dessous sont ceux documentés par chaque service au moment
 * de l'écriture ; seul celui de Disboard (2h) est stable de longue date. Si un
 * fournisseur change sa politique, corriger `cooldownMinutes` dans
 * `BUMP_PROVIDERS` suffit - aucune autre logique n'en dépend.
 */
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { MessageFlags, type Client, type Guild, type Message } from 'discord.js';
import type { BumpState, Prisma } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { deliverOnce } from '../../utils/deliverOnce.js';
import { richContainer, text } from '../../utils/embeds.js';
import { fetchGuildChannel } from '../../utils/panelMessage.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { upsertRetryingRace } from '../../utils/upsertRetry.js';

/** Mention cliquable de `/bump-ping <sub>` ; texte simple si Discord ne donne pas l'identifiant. */
export async function bumpPingMention(guild: Guild | null | undefined, sub: 'disable' | 'enable', locale: BotLocale): Promise<string> {
  // Publiée serveur par serveur : son identifiant n'est pas celui d'une commande globale.
  const commands = guild?.commands;
  const find = () => commands?.cache.find((command) => command.name === 'bump-ping');
  if (!find()) await commands?.fetch().catch(() => null);
  const command = find();
  if (command) return `</bump-ping ${sub}:${command.id}>`;
  const subName = sub === 'disable' ? m.bumpping_disable_name : m.bumpping_enable_name;
  return `/${m.bumpping_name({}, { locale })} ${subName({}, { locale })}`;
}

export interface BumpProvider {
  key: string;
  label: string;
  usernames: string[];
  cooldownMinutes: number;
  /** Identifiant de son `/bump`, pour la mention cliquable. Seulement s'il est vérifié. */
  commandId?: string;
}

export const BUMP_PROVIDERS: BumpProvider[] = [
  { key: 'disboard', label: 'Disboard', usernames: ['disboard', 'disboard org'], cooldownMinutes: 120, commandId: '947088344167366698' },
  { key: 'discadia', label: 'Discadia', usernames: ['discadia'], cooldownMinutes: 240 },
  { key: 'dsme', label: 'DiscordServers.com', usernames: ['discordservers', 'dsme', 'discordservers com'], cooldownMinutes: 360 },
  { key: 'disforge', label: 'Disforge', usernames: ['disforge'], cooldownMinutes: 240 },
  { key: 'discordl', label: 'DiscordL.org', usernames: ['dl', 'bot dl', 'discordl', 'discordl org'], cooldownMinutes: 120 },
  { key: 'frenchgg', label: 'French.gg', usernames: ['french gg', 'frenchgg'], cooldownMinutes: 120 },
];

function normalizeUsername(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const PROVIDER_BY_USERNAME = new Map<string, BumpProvider>();
for (const provider of BUMP_PROVIDERS) {
  for (const username of provider.usernames) {
    PROVIDER_BY_USERNAME.set(normalizeUsername(username), provider);
  }
}

function matchBumpProvider(username: string): BumpProvider | null {
  return PROVIDER_BY_USERNAME.get(normalizeUsername(username)) ?? null;
}

/**
 * Traite un message potentiel de bot de bump. Ne fait rien si le message ne
 * correspond pas aux deux critères de reconnaissance ; sinon, met à jour
 * `BumpState` pour ce serveur et ce fournisseur.
 */
export async function handlePotentialBumpMessage(message: Message): Promise<void> {
  if (!message.guildId || !message.author.bot) return;

  const provider = matchBumpProvider(message.author.username);
  if (!provider) return;

  // `interactionMetadata` (remplaçant plus récent de `Message#interaction`)
  // ne porte pas le nom de la commande : seul `interaction.commandName`
  // permet de confirmer qu'il s'agit bien d'un `/bump`. Absent, on préfère
  // ne rien détecter plutôt que de risquer un faux positif silencieux.
  if (message.interaction?.commandName !== 'bump') return;

  const bumperUserId = message.interaction.user.id;

  await recordBump({
    guildId: message.guildId,
    channelId: message.channelId,
    provider,
    bumperUserId,
  });
}

async function recordBump(params: {
  guildId: string;
  channelId: string;
  provider: BumpProvider;
  bumperUserId: string;
}): Promise<void> {
  const now = new Date();
  const nextBumpAt = new Date(now.getTime() + params.provider.cooldownMinutes * 60_000);
  const state = {
    providerLabel: params.provider.label,
    lastBumpAt: now,
    lastBumpUserId: params.bumperUserId,
    lastChannelId: params.channelId,
    nextBumpAt,
    reminded: false,
  };
  const key = { guildId: params.guildId, provider: params.provider.key };

  await prisma.bumpState.upsert({
    where: { guildId_provider: key },
    create: { ...key, ...state },
    update: state,
  });

  logger.info('BumpReminder', `Bump ${params.provider.label} détecté sur ${params.guildId}, prochain rappel ${nextBumpAt.toISOString()}`);
}

/**
 * `true` quand le membre accepte que le rappel de bump le mentionne. Activé
 * par défaut : seul un refus enregistré via `/bump-ping desactiver` l'éteint.
 *
 * Une lecture en échec renvoie `false` : mieux vaut un rappel sans ping qu'un
 * ping envoyé à quelqu'un qui l'a refusé. Le rappel, lui, part dans tous les cas.
 */
export async function acceptsBumpReminderPing(guildId: string, userId: string): Promise<boolean> {
  try {
    const profile = await prisma.memberProfile.findUnique({
      where: { guildId_userId: { guildId, userId } },
      select: { bumpReminderPingOptOut: true },
    });
    return profile?.bumpReminderPingOptOut !== true;
  } catch (err) {
    logger.error('BumpReminder', `Lecture du choix de ping de ${userId} sur ${guildId} impossible :`, err);
    return false;
  }
}

/**
 * Enregistre le choix du membre sur son `MemberProfile`, propre au serveur.
 *
 * `identity` complète le profil s'il n'existe pas encore, comme pour le refus
 * de suivi de présence : un membre qui n'a jamais écrit ne doit pas apparaître
 * en « Utilisateur inconnu » dans la liste des membres.
 */
export async function setBumpReminderPingOptOut(
  guildId: string,
  userId: string,
  optedOut: boolean,
  identity?: Partial<Prisma.MemberProfileUncheckedCreateInput>,
): Promise<void> {
  // La clé étrangère du profil exige la ligne `guilds`.
  await upsertRetryingRace(() => prisma.guild.upsert({ where: { id: guildId }, update: {}, create: { id: guildId } }));

  await prisma.memberProfile.upsert({
    where: { guildId_userId: { guildId, userId } },
    update: { bumpReminderPingOptOut: optedOut },
    create: { guildId, userId, ...(identity ?? {}), bumpReminderPingOptOut: optedOut },
  });
}

/**
 * Envoie le rappel de chaque fenêtre de bump ouverte, pour les serveurs que ce
 * processus voit. Appelé chaque minute par le balayage `bump-reminders`.
 */
export async function processDueBumpReminders(client: Client, now = new Date()): Promise<void> {
  const due = await prisma.bumpState.findMany({
    where: { guildId: { in: [...client.guilds.cache.keys()] }, reminded: false, nextBumpAt: { lte: now } },
  });

  for (const state of due) {
    // Module éteint après le bump : le rappel attend qu'il soit rallumé.
    if (!(await isModuleEnabled(state.guildId, 'bump_reminder'))) continue;
    // `nextBumpAt` dans la clé : un nouveau bump arrivé entre-temps garde son propre rappel.
    const window = { guildId: state.guildId, provider: state.provider, nextBumpAt: state.nextBumpAt };
    await deliverOnce({
      source: 'BumpReminder',
      label: `Rappel ${state.providerLabel} de ${state.guildId}`,
      dueAt: state.nextBumpAt,
      claim: () => prisma.bumpState.updateMany({ where: { ...window, reminded: false }, data: { reminded: true } }),
      release: () => prisma.bumpState.updateMany({ where: window, data: { reminded: false } }),
      send: () => sendBumpReminder(client, state),
    }, now);
  }
}

async function sendBumpReminder(client: Client, state: BumpState): Promise<void> {
  const channel = await fetchGuildChannel(client, state.guildId, state.lastChannelId);
  if (!channel?.isSendable()) throw new Error('salon du dernier bump introuvable ou fermé au bot');

  // Lu à l'envoi et non au bump : un retrait fait entre les deux compte déjà.
  const ping = state.lastBumpUserId
    ? await acceptsBumpReminderPing(state.guildId, state.lastBumpUserId)
    : false;

  // Le texte garde la mention dans tous les cas, pour afficher le nom du
  // membre ; seule `allowedMentions` décide si elle notifie.
  const locale = await resolveGuildLocale(state.guildId, channel.guild?.preferredLocale);
  const commandId = BUMP_PROVIDERS.find((provider) => provider.key === state.provider)?.commandId;
  const container = richContainer({
    title: m.y6_bump_title({}, { locale }),
    description:
      m.y6_bump_ready({ provider: state.providerLabel }, { locale })
      + `\n${m.y6_bump_command({ command: commandId ? `</bump:${commandId}>` : '`/bump`' }, { locale })}`
      + (state.lastBumpUserId ? `\n${m.y6_bump_last_by({ user: `<@${state.lastBumpUserId}>` }, { locale })}` : ''),
    footer: m.y6_bump_available_since({ since: `<t:${Math.floor(state.nextBumpAt.getTime() / 1000)}:R>` }, { locale }),
  });

  const optOut = await bumpPingMention(channel.guild, 'disable', locale);
  await channel.send({
    components: [container, text(m.y6_bump_opt_out_hint({ command: optOut }, { locale }))],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [], users: ping && state.lastBumpUserId ? [state.lastBumpUserId] : [] },
  });
}

export interface BumpStatus {
  provider: string;
  providerLabel: string;
  lastBumpAt: Date;
  lastBumpUserId: string | null;
  nextBumpAt: Date;
  /** Vrai si la fenêtre de bump est déjà ouverte. */
  overdue: boolean;
  overdueMinutes: number;
  reminderChannelId: string;
}

/** Lecture seule, utilisée par le badge Pulse et les outils MCP lus par l'IA. */
export async function getBumpStatus(guildId: string): Promise<BumpStatus | null> {
  // Plusieurs fournisseurs possibles : on montre celui du dernier bump.
  const state = await prisma.bumpState.findFirst({ where: { guildId }, orderBy: { lastBumpAt: 'desc' } });
  if (!state) return null;

  const now = Date.now();
  const overdueMs = now - state.nextBumpAt.getTime();

  return {
    provider: state.provider,
    providerLabel: state.providerLabel,
    lastBumpAt: state.lastBumpAt,
    lastBumpUserId: state.lastBumpUserId,
    nextBumpAt: state.nextBumpAt,
    overdue: overdueMs >= 0,
    overdueMinutes: overdueMs > 0 ? Math.floor(overdueMs / 60_000) : 0,
    reminderChannelId: state.lastChannelId,
  };
}
