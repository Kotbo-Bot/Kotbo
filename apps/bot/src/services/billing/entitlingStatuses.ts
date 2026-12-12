import type { Stripe } from './stripeService.js';

// `past_due` ouvre le service pendant le délai de grâce ci-dessous ; `canceled`
// et `unpaid` ferment sans attendre.
export const ENTITLING_STATUSES: ReadonlySet<string> = new Set<Stripe.Subscription.Status>(['active', 'trialing', 'past_due']);

// Abonnement encore vivant chez Stripe, qui peut reprendre et facturer : seuls
// `canceled` et `incomplete_expired` sont définitifs.
export const LIVE_STATUSES: ReadonlySet<string> = new Set<Stripe.Subscription.Status>(['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused']);

/** Jours pendant lesquels l'offre payée reste ouverte après un prélèvement refusé. */
export const PAYMENT_GRACE_DAYS = 3;

export function paymentGraceEnd(failedAt: Date): Date {
  return new Date(failedAt.getTime() + PAYMENT_GRACE_DAYS * 24 * 60 * 60 * 1000);
}
