const tails = new Map<string, Promise<unknown>>();

/**
 * Exécute les tâches d'une même clé l'une après l'autre : « compter puis créer » ne se chevauche plus.
 * shortcut: verrou par processus ; une transaction ou un verrou Redis s'impose si l'API en compte plusieurs.
 */
export function withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const run = (tails.get(key) ?? Promise.resolve()).then(() => task());
  const tail: Promise<unknown> = run.catch(() => {}).finally(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  tails.set(key, tail);
  return run;
}
