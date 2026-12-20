/**
 * Événements saisonniers : calendrier de l'avent et chasse aux œufs.
 *
 * Ce sont deux types d'événement de plus (page Événements, même cycle
 * brouillon → en cours → terminé). Les règles de calcul vivent dans
 * `@kotbo/shared` ; ce service publie les messages, verse les gains et tient le
 * classement dans `EventParticipant.score` (cases ouvertes ou œufs trouvés).
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  GuildMember,
  MessageFlags,
  type ButtonInteraction,
  type Client,
  type SendableChannels,
} from 'discord.js';
import {
  adventDayFor,
  adventRewardFor,
  eggHuntWindow,
  eggReward,
  isSeasonalEventType,
  nextEggAt,
  normalizeAdventConfig,
  normalizeEggHuntConfig,
  rollGoldenEgg,
  type SeasonalRewardType,
} from '@kotbo/shared';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { COLORS } from '../../utils/embeds.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { fetchGuildChannel } from '../../utils/panelMessage.js';
import { isAutoGrantableRole } from '../../utils/adminLockPermissions.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { addXp } from '../progression/levelingService.js';
import { getOrCreateRpgProfile } from './economyService.js';

export const ADVENT_OPEN_PREFIX = 'season_advent:';
export const EGG_CLAIM_PREFIX = 'season_egg:';

const RESULTS_LIMIT = 10;
const EXPIRED_EGGS_PER_TICK = 50;
const ADVENT_COLOR = 0xc0392b;
const EGG_COLOR = 0xf4c542;

const unix = (date: Date | string) => Math.floor(new Date(date).getTime() / 1000);
/** Midi UTC : la date affichée par Discord tombe sur le bon jour dans tous les fuseaux d'Europe. */
const dayStamp = (isoDay: string) => `<t:${unix(`${isoDay}T12:00:00Z`)}:D>`;

function rewardLabel(type: SeasonalRewardType, amount: number, locale: BotLocale): string {
  return type === 'XP' ? m.season_reward_xp({ amount }, { locale }) : m.season_reward_coins({ amount }, { locale });
}

/**
 * Montant réellement versable : des pièces sur un serveur sans économie
 * créditeraient un solde que rien n'affiche. L'XP est vérifiée par `addXp`.
 */
async function payableAmount(guildId: string, type: SeasonalRewardType, amount: number): Promise<number> {
  if (amount <= 0) return 0;
  if (type === 'COINS' && !(await isModuleEnabled(guildId, 'economy'))) return 0;
  return amount;
}

async function payCoins(guildId: string, userId: string, amount: number): Promise<void> {
  const profile = await getOrCreateRpgProfile(guildId, userId);
  await prisma.rpgProfile.update({ where: { id: profile.id }, data: { balance: { increment: amount } } });
}

/** Une case ou un œuf de plus au classement. Renvoie le nouveau total. */
async function bumpParticipant(interaction: ButtonInteraction, eventId: string): Promise<number> {
  const guildId = interaction.guildId!;
  const user = interaction.user;
  const displayName = (interaction.member instanceof GuildMember ? interaction.member.displayName : null) ?? user.username;
  const identity = { userTag: user.tag, username: user.username, displayName, avatarUrl: user.displayAvatarURL() };
  await prisma.memberProfile.upsert({
    where: { guildId_userId: { guildId, userId: user.id } },
    create: { guildId, userId: user.id, ...identity },
    update: identity,
  });
  const participant = await prisma.eventParticipant.upsert({
    where: { eventId_userId: { eventId, userId: user.id } },
    create: { eventId, guildId, userId: user.id, userTag: user.tag, username: user.username, score: 1, lastSolveAt: new Date() },
    update: { score: { increment: 1 }, lastSolveAt: new Date(), userTag: user.tag, username: user.username },
    select: { score: true },
  });
  return participant.score;
}

/** Donne le rôle de fin si Discord l'accepte ; jamais un rôle administrateur (même règle que les autres octrois). */
async function grantRole(interaction: ButtonInteraction, roleId: string | null): Promise<string | null> {
  if (!roleId || !(interaction.member instanceof GuildMember)) return null;
  const member = interaction.member;
  if (member.roles.cache.has(roleId)) return null;
  const role = member.guild.roles.cache.get(roleId);
  if (!role || role.managed || !role.editable || !isAutoGrantableRole(role)) return null;
  const locale = await resolveGuildLocale(member.guild.id, member.guild.preferredLocale);
  const added = await member.roles.add(role, m.y6_seasonal_role_reason({}, { locale })).then(() => true).catch(() => false);
  return added ? role.id : null;
}

async function sendable(client: Client, guildId: string, channelId: string | null | undefined): Promise<SendableChannels | null> {
  const channel = await fetchGuildChannel(client, guildId, channelId);
  return channel && 'send' in channel && channel.isSendable() ? channel : null;
}

