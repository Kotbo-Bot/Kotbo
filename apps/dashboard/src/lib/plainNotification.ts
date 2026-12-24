/** Les textes de notification sont écrits pour les MP Discord : le dashboard les affiche en texte brut. */
export function plainNotification(text: string, locale?: string): string {
  return text
    .replace(/\*\*([\s\S]+?)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1')
    .replace(/^> ?/gm, '')
    .replace(/<t:(\d+)(?::\w)?>/g, (_match, seconds: string) =>
      new Date(Number(seconds) * 1000).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }),
    );
}
