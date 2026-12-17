/**
 * Choix des migrations à rattraper au lancement. Sans base ni fichier : la
 * lecture du disque et de l'historique Prisma se fait dans migrationCatchUp.ts.
 */

/** Première ligne d'une migration qu'on peut rejouer sans risque (`IF NOT EXISTS`, etc.). */
export const REPLAYABLE_MARKER = '-- Rejouable.';

export interface MigrationFile {
  name: string;
  sql: string;
}

export interface MigrationCatchUpPlan {
  /** Migrations absentes de l'historique, à rejouer dans cet ordre. */
  replay: MigrationFile[];
  /** Première migration absente qui n'est pas rejouable : rien après elle n'est rejoué. */
  blockedBy: string | null;
}

const isReplayable = (file: MigrationFile) => file.sql.trimStart().startsWith(REPLAYABLE_MARKER);

/**
 * Les migrations absentes de l'historique, dans l'ordre de leur nom, jusqu'à la
 * première qui n'est pas rejouable : celles qui la suivent peuvent en dépendre.
 */
export function planMigrationCatchUp(files: readonly MigrationFile[], applied: ReadonlySet<string>): MigrationCatchUpPlan {
  const pending = files
    .filter((file) => !applied.has(file.name))
    // Ordre brut des caractères, comme `prisma migrate deploy`.
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const replay: MigrationFile[] = [];
  for (const file of pending) {
    if (!isReplayable(file)) return { replay, blockedBy: file.name };
    replay.push(file);
  }
  return { replay, blockedBy: null };
}
