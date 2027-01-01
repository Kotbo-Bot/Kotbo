import { getCurrentInstance } from './instanceContext.js';

const mainDashboardUrl = () => process.env.DASHBOARD_URL || 'http://localhost:5173';

/**
 * Adresse à donner aux pages ouvertes sans tableau de bord (transcriptions,
 * formulaires, classements...). `PUBLIC_URL` ne remplace que le dashboard
 * principal : un domaine perso ou une marque blanche garde le sien.
 */
export function toPublicUrl(dashboardUrl: string): string {
  const base = dashboardUrl.replace(/\/$/, '');
  const isMain = base === mainDashboardUrl().replace(/\/$/, '');
  return ((isMain && process.env.PUBLIC_URL) || base).replace(/\/$/, '');
}

export function getPublicUrl(): string {
  let current = mainDashboardUrl();
  try { current = getCurrentInstance().dashboardUrl || current; } catch { /* hors contexte d'instance */ }
  return toPublicUrl(current);
}

// Même liste que `apps/dashboard/src/lib/publicPaths.ts`, en plus large.
const PUBLIC_PATH = /^\/(transcripts|t|sanction-evidence|form|appeal|support|boutique|verify|w|\d{17,19})\//;

export const isPublicPath = (path: string): boolean => PUBLIC_PATH.test(path);
