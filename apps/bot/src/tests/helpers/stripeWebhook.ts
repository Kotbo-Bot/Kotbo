import Stripe from 'stripe';

// Seul le vérificateur local est exposé aux routes. Aucun appel réseau.
export const webhookSecret = 'whsec_test';
export const stripeWebhookClient = {
  webhooks: new Stripe('sk_test_local', { httpClient: Stripe.createFetchHttpClient() }).webhooks,
};

export async function signedWebhook(event: Record<string, unknown>, secret = webhookSecret) {
  const body = JSON.stringify(event);
  const signature = await stripeWebhookClient.webhooks.generateTestHeaderStringAsync({ payload: body, secret });
  return { body, headers: { 'content-type': 'application/json', 'stripe-signature': signature } };
}
