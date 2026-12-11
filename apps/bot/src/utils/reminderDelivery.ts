/** Passé ce retard, un rappel dont l'envoi échoue encore est abandonné. */
export const REMINDER_RETRY_WINDOW_MS = 10 * 60_000;

export type ReminderDelivery =
  | { status: 'sent' }
  /** Déjà pris par un autre passage, ou supprimé entre-temps. */
  | { status: 'skipped' }
  | { status: 'retry' | 'dropped'; error: unknown };

/**
 * Envoie un rappel une seule fois. Il est réservé avant l'envoi, pour que deux
 * passages simultanés n'en envoient qu'un, puis rendu si l'envoi échoue : le
 * passage suivant réessaie, dans la limite de `REMINDER_RETRY_WINDOW_MS`.
 */
export async function deliverReminder(reminder: {
  dueAt: Date;
  claim: () => Promise<{ count: number }>;
  release: () => Promise<unknown>;
  send: () => Promise<unknown>;
}, now = new Date()): Promise<ReminderDelivery> {
  const { count } = await reminder.claim();
  if (!count) return { status: 'skipped' };
  try {
    await reminder.send();
    return { status: 'sent' };
  } catch (error) {
    if (now.getTime() - reminder.dueAt.getTime() >= REMINDER_RETRY_WINDOW_MS) return { status: 'dropped', error };
    await reminder.release();
    return { status: 'retry', error };
  }
}
