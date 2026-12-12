import { describe, expect, test } from 'bun:test';
import { getModuleDefinition } from '@kotbo/contracts';
import {
  LOTTERY_DEFAULT_DURATION_MINUTES,
  LOTTERY_DURATION_MINUTES,
  LOTTERY_MAX_TICKETS_PER_MEMBER,
  LOTTERY_MAX_TICKETS_TOTAL,
  LOTTERY_OFFERS_MAX,
  LOTTERY_OFFER_COINS,
  LOTTERY_OFFER_LABEL_MAX,
  LOTTERY_OFFER_TICKETS,
  LOTTERY_PRIZES_MAX,
  LOTTERY_PRIZE_LABEL_MAX,
  LOTTERY_REQUIRED_ROLES_MAX,
  LOTTERY_TITLE_MAX,
  drawLotteryReplacement,
  drawLotteryWinners,
  lotteryCopy,
  lotteryMemberLimitReached,
  lotteryMessageUrl,
  lotteryRerollExcluded,
  lotteryPublishBlocker,
  lotteryPurchaseBlocker,
  lotteryRoleAllowed,
  lotteryWinChance,
  readStoredLotteryAppearance,
  readStoredLotteryOffers,
  readStoredLotteryPrizes,
  sameLotteryOfferTerms,
  validateLotteryAppearance,
  validateLotteryDetails,
  validateLotteryEndsAt,
  validateLotteryOffers,
  validateLotteryPrizes,
  validateLotteryText,
} from '@kotbo/shared';

const MINUTE_MS = 60 * 1000;
const now = new Date('2026-12-08T12:00:00.000Z');
const inMinutes = (minutes: number) => new Date(now.getTime() + minutes * MINUTE_MS).toISOString();

/** Générateur déterministe : chaque appel consomme la valeur suivante, puis boucle. */
function sequence(values: number[]): () => number {
  let index = 0;
  return () => values[index++ % values.length];
}

