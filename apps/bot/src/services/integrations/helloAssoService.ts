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
import { UserFacingError } from '../../utils/userFacingError.js';
import { isModuleEnabled } from '../core/moduleGate.js';

const API = 'https://api.helloasso.com';
export const HELLOASSO_EVENT = 'helloasso:paid';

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
  return (await prisma.workflow.count({ where: { guildId, enabled: true, triggerEvent: HELLOASSO_EVENT } })) > 0;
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

/** Relit la commande et l'enregistre si elle remplit les conditions. */
async function recordOrder(connection: Connection, orderId: string) {
  const order = await fetchOrder(connection, orderId);
  if (!order || !isEligible(order, connection)) return null;
  const data = { emailHash: hashEmail(order.email), amountCents: order.paidCents, formSlug: order.formSlug, isMembership: order.isMembership };
  const payment = await prisma.helloAssoPayment.upsert({
    where: { guildId_orderId: { guildId: connection.guildId, orderId: order.orderId } },
    create: { guildId: connection.guildId, orderId: order.orderId, ...data },
    update: {},
  });
  return { order, payment };
}

/** Rattache la commande au membre et publie l'événement, une seule fois par commande. */
async function attach(member: GuildMember, payment: { id: string; orderId: string; amountCents: number; formSlug: string; isMembership: boolean }): Promise<boolean> {
  const { count } = await prisma.helloAssoPayment.updateMany({
    where: { id: payment.id, userId: null },
    data: { userId: member.id, claimedAt: new Date() },
  });
  if (count === 0) return false;
  kotboEventBus.publish(HELLOASSO_EVENT, {
    guildId: member.guild.id,
    userId: member.id,
    orderId: payment.orderId,
    amountCents: payment.amountCents,
    formSlug: payment.formSlug,
    isMembership: payment.isMembership,
    timestamp: Date.now(),
  });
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
  if (!guild || recorded.payment.userId || !(await hasListeningWorkflow(owner.guildId))) return 'pending';
  for (const answer of recorded.order.discordAnswers) {
    const member = await findMember(guild, answer);
    if (member) return (await attach(member, recorded.payment)) ? 'attached' : 'pending';
  }
  return 'pending';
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
  if (!(await hasListeningWorkflow(guildId))) return 'not-ready';
  if (!/^\d{1,20}$/.test(orderId)) return 'not-found';

  // La notification a pu se perdre : la commande est alors lue à la demande.
  const payment = await prisma.helloAssoPayment.findUnique({ where: { guildId_orderId: { guildId, orderId } } })
    ?? (await recordOrder(connection, orderId))?.payment;
  if (!payment || payment.emailHash !== hashEmail(email)) return 'not-found';
  return (await attach(member, payment)) ? 'attached' : 'already-claimed';
}
