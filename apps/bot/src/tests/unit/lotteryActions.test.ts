import { describe, expect, test } from 'bun:test';
import * as m from '../../lib/paraglide/messages.js';
import { lotteryActionRows, lotteryOfferRows, type OfferButton } from '../../services/features/lotteryActions.js';
import { actionsOf, nodesOf } from '../helpers/actionNodes.js';

const locale = 'fr' as const;
const offers = (count: number): OfferButton[] => Array.from({ length: count }, (_, index) => ({ label: `Offre ${index}`, free: false }));
const rows = (count: number, look?: { label: string }) => ({ components: lotteryActionRows('l1', offers(count), look, locale) });

describe('actions d’une loterie', () => {
  test('une seule offre : elle et « Mes tickets » restent en boutons', () => {
    expect(actionsOf(rows(1))).toMatchObject({ buttons: ['buy', 'mine'], menu: [] });
  });

  test('deux offres : « Mes tickets » passe dans le menu, avec le texte choisi par le staff', () => {
    expect(actionsOf(rows(2))).toMatchObject({
      buttons: ['buy', 'buy'],
      menu: [{ label: m.action_menu_member({}, { locale }), actions: ['mine'] }],
    });
    expect(nodesOf(rows(2, { label: 'Ma cagnotte' })).some((node) => node.label === 'Ma cagnotte')).toBe(true);
  });

  test('au-delà, un seul bouton ouvre le choix de l’offre', () => {
    expect(actionsOf(rows(5))).toMatchObject({ buttons: ['pick', 'mine'], menu: [] });
  });

  test('le choix privé porte chaque offre à son rang', () => {
    const ids = nodesOf({ components: lotteryOfferRows('l1', offers(5)) }).flatMap((node) => node.custom_id ?? []);
    expect(ids).toEqual([0, 1, 2, 3, 4].map((index) => `lottery:buy:l1:${index}`));
  });

  test('un texte de bouton trop long est coupé à la limite de Discord', () => {
    const [button] = nodesOf({ components: lotteryOfferRows('l1', [{ label: 'x'.repeat(200), free: true }]) }).filter((node) => node.custom_id);
    expect(button?.label).toHaveLength(80);
  });
});