// ─── Publication ────────────────────────────────────────────────────────────

export async function publishSeasonalEvent(client: Client, eventId: string) {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event || !isSeasonalEventType(event.type)) throw new Error('Événement introuvable');
  const locale = await resolveGuildLocale(event.guildId);

  if (event.type === 'ADVENT') {
    const config = normalizeAdventConfig(event.config);
    const channel = await sendable(client, event.guildId, event.channelId);
    if (!channel) throw new UserFacingError('Choisis le salon où poser le calendrier.');
    const lastDay = new Date(Date.parse(`${config.startDate}T00:00:00Z`) + (config.days - 1) * 86_400_000).toISOString().slice(0, 10);
    const embed = new EmbedBuilder()
      .setTitle(`🎄 ${event.title}`)
      .setDescription([
        event.description?.trim() || null,
        m.season_advent_desc({ start: dayStamp(config.startDate), end: dayStamp(lastDay) }, { locale }),
      ].filter(Boolean).join('\n\n'))
      .setColor(ADVENT_COLOR);
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`${ADVENT_OPEN_PREFIX}${event.id}`).setLabel(m.season_advent_button({}, { locale })).setEmoji('🎁').setStyle(ButtonStyle.Success),
    );
    const message = await channel.send({ embeds: [embed], components: [row], allowedMentions: { parse: [] } });
    return prisma.event.update({ where: { id: eventId }, data: { status: 'ONGOING', messageId: message.id } });
  }

  const config = normalizeEggHuntConfig(event.config);
  if (config.channelIds.length === 0) throw new UserFacingError('Choisis au moins un salon où cacher les œufs.');
  // L'annonce est facultative : sans salon d'annonce, les œufs apparaissent sans prévenir.
  const channel = await sendable(client, event.guildId, event.channelId);
  let messageId: string | null = null;
  if (channel) {
    const embed = new EmbedBuilder()
      .setTitle(`🐣 ${event.title}`)
      .setDescription([
        event.description?.trim() || null,
        m.season_hunt_desc({
          channels: config.channelIds.map((id) => `<#${id}>`).join(', '),
          start: `<t:${unix(config.startAt)}:f>`,
          end: `<t:${unix(config.endAt)}:f>`,
        }, { locale }),
      ].filter(Boolean).join('\n\n'))
      .setColor(EGG_COLOR);
    messageId = (await channel.send({ embeds: [embed], allowedMentions: { parse: [] } })).id;
  }
  return prisma.event.update({ where: { id: eventId }, data: { status: 'ONGOING', messageId } });
}

// ─── Clôture ────────────────────────────────────────────────────────────────

async function closeEggMessage(client: Client, egg: { id: string; guildId: string; channelId: string; messageId: string | null }) {
  if (egg.messageId) {
    const channel = await sendable(client, egg.guildId, egg.channelId);
    if (channel && 'messages' in channel) await channel.messages.delete(egg.messageId).catch(() => null);
  }
  await prisma.eventEgg.update({ where: { id: egg.id }, data: { closedAt: new Date() } });
}

/** Retire les œufs encore posés d'une chasse (clôture ou suppression). */
export async function closeOpenEggs(client: Client, eventId: string): Promise<void> {
  const open = await prisma.eventEgg.findMany({ where: { eventId, closedAt: null }, select: { id: true, guildId: true, channelId: true, messageId: true } });
  for (const egg of open) await closeEggMessage(client, egg);
}

export async function finishSeasonalEvent(client: Client, eventId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: { participants: { orderBy: [{ score: 'desc' }, { lastSolveAt: 'asc' }], take: RESULTS_LIMIT } },
  });
  if (!event || !isSeasonalEventType(event.type)) throw new Error('Événement introuvable');
  // Statut d'abord : un passage du cycle pendant la clôture ne pose plus d'œuf.
  await prisma.event.update({ where: { id: eventId }, data: { status: 'COMPLETED' } });
  const locale = await resolveGuildLocale(event.guildId);

  if (event.type === 'EGG_HUNT') await closeOpenEggs(client, eventId);

  const line = event.type === 'ADVENT' ? m.season_results_line_advent : m.season_results_line_eggs;
  const lines = event.participants.map((p, i) => line({ rank: i + 1, user: `<@${p.userId}>`, count: p.score }, { locale }));
  const embed = new EmbedBuilder()
    .setTitle(m.season_results_title({ title: event.title }, { locale }))
    .setDescription(lines.join('\n') || m.season_results_none({}, { locale }))
    .setColor(COLORS.success);

  const channel = await sendable(client, event.guildId, event.channelId);
  if (channel) {
    const edited = event.messageId && 'messages' in channel
      ? await channel.messages.edit(event.messageId, { embeds: [embed], components: [] }).then(() => true).catch(() => false)
      : false;
    if (!edited) await channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
  }
  return { status: 'completed' };
}

