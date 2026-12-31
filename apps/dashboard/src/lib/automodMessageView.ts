/** Découpe le message pour surligner ce qui a déclenché la règle, sans tenir compte de la casse. */
export function splitAutomodMatch(content: string, matched: string | undefined): { text: string; matched: boolean }[] {
  if (!matched) return content ? [{ text: content, matched: false }] : [];
  const escaped = matched.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return content
    .split(new RegExp(`(${escaped})`, 'giu'))
    // Le groupe capturant place chaque occurrence à un rang impair.
    .map((text, index) => ({ text, matched: index % 2 === 1 }))
    .filter((part) => part.text !== '');
}
