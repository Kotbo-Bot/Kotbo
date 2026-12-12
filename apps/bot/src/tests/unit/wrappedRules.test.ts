import { describe, expect, test } from 'bun:test';
import {
  computeStreak, isSmallServer, median, nightPercent, percentOf, pickArchetype, selectSlides, topPercent,
  type ArchetypeInput,
} from '../../services/wrapped/wrappedRules';

const hours = (night: number, rest: number) => {
  const h = new Array<number>(24).fill(0);
  h[0] = night;
  h[14] = rest;
  return h;
};

/** Un membre actif qui ne déclenche aucune règle : sert de base aux cas limites. */
const base = (over: Partial<ArchetypeInput> = {}): ArchetypeInput => ({
  messages: 1000, voiceHours: 0, hourly: hours(0, 1000), voiceTopPercent: null, longestStreakDays: 5, activeDays: 50,
  distinctPartners: 5, topPartnerShare: 0.5, reactionsGiven: 100, channelsActive: 3, channelsTotal: 20, topChannelShare: 0.4,
  rpg: { enabled: false, battles: 0, topPercent: null }, giveaways: { entered: 0, ofYear: 10 }, ...over,
});

describe('seuil du Wrapped serveur', () => {
  test('30 membres actifs et 5 000 messages : pile au seuil, le serveur passe', () => {
    expect(isSmallServer(30, 5000)).toBe(false);
    expect(isSmallServer(29, 5000)).toBe(true);
    expect(isSmallServer(30, 4999)).toBe(true);
    expect(isSmallServer(12, 640)).toBe(true);
  });
});

describe('archétypes', () => {
  test("sous le minimum d'activité, toujours « L'habitué »", () => {
    expect(pickArchetype(base({ messages: 299, voiceHours: 19, hourly: hours(299, 0) })).id).toBe('habitue');
    // 300 messages suffisent, 20 h de vocal aussi.
    expect(pickArchetype(base({ messages: 300, hourly: hours(300, 0) })).id).toBe('night_owl');
    expect(pickArchetype(base({ messages: 0, voiceHours: 20, hourly: [], longestStreakDays: 70 })).id).toBe('marathoner');
  });

  test('noctambule : strictement plus de 40 % entre 23 h et 4 h', () => {
    expect(pickArchetype(base({ hourly: hours(400, 600) })).id).toBe('habitue');
    expect(pickArchetype(base({ hourly: hours(401, 599) })).id).toBe('night_owl');
    expect(nightPercent(hours(401, 599))).toBe(40);
  });

  test('lève-tôt : strictement plus de 35 % entre 6 h et 10 h', () => {
    const morning = (count: number, rest: number) => { const h = new Array<number>(24).fill(0); h[7] = count; h[14] = rest; return h; };
    expect(pickArchetype(base({ hourly: morning(351, 649) })).id).toBe('early_bird');
    expect(pickArchetype(base({ hourly: morning(350, 650) })).id).toBe('habitue');
  });

  test('le premier qui passe gagne, dans l’ordre fixé', () => {
    const everything = base({
      hourly: hours(900, 100), longestStreakDays: 90, activeDays: 320, distinctPartners: 50, topPartnerShare: 0.1,
      reactionsGiven: 5000, voiceTopPercent: 5, voiceHours: 300,
    });
    expect(pickArchetype(everything).id).toBe('night_owl');
    expect(pickArchetype({ ...everything, hourly: hours(0, 1000) }).id).toBe('voice_pillar');
    expect(pickArchetype({ ...everything, hourly: hours(0, 1000), voiceHours: 149 }).id).toBe('marathoner');
    expect(pickArchetype({ ...everything, hourly: hours(0, 1000), voiceHours: 0, longestStreakDays: 59, activeDays: 299 }).id).toBe('connector');
  });

  test('connecteur : 40 membres échangés, aucun au-dessus de 15 %', () => {
    expect(pickArchetype(base({ distinctPartners: 40, topPartnerShare: 0.15 })).id).toBe('connector');
    expect(pickArchetype(base({ distinctPartners: 40, topPartnerShare: 0.16 })).id).not.toBe('connector');
    expect(pickArchetype(base({ distinctPartners: 39, topPartnerShare: 0.1 })).id).not.toBe('connector');
  });

  test('ambianceur : au moins 1,5 réaction posée par message, sans division par zéro', () => {
    expect(pickArchetype(base({ reactionsGiven: 1500 })).id).toBe('vibe_maker');
    expect(pickArchetype(base({ reactionsGiven: 1499 })).id).not.toBe('vibe_maker');
    expect(pickArchetype(base({ messages: 0, voiceHours: 30, reactionsGiven: 40, hourly: [] })).id).not.toBe('vibe_maker');
  });

  test('explorateur et habitué du comptoir se départagent sur la part du salon principal', () => {
    expect(pickArchetype(base({ channelsActive: 12, channelsTotal: 20, topChannelShare: 0.3 })).id).toBe('explorer');
    expect(pickArchetype(base({ channelsActive: 12, channelsTotal: 20, topChannelShare: 0.31 })).id).not.toBe('explorer');
    expect(pickArchetype(base({ topChannelShare: 0.61 })).id).toBe('regular');
    expect(pickArchetype(base({ topChannelShare: 0.6 })).id).toBe('habitue');
  });

  test('aventurier : RPG actif seulement, 500 combats ou top 10 %', () => {
    expect(pickArchetype(base({ rpg: { enabled: true, battles: 500, topPercent: null } })).id).toBe('adventurer');
    expect(pickArchetype(base({ rpg: { enabled: true, battles: 3, topPercent: 10 } })).id).toBe('adventurer');
    expect(pickArchetype(base({ rpg: { enabled: false, battles: 900, topPercent: 1 } })).id).toBe('habitue');
  });

  test('chasseur de giveaways : 20 tentés et 60 % de ceux de l’année', () => {
    expect(pickArchetype(base({ giveaways: { entered: 20, ofYear: 33 } })).id).toBe('giveaway_hunter');
    expect(pickArchetype(base({ giveaways: { entered: 20, ofYear: 34 } })).id).toBe('habitue');
    expect(pickArchetype(base({ giveaways: { entered: 19, ofYear: 19 } })).id).toBe('habitue');
  });

  test('sans heures collectées, aucune règle horaire ne passe', () => {
    expect(pickArchetype(base({ hourly: [] })).id).toBe('habitue');
  });
});