// ─── Cycle (chaque minute) ──────────────────────────────────────────────────

async function spawnEgg(client: Client, event: { id: string; guildId: string }, config: ReturnType<typeof normalizeEggHuntConfig>) {
  const channelId = config.channelIds[Math.floor(Math.random() * config.channelIds.length)]!;
  const golden = rollGoldenEgg(config);
  const egg = await prisma.eventEgg.create({
    data: {
      eventId: event.id,
      guildId: event.guildId,
      channelId,
      golden,
      amount: eggReward(config, golden),
      expiresAt: new Date(Date.now() + config.eggLifetimeMinutes * 60_000),
    },
  });
  const channel = await sendable(client, event.guildId, channelId);
  if (!channel) {
    // Salon disparu : l'œuf compte quand même comme posé, le suivant sera tiré ailleurs.
    await prisma.eventEgg.update({ where: { id: egg.id }, data: { closedAt: new Date() } });
    return;
  }
  const locale = await resolveGuildLocale(event.guildId);
  const embed = new EmbedBuilder()
    .setTitle(golden ? m.season_egg_golden_title({}, { locale }) : m.season_egg_title({}, { locale }))
    .setDescription(m.season_egg_desc({ until: `<t:${unix(egg.expiresAt)}:R>` }, { locale }))
    .setColor(golden ? 0xffd700 : EGG_COLOR);
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`${EGG_CLAIM_PREFIX}${egg.id}`).setLabel(m.season_egg_button({}, { locale })).setEmoji(golden ? '✨' : '🥚').setStyle(ButtonStyle.Primary),
  );
  const message = await channel.send({ embeds: [embed], components: [row] }).catch(() => null);
  await prisma.eventEgg.update({ where: { id: egg.id }, data: message ? { messageId: message.id } : { closedAt: new Date() } });
}

export async function runSeasonalCycle(client: Client): Promise<void> {
  const now = new Date();
  const events = await prisma.event.findMany({
    where: { status: 'ONGOING', type: { in: ['ADVENT', 'EGG_HUNT'] } },
    select: { id: true, guildId: true, type: true, config: true, guild: { select: { timezone: true } } },
  });

  for (const event of events) {
    if (!client.guilds.cache.has(event.guildId)) continue;
    try {
      if (!(await isModuleEnabled(event.guildId, 'events'))) continue;
      if (event.type === 'ADVENT') {
        const config = normalizeAdventConfig(event.config);
        if (adventDayFor(config, now, event.guild.timezone).state === 'after') await finishSeasonalEvent(client, event.id);
        continue;
      }
      const config = normalizeEggHuntConfig(event.config);
      const window = eggHuntWindow(config, now);
      if (window === 'after') {
        await finishSeasonalEvent(client, event.id);
      } else if (window === 'open' && config.channelIds.length > 0) {
        const last = await prisma.eventEgg.findFirst({ where: { eventId: event.id }, orderBy: { createdAt: 'desc' }, select: { id: true, createdAt: true } });
        // Un œuf au plus par passage : après un arrêt, pas de rafale de rattrapage.
        if (nextEggAt(config, last).getTime() <= now.getTime()) await spawnEgg(client, event, config);
      }
    } catch (error) {
      logger.error('SeasonalEvents', `Cycle de l'événement ${event.id} en échec:`, error);
    }
  }

  const expired = await prisma.eventEgg.findMany({
    where: { closedAt: null, expiresAt: { lt: now } },
    select: { id: true, guildId: true, channelId: true, messageId: true },
    take: EXPIRED_EGGS_PER_TICK,
  });
  for (const egg of expired) {
    if (!client.guilds.cache.has(egg.guildId)) continue;
    await closeEggMessage(client, egg).catch((error: unknown) => logger.error('SeasonalEvents', `Œuf ${egg.id} non clos:`, error));
  }
}

// ─── Clics ──────────────────────────────────────────────────────────────────

function progressGrid(days: number, opened: Set<number>, today: number): string {
  const cells = Array.from({ length: days }, (_, i) => (opened.has(i + 1) ? '🟩' : i + 1 < today ? '⬛' : '⬜'));
  const rows: string[] = [];
  for (let i = 0; i < cells.length; i += 6) rows.push(cells.slice(i, i + 6).join(''));
  return rows.join('\n');
}

