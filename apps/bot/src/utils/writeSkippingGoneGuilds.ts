import { errorCode } from './errors.js';

/**
 * Écrit un lot de lignes de plusieurs serveurs. Un serveur effacé de la base
 * fait refuser tout le lot (clé étrangère) : on écrit alors serveur par
 * serveur, et seules ses lignes sont abandonnées. `failed` : lignes à retenter.
 */
export async function writeSkippingGoneGuilds<T extends { guildId: string }>(
  rows: T[],
  write: (rows: T[]) => Promise<unknown>,
): Promise<{ failed: T[]; error?: unknown }> {
  try {
    await write(rows);
    return { failed: [] };
  } catch (error) {
    if (errorCode(error) !== 'P2003') return { failed: rows, error };
  }

  const failed: T[] = [];
  let lastError: unknown;
  for (const guildId of new Set(rows.map((row) => row.guildId))) {
    const own = rows.filter((row) => row.guildId === guildId);
    try {
      await write(own);
    } catch (error) {
      if (errorCode(error) === 'P2003') continue;
      failed.push(...own);
      lastError = error;
    }
  }
  return { failed, error: lastError };
}
