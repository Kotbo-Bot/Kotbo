/** Pose une valeur dans une mémoire bornée : au-delà de `max`, l'entrée écrite il y a le plus longtemps s'en va. */
export function setBounded<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value!);
}