export async function handleAdventOpen(interaction: ButtonInteraction, eventId: string): Promise<void> {
  const guildId = interaction.guildId;
  const locale = await resolveGuildLocale(guildId);
  const reply = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  const event = guildId
    ? await prisma.event.findFirst({ where: { id: eventId, guildId, type: 'ADVENT' }, select: { id: true, status: true, config: true, guild: { select: { timezone: true } } } })
    : null;
  if (!event || event.status !== 'ONGOING' || !(await isModuleEnabled(guildId!, 'events'))) {
    await reply(m.season_closed({}, { locale }));
    return;
  }

  const config = normalizeAdventConfig(event.config);
  const today = adventDayFor(config, new Date(), event.guild.timezone);
  if (today.state === 'before') {
    await reply(m.season_advent_before({ date: dayStamp(config.startDate) }, { locale }));
    return;
  }
  if (today.state === 'after') {
    await reply(m.season_closed({}, { locale }));
    return;
  }

  const userId = interaction.user.id;
  const amount = await payableAmount(guildId!, config.rewardType, adventRewardFor(config, today.day));
  try {
    await prisma.eventAdventOpening.create({ data: { eventId, guildId: guildId!, userId, day: today.day, amount } });
  } catch (error) {
    if ((error as { code?: string })?.code === 'P2002') {
      await reply(m.season_advent_already({ day: today.day }, { locale }));
      return;
    }
    throw error;
  }

  // shortcut: le gain suit l'ouverture hors transaction ; un arrêt entre les deux perd une case, sans reprise.
  if (amount > 0) {
    if (config.rewardType === 'XP') await addXp(guildId!, userId, amount, interaction.client, interaction.channelId);
    else await payCoins(guildId!, userId, amount);
  }
  const count = await bumpParticipant(interaction, eventId);
  const role = count >= config.days ? await grantRole(interaction, config.completionRoleId) : null;
  const opened = await prisma.eventAdventOpening.findMany({ where: { eventId, userId }, select: { day: true } });

  const embed = new EmbedBuilder()
    .setTitle(m.season_advent_opened({ day: today.day }, { locale }))
    .setDescription([
      config.messages[today.day - 1] || null,
      amount > 0 ? `**${rewardLabel(config.rewardType, amount, locale)}**` : null,
      role ? m.season_role_granted({ role: `<@&${role}>` }, { locale }) : null,
      progressGrid(config.days, new Set(opened.map((o) => o.day)), today.day),
      m.season_advent_progress({ count: opened.length, total: config.days }, { locale }),
    ].filter(Boolean).join('\n\n'))
    .setColor(ADVENT_COLOR);
  await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

export async function handleEggClaim(interaction: ButtonInteraction, eggId: string): Promise<void> {
  const guildId = interaction.guildId;
  const locale = await resolveGuildLocale(guildId);
  const reply = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  const egg = guildId
    ? await prisma.eventEgg.findFirst({ where: { id: eggId, guildId }, include: { event: { select: { status: true, config: true } } } })
    : null;
  if (!egg || egg.event.status !== 'ONGOING') {
    await reply(m.season_egg_gone({}, { locale }));
    return;
  }

  const now = new Date();
  const userId = interaction.user.id;
  // Écriture conditionnelle : de deux clics simultanés, un seul passe.
  const taken = await prisma.eventEgg.updateMany({
    where: { id: eggId, foundById: null, closedAt: null, expiresAt: { gt: now } },
    data: { foundById: userId, foundAt: now, closedAt: now },
  });
  if (taken.count === 0) {
    await reply(egg.foundById ? m.season_egg_taken({}, { locale }) : m.season_egg_gone({}, { locale }));
    return;
  }

  const config = normalizeEggHuntConfig(egg.event.config);
  const amount = await payableAmount(guildId!, config.rewardType, egg.amount);
  // shortcut: comme pour l'avent, le gain suit la prise hors transaction, sans reprise après un arrêt.
  if (amount > 0) {
    if (config.rewardType === 'XP') await addXp(guildId!, userId, amount, interaction.client, egg.channelId);
    else await payCoins(guildId!, userId, amount);
  }
  const count = await bumpParticipant(interaction, egg.eventId);
  const role = config.goalEggs > 0 && count >= config.goalEggs ? await grantRole(interaction, config.goalRoleId) : null;

  const found = new EmbedBuilder()
    .setDescription(egg.golden
      ? m.season_egg_golden_found({ user: `<@${userId}>`, count }, { locale })
      : m.season_egg_found({ user: `<@${userId}>`, count }, { locale }))
    .setColor(COLORS.dark);
  await interaction.update({ embeds: [found], components: [] });
  await interaction.followUp({
    content: [
      m.season_egg_you_found({ count }, { locale }),
      amount > 0 ? `**${rewardLabel(config.rewardType, amount, locale)}**` : null,
      role ? m.season_role_granted({ role: `<@&${role}>` }, { locale }) : null,
    ].filter(Boolean).join('\n'),
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}
