/**
 * HelloAsso : une commande payée est rattachée à un membre Discord, puis publiée
 * sur le bus pour les automatisations.
 *
 * Rien n'est cru sur parole : d'une notification on ne lit que le numéro de
 * commande, et la commande est relue par l'API avec les clés de l'association.
 * HelloAsso ne signe en effet que les notifications de ses partenaires.
 */
import crypto from 'node:crypto';
import type { Client, Guild, GuildMember } from 'discord.js';
import { kotboEventBus } from '@kotbo/core';
import prisma from '../../utils/db.js';
import { fetchExternal } from '../../utils/http.js';
import { logger } from '../../utils/logger.js';
import { openSecret } from '../../utils/secretBox.js';
import { isAutoGrantableRole } from '../../utils/adminLockPermissions.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { membershipEnd, parseFeatures, paymentKind, rolesForPayment } from './helloAssoFeatures.js';
import { onNewPayment, onPaymentAmountChanged, rolesStillDue } from './helloAssoActions.js';

const API = 'https://api.helloasso.com';
/** Au-delà, le nom et l'e-mail du payeur sont effacés. */
export const HELLOASSO_EVENT = 'helloasso:paid';
export const HELLOASSO_EVENTS = [
  HELLOASSO_EVENT, 'helloasso:membership', 'helloasso:donation', 'helloasso:ticket',
  'helloasso:goal', 'helloasso:expiring', 'helloasso:unknown',
] as const;

export class HelloAssoApiError extends UserFacingError {}

export interface HelloAssoCredentials {
  organizationSlug: string;
  clientId: string;
  clientSecret: string;
}

