import { describe, expect, test } from 'bun:test';
import { evidenceKind } from './evidenceKind';

describe('nature d’une preuve', () => {
  test('reconnaît transcription, fichier envoyé et image', () => {
    expect(evidenceKind('https://kotbo.fr/transcripts/abc').kind).toBe('transcript');
    expect(evidenceKind('https://kotbo.fr/sanction-evidence/42').kind).toBe('file');
    expect(evidenceKind('https://cdn.discordapp.com/a/b/capture.PNG?ex=1').kind).toBe('image');
  });

  test('un lien quelconque se lit par son domaine', () => {
    expect(evidenceKind('https://discord.com/channels/1/2')).toEqual({ kind: 'link', label: 'discord.com/channels/1/2' });
  });

  test('une valeur qui n’est pas une URL ne fait pas planter la fenêtre', () => {
    expect(evidenceKind('pas un lien')).toEqual({ kind: 'link', label: 'pas un lien' });
  });
});
