/** Erreurs déclarées corrigées : marquage, réouverture et alerte quand l'une revient. */
import { createHash } from 'node:crypto';
import { EmbedBuilder, type Client } from 'discord.js';
import prisma from '../../utils/db.js';
import { isWhiteLabelInstance } from '../../utils/instanceContext.js';
import { logger } from '../../utils/logger.js';
import { getDashboardOrigin } from '../../api/shared/core.js';

export type ErrorStatus = 'open' | 'resolved' | 'regressed';

interface ErrorKey {
  message: string;
  source: string | null;
}

export function errorFingerprint({ message, source }: ErrorKey): string {
  return createHash('sha256').update(JSON.stringify([source, message])).digest('hex');
}

export function errorStatus(lastAt: Date, resolvedAt: Date | null): ErrorStatus {
  if (!resolvedAt) return 'open';
  return lastAt > resolvedAt ? 'regressed' : 'resolved';
}

export async function markErrorResolved({ message, source }: ErrorKey, version: string, resolvedBy: string): Promise<void> {
  const data = { message, source, version, resolvedBy, resolvedAt: new Date(), regressedAt: null };
  const fingerprint = errorFingerprint({ message, source });
  await prisma.botErrorResolution.upsert({ where: { fingerprint }, create: { fingerprint, ...data }, update: data });
}

export async function reopenError(key: ErrorKey): Promise<void> {
  await prisma.botErrorResolution.deleteMany({ where: { fingerprint: errorFingerprint(key) } });
}

/** Prévient les admins, une seule fois par correction, qu'une erreur « corrigée » est revenue. */
export async function announceRegressions(client: Client, errors: ErrorKey[]): Promise<void> {
  if (isWhiteLabelInstance()) return;
  try {
    const fingerprints = [...new Set(errors.map(errorFingerprint))];
    const returned = await prisma.botErrorResolution.findMany({
      where: { fingerprint: { in: fingerprints }, regressedAt: null },
    });
    for (const resolution of returned) {
      // Plusieurs shards écrivent en parallèle : seul celui qui pose la date envoie l'alerte.
      const { count } = await prisma.botErrorResolution.updateMany({
        where: { fingerprint: resolution.fingerprint, regressedAt: null },
        data: { regressedAt: new Date() },
      });
      if (count === 0) continue;
      const { notifyBotAdmins } = await import('../analytics/acquisitionAlertsService.js');
      await notifyBotAdmins(client, new EmbedBuilder()
        .setTitle('Une erreur corrigée est revenue')
        .setColor(0xED4245)
        .setDescription(`\`\`\`\n${resolution.message.slice(0, 1000).replace(/`/g, "'")}\n\`\`\``)
        .addFields(
          { name: 'Source', value: resolution.source ?? 'inconnue', inline: true },
          { name: 'Corrigée en', value: resolution.version, inline: true },
          { name: 'Journal', value: `[Ouvrir](${getDashboardOrigin()}/admin/config)` },
        ));
    }
  } catch (err) {
    // `warn` et non `error` : une erreur ici repasserait par le journal.
    logger.warn('ErrorResolution', 'Contrôle des réapparitions impossible :', err);
  }
}
