/** Libellés des raccourcis clavier selon le système : ⌘ sur Apple, Ctrl ailleurs. */
export function isApplePlatform(nav: { platform?: string; userAgent?: string } | undefined = globalThis.navigator): boolean {
  return /Mac|iPhone|iPad|iPod/.test(nav?.platform || nav?.userAgent || '');
}

export const isApple = isApplePlatform();
export const modKey = isApple ? '⌘' : 'Ctrl';
