import { logger } from './logger.js';

/** Passé ce retard, un envoi qui échoue encore est abandonné. */
export const DELIVERY_RETRY_WINDOW_MS = 10 * 60_000;

/** `skipped` : déjà pris par un autre passage, ou supprimé entre-temps. */
export type DeliveryStatus = 'sent' | 'skipped' | 'retry' | 'dropped';

/**
 * Fait une seule fois un envoi arrivé à échéance. Il est réservé avant de
 * partir, pour que deux passages simultanés n'en fassent qu'un, puis rendu s'il
 * échoue : le passage suivant réessaie, dans la limite de
 * `DELIVERY_RETRY_WINDOW_MS`. Ne lève jamais, un échec n'arrête pas les autres.
 */
export async function deliverOnce(delivery: {
  /** Module et libellé affichés dans les journaux. */
  source: string;
  label: string;
  dueAt: Date;
  claim: () => Promise<{ count: number }>;
  release: () => Promise<unknown>;
  send: () => Promise<unknown>;
}, now: Date): Promise<DeliveryStatus> {
  const { source, label } = delivery;
  try {
    const { count } = await delivery.claim();
    if (!count) return 'skipped';
    try {
      await delivery.send();
      return 'sent';
    } catch (error) {
      if (now.getTime() - delivery.dueAt.getTime() >= DELIVERY_RETRY_WINDOW_MS) {
        logger.error(source, `${label} : envoi abandonné :`, error);
        return 'dropped';
      }
      logger.warn(source, `${label} : envoi en échec, nouvel essai à la prochaine minute :`, error);
      await delivery.release();
      return 'retry';
    }
  } catch (error) {
    logger.error(source, `${label} : réservation impossible :`, error);
    return 'skipped';
  }
}