describe('validateLotteryOffers', () => {
  test('accepte des offres en pièces et en objets', () => {
    const result = validateLotteryOffers([
      { kind: 'COINS', coins: 100, tickets: 1 },
      { kind: 'COINS', coins: 250, tickets: 3 },
      { kind: 'ITEM', itemId: 'sword', quantity: 1, tickets: 2 },
    ]);
    expect(result).toEqual({
      offers: [
        { kind: 'COINS', coins: 100, tickets: 1 },
        { kind: 'COINS', coins: 250, tickets: 3 },
        { kind: 'ITEM', itemId: 'sword', quantity: 1, tickets: 2 },
      ],
    });
  });

  test('ne garde que les champs de chaque sorte', () => {
    const result = validateLotteryOffers([{ kind: 'COINS', coins: 100, tickets: 1, itemId: 'x', quantity: 4 }]);
    expect(result).toEqual({ offers: [{ kind: 'COINS', coins: 100, tickets: 1 }] });
  });

  test('refuse ce qui n est pas une liste, et au-dela du plafond', () => {
    expect(validateLotteryOffers(null)).toEqual({ error: 'OFFERS_NOT_ARRAY' });
    const many = Array.from({ length: LOTTERY_OFFERS_MAX + 1 }, (_, i) => ({ kind: 'COINS', coins: i + 1, tickets: 1 }));
    expect(validateLotteryOffers(many)).toEqual({ error: 'TOO_MANY_OFFERS' });
  });

  test('refuse une sorte inconnue', () => {
    expect(validateLotteryOffers([{ kind: 'XP', tickets: 1 }])).toEqual({ error: 'BAD_OFFER_KIND' });
  });

  test('refuse un nombre de tickets hors bornes ou non entier', () => {
    expect(validateLotteryOffers([{ kind: 'COINS', coins: 10, tickets: 0 }])).toEqual({ error: 'BAD_OFFER_TICKETS' });
    expect(validateLotteryOffers([{ kind: 'COINS', coins: 10, tickets: LOTTERY_OFFER_TICKETS.max + 1 }])).toEqual({ error: 'BAD_OFFER_TICKETS' });
    expect(validateLotteryOffers([{ kind: 'COINS', coins: 10, tickets: 1.5 }])).toEqual({ error: 'BAD_OFFER_TICKETS' });
  });

  test('refuse un prix en pieces hors bornes', () => {
    expect(validateLotteryOffers([{ kind: 'COINS', coins: 0, tickets: 1 }])).toEqual({ error: 'BAD_OFFER_COINS' });
    expect(validateLotteryOffers([{ kind: 'COINS', coins: LOTTERY_OFFER_COINS.max + 1, tickets: 1 }])).toEqual({ error: 'BAD_OFFER_COINS' });
  });

  test('refuse une offre d objet sans objet ou sans quantite', () => {
    expect(validateLotteryOffers([{ kind: 'ITEM', itemId: '', quantity: 1, tickets: 1 }])).toEqual({ error: 'BAD_OFFER_ITEM' });
    expect(validateLotteryOffers([{ kind: 'ITEM', itemId: 'sword', quantity: 0, tickets: 1 }])).toEqual({ error: 'BAD_OFFER_QUANTITY' });
  });

  test('refuse deux offres identiques : deux boutons qui font la meme chose', () => {
    expect(validateLotteryOffers([
      { kind: 'COINS', coins: 100, tickets: 1 },
      { kind: 'COINS', coins: 100, tickets: 1 },
    ])).toEqual({ error: 'DUPLICATE_OFFER' });
  });

  test('accepte une offre gratuite et un billet libre, texte nettoye', () => {
    expect(validateLotteryOffers([
      { kind: 'FREE', tickets: 1 },
      { kind: 'CUSTOM', label: '  5 diamants Minecraft ', tickets: 2 },
    ])).toEqual({
      offers: [
        { kind: 'FREE', tickets: 1 },
        { kind: 'CUSTOM', label: '5 diamants Minecraft', tickets: 2 },
      ],
    });
  });

  test('refuse un billet libre sans texte ou trop long', () => {
    expect(validateLotteryOffers([{ kind: 'CUSTOM', label: '  ', tickets: 1 }])).toEqual({ error: 'BAD_OFFER_LABEL' });
    expect(validateLotteryOffers([{ kind: 'CUSTOM', label: 'x'.repeat(LOTTERY_OFFER_LABEL_MAX + 1), tickets: 1 }])).toEqual({ error: 'BAD_OFFER_LABEL' });
  });

  test('une seule offre gratuite : chacune se prend une fois par membre', () => {
    expect(validateLotteryOffers([{ kind: 'FREE', tickets: 1 }, { kind: 'FREE', tickets: 2 }])).toEqual({ error: 'TOO_MANY_FREE_OFFERS' });
  });

  test('garde l apparence du bouton d une offre, et l omet quand elle est vide', () => {
    expect(validateLotteryOffers([
      { kind: 'COINS', coins: 100, tickets: 1, button: { label: ' Je tente ', emoji: '<:ticket:123456789012345678>', style: 'danger' } },
      { kind: 'FREE', tickets: 1, button: { label: '', style: '' } },
    ])).toEqual({
      offers: [
        { kind: 'COINS', coins: 100, tickets: 1, button: { label: 'Je tente', emoji: '<:ticket:123456789012345678>', style: 'danger' } },
        { kind: 'FREE', tickets: 1 },
      ],
    });
  });

  test('refuse une apparence de bouton invalide', () => {
    expect(validateLotteryOffers([{ kind: 'COINS', coins: 100, tickets: 1, button: { style: 'arc-en-ciel' } }])).toEqual({ error: 'BAD_OFFER_BUTTON' });
  });

  test('deux offres aux memes conditions restent en double, meme habillees autrement', () => {
    expect(validateLotteryOffers([
      { kind: 'COINS', coins: 100, tickets: 1, button: { style: 'success' } },
      { kind: 'COINS', coins: 100, tickets: 1, button: { style: 'danger' } },
    ])).toEqual({ error: 'DUPLICATE_OFFER' });
  });

  test('relit le JSON stocke, et ne rend rien de ce qui ne passe plus', () => {
    expect(readStoredLotteryOffers([{ kind: 'COINS', coins: 100, tickets: 1 }])).toEqual([{ kind: 'COINS', coins: 100, tickets: 1 }]);
    expect(readStoredLotteryOffers([{ kind: 'COINS', coins: -3, tickets: 1 }])).toEqual([]);
    expect(readStoredLotteryOffers(null)).toEqual([]);
  });
});

