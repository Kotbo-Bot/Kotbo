import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { openSecret } from '../../utils/secretBox.js';
import { buildIssueBody, issueCreationPending, parseGithubInput } from '../../services/features/ticketGithubService.js';

const existing = { tokenEnc: 'sealed:existant' };
const token = `ghp_${'a'.repeat(36)}`;

// Chiffrer un jeton exige la clé d'instance : on en pose une pour ces tests.
const saved = process.env.CUSTOM_BOT_ENCRYPTION_KEY;
beforeAll(() => { process.env.CUSTOM_BOT_ENCRYPTION_KEY = 'cle-de-test'; });
afterAll(() => { if (saved === undefined) delete process.env.CUSTOM_BOT_ENCRYPTION_KEY; else process.env.CUSTOM_BOT_ENCRYPTION_KEY = saved; });

describe('création en cours', () => {
  it('se libère après deux minutes, et aussitôt pour l\'ancien format', () => {
    expect(issueCreationPending('pending:1000', 60_000)).toBe(true);
    expect(issueCreationPending('pending:1000', 200_000)).toBe(false);
    expect(issueCreationPending('pending', 1_800_000_000_000)).toBe(false);
    expect(issueCreationPending(null)).toBe(false);
  });
});

describe('réglage GitHub', () => {
  it('garde le jeton enregistré quand aucun nouveau n\'est envoyé', () => {
    const parsed = parseGithubInput({ repo: 'Kotbo-Bot/Kotbo', labels: ['support', 'support', ' bug '] }, existing);
    expect('data' in parsed && parsed.data).toEqual({ repo: 'Kotbo-Bot/Kotbo', labels: ['support', 'bug'], tokenEnc: 'sealed:existant' });
  });

  it('accepte l\'adresse du dépôt collée telle quelle', () => {
    for (const repo of ['https://github.com/Kotbo-Bot/Kotbo', 'https://github.com/Kotbo-Bot/Kotbo.git', 'Kotbo-Bot/Kotbo/']) {
      const parsed = parseGithubInput({ repo }, existing);
      expect('data' in parsed && parsed.data.repo).toBe('Kotbo-Bot/Kotbo');
    }
  });

  it('refuse un dépôt mal formé, ou qui remonte l\'arborescence', () => {
    for (const repo of ['Kotbo', 'a/b/c', '../x', 'a/..', 'a b/c', '', 'https://autre.com/a/b']) {
      expect('error' in parseGithubInput({ repo }, existing)).toBe(true);
    }
  });

  it('exige un jeton à la première configuration, et de la bonne forme', () => {
    expect('error' in parseGithubInput({ repo: 'a/b' }, null)).toBe(true);
    expect('error' in parseGithubInput({ repo: 'a/b', token: 'pas-un-jeton' }, existing)).toBe(true);
    expect('error' in parseGithubInput({ repo: 'a/b', token: `sk-ant-${'a'.repeat(30)}` }, existing)).toBe(true);
    expect('error' in parseGithubInput({ repo: 'a/b', token: `github_pat_${'A1_'.repeat(20)}` }, existing)).toBe(false);
  });

  it('chiffre le jeton avant de le garder, et il se relit', () => {
    const parsed = parseGithubInput({ repo: 'a/b', token }, null);
    const stored = 'data' in parsed ? parsed.data.tokenEnc : '';
    expect(stored).not.toContain(token);
    expect(openSecret(stored)).toBe(token);
  });

  it('borne les étiquettes', () => {
    const parsed = parseGithubInput({ repo: 'a/b', labels: Array.from({ length: 30 }, (_, i) => `l${i}`) }, existing);
    expect('data' in parsed && parsed.data.labels).toHaveLength(10);
  });
});

describe('corps de l\'issue', () => {
  const ticket = { id: 'cl123', ticketTypeLabel: 'Bug', createdAt: new Date('2026-12-14T10:00:00Z') };

  it('ne reprend que le résumé du staff, le type, le numéro et la date', () => {
    const body = buildIssueBody(ticket, 'Le bouton de paiement échoue.', 'fr');
    expect(body).toContain('Le bouton de paiement échoue.');
    expect(body).toContain('cl123');
    expect(body).toContain('Bug');
    expect(body).toContain('2026-12-14');
  });

  it('un résumé vide ne laisse pas de ligne vide en tête', () => {
    expect(buildIssueBody(ticket, '', 'fr').startsWith('---')).toBe(true);
  });

  it('borne le résumé', () => {
    expect(buildIssueBody(ticket, 'x'.repeat(5000), 'fr').split('\n')[0]).toHaveLength(1500);
  });
});
