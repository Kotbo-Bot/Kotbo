import { describe, expect, it } from 'bun:test';
import { buildObjectKey, parseStorageInput } from '../../services/features/ticketTranscriptStorageService.js';

const valid = {
  enabled: true,
  endpoint: 'https://s3.eu-west-1.amazonaws.com',
  region: 'eu-west-1',
  bucket: 'archives-tickets',
  prefix: 'support',
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
};
const existing = { secretKeyEnc: 'sealed:existant' };

describe('réglage du stockage des transcriptions', () => {
  it('garde la clé secrète déjà enregistrée quand aucune nouvelle n\'est envoyée', () => {
    const parsed = parseStorageInput(valid, existing);
    expect('data' in parsed && parsed.data).toMatchObject({ bucket: 'archives-tickets', prefix: 'support', secretKeyEnc: 'sealed:existant' });
  });

  it('exige la clé secrète à la première configuration', () => {
    expect('error' in parseStorageInput(valid, null)).toBe(true);
  });

  it('refuse une adresse non sûre ou qui porte un chemin', () => {
    for (const endpoint of ['http://s3.example.com', 'https://localhost', 'https://192.168.0.5', 'https://s3.example.com:8443', 'https://s3.example.com/bucket', 'https://s3.example.com/?a=1', 'https://u:p@s3.example.com']) {
      expect('error' in parseStorageInput({ ...valid, endpoint }, existing)).toBe(true);
    }
  });

  it('refuse un bucket, une région, un préfixe ou une clé d\'accès invalides', () => {
    for (const patch of [{ bucket: 'Archives' }, { bucket: 'a' }, { region: 'EU West' }, { prefix: '../autre' }, { prefix: 'a/./b' }, { accessKeyId: 'court' }]) {
      expect('error' in parseStorageInput({ ...valid, ...patch }, existing)).toBe(true);
    }
  });

  it('retire les barres autour du préfixe et ramène l\'adresse au domaine', () => {
    const parsed = parseStorageInput({ ...valid, prefix: '/support/2026/', endpoint: 'https://acct.r2.cloudflarestorage.com/' }, existing);
    expect('data' in parsed && parsed.data).toMatchObject({ prefix: 'support/2026', endpoint: 'https://acct.r2.cloudflarestorage.com' });
  });

  it('une région vide vaut « auto » (Cloudflare R2)', () => {
    const parsed = parseStorageInput({ ...valid, region: '' }, existing);
    expect('data' in parsed && parsed.data.region).toBe('auto');
  });
});

describe('clé de l\'objet', () => {
  it('range par année et par mois, sous le préfixe', () => {
    expect(buildObjectKey('support', 't1', 'tr1', new Date('2026-12-05T10:00:00Z'))).toBe('support/2026/12/ticket-t1-tr1.json');
  });

  it('sans préfixe, commence à l\'année', () => {
    expect(buildObjectKey('', 't1', 'tr1', new Date('2026-01-02T10:00:00Z'))).toBe('2026/01/ticket-t1-tr1.json');
  });
});