describe('sameLotteryOfferTerms', () => {
  const offers = [{ kind: 'COINS' as const, coins: 100, tickets: 1 }, { kind: 'FREE' as const, tickets: 1 }];

  test('l apparence des boutons ne change pas les conditions', () => {
    expect(sameLotteryOfferTerms(offers, [
      { ...offers[0], button: { label: 'Je tente', style: 'success' } },
      { ...offers[1], button: { emoji: '<:ticket:123456789012345678>' } },
    ])).toBe(true);
  });

  test('un prix, un nombre de tickets, l ordre ou le nombre d offres qui changent, si', () => {
    expect(sameLotteryOfferTerms(offers, [{ ...offers[0]!, coins: 1 } as never, offers[1]])).toBe(false);
    expect(sameLotteryOfferTerms(offers, [{ ...offers[0], tickets: 2 }, offers[1]])).toBe(false);
    expect(sameLotteryOfferTerms(offers, [offers[1], offers[0]])).toBe(false);
    expect(sameLotteryOfferTerms(offers, [offers[0]])).toBe(false);
  });
});

describe('validateLotteryAppearance', () => {
  test('absente : l annonce garde son apparence par defaut', () => {
    expect(validateLotteryAppearance(undefined)).toEqual({ appearance: {} });
    expect(validateLotteryAppearance(null)).toEqual({ appearance: {} });
    expect(validateLotteryAppearance({ embedColor: '', imageUrl: ' ', mineButton: {} })).toEqual({ appearance: {} });
  });

  test('garde la couleur, l image et le bouton Mes tickets', () => {
    expect(validateLotteryAppearance({
      embedColor: '#f1c40f',
      imageUrl: 'https://exemple.fr/lot.png',
      mineButton: { label: 'Mes billets', style: 'primary' },
    })).toEqual({
      appearance: { embedColor: '#F1C40F', imageUrl: 'https://exemple.fr/lot.png', mineButton: { label: 'Mes billets', style: 'primary' } },
    });
  });

  test('refuse chaque reglage invalide avec son code', () => {
    expect(validateLotteryAppearance('bleu')).toEqual({ error: 'BAD_APPEARANCE' });
    expect(validateLotteryAppearance({ embedColor: 'bleu' })).toEqual({ error: 'BAD_EMBED_COLOR' });
    expect(validateLotteryAppearance({ imageUrl: 'http://exemple.fr/lot.png' })).toEqual({ error: 'BAD_IMAGE_URL' });
    expect(validateLotteryAppearance({ mineButton: { style: 'link' } })).toEqual({ error: 'BAD_MINE_BUTTON' });
  });

  test('relit le JSON stocke, et retombe sur l apparence par defaut si elle ne passe plus', () => {
    expect(readStoredLotteryAppearance({ embedColor: '#F1C40F' })).toEqual({ embedColor: '#F1C40F' });
    expect(readStoredLotteryAppearance({ embedColor: 'bleu' })).toEqual({});
    expect(readStoredLotteryAppearance(null)).toEqual({});
  });
});