describe('slides adaptatives', () => {
  const slides = (priorities: number[]) => priorities.map((priority, index) => ({ id: `s${index}`, priority }));

  test('sous le plafond, rien ne saute', () => {
    expect(selectSlides(slides([0, 3, 8]), 15).dropped).toEqual([]);
  });

  test('on retire le plus grand nombre d’abord, la dernière du récit en cas d’égalité, ordre conservé', () => {
    const { kept, dropped } = selectSlides(slides([0, 8, 3, 8, 2, 0]), 4);
    expect(dropped.map((s) => s.id)).toEqual(['s3', 's1']);
    expect(kept.map((s) => s.id)).toEqual(['s0', 's2', 's4', 's5']);
  });

  test('la priorité 0 reste toujours, même au-dessus du plafond', () => {
    const { kept } = selectSlides(slides([0, 0, 0, 5]), 2);
    expect(kept.map((s) => s.id)).toEqual(['s0', 's1', 's2']);
  });

  test('plafond de 15 par défaut', () => {
    expect(selectSlides(slides(Array.from({ length: 20 }, (_, i) => (i === 0 ? 0 : (i % 8) + 1)))).kept).toHaveLength(15);
  });
});

describe('statistiques', () => {
  test('série : plus longue suite de jours, calendrier annuel', () => {
    const keys = ['2026-03-03', '2026-03-04', '2026-03-05', '2026-03-09', '2026-03-10', '2025-12-31', '2027-01-01'];
    const streak = computeStreak(keys, 2026);
    expect(streak).toMatchObject({ longestDays: 3, from: '2026-03-03', to: '2026-03-05', activeDays: 5 });
    expect(streak.calendar).toHaveLength(365);
    expect(streak.calendar.filter((v) => v === 2)).toHaveLength(3);
    expect(streak.calendar.filter((v) => v === 1)).toHaveLength(2);
  });

  test('série vide', () => {
    expect(computeStreak([], 2026)).toMatchObject({ longestDays: 0, from: '', to: '', activeDays: 0 });
  });

  test('médiane, pourcentage et « top X % »', () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(percentOf(1, 3)).toBe(33);
    expect(percentOf(5, 0)).toBe(0);
    expect(topPercent(1, 1000)).toBe(1);
    expect(topPercent(36, 1214)).toBe(3);
  });
});
