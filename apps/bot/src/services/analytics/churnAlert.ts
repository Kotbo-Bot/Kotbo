/** Alerte « un grand serveur est parti », en Components V2, avec de quoi juger la perte. */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
  escapeMarkdown,
  type Client,
  type MessageCreateOptions,
} from 'discord.js';
import prisma from '../../utils/db.js';
import { resolveExternalGuild } from '../core/serverTagService.js';

export interface ChurnAlertInfo {
  guildId: string;
  name: string | null;
  iconUrl: string | null;
  description: string | null;
  memberCount: number | null;
  plan: string;
  churnReason: string | null;
  churnedAt: Date | null;
  invitedAt: Date | null;
  memberCountAtInvite: number | null;
  source: string | null;
  serverKind: string | null;
  reinstallCount: number;
  lifetimeCents: number;
  onboardingCompletedAt: Date | null;
  messages30d: number;
  enabledModules: string[];
}

const REASONS: Record<string, string> = {
  BOT_REMOVED: 'Bot retiré du serveur',
  VOLUNTARY: 'Résiliation volontaire',
  PAYMENT_FAILED: 'Paiement en échec',
  TRIAL_EXPIRED: 'Essai expiré',
  DOWNGRADE: 'Retour à une offre inférieure',
};

const MAX_MODULES = 12;

export async function loadChurnedGuild(client: Client, guildId: string) {
  const [external, lifecycle, messages, modules] = await Promise.all([
    resolveExternalGuild(client, guildId).catch(() => null),
    prisma.guildLifecycle.findUnique({ where: { guildId } }).catch(() => null),
    prisma.guildDailyStat.aggregate({
      where: { guildId, dateKey: { gte: new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10) } },
      _sum: { messagesCount: true },
    }).catch(() => null),
    prisma.moduleActivationStat.findMany({ where: { guildId, enabled: true }, select: { moduleName: true } }).catch(() => []),
  ]);

  return {
    name: external?.name ?? null,
    iconUrl: external?.iconUrl ?? null,
    description: external?.description ?? null,
    invitedAt: lifecycle?.invitedAt ?? null,
    memberCountAtInvite: lifecycle?.memberCountAtInvite ?? null,
    source: lifecycle?.source ?? null,
    serverKind: lifecycle?.serverKind ?? null,
    reinstallCount: lifecycle?.reinstallCount ?? 0,
    lifetimeCents: lifecycle?.lifetimeCents ?? 0,
    onboardingCompletedAt: lifecycle?.onboardingCompletedAt ?? null,
    messages30d: messages?._sum.messagesCount ?? 0,
    enabledModules: modules.map((module) => module.moduleName),
  };
}

const unix = (date: Date) => Math.floor(date.getTime() / 1000);

export function buildChurnAlert(info: ChurnAlertInfo, dashboardOrigin: string): MessageCreateOptions {
  const name = escapeMarkdown(info.name ?? `Serveur ${info.guildId}`);
  const header = [
    '### 📉 Départ d\'un grand serveur',
    `**${name}**`,
    `\`${info.guildId}\``,
    info.description ? `-# ${escapeMarkdown(info.description.slice(0, 200))}` : null,
  ].filter(Boolean).join('\n');

  const stayed = info.invitedAt && info.churnedAt
    ? Math.max(0, Math.round((info.churnedAt.getTime() - info.invitedAt.getTime()) / 86_400_000))
    : null;
  const departure = [
    `**Raison :** ${REASONS[info.churnReason ?? ''] ?? info.churnReason ?? 'Non spécifiée'}`,
    info.churnedAt ? `**Parti :** <t:${unix(info.churnedAt)}:R>` : null,
    info.invitedAt ? `**Arrivé :** <t:${unix(info.invitedAt)}:D>${stayed === null ? '' : ` (resté ${stayed} j)`}` : null,
    `**Membres :** ${info.memberCount ?? '?'}${info.memberCountAtInvite === null ? '' : ` (${info.memberCountAtInvite} à l'arrivée)`}`,
    `**Messages sur 30 j :** ${info.messages30d.toLocaleString('fr-FR')}`,
  ].filter(Boolean).join('\n');

  const hidden = info.enabledModules.length - MAX_MODULES;
  const profile = [
    `**Offre :** \`${info.plan}\` · **Encaissé :** ${(info.lifetimeCents / 100).toFixed(2)} €`,
    `**Provenance :** ${info.source ?? 'inconnue'}${info.serverKind ? ` · ${info.serverKind}` : ''}`,
    `**Configuration terminée :** ${info.onboardingCompletedAt ? 'oui' : 'non'}${info.reinstallCount > 0 ? ` · déjà revenu ${info.reinstallCount} fois` : ''}`,
    info.enabledModules.length === 0
      ? '**Modules actifs :** aucun'
      : `**Modules actifs (${info.enabledModules.length}) :** ${info.enabledModules.slice(0, MAX_MODULES).join(', ')}${hidden > 0 ? ` +${hidden}` : ''}`,
  ].join('\n');

  const container = new ContainerBuilder().setAccentColor(0xFEE75C);
  const title = new TextDisplayBuilder().setContent(header);
  if (info.iconUrl) {
    container.addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(title)
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(info.iconUrl)));
  } else {
    container.addTextDisplayComponents(title);
  }
  container
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(departure))
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(profile))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setStyle(ButtonStyle.Link)
        .setLabel('Voir la fiche serveur')
        .setURL(`${dashboardOrigin}/admin/servers/${info.guildId}`),
    ));

  return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}