describe('validateLotteryPrizes', () => {
  test('accepte les quatre sortes de lots, dans l ordre des rangs', () => {
    const prizes = [
      { kind: 'ROLE', roleId: '123' },
      { kind: 'COINS', coins: 5000 },
      { kind: 'ITEM', itemId: 'sword', quantity: 2 },
      { kind: 'CUSTOM', label: 'Un dessin personnalise' },
    ];
    expect(validateLotteryPrizes(prizes as never)).toEqual({ prizes } as never);
  });

  test('retire les espaces autour du libelle d un lot libre', () => {
    expect(validateLotteryPrizes([{ kind: 'CUSTOM', label: '  Choisir le theme du mois  ' }]))
      .toEqual({ prizes: [{ kind: 'CUSTOM', label: 'Choisir le theme du mois' }] });
  });

  test('refuse ce qui n est pas une liste, et au-dela du plafond', () => {
    expect(validateLotteryPrizes('x')).toEqual({ error: 'PRIZES_NOT_ARRAY' });
    const many = Array.from({ length: LOTTERY_PRIZES_MAX + 1 }, () => ({ kind: 'COINS', coins: 10 }));
    expect(validateLotteryPrizes(many)).toEqual({ error: 'TOO_MANY_PRIZES' });
  });

  test('refuse un lot mal forme', () => {
    expect(validateLotteryPrizes([{ kind: 'NITRO' }])).toEqual({ error: 'BAD_PRIZE_KIND' });
    expect(validateLotteryPrizes([{ kind: 'COINS', coins: 0 }])).toEqual({ error: 'BAD_PRIZE_COINS' });
    expect(validateLotteryPrizes([{ kind: 'ITEM', itemId: '', quantity: 1 }])).toEqual({ error: 'BAD_PRIZE_ITEM' });
    expect(validateLotteryPrizes([{ kind: 'ITEM', itemId: 'sword', quantity: 0 }])).toEqual({ error: 'BAD_PRIZE_QUANTITY' });
    expect(validateLotteryPrizes([{ kind: 'ROLE', roleId: '' }])).toEqual({ error: 'BAD_PRIZE_ROLE' });
    expect(validateLotteryPrizes([{ kind: 'CUSTOM', label: '   ' }])).toEqual({ error: 'BAD_PRIZE_LABEL' });
    expect(validateLotteryPrizes([{ kind: 'CUSTOM', label: 'x'.repeat(LOTTERY_PRIZE_LABEL_MAX + 1) }])).toEqual({ error: 'BAD_PRIZE_LABEL' });
  });

  test('relit le JSON stocke, et ne rend rien de ce qui ne passe plus', () => {
    expect(readStoredLotteryPrizes([{ kind: 'COINS', coins: 10 }])).toEqual([{ kind: 'COINS', coins: 10 }]);
    expect(readStoredLotteryPrizes([{ kind: 'ROLE' }])).toEqual([]);
  });
});

describe('validateLotteryDetails', () => {
  const valid = { title: 'Loterie de Noel', description: 'Bonne chance', endsAt: inMinutes(60 * 24), maxTicketsPerMember: 10 };

  test('accepte des details complets et nettoie le texte', () => {
    expect(validateLotteryDetails({ ...valid, title: '  Loterie de Noel ' }, now)).toEqual({
      details: { title: 'Loterie de Noel', description: 'Bonne chance', endsAt: new Date(valid.endsAt), maxTicketsPerMember: 10, maxTickets: null, requiredRoleIds: [] },
    });
  });

  test('un plafond de loterie vide veut dire sans limite, sinon il reste dans ses bornes', () => {
    const capped = validateLotteryDetails({ ...valid, maxTickets: 500 }, now);
    expect('details' in capped && capped.details.maxTickets).toBe(500);
    const empty = validateLotteryDetails({ ...valid, maxTickets: '' }, now);
    expect('details' in empty && empty.details.maxTickets).toBeNull();
    expect(validateLotteryDetails({ ...valid, maxTickets: 0 }, now)).toEqual({ error: 'BAD_MAX_TOTAL' });
    expect(validateLotteryDetails({ ...valid, maxTickets: LOTTERY_MAX_TICKETS_TOTAL.max + 1 }, now)).toEqual({ error: 'BAD_MAX_TOTAL' });
  });

  test('garde les roles requis sans doublon, et refuse une liste invalide ou trop longue', () => {
    const check = validateLotteryDetails({ ...valid, requiredRoleIds: ['r1', 'r2', 'r1'] }, now);
    expect('details' in check && check.details.requiredRoleIds).toEqual(['r1', 'r2']);
    expect(validateLotteryDetails({ ...valid, requiredRoleIds: [''] }, now)).toEqual({ error: 'BAD_REQUIRED_ROLES' });
    expect(validateLotteryDetails({ ...valid, requiredRoleIds: 'r1' }, now)).toEqual({ error: 'BAD_REQUIRED_ROLES' });
    const tooMany = Array.from({ length: LOTTERY_REQUIRED_ROLES_MAX + 1 }, (_, i) => `r${i}`);
    expect(validateLotteryDetails({ ...valid, requiredRoleIds: tooMany }, now)).toEqual({ error: 'BAD_REQUIRED_ROLES' });
  });

  test('refuse un titre vide ou trop long', () => {
    expect(validateLotteryDetails({ ...valid, title: ' ' }, now)).toEqual({ error: 'BAD_TITLE' });
    expect(validateLotteryDetails({ ...valid, title: 'x'.repeat(LOTTERY_TITLE_MAX + 1) }, now)).toEqual({ error: 'BAD_TITLE' });
  });

  test('refuse une date illisible, trop proche ou trop lointaine', () => {
    expect(validateLotteryDetails({ ...valid, endsAt: 'demain' }, now)).toEqual({ error: 'BAD_END_DATE' });
    expect(validateLotteryDetails({ ...valid, endsAt: inMinutes(LOTTERY_DURATION_MINUTES.min - 1) }, now)).toEqual({ error: 'END_TOO_SOON' });
    expect(validateLotteryDetails({ ...valid, endsAt: inMinutes(LOTTERY_DURATION_MINUTES.max + 1) }, now)).toEqual({ error: 'END_TOO_FAR' });
  });

  test('une limite par membre a 0 veut dire sans limite', () => {
    const check = validateLotteryDetails({ ...valid, maxTicketsPerMember: 0 }, now);
    expect('details' in check && check.details.maxTicketsPerMember).toBe(0);
  });

  test('refuse un plafond de tickets hors bornes', () => {
    expect(validateLotteryDetails({ ...valid, maxTicketsPerMember: -1 }, now)).toEqual({ error: 'BAD_MAX_TICKETS' });
    expect(validateLotteryDetails({ ...valid, maxTicketsPerMember: LOTTERY_MAX_TICKETS_PER_MEMBER.max + 1 }, now)).toEqual({ error: 'BAD_MAX_TICKETS' });
  });
});

