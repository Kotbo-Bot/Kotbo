import type { MarketSettings } from '@kotbo/shared';

/** Réglages modifiés seulement : renvoyer les autres écraserait un changement fait ailleurs entre-temps. */
export function changedSettings(form: MarketSettings, saved: MarketSettings): Partial<MarketSettings> {
  return Object.fromEntries(
    Object.entries(form).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(saved[key as keyof MarketSettings])),
  );
}
