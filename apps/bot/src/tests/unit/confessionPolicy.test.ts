/**
 * Règles d'acceptation d'une confession : format, délai entre deux envois
 * (lu en base, il survit aux redémarrages) et mots interdits du serveur.
 */

import { describe, it, expect } from 'bun:test';
import {
  CONFESSION_MAX_LENGTH,
  checkConfession,
  containsMention,
  maskName,
  matchServerWords,
  normalizeConfessionCooldown,
  pickMask,
} from '../../services/features/confessionPolicy.js';

const NOW = Date.parse('2026-11-03T12:00:00Z');

function check(overrides: Partial<Parameters<typeof checkConfession>[0]> = {}) {
  return checkConfession({
    content: 'Je mange les croissants du staff.',
    bannedWords: [],
    lastSentAt: null,
    cooldownSeconds: 60,
    now: NOW,
    ...overrides,
  });
}

describe('checkConfession', () => {
  it('accepte une confession valide et la renvoie nettoyée', () => {
    expect(check({ content: '  Bonjour  ' })).toEqual({ ok: true, content: 'Bonjour' });
  });

  it('refuse un message vide', () => {
    expect(check({ content: '   ' })).toEqual({ ok: false, reason: 'empty' });
  });

  it('refuse un message trop long', () => {
    expect(check({ content: 'a'.repeat(CONFESSION_MAX_LENGTH + 1) })).toEqual({ ok: false, reason: 'too_long' });
  });

  it('refuse pendant le délai et indique le temps restant', () => {
    const lastSentAt = new Date(NOW - 20_000);
    expect(check({ lastSentAt })).toEqual({ ok: false, reason: 'cooldown', retryInSeconds: 40 });
  });

  it('accepte une fois le délai écoulé', () => {
    const lastSentAt = new Date(NOW - 60_000);
    expect(check({ lastSentAt }).ok).toBe(true);
  });

  it('sans délai configuré, accepte immédiatement', () => {
    expect(check({ lastSentAt: new Date(NOW - 1000), cooldownSeconds: 0 }).ok).toBe(true);
  });

  it('refuse un message contenant un mot interdit du serveur', () => {
    expect(check({ content: 'Quel gros caca ce serveur', bannedWords: ['caca'] })).toEqual({ ok: false, reason: 'blocked' });
  });

  it("n'est pas piégé par un mot interdit contenu dans un autre mot", () => {
    expect(check({ content: 'Un bon cacao chaud', bannedWords: ['caca'] }).ok).toBe(true);
  });
});

describe('mentions dans une confession', () => {
  it.each(['coucou @everyone', 'x@everyone', '@here venez', 'salut <@123456789012345678>', '<@!123456789012345678>', 'les <@&123456789012345678>', '@EVERYONE'])(
    'refuse %s', (content) => {
      expect(containsMention(content)).toBe(true);
      expect(check({ content })).toEqual({ ok: false, reason: 'mention' });
    },
  );

  it.each(['mon mail est a@exemple.fr', 'voir <#123456789012345678>', 'everyone le sait', 'emoji <:ok:123456789012345678>'])(
    'laisse passer %s', (content) => {
      expect(containsMention(content)).toBe(false);
    },
  );
});

describe('priorité des refus', () => {
  it('un mot interdit passe avant le délai et la mention', () => {
    expect(check({ content: 'caca @everyone', bannedWords: ['caca'], lastSentAt: new Date(NOW - 1000) }))
      .toEqual({ ok: false, reason: 'blocked' });
  });
});

describe('matchServerWords', () => {
  const automod = {
    customWordsEnabled: true,
    customWords: ['patate*'],
    customWordsAllowList: ['patates douces', 'patatester'],
    customWordsAction: 'BLOCK',
    customWordsTimeoutSec: 120,
  };

  it('avertit pour un mot de la liste du serveur', () => {
    expect(matchServerWords('quel caca', ['caca'], null)).toEqual({ type: 'WARN' });
  });

  it("avertit pour un mot personnalisé de l'AutoMod", () => {
    expect(matchServerWords('une patate chaude', [], automod)).toEqual({ type: 'WARN' });
  });

  it("reprend l'exclusion temporaire réglée dans l'AutoMod", () => {
    expect(matchServerWords('une patate', [], { ...automod, customWordsAction: 'TIMEOUT' }))
      .toEqual({ type: 'TIMEOUT', durationMs: 120_000 });
  });

  it("ignore les mots de l'AutoMod quand la règle est éteinte", () => {
    expect(matchServerWords('une patate', [], { ...automod, customWordsEnabled: false })).toBeNull();
  });

  it("respecte la liste d'exceptions", () => {
    expect(matchServerWords('un patatester', [], automod)).toBeNull();
  });

  it('ne sanctionne pas un texte propre', () => {
    expect(matchServerWords('Un bon cacao chaud', ['caca'], automod)).toBeNull();
  });
});

describe('masques', () => {
  it('ne redonne jamais un masque déjà porté', () => {
    const used: number[] = [];
    for (let i = 0; i < 200; i += 1) used.push(pickMask(used, () => 0));
    expect(new Set(used).size).toBe(200);
  });

  it('reste unique une fois tous les noms épuisés', () => {
    const used = Array.from({ length: 200 }, (_, index) => index);
    expect(pickMask(used, () => 0.5)).toBe(200);
    expect(maskName(200, 'fr')).not.toBe(maskName(0, 'fr'));
  });

  it('donne un nom dans chaque langue', () => {
    expect(maskName(0, 'fr')).toBe('Renard turquoise');
    expect(maskName(0, 'en')).toBe('Turquoise Fox');
  });
});

describe('normalizeConfessionCooldown', () => {
  it('garde une valeur entière dans les bornes', () => {
    expect(normalizeConfessionCooldown(300)).toBe(300);
  });

  it('arrondit et borne entre 0 et 24 h', () => {
    expect(normalizeConfessionCooldown(12.6)).toBe(13);
    expect(normalizeConfessionCooldown(-5)).toBe(0);
    expect(normalizeConfessionCooldown(999_999)).toBe(86_400);
  });

  it('rejette ce qui n\'est pas un nombre', () => {
    expect(normalizeConfessionCooldown('60')).toBeNull();
    expect(normalizeConfessionCooldown(Number.NaN)).toBeNull();
    expect(normalizeConfessionCooldown(null)).toBeNull();
  });
});
