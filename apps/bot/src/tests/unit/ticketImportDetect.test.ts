import { describe, expect, test } from 'bun:test';
import { detectTicket, looksLikeTicket, type ChannelFacts, type ScannedMessage } from '../../services/features/ticketImportDetect';

const OPENER = '111111111111111111';
const STAFF = '222222222222222222';
const BOT = '333333333333333333';
const ROLE = '444444444444444444';

let clock = 0;
const msg = (authorId: string, text: string, mentions: string[] = []): ScannedMessage => ({
  authorId, bot: authorId === BOT, at: new Date(2026, 0, 1, 0, clock++), text, mentions,
});

const facts = (over: Partial<ChannelFacts> = {}): ChannelFacts => ({
  name: 'ticket-0042',
  categoryName: 'Tickets',
  topic: null,
  archived: false,
  memberOverwrites: [],
  first: [],
  last: [],
  excludedIds: new Set([BOT, ROLE]),
  ...over,
});

const welcome = () => msg(BOT, `<@${OPENER}> Welcome\nSupport will be with you shortly. To close this ticket press the button.`, [OPENER]);

describe('detectTicket', () => {
  test('ticket ouvert : la consigne « to close this ticket » ne le ferme pas', () => {
    const found = detectTicket(facts({ first: [welcome(), msg(STAFF, 'bonjour')] }))!;
    expect(found).toMatchObject({ status: 'OPEN', openerId: OPENER, confident: true, firstResponderId: STAFF });
  });

  test('prise en charge, fermeture puis réouverture : le dernier événement fait foi', () => {
    const first = [welcome()];
    const claim = msg(BOT, `Ticket claimed by <@${STAFF}>`);
    expect(detectTicket(facts({ first, last: [claim] }))).toMatchObject({ status: 'CLAIMED', claimedById: STAFF });
    const close = msg(BOT, `**Ticket Closed** by <@${STAFF}>`);
    expect(detectTicket(facts({ first, last: [claim, close] }))).toMatchObject({ status: 'CLOSED', closedById: STAFF, closedAt: close.at });
    const reopen = msg(BOT, `Ticket réouvert par <@${STAFF}>`);
    expect(detectTicket(facts({ name: 'closed-0042', first, last: [close, reopen] }))!.status).toBe('OPEN');
  });

  test('sans message de fermeture, le nom ou la catégorie décident', () => {
    expect(detectTicket(facts({ name: 'fermé-0042', first: [welcome()] }))!.status).toBe('CLOSED');
    expect(detectTicket(facts({ categoryName: 'Tickets archivés', first: [welcome()] }))!.status).toBe('CLOSED');
  });

  test('auteur : sujet, puis permission ; les rôles et les bots ne comptent pas', () => {
    expect(detectTicket(facts({ topic: `Opened by ${OPENER} <@&${ROLE}>` }))!.openerSource).toBe('topic');
    const found = detectTicket(facts({ first: [msg(BOT, `<@&${ROLE}> ticket`)], memberOverwrites: [OPENER] }))!;
    expect(found).toMatchObject({ openerId: OPENER, openerSource: 'permission' });
  });

  test('sans auteur ou sans indice, rien', () => {
    expect(detectTicket(facts({ first: [msg(BOT, 'Click to open a ticket')] }))).toBeNull();
    expect(detectTicket(facts({ name: 'general', categoryName: 'Discussion', first: [msg(OPENER, 'salut')] }))).toBeNull();
  });

  test('préfiltre', () => {
    expect(looksLikeTicket('🎫・ticket-bob', null, null)).toBe(true);
    expect(looksLikeTicket('ticket-logs', 'Tickets', null)).toBe(false);
    expect(looksLikeTicket('general', 'Discussion', null)).toBe(false);
  });
});
