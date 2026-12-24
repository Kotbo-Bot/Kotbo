/**
 * Lien de partage d'une preuve : `?share=<expiration>.<signature>`.
 * Un seul paramètre, car nginx transmet l'URL aux robots dans `?path=` sans l'encoder.
 */
import { generateEvidenceFileSignature, verifyEvidenceFileSignature } from '@kotbo/core';

const SHARE_SECONDS = 7 * 86_400;

export function createEvidenceShare(fileId: string): string {
  const { expires, signature } = generateEvidenceFileSignature(fileId, SHARE_SECONDS);
  return `${expires}.${signature}`;
}

/** Paramètres du lien de fichier si le partage est valide, sinon null. */
export function evidenceShareQuery(fileId: string, share: string | null | undefined): string | null {
  const match = /^(\d+)\.([a-f0-9]+)$/.exec(share ?? '');
  if (!match || !verifyEvidenceFileSignature(fileId, match[1], match[2])) return null;
  return `expires=${match[1]}&sig=${match[2]}`;
}
