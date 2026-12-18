/**
 * Permissions d'un salon figées au moment de son archivage. Les bitfields de
 * Discord sont des bigint, que le JSON ne sait pas porter : ils sont gardés en
 * texte et relus en nombres à la restauration.
 */

/** 0 : rôle, 1 : membre (OverwriteType de Discord). */
type OverwriteKind = 0 | 1;

export type ArchivedOverwrite = { id: string; type: OverwriteKind; allow: string; deny: string };
export type RestorableOverwrite = { id: string; type: OverwriteKind; allow: bigint; deny: bigint };

type LiveOverwrite = { id: string; type: number; allow: { bitfield: bigint }; deny: { bitfield: bigint } };

const ROLE: OverwriteKind = 0;

export function serializeOverwrites(overwrites: Iterable<LiveOverwrite>): ArchivedOverwrite[] {
  return [...overwrites].map((overwrite) => ({
    id: overwrite.id,
    type: overwrite.type as OverwriteKind,
    allow: overwrite.allow.bitfield.toString(),
    deny: overwrite.deny.bitfield.toString(),
  }));
}

function isBitfield(value: unknown): value is string {
  return typeof value === 'string' && /^\d+$/.test(value);
}

/** Relit la colonne JSON ; une entrée abîmée est écartée, le reste est gardé. */
export function parseArchivedOverwrites(stored: unknown): ArchivedOverwrite[] {
  if (!Array.isArray(stored)) return [];
  return stored.filter((entry): entry is ArchivedOverwrite => {
    if (entry === null || typeof entry !== 'object') return false;
    const { id, type, allow, deny } = entry as Record<string, unknown>;
    return typeof id === 'string' && (type === 0 || type === 1) && isBitfield(allow) && isBitfield(deny);
  });
}

/**
 * Permissions à remettre sur le salon. Un rôle supprimé depuis l'archivage
 * ferait refuser toute la liste par Discord : il est laissé de côté.
 */
export function restorableOverwrites(
  overwrites: ArchivedOverwrite[],
  roleExists: (roleId: string) => boolean,
): RestorableOverwrite[] {
  return overwrites
    .filter((overwrite) => overwrite.type !== ROLE || roleExists(overwrite.id))
    .map((overwrite) => ({
      id: overwrite.id,
      type: overwrite.type,
      allow: BigInt(overwrite.allow),
      deny: BigInt(overwrite.deny),
    }));
}
