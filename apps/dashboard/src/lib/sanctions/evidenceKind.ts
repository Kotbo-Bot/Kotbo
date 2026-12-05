/** Ce qu'est une preuve, d'après son lien : de quoi en montrer un aperçu plutôt qu'une URL. */
export type EvidenceKind = 'image' | 'file' | 'transcript' | 'link';

export function evidenceKind(link: string): { kind: EvidenceKind; label: string } {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return { kind: 'link', label: link };
  }
  const tail = url.pathname.split('/').filter(Boolean).pop() ?? '';
  if (url.pathname.startsWith('/transcripts/')) return { kind: 'transcript', label: tail };
  if (url.pathname.startsWith('/sanction-evidence/')) return { kind: 'file', label: tail };
  if (/\.(png|jpe?g|gif|webp|avif)$/i.test(url.pathname)) return { kind: 'image', label: tail };
  return { kind: 'link', label: url.hostname + (url.pathname === '/' ? '' : url.pathname) };
}