describe('validateLotteryText et validateLotteryEndsAt', () => {
  test('le texte se valide sans l echeance : une loterie au tirage imminent change de titre', () => {
    expect(validateLotteryText({ title: ' Nouveau titre ', description: undefined }))
      .toEqual({ text: { title: 'Nouveau titre', description: '' } });
  });

  test('l echeance se valide seule', () => {
    expect(validateLotteryEndsAt(inMinutes(60), now)).toEqual({ endsAt: new Date(inMinutes(60)) });
    expect(validateLotteryEndsAt(inMinutes(1), now)).toEqual({ error: 'END_TOO_SOON' });
  });
});

describe('lotteryPublishBlocker', () => {
  const ready = {
    channelId: 'chan',
    offers: [{ kind: 'COINS' as const, coins: 100, tickets: 1 }],
    prizes: [{ kind: 'COINS' as const, coins: 1000 }],
    endsAt: new Date(inMinutes(60)),
  };

  test('rien ne bloque une loterie complete', () => {
    expect(lotteryPublishBlocker(ready, now)).toBeNull();
  });

  test('dit ce qui manque, dans l ordre du formulaire', () => {
    expect(lotteryPublishBlocker({ ...ready, channelId: null }, now)).toBe('NO_CHANNEL');
    expect(lotteryPublishBlocker({ ...ready, offers: [] }, now)).toBe('NO_OFFER');
    expect(lotteryPublishBlocker({ ...ready, prizes: [] }, now)).toBe('NO_PRIZE');
    expect(lotteryPublishBlocker({ ...ready, endsAt: new Date(inMinutes(LOTTERY_DURATION_MINUTES.min - 1)) }, now)).toBe('END_TOO_SOON');
  });
});

describe('lotteryPurchaseBlocker', () => {
  const open = { status: 'OPEN', endsAt: new Date(inMinutes(30)), held: 2, tickets: 3, maxTicketsPerMember: 10, now };

  test('un achat sous le plafond passe', () => {
    expect(lotteryPurchaseBlocker(open)).toBeNull();
  });

  test('le plafond est atteint pile, pas depasse', () => {
    expect(lotteryPurchaseBlocker({ ...open, held: 7 })).toBeNull();
    expect(lotteryPurchaseBlocker({ ...open, held: 8 })).toBe('LIMIT_REACHED');
  });

  test('sans limite par membre, un membre achete autant qu il veut', () => {
    expect(lotteryPurchaseBlocker({ ...open, held: 5000, tickets: 100, maxTicketsPerMember: 0 })).toBeNull();
  });

  test('lotteryMemberLimitReached : 0 ne bloque jamais, sinon le plafond se remplit pile', () => {
    expect(lotteryMemberLimitReached(9999, 100, 0)).toBe(false);
    expect(lotteryMemberLimitReached(7, 3, 10)).toBe(false);
    expect(lotteryMemberLimitReached(8, 3, 10)).toBe(true);
  });

  test('une loterie non ouverte ou echue ne vend plus', () => {
    expect(lotteryPurchaseBlocker({ ...open, status: 'DRAWN' })).toBe('CLOSED');
    expect(lotteryPurchaseBlocker({ ...open, endsAt: now })).toBe('CLOSED');
  });

  test('le plafond de la loterie se remplit pile, pas au-dela', () => {
    expect(lotteryPurchaseBlocker({ ...open, ticketCount: 97, maxTickets: 100 })).toBeNull();
    expect(lotteryPurchaseBlocker({ ...open, ticketCount: 98, maxTickets: 100 })).toBe('SOLD_OUT');
    expect(lotteryPurchaseBlocker({ ...open, ticketCount: 5000, maxTickets: null })).toBeNull();
  });
});

