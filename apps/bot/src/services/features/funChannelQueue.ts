/**
 * File par salon. Chaque jeu lit son état en base puis l'écrit : deux messages
 * traités en parallèle lisaient le même état, et un « 6 » envoyé juste après un
 * « 5 » était jugé faux, ce qui remettait le comptage à zéro en mode punitif.
 */
const channelQueues = new Map<string, Promise<void>>();

export function runInChannelOrder(channelId: string, task: () => Promise<void>): Promise<void> {
  const run = (channelQueues.get(channelId) ?? Promise.resolve())
    .catch(() => undefined)
    .then(task)
    .finally(() => {
      if (channelQueues.get(channelId) === run) channelQueues.delete(channelId);
    });
  channelQueues.set(channelId, run);
  return run;
}
