/** Icône (l'élément touché) et teinte (création, modification, suppression) d'une ligne du journal, déduites du libellé écrit par le bot. */
export type LogCrud = 'create' | 'update' | 'delete' | 'other';

// Le premier motif trouvé gagne : « Rôles membre modifiés » parle d'un rôle, pas d'un membre.
const ELEMENTS: Array<[RegExp, string]> = [
  [/\b(ban|banni|bannissement|banned|debanni|unban|sanction)/, 'gavel'],
  [/reaction|emoji|sticker/, 'smile'],
  [/message/, 'message-square'],
  [/\broles?\b/, 'shield'],
  [/salon|channel|thread|\bfil\b/, 'hash'],
  [/vocal|voice/, 'mic'],
  [/ticket/, 'ticket'],
  [/tache|task/, 'clipboard-list'],
  [/invit/, 'link'],
  [/membre|member|pseudo|nickname/, 'user'],
  [/module|config|parametre|setting/, 'settings'],
];

const CRUD: Array<[RegExp, LogCrud]> = [
  [/suppr|retir|\b(banni|ban|banned|kick)\b|expuls|delet|remov|quitte|\bdepart\b|\bleft\b/, 'delete'],
  [/modifi|mise a jour|edit|chang|updat|renomm|rename|\bstatut\b|activ|debanni|unban/, 'update'],
  [/cree|creat|ajout|added|envoy|\bsent\b|arrive|rejoin|join|nouve|\bnew\b|publi/, 'create'],
];

export function logKind(verb: string, module = ''): { icon: string; crud: LogCrud } {
  const plain = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const text = plain(verb);
  const find = (value: string) => ELEMENTS.find(([pattern]) => pattern.test(value))?.[1];
  return {
    icon: find(text) ?? find(plain(module)) ?? 'zap',
    crud: CRUD.find(([pattern]) => pattern.test(text))?.[1] ?? 'other',
  };
}