describe('drawLotteryWinners', () => {
  const entries = [
    { userId: 'a', tickets: 1 },
    { userId: 'b', tickets: 3 },
    { userId: 'c', tickets: 6 },
  ];

  test('un ticket vaut une chance : le tirage suit les poids', () => {
    // 10 tickets : [0, 1) -> a, [1, 4) -> b, [4, 10) -> c.
    expect(drawLotteryWinners(entries, 1, sequence([0.05]))).toEqual(['a']);
    expect(drawLotteryWinners(entries, 1, sequence([0.35]))).toEqual(['b']);
    expect(drawLotteryWinners(entries, 1, sequence([0.95]))).toEqual(['c']);
  });

  test('un membre ne gagne qu un lot : il sort du tirage une fois tire', () => {
    // Premier tirage : c. Il reste a et b (4 tickets) : 0.1 * 4 = 0.4 -> a.
    expect(drawLotteryWinners(entries, 2, sequence([0.95, 0.1]))).toEqual(['c', 'a']);
  });

  test('moins de participants que de lots : les lots restants ne sont pas attribues', () => {
    expect(drawLotteryWinners(entries, 5, sequence([0.5]))).toHaveLength(3);
  });

  test('sans ticket, personne ne gagne', () => {
    expect(drawLotteryWinners([], 3, Math.random)).toEqual([]);
    expect(drawLotteryWinners([{ userId: 'a', tickets: 0 }], 1, Math.random)).toEqual([]);
  });

  test('les membres ecartes (partis du serveur) ne sont pas tires', () => {
    // Sans c, il reste a et b (4 tickets) : 0.95 * 4 = 3.8 -> b.
    expect(drawLotteryWinners(entries, 1, sequence([0.95]), new Set(['c']))).toEqual(['b']);
    expect(drawLotteryWinners(entries, 3, sequence([0.5]), new Set(['a', 'b', 'c']))).toEqual([]);
  });
});

describe('drawLotteryReplacement', () => {
  const entries = [
    { userId: 'a', tickets: 1 },
    { userId: 'b', tickets: 3 },
    { userId: 'c', tickets: 6 },
  ];

  test('tire un seul remplacant parmi ceux qui ne sont pas ecartes', () => {
    // a et c ecartes : seul b reste, quel que soit le tirage.
    expect(drawLotteryReplacement(entries, new Set(['a', 'c']), sequence([0.99]))).toBe('b');
  });

  test('suit les poids des tickets restants', () => {
    // b ecarte : a [0, 1), c [1, 7). 0.1 * 7 = 0.7 -> a ; 0.5 * 7 = 3.5 -> c.
    expect(drawLotteryReplacement(entries, new Set(['b']), sequence([0.1]))).toBe('a');
    expect(drawLotteryReplacement(entries, new Set(['b']), sequence([0.5]))).toBe('c');
  });

  test('personne a tirer : null', () => {
    expect(drawLotteryReplacement(entries, new Set(['a', 'b', 'c']), Math.random)).toBeNull();
    expect(drawLotteryReplacement([], new Set(), Math.random)).toBeNull();
  });
});

