/**
 * Règles pures de la transparence : source d'une sanction et raison publiable.
 */

export const SANCTION_SOURCES = ['MANUAL', 'AUTOMOD', 'ANTISPAM', 'ANTISCAM', 'ANTIRAID', 'AI', 'OTHER'] as const;
export type SanctionSource = (typeof SANCTION_SOURCES)[number];

export const PUBLIC_SANCTION_TYPES = ['WARN', 'TIMEOUT', 'KICK', 'BAN', 'TEMP_BAN', 'SOFTBAN', 'JAIL'] as const;

/**
 * Source d'une sanction. La sanction ne stocke pas son origine : une sanction
 * posée par un humain est manuelle, celle du bot se lit au préfixe de sa raison.
 * shortcut: déduction par mots-clés de la raison, à remplacer par une colonne `source` si les raisons changent.
 */
export function classifySanctionSource(moderatorId: string, botId: string | null | undefined, reason: string | null | undefined): SanctionSource {
  if (!botId || moderatorId !== botId) return 'MANUAL';
  const text = (reason ?? '').toLowerCase();
  if (text.includes('[aegisai]')) return 'AI';
  if (text.includes('anti-spam') || text.includes('antispam')) return 'ANTISPAM';
  if (/automod/.test(text)) return 'AUTOMOD';
  if (/honeypot|arnaque|scam|phishing|vision|code qr/.test(text)) return 'ANTISCAM';
  if (/raid|compte discord de moins|tag d'un autre serveur/.test(text)) return 'ANTIRAID';
  return 'OTHER';
}

/**
 * Raison montrable en public : seulement pour une sanction manuelle (les raisons
 * automatiques citent souvent le message fautif), sans liens (preuves) ni mentions.
 */
export function publicReason(source: SanctionSource, reason: string | null | undefined, max = 200): string | null {
  if (source !== 'MANUAL' || !reason) return null;
  const cleaned = reason
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/<[@#][!&]?\d+>/g, '')
    .replace(/@(everyone|here)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned;
}

/** Vrai si la sanction passe les filtres du modlog public (liste vide = tout). */
export function matchesModlogFilters(types: string[], sources: string[], type: string, source: SanctionSource): boolean {
  return (types.length === 0 || types.includes(type)) && (sources.length === 0 || sources.includes(source));
}