export interface HelloAssoOrder {
  orderId: string;
  organizationSlug: string;
  formSlug: string;
  email: string;
  payerName: string;
  formName: string;
  formType: string;
  /** Somme des paiements autorisés, en centimes. */
  paidCents: number;
  /** Montant de la commande : 0 pour une adhésion gratuite. */
  totalCents: number;
  isMembership: boolean;
  /** Réponses aux champs personnalisés dont le nom contient « discord ». */
  discordAnswers: string[];
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const id = (value: unknown): string => (typeof value === 'number' || typeof value === 'string' ? String(value) : '');

export function hashEmail(email: string): string {
  return crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}

/** Numéro de commande d'une notification `Order` ou `Payment` ; `null` pour le reste. */
export function orderIdOfNotification(body: unknown): string | null {
  const { eventType, data } = record(body);
  const raw = eventType === 'Order' ? record(data).id : eventType === 'Payment' ? record(record(data).order).id : null;
  const orderId = id(raw);
  return /^\d{1,20}$/.test(orderId) ? orderId : null;
}

export function parseOrder(body: unknown): HelloAssoOrder | null {
  const order = record(body);
  const orderId = id(order.id);
  if (!orderId) return null;
  const paidCents = list(order.payments)
    .map(record)
    .filter((payment) => payment.state === 'Authorized')
    .reduce<number>((sum, payment) => sum + (Number(payment.amount) || 0), 0);
  const discordAnswers = list(order.items)
    .flatMap((item) => list(record(item).customFields))
    .map(record)
    .filter((field) => text(field.name).toLowerCase().includes('discord'))
    .map((field) => text(field.answer))
    .filter(Boolean);
  return {
    orderId,
    organizationSlug: text(order.organizationSlug),
    formSlug: text(order.formSlug),
    email: text(record(order.payer).email),
    payerName: [text(record(order.payer).firstName), text(record(order.payer).lastName)].filter(Boolean).join(' '),
    formName: text(order.formName),
    formType: text(order.formType),
    paidCents,
    totalCents: Number(record(order.amount).total ?? paidCents),
    isMembership: order.formType === 'Membership' || list(order.items).some((item) => record(item).type === 'Membership'),
    discordAnswers: [...new Set(discordAnswers)],
  };
}

export interface HelloAssoRule {
  organizationSlug: string;
  minAmountCents: number | null;
  formSlug: string | null;
  acceptMemberships: boolean;
}

export function isEligible(order: HelloAssoOrder, rule: HelloAssoRule): boolean {
  if (order.email === '' || order.organizationSlug.toLowerCase() !== rule.organizationSlug.toLowerCase()) return false;
  const membership = rule.acceptMemberships && order.isMembership && (order.paidCents > 0 || order.totalCents === 0);
  const threshold = rule.minAmountCents !== null
    && (!rule.formSlug || order.formSlug === rule.formSlug)
    && order.paidCents > 0
    && order.paidCents >= rule.minAmountCents;
  return membership || threshold;
}

export async function fetchAccessToken(credentials: Pick<HelloAssoCredentials, 'clientId' | 'clientSecret'>): Promise<string> {
  const res = await fetchExternal(`${API}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
    }),
  });
  const token = res.ok ? text(record(await res.json().catch(() => null)).access_token) : '';
  if (!token) throw new HelloAssoApiError('HelloAsso a refusé les clés API.');
  return token;
}

/** `null` si la commande n'existe pas pour cette association. */
async function fetchOrder(credentials: HelloAssoCredentials, orderId: string): Promise<HelloAssoOrder | null> {
  // shortcut: un jeton par lecture, à mettre en cache si le volume de commandes le justifie.
  const token = await fetchAccessToken(credentials);
  const res = await fetchExternal(`${API}/v5/orders/${encodeURIComponent(orderId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 403 || res.status === 404) return null;
  if (!res.ok) throw new HelloAssoApiError(`HelloAsso ne répond pas (${res.status}).`);
  return parseOrder(await res.json());
}

/** Le déclencheur est-il écouté ? Sinon, rattacher la commande la consommerait pour rien. */
export async function hasListeningWorkflow(guildId: string): Promise<boolean> {
  if (!(await isModuleEnabled(guildId, 'workflows'))) return false;
  return (await prisma.workflow.count({ where: { guildId, enabled: true, triggerEvent: { in: [...HELLOASSO_EVENTS] } } })) > 0;
}

/** Membre désigné par une réponse : identifiant, ou nom d'utilisateur exact (jamais le pseudo affiché). */
export async function findMember(guild: Guild, answer: string): Promise<GuildMember | null> {
  const wanted = answer.trim().replace(/^@/, '').toLowerCase();
  if (/^\d{17,20}$/.test(wanted)) return guild.members.fetch(wanted).catch(() => null);
  if (wanted.length < 2 || wanted.length > 32) return null;
  const found = await guild.members.fetch({ query: wanted, limit: 100 }).catch(() => null);
  return found?.find((member) => member.user.username === wanted) ?? null;
}

async function loadConnection(guildId: string) {
  // Extension désinstallée : la connexion reste en base mais ne sert plus.
  if (!(await isModuleEnabled(guildId, 'helloasso'))) return null;
  const connection = await prisma.helloAssoConnection.findUnique({ where: { guildId } });
  if (!connection) return null;
  const clientSecret = openSecret(connection.clientSecret);
  if (!clientSecret) {
    logger.warn('HelloAsso', `Clé API illisible pour ${guildId} : à ressaisir.`);
    return null;
  }
  return { ...connection, clientSecret };
}

type Connection = NonNullable<Awaited<ReturnType<typeof loadConnection>>>;

/** Des rôles, rappels ou automatisations attendent-ils ces paiements ? Sinon, inutile de les relier. */
async function hasActions(connection: Connection): Promise<boolean> {
  const { member, donor, tickets, reminders } = parseFeatures(connection.features);
  return (member.on && member.rules.length > 0)
    || (donor.on && donor.tiers.length > 0)
    || (tickets.on && tickets.rules.length > 0)
    || reminders.on
    || (await hasListeningWorkflow(connection.guildId));
}

/** Relit la commande et l'inscrit au journal si elle est payée à cette association. */
async function recordOrder(connection: Connection, orderId: string) {
  const order = await fetchOrder(connection, orderId);
  if (!order || order.email === '' || order.organizationSlug.toLowerCase() !== connection.organizationSlug.toLowerCase()) return null;
  if (order.paidCents <= 0 && !(order.isMembership && order.totalCents === 0)) return null;

  const where = { guildId_orderId: { guildId: connection.guildId, orderId: order.orderId } };
  const known = await prisma.helloAssoPayment.findUnique({ where });
  if (known) {
    // Paiement en plusieurs fois : chaque échéance fait grandir la commande.
    const previousCents = known.amountCents;
    const { count } = previousCents === order.paidCents
      ? { count: 0 }
      : await prisma.helloAssoPayment.updateMany({ where: { id: known.id, amountCents: previousCents }, data: { amountCents: order.paidCents } });
    return count > 0
      ? { order, payment: { ...known, amountCents: order.paidCents }, isNew: false, previousCents }
      : { order, payment: known, isNew: false, previousCents };
  }
  const facts = { amountCents: order.paidCents, formSlug: order.formSlug, formType: order.formType || null, isMembership: order.isMembership };
  const payment = await prisma.helloAssoPayment.upsert({
    where,
    create: {
      guildId: connection.guildId,
      orderId: order.orderId,
      emailHash: hashEmail(order.email),
      ...facts,
      expiresAt: membershipEnd(facts, parseFeatures(connection.features), new Date()),
      payerName: order.payerName || null,
      payerEmail: order.email,
      formName: order.formName || null,
    },
    update: {},
  });
  return { order, payment, isNew: true, previousCents: 0 };
}

type Payment = NonNullable<Awaited<ReturnType<typeof recordOrder>>>['payment'];

/** Donne au membre les rôles que ce paiement justifie, et rend ceux qu'il porte désormais. */
async function grantDueRoles(member: GuildMember, payment: Payment, connection: Connection): Promise<string[]> {
  const features = parseFeatures(connection.features);
  const expired = !!payment.expiresAt && payment.expiresAt.getTime() <= Date.now();
  const previous = await prisma.helloAssoPayment.findMany({
    where: { guildId: member.guild.id, userId: member.id, id: { not: payment.id } },
    select: { grantedRoleIds: true },
  });
  const ours = new Set(previous.flatMap((other) => other.grantedRoleIds));
  const granted = new Set(payment.grantedRoleIds);
  for (const roleId of expired ? [] : rolesForPayment(payment, features)) {
    const role = member.guild.roles.cache.get(roleId);
    // Le rôle a pu gagner des droits depuis le réglage : revérifié à chaque fois.
    if (!role || role.managed || !role.editable || !isAutoGrantableRole(role)) continue;
    if (member.roles.cache.has(roleId)) {
      // Donné par un paiement précédent : celui-ci le porte aussi désormais.
      if (ours.has(roleId)) granted.add(roleId);
      continue;
    }
    await member.roles.add(role, `HelloAsso, commande ${payment.orderId}`)
      .then(() => granted.add(roleId))
      .catch((err) => logger.warn('HelloAsso', `Rôle ${roleId} non donné sur ${member.guild.id} :`, err));
  }
  return [...granted];
}

/** Le paiement remplit-il la règle du déclencheur ? */
function meetsRule(payment: Payment, connection: Connection): boolean {
  return isEligible(
    { ...payment, organizationSlug: connection.organizationSlug, email: 'x', payerName: '', formName: '', formType: '', discordAnswers: [], paidCents: payment.amountCents, totalCents: payment.amountCents },
    connection,
  );
}

const paidEvent = (member: GuildMember, payment: Payment) => ({
  guildId: member.guild.id,
  userId: member.id,
  orderId: payment.orderId,
  amountCents: payment.amountCents,
  formSlug: payment.formSlug,
  isMembership: payment.isMembership,
  timestamp: Date.now(),
});

/** Nouvelle échéance d'une commande déjà reliée : rôles d'un palier atteint, et déclencheur si le seuil vient d'être passé. */
async function settleInstallment(guild: Guild, payment: Payment, previousCents: number, connection: Connection): Promise<void> {
  if (!payment.userId) return;
  const member = await guild.members.fetch(payment.userId).catch(() => null);
  if (!member) return;
  const grantedRoleIds = await grantDueRoles(member, payment, connection);
  await prisma.helloAssoPayment.update({ where: { id: payment.id }, data: { grantedRoleIds } });
  if (meetsRule(payment, connection) && !meetsRule({ ...payment, amountCents: previousCents }, connection)) {
    kotboEventBus.publish(HELLOASSO_EVENT, paidEvent(member, payment));
  }
}

/** Rattache la commande au membre : rôles dus, puis déclencheur, une seule fois par commande. */
async function attach(member: GuildMember, payment: Payment, connection: Connection): Promise<boolean> {
  const { count } = await prisma.helloAssoPayment.updateMany({
    where: { id: payment.id, userId: null },
    data: { userId: member.id, claimedAt: new Date() },
  });
  if (count === 0) return false;

  const granted = await grantDueRoles(member, payment, connection);
  const publish = !payment.publishedAt;
  await prisma.helloAssoPayment.update({
    where: { id: payment.id },
    data: { grantedRoleIds: granted, ...(publish ? { publishedAt: new Date() } : {}) },
  });
  if (!publish) return true;

  const event = paidEvent(member, payment);
  if (meetsRule(payment, connection)) kotboEventBus.publish(HELLOASSO_EVENT, event);
  const kind = paymentKind(payment);
  if (kind !== 'other') kotboEventBus.publish(`helloasso:${kind}`, event);
  return true;
}

export type LinkOutcome = 'not-configured' | 'not-found' | 'no-member' | 'already-claimed' | 'attached';

/** Liaison faite à la main depuis le dashboard. */
export async function linkPayment(guild: Guild, paymentId: string, userId: string): Promise<LinkOutcome> {
  const connection = await loadConnection(guild.id);
  if (!connection) return 'not-configured';
  const payment = await prisma.helloAssoPayment.findFirst({ where: { id: paymentId, guildId: guild.id } });
  if (!payment) return 'not-found';
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return 'no-member';
  return (await attach(member, payment, connection)) ? 'attached' : 'already-claimed';
}

/** Détache la commande et reprend les rôles qu'elle avait donnés, sauf ceux qu'une autre commande justifie. */
export async function unlinkPayment(guild: Guild, paymentId: string): Promise<boolean> {
  const payment = await prisma.helloAssoPayment.findFirst({ where: { id: paymentId, guildId: guild.id } });
  if (!payment?.userId) return false;
  await prisma.helloAssoPayment.update({ where: { id: payment.id }, data: { userId: null, claimedAt: null, grantedRoleIds: [] } });
  const connection = await prisma.helloAssoConnection.findUnique({ where: { guildId: guild.id }, select: { features: true } });
  const kept = await rolesStillDue(guild.id, payment.userId, parseFeatures(connection?.features), payment.id);
  const member = await guild.members.fetch(payment.userId).catch(() => null);
  for (const roleId of payment.grantedRoleIds.filter((role) => !kept.has(role))) {
    await member?.roles.remove(roleId, `HelloAsso, commande ${payment.orderId} détachée`)
      .catch((err) => logger.warn('HelloAsso', `Rôle ${roleId} non retiré sur ${guild.id} :`, err));
  }
  return true;
}

export type NotificationOutcome = 'missing' | 'ignored' | 'pending' | 'attached';

/** Traite une notification reçue sur l'URL d'un serveur. */
export async function handleNotification(client: Client, urlToken: string, body: unknown): Promise<NotificationOutcome> {
  const owner = await prisma.helloAssoConnection.findUnique({ where: { urlToken }, select: { guildId: true } });
  if (!owner) return 'missing';
  const orderId = orderIdOfNotification(body);
  if (!orderId) return 'ignored';
  const connection = await loadConnection(owner.guildId);
  if (!connection) return 'ignored';

  await prisma.helloAssoConnection.update({ where: { guildId: owner.guildId }, data: { lastNotificationAt: new Date() } });
  const recorded = await recordOrder(connection, orderId);
  if (!recorded) return 'ignored';

  const guild = client.guilds.cache.get(owner.guildId);
  if (!guild) return 'pending';
  let outcome: NotificationOutcome = 'pending';
  if (!recorded.payment.userId && (await hasActions(connection))) {
    for (const answer of recorded.order.discordAnswers) {
      const member = await findMember(guild, answer);
      if (!member) continue;
      if (await attach(member, recorded.payment, connection)) outcome = 'attached';
      break;
    }
  }
  if (recorded.isNew) {
    await onNewPayment(guild, connection.features, recorded.payment.id);
  } else if (recorded.payment.amountCents !== recorded.previousCents) {
    await settleInstallment(guild, recorded.payment, recorded.previousCents, connection);
    await onPaymentAmountChanged(guild, connection.features, recorded.payment, recorded.previousCents);
  }
  return outcome;
}

export type ClaimOutcome = 'not-configured' | 'not-ready' | 'not-found' | 'already-claimed' | 'attached';

/**
 * `/adhesion` : le membre prouve sa commande par son numéro et l'email du payeur.
 * Numéro inconnu et email faux rendent la même réponse, pour ne rien révéler.
 */
export async function claimOrder(member: GuildMember, orderId: string, email: string): Promise<ClaimOutcome> {
  const guildId = member.guild.id;
  const connection = await loadConnection(guildId);
  if (!connection) return 'not-configured';
  if (!(await hasActions(connection))) return 'not-ready';
  if (!/^\d{1,20}$/.test(orderId)) return 'not-found';

  // La notification a pu se perdre : la commande est alors lue à la demande.
  const known = await prisma.helloAssoPayment.findUnique({ where: { guildId_orderId: { guildId, orderId } } });
  const recorded = known ? null : await recordOrder(connection, orderId);
  const payment = known ?? recorded?.payment;
  if (!payment) return 'not-found';
  const matches = payment.emailHash === hashEmail(email);
  const attached = matches && (await attach(member, payment, connection));
  if (recorded?.isNew) await onNewPayment(member.guild, connection.features, payment.id);
  if (!matches) return 'not-found';
  return attached ? 'attached' : 'already-claimed';
}