describe('lotteryRerollExcluded', () => {
  test('ecarte les gagnants de tous les rangs et ceux deja remplaces', () => {
    const excluded = lotteryRerollExcluded([
      { userId: 'a', replacedUserIds: [] },
      { userId: 'b', replacedUserIds: ['c', 'd'] },
    ]);
    expect([...excluded].sort()).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('lotteryWinChance', () => {
  test('part des tickets du membre, en pourcentage arrondi au dixieme', () => {
    expect(lotteryWinChance(3, 40)).toBe(7.5);
    expect(lotteryWinChance(1, 3)).toBe(33.3);
  });

  test('aucun ticket vendu : aucune chance', () => {
    expect(lotteryWinChance(0, 0)).toBe(0);
  });
});

describe('lotteryRoleAllowed', () => {
  test('sans role requis, tout le monde participe', () => {
    expect(lotteryRoleAllowed([], [])).toBe(true);
  });

  test('il suffit de porter l un des roles requis', () => {
    expect(lotteryRoleAllowed(['a', 'b'], ['b', 'c'])).toBe(true);
    expect(lotteryRoleAllowed(['a'], ['b', 'c'])).toBe(false);
  });
});

describe('module Loterie', () => {
  test('ne depend pas de l economie : tickets gratuits et billets libres s en passent', () => {
    expect(getModuleDefinition('lottery')?.requires ?? []).toEqual([]);
  });

  test('ses boutons sont rattaches au module', () => {
    expect(getModuleDefinition('lottery')?.interactionPrefixes).toEqual(['lottery:']);
  });
});

describe('lotteryMessageUrl', () => {
  test('lien vers l annonce publiee', () => {
    expect(lotteryMessageUrl('1', { channelId: '2', messageId: '3' })).toBe('https://discord.com/channels/1/2/3');
  });

  test('pas de lien sans annonce', () => {
    expect(lotteryMessageUrl('1', { channelId: '2', messageId: null })).toBeNull();
    expect(lotteryMessageUrl('1', { channelId: null, messageId: '3' })).toBeNull();
  });
});

describe('lotteryCopy', () => {
  const settings = {
    description: 'Règles',
    channelId: '123456789012345678',
    requestChannelId: '223456789012345678',
    wheelAnimation: false,
    maxTicketsPerMember: 5,
    maxTickets: 200,
    requiredRoleIds: ['323456789012345678'],
    offers: [{ kind: 'COINS' as const, coins: 100, tickets: 1, button: { label: 'Jouer' } }],
    prizes: [{ kind: 'CUSTOM' as const, label: 'Un jeu' }],
    appearance: { embedColor: '#FF0000' },
  };
  const DAY_MINUTES = 24 * 60;
  const source = {
    ...settings,
    title: 'Noël',
    createdAt: inMinutes(-10 * DAY_MINUTES),
    openedAt: inMinutes(-4 * DAY_MINUTES),
    endsAt: inMinutes(-1 * DAY_MINUTES),
  };

  test('les reglages suivent, pas l etat de l ancienne loterie', () => {
    const drawn = { ...source, id: 'l1', status: 'DRAWN', ticketCount: 42, winners: [{ rank: 1 }] };
    expect(lotteryCopy(drawn, 'Noël (copie)', now)).toEqual({ ...settings, title: 'Noël (copie)', endsAt: inMinutes(3 * DAY_MINUTES) });
  });

  test('un brouillon jamais ouvert compte sa duree depuis sa creation', () => {
    expect(lotteryCopy({ ...source, openedAt: null }, 'x', now).endsAt).toBe(inMinutes(9 * DAY_MINUTES));
  });

  test('une duree que l API refuserait laisse place a la duree par defaut', () => {
    const byDefault = inMinutes(LOTTERY_DEFAULT_DURATION_MINUTES);
    expect(lotteryCopy({ ...source, endsAt: source.openedAt }, 'x', now).endsAt).toBe(byDefault);
    expect(lotteryCopy({ ...source, openedAt: inMinutes(-100 * DAY_MINUTES) }, 'x', now).endsAt).toBe(byDefault);
  });

  test('un titre trop long est raccourci', () => {
    expect(lotteryCopy(source, 'x'.repeat(LOTTERY_TITLE_MAX + 20), now).title).toHaveLength(LOTTERY_TITLE_MAX);
  });

  test('une loterie sans apparence garde celle par defaut', () => {
    expect(lotteryCopy({ ...source, appearance: undefined }, 'x', now).appearance).toEqual({});
  });
});
