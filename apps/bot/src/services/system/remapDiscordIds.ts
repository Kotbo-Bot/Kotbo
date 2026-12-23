/** Copie JSON de `data` où chaque identifiant Discord connu de `idMap` est remplacé, jusque dans les textes. */
export function remapDiscordIds<T>(data: T, idMap: ReadonlyMap<string, string>): T {
  return JSON.parse(JSON.stringify(data).replace(/\d{17,20}/g, (id) => idMap.get(id) ?? id)) as T;
}
