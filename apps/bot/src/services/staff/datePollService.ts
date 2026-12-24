/**
 * Sondages de date : le staff répond « dispo » ou « si besoin » aux créneaux proposés ;
 * la clôture crée la réunion ou l'appel au créneau choisi.
 */
import type { Client } from 'discord.js';
import prisma from '../../utils/db.js';
import * as m from '../../lib/paraglide/messages.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import { formatGuildDateTime } from '../../utils/timezone.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { notifyMany } from '../notifications/notifyService.js';
import { createCall, createMeeting } from './staffLeadershipService.js';

export const MIN_SLOTS = 2;
export const MAX_SLOTS = 20;

/** « Dispo » vaut deux « si besoin » : un créneau où tous peuvent passe devant un où tous le feraient à regret. */
export function slotScore(votes: { yes: Date[]; maybe: Date[] }[], slot: Date): number {
  const t = slot.getTime();
  return votes.reduce((n, v) => n + (v.yes.some((d) => d.getTime() === t) ? 2 : v.maybe.some((d) => d.getTime() === t) ? 1 : 0), 0);
}

const includesSlot = (slots: Date[], slot: Date) => slots.some((d) => d.getTime() === slot.getTime());
const toDates = (values: unknown): Date[] =>
  (Array.isArray(values) ? values : []).map((v) => new Date(String(v))).filter((d) => !Number.isNaN(d.getTime()));

export async function listPolls(guildId: string) {
  const polls = await prisma.datePoll.findMany({
    where: { guildId },
    include: { votes: true },
    orderBy: { createdAt: 'desc' },
    take: 30,
  });
  return polls.map((poll) => ({ ...poll, scores: poll.slots.map((slot) => slotScore(poll.votes, slot)) }));
}

export async function createPoll(
  guildId: string,
  creatorId: string,
  input: { title: string; description?: string | null; kind: string; durationMin?: number; slots: unknown; inviteeIds?: string[] },
) {
  const title = input.title?.trim();
  if (!title) throw new UserFacingError('Titre obligatoire.');
  if (input.kind !== 'MEETING' && input.kind !== 'CALL') throw new UserFacingError('Type invalide.');
  const slots = [...new Map(toDates(input.slots).map((d) => [d.getTime(), d])).values()].sort((a, b) => a.getTime() - b.getTime());
  if (slots.length < MIN_SLOTS || slots.length > MAX_SLOTS) throw new UserFacingError(`Propose entre ${MIN_SLOTS} et ${MAX_SLOTS} créneaux.`);
  if (slots[0].getTime() <= Date.now()) throw new UserFacingError('Tous les créneaux doivent être dans le futur.');

  const invitees = input.inviteeIds?.length
    ? await prisma.staffMember.findMany({ where: { guildId, userId: { in: input.inviteeIds } }, select: { userId: true } })
    : [];
  const poll = await prisma.datePoll.create({
    data: {
      guildId,
      title: title.slice(0, 100),
      description: input.description?.trim().slice(0, 500) || null,
      kind: input.kind,
      durationMin: Math.min(480, Math.max(15, Math.trunc(Number(input.durationMin)) || 60)),
      slots,
      creatorId,
      inviteeIds: invitees.map((i) => i.userId).filter((id) => id !== creatorId),
    },
  });

  if (poll.inviteeIds.length) {
    const o = { locale: await resolveGuildLocale(guildId) };
    await notifyMany(poll.inviteeIds, {
      guildId,
      kind: 'planning.date_poll',
      title: m.ntf_date_poll_title({}, o),
      message: m.ntf_date_poll_body({ title: poll.title }, o),
      link: '/planning',
    });
  }
  return poll;
}

export async function votePoll(guildId: string, pollId: string, userId: string, answers: { yes?: unknown; maybe?: unknown }) {
  const poll = await prisma.datePoll.findFirst({ where: { id: pollId, guildId } });
  if (!poll) throw new UserFacingError('Sondage introuvable.');
  if (poll.status !== 'OPEN') throw new UserFacingError('Ce sondage est clos.');
  const yes = toDates(answers.yes).filter((d) => includesSlot(poll.slots, d));
  const maybe = toDates(answers.maybe).filter((d) => includesSlot(poll.slots, d) && !includesSlot(yes, d));
  return prisma.datePollVote.upsert({
    where: { pollId_userId: { pollId, userId } },
    create: { pollId, userId, yes, maybe },
    update: { yes, maybe },
  });
}

/** Clôt le sondage et crée l'élément du Planning au créneau choisi, avec les votants disponibles pour invités. */
export async function closePoll(client: Client, guildId: string, pollId: string, userId: string, slotInput: unknown, canManage: boolean) {
  const poll = await prisma.datePoll.findFirst({ where: { id: pollId, guildId }, include: { votes: true } });
  if (!poll) throw new UserFacingError('Sondage introuvable.');
  if (poll.creatorId !== userId && !canManage) throw new UserFacingError('Seul le créateur peut clore ce sondage.');
  const [slot] = toDates([slotInput]);
  if (!slot || !includesSlot(poll.slots, slot)) throw new UserFacingError('Créneau invalide.');

  // Prise atomique : deux clics ne créent pas deux réunions.
  const claimed = await prisma.datePoll.updateMany({ where: { id: pollId, status: 'OPEN' }, data: { status: 'CLOSED', chosenSlot: slot } });
  if (!claimed.count) throw new UserFacingError('Ce sondage est déjà clos.');

  try {
    const end = new Date(slot.getTime() + poll.durationMin * 60_000);
    if (poll.kind === 'MEETING') {
      await createMeeting(client, guildId, poll.creatorId, poll.title, poll.description ?? '', slot, end);
    } else {
      const available = poll.votes.filter((v) => includesSlot(v.yes, slot) || includesSlot(v.maybe, slot)).map((v) => v.userId);
      await createCall(client, guildId, poll.creatorId, poll.title, poll.description, slot, 'EXISTING', null, null, false, available.filter((id) => id !== poll.creatorId));
    }
  } catch (err) {
    // Rien n'a été créé : le sondage redevient ouvert pour réessayer.
    await prisma.datePoll.update({ where: { id: pollId }, data: { status: 'OPEN', chosenSlot: null } });
    throw err;
  }
  return { slot, label: await formatGuildDateTime(guildId, slot) };
}

export async function deletePoll(guildId: string, pollId: string, userId: string, canManage: boolean) {
  const { count } = await prisma.datePoll.deleteMany({ where: { id: pollId, guildId, ...(canManage ? {} : { creatorId: userId }) } });
  if (!count) throw new UserFacingError('Sondage introuvable.');
}
