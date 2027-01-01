/**
 * Routes de facturation.
 *
 * Deux publics très différents cohabitent ici, et c'est voulu :
 *
 *   - `/api/billing/webhook` est appelé par **Stripe**. Pas de session, pas de
 *     CORS : l'authentification est la signature cryptographique du corps de la
 *     requête. C'est la seule route de tout le projet dont l'appelant n'est pas
 *     un navigateur.
 *   - `/api/dashboard/guilds/:guildId/billing/*` est appelé par le **dashboard**,
 *     avec la session et le contrôle de rôle habituels. Ces routes ne débitent
 *     jamais rien : elles ouvrent une page hébergée par Stripe et renvoient son
 *     URL. Aucun numéro de carte ne traverse notre infrastructure, ce qui nous
 *     tient à l'écart du périmètre PCI.
 *
 * Toute l'attribution repose sur `metadata.guildId`, posé par `stripeService` au
 * moment d'ouvrir la session de paiement.
 */

import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';
import { createMiddleware } from 'hono/factory';
import type { Client } from 'discord.js';
import {
  PLAN_KEYS,
  PLAN_REGISTRY,
  REFERRAL_DISCOUNT_PERCENT,
  canPurchasePlan,
  getPlanDefinition,
  giftPriceCents,
  isGiftDuration,
  normalizePlanKey,
  planForMemberCount,
  type PlanKey,
} from '@kotbo/contracts';
import { Prisma } from '@prisma/client';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { requireAuth } from '../middleware/auth.js';
import { resolveDashboardAccess } from '../../shared.js';
import { requireGuildAccess } from '../middleware/guildAccess.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { dashboardSensitiveRateLimiter } from '../../limiters.js';
import {
  createCheckoutSession,
  createPortalSession,
  ensureCustomer,
  getStripe,
  isBillingEnabled,
  planForPriceId,
  sellablePlans,
  type Stripe,
} from '../../../services/billing/stripeService.js';
import { syncSubscription, guildIdForSubscription, transferSubscription, TransferError } from '../../../services/billing/subscriptionSync.js';
import { LIVE_STATUSES } from '../../../services/billing/entitlingStatuses.js';
import { DISCORD_COVERAGE_SELECT, hasDiscordCoverage } from '../../../services/billing/discordCoverage.js';
import { forgetCard, getPaymentAlert } from '../../../services/billing/paymentAlertService.js';
import { recordBillingConsent } from '../../../services/billing/consentService.js';
import { getGuildPlan } from '../../../services/system/planService.js';
import { invalidateNetworkScope, SYNC_GROUPS } from '../../../services/network/networkScope.js';
import { mergeGuildIntoPrimary } from '../../../services/network/networkMergeService.js';
import {
  recordFailedInvoice,
  recordInvoice,
  recordSubscriptionTransition,
} from '../../../services/billing/billingAnalytics.js';
import { trackAcquisitionStep } from '../../../services/analytics/acquisitionService.js';
import {
  TRIAL_DAYS,
  attachTrialSession,
  checkTrialEligibility,
  releaseTrialReservation,
  reserveTrial,
} from '../../../services/billing/trialService.js';
import {
  GIFT_METADATA_KIND,
  applyGiftPayment,
  createGiftCheckout,
  listGiftsForGuild,
  listGiftsPurchasedBy,
  redeemGiftCode,
  releaseGiftSession,
} from '../../../services/billing/giftService.js';
import { countReferrals, getOrCreateReferralCode, resolveReferralCode } from '../../../services/billing/referralService.js';

const BASE = '/api/dashboard/guilds/{guildId}/billing';

/** Droits de l'appelant sur la facturation, résolus une fois par requête. */
interface BillingAccessContext {
  canManage: boolean;
  isOwner: boolean;
  staffAccess: boolean;
}

declare module 'hono' {
  interface ContextVariableMap {
    billingAccess: BillingAccessContext;
  }
}

/** Offres achetables en ligne. `CUSTOM` se négocie, il n'est pas proposé ici. */
const PurchasablePlan = z.enum(['PLUS']);
const Interval = z.enum(['month', 'year']);

export function createBillingRouter(client: Client): OpenAPIHono {
  const router = new OpenAPIHono();

  // ═══════════════════════════════════════════════════════════════════════════
  // Webhook Stripe
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Déclaré hors d'`openapi()` : la vérification de signature exige le corps
   * **brut**, or le validateur zod-openapi le consomme et le reformate. Un
   * simple `.post()` nous laisse lire le texte tel qu'il est arrivé.
   *
   * Ni `requireAuth` ni rate-limit : Stripe n'a pas de session, et brider le
   * débit reviendrait à jeter des événements de paiement en cas de rafale.
   */
  router.post('/api/billing/webhook', async (c) => {
    const stripe = getStripe();
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();

    if (!stripe || !webhookSecret) {
      logger.warn('Billing', 'Webhook reçu alors que la facturation n\'est pas configurée.');
      return c.json({ error: 'Facturation non configurée' }, 503);
    }

    const signature = c.req.header('stripe-signature');
    if (!signature) return c.json({ error: 'Signature Stripe absente' }, 400);

    const rawBody = await c.req.text();

    let event: Stripe.Event;
    try {
      // Variante asynchrone : elle s'appuie sur la Web Crypto API, disponible
      // sous Bun, là où la variante synchrone attend le `crypto` de Node.
      event = await stripe.webhooks.constructEventAsync(rawBody, signature, webhookSecret);
    } catch {
      // Un 400 est la bonne réponse : Stripe ne réessaiera pas un corps qu'il
      // n'a pas signé, et un attaquant n'apprend rien.
      // Ne pas transmettre au logger le corps ou les en-têtes inclus dans l’erreur du SDK.
      logger.warn('Billing', 'Signature de webhook invalide');
      return c.json({ error: 'Signature invalide' }, 400);
    }

    // Idempotence. Stripe garantit *au moins* une livraison : le même événement
    // peut revenir après un timeout ou un rejeu manuel. La clé primaire fait le
    // verrou, sans transaction ni cache.
    try {
      await prisma.billingEvent.create({
        data: { id: event.id, type: event.type, payload: event as unknown as object },
      });
    } catch (err) {
      // Seule une clé primaire en double (P2002) prouve un doublon : toute autre
      // erreur renvoie 500 pour que Stripe rejoue l'événement au lieu de le perdre.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        logger.debug('Billing', `Événement ${event.id} déjà traité, ignoré.`);
        return c.json({ received: true, duplicate: true }, 200);
      }
      logger.error('Billing', `Enregistrement de l'idempotence de ${event.id} impossible :`, err);
      return c.json({ error: 'Enregistrement en échec' }, 500);
    }

    try {
      const guildId = await handleEvent(event);
      if (guildId) await prisma.billingEvent.update({ where: { id: event.id }, data: { guildId } });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await prisma.billingEvent.update({ where: { id: event.id }, data: { error: message } }).catch(() => null);
      logger.error('Billing', `Traitement de l'événement ${event.id} (${event.type}) en échec :`, err);

      // 500 : Stripe rejouera l'événement pendant 3 jours. La ligne
      // `BillingEvent` est déjà posée, donc le rejeu serait rejeté comme
      // doublon - on la supprime pour que la nouvelle tentative aboutisse.
      await prisma.billingEvent.delete({ where: { id: event.id } }).catch(() => null);
      return c.json({ error: 'Traitement en échec' }, 500);
    }

    return c.json({ received: true }, 200);
  });

  /**
   * Aiguillage des événements. Renvoie le serveur concerné, pour la trace.
   *
   * La liste est volontairement courte : tous les changements d'abonnement
   * (souscription, changement d'offre, renouvellement, résiliation, impayé)
   * finissent par produire un `customer.subscription.*`, et `syncSubscription`
   * recalcule l'état complet à partir de l'abonnement. Écouter plus
   * d'événements multiplierait les chemins sans rien apporter.
   */
  async function handleEvent(event: Stripe.Event): Promise<string | null> {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;

        // Un cadeau est un paiement unique : il n'a pas d'abonnement à relire,
        // et son traitement (application immédiate ou génération du code) vit
        // dans `giftService`.
        if (session.metadata?.kind === GIFT_METADATA_KIND) {
          // Avant d'appliquer quoi que ce soit : la preuve de ce qui a ete
          // accepte doit survivre meme si l'application echoue ensuite.
          await recordBillingConsent(session, 'GIFT');
          // Un paiement différé (prélèvement SEPA...) termine la session avant
          // l'encaissement : le cadeau attend alors async_payment_succeeded.
          if (session.payment_status !== 'paid' && session.payment_status !== 'no_payment_required') return null;
          return applyGiftPayment(session);
        }

        await recordBillingConsent(session, 'SUBSCRIPTION');

        const guildId = session.metadata?.guildId ?? session.client_reference_id ?? null;

        // Le paiement est encaissé mais l'abonnement n'est pas encore forcément
        // dans l'état final. On le relit plutôt que de déduire quoi que ce soit
        // de la session : `customer.subscription.created` arrivera de toute
        // façon, et les deux chemins convergent vers le même `syncSubscription`.
        const subscriptionId =
          typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
        if (!subscriptionId) return guildId;

        const stripe = getStripe();
        const subscription = await stripe!.subscriptions.retrieve(subscriptionId);
        await syncSubscription(subscription);
        return guildId ?? (await guildIdForSubscription(subscription));
      }

      case 'checkout.session.async_payment_succeeded': {
        // Second temps d'un paiement différé : c'est maintenant qu'un cadeau
        // est réellement payé. Un abonnement, lui, suit customer.subscription.*.
        const session = event.data.object as Stripe.Checkout.Session;
        return session.metadata?.kind === GIFT_METADATA_KIND ? applyGiftPayment(session) : null;
      }

      case 'checkout.session.async_payment_failed': {
        // Prélèvement refusé : la session est close sans paiement et n'expirera
        // jamais, c'est donc ici que le cadeau en attente disparaît.
        const session = event.data.object as Stripe.Checkout.Session;
        await releaseGiftSession(session.id);
        return null;
      }

      case 'checkout.session.expired': {
        // Session ouverte puis abandonnée. Si elle portait un essai, la
        // réservation est libérée : regarder la page de paiement ne consomme
        // pas les 15 jours.
        const session = event.data.object as Stripe.Checkout.Session;
        await releaseTrialReservation({ checkoutSessionId: session.id });
        // Même raisonnement pour un cadeau abandonné : la ligne en attente
        // disparaît, l'acheteur ne garde pas un cadeau fantôme dans sa liste.
        await releaseGiftSession(session.id);

        const abandonedGuildId = session.metadata?.guildId ?? session.client_reference_id ?? null;
        if (abandonedGuildId) {
          // Le seul endroit ou l'abandon de paiement se voit : sans lui, un
          // serveur parti a l'ecran Stripe puis revenu en arriere serait
          // indiscernable d'un serveur qui n'a jamais essaye.
          trackAcquisitionStep({
            step: 'checkout_abandoned',
            guildId: abandonedGuildId,
            metadata: { plan: session.metadata?.plan ?? null, interval: session.metadata?.interval ?? null },
          });
        }
        return abandonedGuildId;
      }

      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription;
        // Avant `syncSubscription`, imperativement : Stripe n'envoie pas « le
        // client a resilie » ni « le client est monte en offre », il envoie
        // l'objet complet. C'est la comparaison avec l'etat connu qui dit ce
        // qui s'est passe, et cet etat est sur le point d'etre ecrase.
        await recordSubscriptionTransition(subscription, event.data.previous_attributes);
        await syncSubscription(subscription);
        return guildIdForSubscription(subscription);
      }

      case 'invoice.paid': {
        // Le chiffre d'affaires reel entre ici, et nulle part ailleurs.
        const invoice = event.data.object as Stripe.Invoice;
        await recordInvoice(invoice);
        return invoice.parent?.subscription_details?.metadata?.guildId ?? null;
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        await recordFailedInvoice(invoice);
        return invoice.parent?.subscription_details?.metadata?.guildId ?? null;
      }

      default:
        logger.debug('Billing', `Événement ${event.type} ignoré.`);
        return null;
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // Routes dashboard
  // ═══════════════════════════════════════════════════════════════════════════

  const PlanCard = z.object({
    key: z.enum(PLAN_KEYS),
    name: z.string(),
    tagline: z.string(),
    description: z.string(),
    /** Tranche de taille servie par l'offre, `null` pour `FREE`. */
    memberRange: z.object({ min: z.number(), max: z.number().nullable() }).nullable(),
    priceCents: z.object({ month: z.number(), year: z.number() }).nullable(),
    /** Vraie uniquement pour l'offre correspondant à la taille de ce serveur. */
    purchasable: z.boolean(),
  });

  /**
   * Essai gratuit, tel que le dashboard doit le présenter. `days` est renvoyé
   * même quand l'essai n'est plus disponible : la page l'affiche dans son texte
   * d'explication, et la durée ne doit pas être écrite en dur côté client.
   */
  /**
   * `available` : ce serveur peut encore recevoir l'essai, ce qui demande un
   * code de parrainage au moment de souscrire.
   */
  const TrialInfo = z.object({
    available: z.boolean(),
    days: z.number(),
    reason: z
      .enum(['already_used_by_user', 'already_used_by_guild', 'guild_has_subscription', 'plan_not_eligible'])
      .nullable(),
  });

  const Gift = z.object({
    id: z.string(),
    code: z.string().nullable(),
    plan: z.enum(PLAN_KEYS),
    planName: z.string(),
    months: z.number(),
    source: z.string(),
    amountCents: z.number().nullable(),
    purchasedById: z.string(),
    targetGuildId: z.string().nullable(),
    paidAt: z.string().nullable(),
    redeemedByGuildId: z.string().nullable(),
    redeemedAt: z.string().nullable(),
    expiresAt: z.string().nullable(),
    note: z.string().nullable(),
    createdAt: z.string(),
  });

  const BillingStatus = z.object({
    enabled: z.boolean(),
    plan: z.enum(PLAN_KEYS),
    planName: z.string(),
    status: z.string().nullable(),
    currentPeriodEnd: z.string().nullable(),
    cancelAtPeriodEnd: z.boolean(),
    /** Un abonnement Stripe est rattaché, même clos : portail et factures. */
    hasSubscription: z.boolean(),
    /** Il vit encore chez Stripe, même impayé : ni second paiement ni code cadeau. */
    hasLiveSubscription: z.boolean(),
    /** Plus acheté sur Discord, géré là-bas ; `endsAt` null tant qu'il se renouvelle. */
    discordSubscription: z.object({ endsAt: z.string().nullable() }).nullable(),
    /** Taille du serveur, `null` si le bot ne la connaît pas encore. */
    memberCount: z.number().nullable(),
    /** Offre imposée par cette taille : la seule souscriptible en ligne. */
    eligiblePlan: z.enum(PLAN_KEYS),
    /** Faux pour un membre du staff en lecture seule (voir `staffAccess`). */
    canManage: z.boolean(),
    /** L'utilisateur connecté est celui qui a engagé la dépense. */
    isBillingOwner: z.boolean(),
    /** La page est ouverte à tout le staff, et non aux seuls administrateurs. */
    staffAccess: z.boolean(),
    accessExpiresAt: z.string().nullable(),
    trial: TrialInfo,
    /** Code de parrainage de l'utilisateur connecté, à partager. */
    referral: z.object({ code: z.string(), discountPercent: z.number(), referred: z.number() }),
    plans: z.array(PlanCard),
    /** Cadeaux offerts par l'utilisateur connecté, et reçus par ce serveur. */
    giftsPurchased: z.array(Gift),
    giftsReceived: z.array(Gift),
  });

  const statusRoute = createRoute({
    method: 'get',
    path: BASE,
    summary: "Offre du serveur et grille tarifaire",
    tags: ['Billing'],
    request: { params: z.object({ guildId: z.string() }) },
    responses: {
      200: { description: 'État de facturation', content: { 'application/json': { schema: BillingStatus } } },
    },
  });

  /**
   * Qui a le droit de voir, et qui a le droit d'agir.
   *
   * Trois profils très différents peuvent légitimement ouvrir cette page, et
   * les confondre revenait soit à afficher un montant débité à toute l'équipe
   * de modération, soit à fermer sa propre facture à celui qui la paie :
   *
   *   - l'**administrateur** du serveur : il décide de la dépense, il peut tout ;
   *   - le **payeur** (`billingOwnerId`) : celui qui a engagé la dépense garde
   *     l'accès même s'il perd ses droits Discord - on ne coupe personne de sa
   *     propre facture ;
   *   - le **staff**, seulement si le serveur l'a explicitement décidé
   *     (`billingStaffAccess`), et alors en lecture seule : voir l'offre en
   *     cours n'est pas la même chose que déclencher un prélèvement.
   *
   * Le niveau `viewer` de `requireGuildAccess` sert de premier filtre (être
   * membre du serveur) ; la règle ci-dessus fait le reste.
   */
  const requireBillingAccess = createMiddleware(async (c, next) => {
    const guildId = c.req.param('guildId')!;
    const userId = c.var.auth.userId;
    const level = c.var.guildAccess.level;

    // Le réseau est logé sous /billing mais relève de la configuration : le payeur n'y a pas la main.
    if (/\/billing\/network(\/|$)/.test(c.req.path)) {
      if (level !== 'admin') {
        throw new HTTPException(403, {
          message: 'Le réseau de serveurs est réservé aux administrateurs de ce serveur.',
        });
      }
      return next();
    }

    const guild = await prisma.guild.findUnique({
      where: { id: guildId },
      select: { billingOwnerId: true, billingStaffAccess: true },
    });

    const isOwner = Boolean(guild?.billingOwnerId && guild.billingOwnerId === userId);
    // Un payeur connu est seul maître de la facturation ; les administrateurs
    // ne reprennent la main que tant que personne n'a encore engagé de dépense
    // (ils doivent pouvoir ouvrir le tout premier paiement).
    const canManage = guild?.billingOwnerId ? isOwner : level === 'admin';
    const canRead = canManage || (level !== 'viewer' && Boolean(guild?.billingStaffAccess));

    if (!canRead) {
      throw new HTTPException(403, {
        message: "La facturation de ce serveur est réservée à ses administrateurs.",
      });
    }
    // Toute écriture (paiement, portail, cadeau, réglage) demande le niveau
    // complet : un membre du staff en lecture ne doit pas pouvoir engager
    // le serveur d'un simple clic.
    if (!canManage && c.req.method !== 'GET') {
      throw new HTTPException(403, {
        message: "Seuls les administrateurs du serveur peuvent modifier la facturation.",
      });
    }

    c.set('billingAccess', { canManage, isOwner, staffAccess: Boolean(guild?.billingStaffAccess) });
    await next();
  });

  // Deux enregistrements et non un seul : `use()` avec un chemin exact ne
  // couvre pas les sous-routes, et `/*` ne couvre pas le chemin nu. Les oublier
  // laisserait `/billing/checkout` et `/billing/portal` ouverts sans session -
  // n'importe qui pourrait ouvrir une session de paiement au nom d'un serveur.
  const GUARDED = BASE.replace('{guildId}', ':guildId');
  router.use(GUARDED, requireAuth, requireGuildAccess(client, 'viewer'), requireBillingAccess);
  router.use(`${GUARDED}/*`, requireAuth, requireGuildAccess(client, 'viewer'), requireBillingAccess);

  router.openapi(statusRoute, async (c) => {
    const { guildId } = c.req.valid('param');

    const guild = await prisma.guild.findUnique({
      where: { id: guildId },
      select: {
        plan: true,
        stripeSubscriptionId: true,
        stripeSubscriptionStatus: true,
        stripeCurrentPeriodEnd: true,
        stripeCancelAtPeriodEnd: true,
        accessExpiresAt: true,
        ...DISCORD_COVERAGE_SELECT,
      },
    });

    const sellable = new Set(sellablePlans());
    const plan = normalizePlanKey(guild?.plan);

    // Offre unique : Plus, quelle que soit la taille. `memberCount` reste
    // renvoyé pour l'affichage.
    const memberCount = client.guilds.cache.get(guildId)?.memberCount ?? null;
    const eligiblePlan = planForMemberCount(memberCount);

    const [giftsPurchased, giftsReceived, referralCode] = await Promise.all([
      listGiftsPurchasedBy(c.var.auth.userId),
      listGiftsForGuild(guildId),
      getOrCreateReferralCode(c.var.auth.userId),
    ]);

    // Éligibilité évaluée sur Plus, la seule offre vendue en ligne. Elle dépend de l'utilisateur connecté, pas seulement du
    // serveur - deux administrateurs du même serveur peuvent voir un bouton
    // différent, et c'est exactement ce que la règle « une fois par compte
    // Discord » implique.
    const trial = await checkTrialEligibility(guildId, c.var.auth.userId, 'PLUS');

    return c.json({
      enabled: isBillingEnabled(),
      plan,
      planName: getPlanDefinition(plan).name,
      status: guild?.stripeSubscriptionStatus ?? null,
      currentPeriodEnd: guild?.stripeCurrentPeriodEnd?.toISOString() ?? null,
      cancelAtPeriodEnd: guild?.stripeCancelAtPeriodEnd ?? false,
      hasSubscription: Boolean(guild?.stripeSubscriptionId),
      hasLiveSubscription: LIVE_STATUSES.has(guild?.stripeSubscriptionStatus ?? ''),
      discordSubscription: hasDiscordCoverage(guild)
        ? { endsAt: guild?.discordEntitlementEndsAt?.toISOString() ?? null }
        : null,
      memberCount,
      eligiblePlan,
      canManage: c.var.billingAccess.canManage,
      isBillingOwner: c.var.billingAccess.isOwner,
      staffAccess: c.var.billingAccess.staffAccess,
      // Fin de la période offerte, quand le serveur tourne sur un cadeau : il
      // n'a pas d'abonnement Stripe, donc pas de `currentPeriodEnd`.
      accessExpiresAt: guild?.accessExpiresAt?.toISOString() ?? null,
      trial: { available: trial.eligible, days: trial.days, reason: trial.reason ?? null },
      referral: {
        code: referralCode,
        discountPercent: REFERRAL_DISCOUNT_PERCENT,
        referred: await countReferrals(referralCode),
      },
      // Les offres retirées de la vente n'apparaissent que pour le serveur
      // qui les a encore. Le sur-mesure reste montré : il se demande par contact.
      plans: PLAN_REGISTRY.filter((definition) => definition.listed || definition.key === 'CUSTOM' || definition.key === plan).map((definition) => ({
        key: definition.key,
        name: definition.name,
        tagline: definition.tagline,
        description: definition.description,
        memberRange: definition.memberRange,
        priceCents: definition.displayPriceCents,
        purchasable: sellable.has(definition.key) && definition.key === eligiblePlan,
      })),
      giftsPurchased,
      giftsReceived,
    }, 200);
  });

  // Alerte du bandeau, présent sur toutes les pages. Le lien de paiement donne
  // accès à la facture : il ne va qu'à qui peut engager la dépense.
  router.get(`${GUARDED}/alert`, async (c) => {
    const alert = await getPaymentAlert(c.req.param('guildId')!);
    const { canManage } = c.var.billingAccess;
    if (alert?.kind === 'payment_failed' && !canManage) alert.payUrl = null;
    return c.json({ alert, canManage });
  });

  // ─── Ouverture d'une session de paiement ───────────────────────────────────

  const checkoutRoute = createRoute({
    method: 'post',
    path: `${BASE}/checkout`,
    summary: "Ouvre une session de paiement Stripe",
    tags: ['Billing'],
    request: {
      params: z.object({ guildId: z.string() }),
      body: {
        content: {
          'application/json': {
            schema: z.object({
              plan: PurchasablePlan,
              interval: Interval,
              /** Code de parrainage : seul moyen d'obtenir l'essai et la remise. */
              referralCode: z.string().trim().max(40).optional(),
            }),
          },
        },
      },
    },
    responses: {
      200: { description: 'URL de paiement', content: { 'application/json': { schema: z.object({ url: z.string() }) } } },
      400: { description: 'Code de parrainage refusé', content: { 'application/json': { schema: z.object({ error: z.string() }) } } },
      409: { description: 'Offre ne correspondant pas à la taille du serveur', content: { 'application/json': { schema: z.object({ error: z.string() }) } } },
      503: { description: 'Facturation non configurée', content: { 'application/json': { schema: z.object({ error: z.string() }) } } },
    },
  });

  // Ces deux routes ouvrent des sessions côté Stripe : on les bride comme les
  // autres actions sensibles, un clic répété ne devant pas créer dix sessions.
  router.use(`${GUARDED}/checkout`, rateLimit(dashboardSensitiveRateLimiter, 10, 60 * 1000));
  router.use(`${GUARDED}/portal`, rateLimit(dashboardSensitiveRateLimiter, 10, 60 * 1000));

  router.openapi(checkoutRoute, async (c) => {
    if (!isBillingEnabled()) return c.json({ error: 'Facturation non configurée sur cette instance.' }, 503);

    const { guildId } = c.req.valid('param');
    const { plan, interval, referralCode } = c.req.valid('json');
    const auth = c.var.auth;

    const guild = await prisma.guild.findUnique({
      where: { id: guildId },
      select: { stripeCustomerId: true, stripeSubscriptionStatus: true, ...DISCORD_COVERAGE_SELECT },
    });

    // Un abonnement encore vivant, même impayé, se gère dans le portail Stripe
    // (offre, prorata, régularisation) : un second serait payé en double.
    if (LIVE_STATUSES.has(guild?.stripeSubscriptionStatus ?? '')) {
      return c.json({ error: 'Ce serveur a déjà un abonnement en cours : gère-le depuis le portail de facturation.' }, 409);
    }
    if (hasDiscordCoverage(guild)) {
      return c.json({ error: "Ce serveur a déjà Plus par un abonnement Discord : résilie-le d'abord dans Discord." }, 409);
    }

    const discordGuild = client.guilds.cache.get(guildId) ?? null;

    // La requête vient du navigateur et se rejoue : on revérifie que l'offre
    // demandée est bien celle qui se vend.
    const memberCount = discordGuild?.memberCount ?? null;
    if (!canPurchasePlan(plan as PlanKey, memberCount)) {
      const expected = getPlanDefinition(planForMemberCount(memberCount));
      return c.json(
        {
          error: `Cette offre n'est plus vendue : choisis l'offre ${expected.name}.`,
        },
        409,
      );
    }

    // Le parrainage ne vaut que pour une première souscription : un code
    // refusé est dit tout de suite, plutôt qu'un paiement plein tarif surprise.
    let referral: string | null = null;
    if (referralCode) {
      const resolved = await resolveReferralCode(referralCode, auth.userId);
      if (!resolved.ok) {
        return c.json({ error: resolved.reason === 'own_code'
          ? "C'est ton propre code de parrainage : il sert à ceux que tu invites."
          : "Ce code de parrainage n'existe pas. Vérifie la saisie : les codes ne contiennent ni O, ni I, ni S." }, 400);
      }
      const eligibility = await checkTrialEligibility(guildId, auth.userId, plan as PlanKey);
      if (!eligibility.eligible) {
        return c.json({ error: "Le parrainage s'applique à une première souscription : ce serveur ou ton compte en a déjà profité." }, 400);
      }
      referral = resolved.code;
    }

    try {
      const customerId = await ensureCustomer(guildId, guild?.stripeCustomerId ?? null, {
        guildName: discordGuild?.name,
        ownerId: discordGuild?.ownerId,
      });

      // Écrit avant la redirection : si l'utilisateur abandonne le paiement, le
      // client Stripe existe déjà et sera réutilisé au lieu d'en créer un second.
      // `billingOwnerId` : celui qui engage la dépense garde l'accès à la page
      // de facturation même s'il perd ses droits d'administration Discord.
      await prisma.guild.upsert({
        where: { id: guildId },
        update: { stripeCustomerId: customerId, billingOwnerId: auth.userId },
        create: { id: guildId, stripeCustomerId: customerId, billingOwnerId: auth.userId },
      });

      // Essai gratuit de 15 jours offert à toute première souscription éligible
      // (code de parrainage ou essai standard). La réservation en base garantit
      // l'unicité « une fois par compte Discord / serveur ».
      const trialEligibility = referral
        ? { eligible: true }
        : await checkTrialEligibility(guildId, auth.userId, plan as PlanKey);
      const trialReserved =
        trialEligibility.eligible &&
        (await reserveTrial(guildId, auth.userId, plan as PlanKey, interval, referral ?? 'DIRECT'));

      let session: { id: string; url: string };
      try {
        session = await createCheckoutSession({
          guildId,
          customerId,
          plan: plan as PlanKey,
          interval,
          initiatedBy: auth.userId,
          trialDays: trialReserved ? TRIAL_DAYS : 0,
          referralDiscount: referral !== null && trialReserved,
        });
      } catch (err) {
        // Stripe n'a pas ouvert la page : l'essai n'a jamais démarré, la
        // réservation ne doit pas rester posée.
        if (trialReserved) await releaseTrialReservation({ discordUserId: auth.userId });
        throw err;
      }

      if (trialReserved) await attachTrialSession(auth.userId, session.id);

      // Haut du tunnel de paiement. Enregistre ici et non a la reception du
      // webhook : ce qui interesse, c'est justement l'ecart entre les sessions
      // ouvertes et celles qui aboutissent.
      trackAcquisitionStep({
        step: 'checkout_started',
        guildId,
        discordUserId: auth.userId,
        metadata: { plan, interval, trialReserved, referralCode: referral, sessionId: session.id },
      });
      if (trialReserved) {
        trackAcquisitionStep({
          step: 'trial_reserved',
          guildId,
          discordUserId: auth.userId,
          metadata: { plan, interval },
        });
      }

      return c.json({ url: session.url }, 200);
    } catch (err) {
      logger.error('Billing', `Ouverture du paiement impossible pour ${guildId}:`, err);
      throw new HTTPException(502, { message: "Stripe n'a pas pu ouvrir la page de paiement." });
    }
  });

  // ─── Portail client (factures, moyen de paiement, résiliation) ─────────────

  const portalRoute = createRoute({
    method: 'post',
    path: `${BASE}/portal`,
    summary: 'Ouvre le portail client Stripe',
    tags: ['Billing'],
    request: { params: z.object({ guildId: z.string() }) },
    responses: {
      200: { description: 'URL du portail', content: { 'application/json': { schema: z.object({ url: z.string() }) } } },
      404: { description: 'Aucun client Stripe', content: { 'application/json': { schema: z.object({ error: z.string() }) } } },
      503: { description: 'Facturation non configurée', content: { 'application/json': { schema: z.object({ error: z.string() }) } } },
    },
  });

  router.openapi(portalRoute, async (c) => {
    if (!isBillingEnabled()) return c.json({ error: 'Facturation non configurée sur cette instance.' }, 503);

    const { guildId } = c.req.valid('param');
    const guild = await prisma.guild.findUnique({
      where: { id: guildId },
      select: { stripeCustomerId: true, stripeSubscriptionId: true },
    });

    if (!guild?.stripeCustomerId) {
      return c.json({ error: "Ce serveur n'a jamais souscrit d'abonnement." }, 404);
    }

    await forgetCard(guild.stripeSubscriptionId);
    try {
      const url = await createPortalSession(guildId, guild.stripeCustomerId);
      return c.json({ url }, 200);
    } catch (err) {
      logger.error('Billing', `Ouverture du portail impossible pour ${guildId}:`, err);
      throw new HTTPException(502, { message: "Stripe n'a pas pu ouvrir le portail client." });
    }
  });

  // ─── Transfert de l'abonnement vers un autre serveur ──────────────────────

  router.use(`${GUARDED}/transfer`, rateLimit(dashboardSensitiveRateLimiter, 5, 60 * 1000));

  const transferRoute = createRoute({
    method: 'post',
    path: `${BASE}/transfer`,
    summary: "Déplace l'abonnement vers un autre serveur",
    tags: ['Billing'],
    request: {
      params: z.object({ guildId: z.string() }),
      body: { content: { 'application/json': { schema: z.object({ targetGuildId: z.string().regex(/^\d{15,25}$/) }) } } },
    },
    responses: { 200: { description: 'Abonnement transféré', content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } } } },
  });

  router.openapi(transferRoute, async (c) => {
    const { guildId } = c.req.valid('param');
    const { targetGuildId } = c.req.valid('json');
    const userId = c.var.auth.userId;

    // L'appelant doit pouvoir administrer aussi le serveur cible : sans cela,
    // n'importe quel administrateur pourrait loger son abonnement chez un tiers.
    const target = client.guilds.cache.get(targetGuildId) ?? (await client.guilds.fetch(targetGuildId).catch(() => null));
    if (!target) {
      throw new HTTPException(404, { message: 'Serveur introuvable ou Kotbo n\'y est pas présent.' });
    }
    // 1) L'appelant est-il sur le serveur ? 2) Y est-il administrateur ?
    const member = await target.members.fetch(userId).catch(() => null);
    if (!member) {
      throw new HTTPException(403, { message: "Tu n'es pas membre du serveur de destination." });
    }
    if (member.id !== target.ownerId && !member.permissions.has('Administrator') && !member.permissions.has('ManageGuild')) {
      throw new HTTPException(403, { message: "Tu dois administrer le serveur de destination." });
    }

    try {
      await transferSubscription(guildId, targetGuildId, userId);
      return c.json({ ok: true as const }, 200);
    } catch (err) {
      if (err instanceof TransferError) throw new HTTPException(err.status, { message: err.message });
      logger.error('Billing', `Transfert ${guildId} -> ${targetGuildId} impossible :`, err);
      throw new HTTPException(502, { message: "Le transfert n'a pas pu aboutir." });
    }
  });

  // ─── Ouverture de la facturation au staff ─────────────────────────────────

  const staffAccessRoute = createRoute({
    method: 'patch',
    path: `${BASE}/staff-access`,
    summary: 'Ouvre ou ferme la facturation au staff du serveur',
    tags: ['Billing'],
    request: {
      params: z.object({ guildId: z.string() }),
      body: { content: { 'application/json': { schema: z.object({ enabled: z.boolean() }) } } },
    },
    responses: {
      200: {
        description: 'Réglage enregistré',
        content: { 'application/json': { schema: z.object({ staffAccess: z.boolean() }) } },
      },
    },
  });

  router.openapi(staffAccessRoute, async (c) => {
    const { guildId } = c.req.valid('param');
    const { enabled } = c.req.valid('json');

    await prisma.guild.upsert({
      where: { id: guildId },
      update: { billingStaffAccess: enabled },
      create: { id: guildId, billingStaffAccess: enabled },
    });

    logger.info('Billing', `Facturation ${enabled ? 'ouverte' : 'refermée'} au staff de ${guildId}.`);
    return c.json({ staffAccess: enabled }, 200);
  });

  // ─── Offrir Kotbo ─────────────────────────────────────────────────────────

  /** Durées proposées, telles que le registre les déclare. */
  const GiftMonths = z
    .number()
    .int()
    .refine((value) => isGiftDuration(value), { message: 'Durée de cadeau invalide.' });

  const giftCheckoutRoute = createRoute({
    method: 'post',
    path: `${BASE}/gift/checkout`,
    summary: "Ouvre le paiement d'un cadeau",
    tags: ['Billing'],
    request: {
      params: z.object({ guildId: z.string() }),
      body: {
        content: {
          'application/json': {
            schema: z.object({
              months: GiftMonths,
              // Offre offerte. Ignorée quand un serveur destinataire est
              // désigné : c'est alors sa taille qui décide.
              plan: PurchasablePlan.optional(),
              // Serveur destinataire, ou omis pour un code à transmettre.
              targetGuildId: z.string().optional(),
              note: z.string().max(200).optional(),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'URL de paiement',
        content: { 'application/json': { schema: z.object({ url: z.string(), amountCents: z.number() }) } },
      },
      400: {
        description: 'Demande invalide',
        content: { 'application/json': { schema: z.object({ error: z.string() }) } },
      },
      503: {
        description: 'Facturation non configurée',
        content: { 'application/json': { schema: z.object({ error: z.string() }) } },
      },
    },
  });

  router.use(`${GUARDED}/gift/checkout`, rateLimit(dashboardSensitiveRateLimiter, 10, 60 * 1000));
  router.use(`${GUARDED}/gift/redeem`, rateLimit(dashboardSensitiveRateLimiter, 10, 60 * 1000));

  router.openapi(giftCheckoutRoute, async (c) => {
    if (!isBillingEnabled()) return c.json({ error: 'Facturation non configurée sur cette instance.' }, 503);

    const { guildId } = c.req.valid('param');
    // `plan` reste accepté pour les anciens clients, mais seule Plus s'offre.
    const { months, targetGuildId, note } = c.req.valid('json');

    // Cadeau destiné à un serveur précis : le bot doit y être présent, sans
    // quoi il n'y a pas de serveur à créditer.
    if (targetGuildId && !client.guilds.cache.get(targetGuildId)) {
      return c.json(
        { error: "Kotbo n'est pas présent sur ce serveur : invitez-le avant de lui offrir une offre." },
        400,
      );
    }
    const giftPlan: PlanKey = planForMemberCount();

    if (!giftPriceCents(giftPlan, months)) {
      return c.json({ error: 'Cette offre ne peut pas être offerte.' }, 400);
    }

    try {
      const result = await createGiftCheckout({
        plan: giftPlan,
        months,
        purchasedById: c.var.auth.userId,
        purchasedFromGuildId: guildId,
        targetGuildId: targetGuildId ?? null,
        note: note ?? null,
      });
      return c.json({ url: result.url, amountCents: result.amountCents }, 200);
    } catch (err) {
      logger.error('Billing', `Ouverture du paiement d'un cadeau impossible pour ${c.var.auth.userId}:`, err);
      throw new HTTPException(502, { message: "Stripe n'a pas pu ouvrir la page de paiement." });
    }
  });

  // ─── Activation d'un code cadeau ──────────────────────────────────────────

  const giftRedeemRoute = createRoute({
    method: 'post',
    path: `${BASE}/gift/redeem`,
    summary: 'Active un code cadeau sur ce serveur',
    tags: ['Billing'],
    request: {
      params: z.object({ guildId: z.string() }),
      body: { content: { 'application/json': { schema: z.object({ code: z.string().min(4).max(40) }) } } },
    },
    responses: {
      200: {
        description: 'Cadeau activé',
        content: {
          'application/json': {
            schema: z.object({
              plan: z.enum(PLAN_KEYS),
              months: z.number(),
              expiresAt: z.string().nullable(),
              message: z.string(),
            }),
          },
        },
      },
      400: {
        description: 'Code refusé',
        content: { 'application/json': { schema: z.object({ error: z.string() }) } },
      },
    },
  });

  /**
   * Messages de refus. Écrits ici plutôt que renvoyés bruts : « plan_below_tier »
   * ne dit rien à l'administrateur qui vient de recevoir un code d'un ami.
   */
  const REDEEM_ERRORS: Record<string, string> = {
    unknown_code: "Ce code n'existe pas. Vérifiez la saisie : les codes ne contiennent ni O, ni I, ni S.",
    not_paid: "Ce code n'est pas encore payé. Réessayez dans un instant.",
    already_used: 'Ce code a déjà été utilisé.',
    guild_has_subscription:
      "Ce serveur a un abonnement en cours : résiliez-le d'abord, le code restera valable.",
    plan_below_tier: 'Ce code porte une offre trop petite pour la taille de ce serveur.',
  };

  router.openapi(giftRedeemRoute, async (c) => {
    const { guildId } = c.req.valid('param');
    const { code } = c.req.valid('json');

    const memberCount = client.guilds.cache.get(guildId)?.memberCount ?? null;
    const result = await redeemGiftCode(code, guildId, c.var.auth.userId, memberCount);

    if (!result.ok) {
      const detail =
        result.reason === 'plan_below_tier' && result.requiredPlan
          ? ` Il faut un cadeau ${getPlanDefinition(result.requiredPlan).name}.`
          : '';
      return c.json({ error: `${REDEEM_ERRORS[result.reason] ?? 'Code refusé.'}${detail}` }, 400);
    }

    const { application, gift } = result;
    return c.json(
      {
        plan: application.plan,
        months: application.months,
        expiresAt: application.expiresAt?.toISOString() ?? null,
        message: application.keptPermanentAccess
          ? `Offre ${gift.planName} activée. Ce serveur a déjà un accès sans expiration : aucune date n'a été posée.`
          : `Offre ${gift.planName} activée pour ${application.months} mois.`,
      },
      200,
    );
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Multi-serveurs publics (Associations / Réseaux)
  // ═══════════════════════════════════════════════════════════════════════════

  // Un serveur rattaché partage les données du réseau mais ne le modifie pas.
  const PRIMARY_ONLY = 'Seul le serveur principal peut modifier le réseau.';

  router.get(`${GUARDED}/network`, async (c) => {
    const guildId = c.req.param('guildId')!;
    const membership = await prisma.guildNetworkMember.findFirst({
      where: { guildId },
      include: {
        network: {
          include: {
            members: { orderBy: { addedAt: 'asc' } },
          },
        },
      },
    });
    const network = membership?.network ?? null;
    return c.json({
      canEdit: !membership || membership.role === 'PRIMARY',
      network: network
        ? {
            id: network.id,
            name: network.name,
            planKey: network.planKey,
            maxGuilds: network.maxGuilds,
            billingStatus: network.billingStatus,
            members: network.members.map((m) => {
              const g = client.guilds.cache.get(m.guildId);
              return {
                guildId: m.guildId,
                // `Guild` n'a pas de nom en base : seul le cache Discord le connaît.
                name: g?.name ?? m.guildId,
                iconUrl: g?.iconURL({ size: 64, extension: 'png' }) ?? null,
                role: m.role,
                localGroups: m.localGroups,
                addedAt: m.addedAt.toISOString(),
              };
            }),
          }
        : null,
    });
  });

  router.post(`${GUARDED}/network`, async (c) => {
    const guildId = c.req.param('guildId')!;
    const userId = c.var.auth.userId;
    const raw = await c.req.json().catch(() => ({})) as { name?: string };
    const name = raw.name?.trim().slice(0, 80) || 'Réseau multi-serveurs';

    const existing = await prisma.guildNetworkMember.findFirst({ where: { guildId } });
    if (existing) {
      if (existing.role !== 'PRIMARY') return c.json({ error: PRIMARY_ONLY }, 403);
      const updated = await prisma.guildNetwork.update({
        where: { id: existing.networkId },
        data: { name },
      });
      return c.json({ network: updated });
    }

    // Le serveur principal doit avoir une offre payante (Plus, Pro, Ultimate ou sur mesure).
    if ((await getGuildPlan(guildId)) === 'FREE') {
      return c.json({ error: 'Le réseau de serveurs demande l’offre Plus (ou sur mesure) sur le serveur principal.' }, 402);
    }

    const created = await prisma.guildNetwork.create({
      data: {
        name,
        ownerUserId: userId,
        members: {
          create: {
            guildId,
            role: 'PRIMARY',
            addedById: userId,
          },
        },
      },
    });
    return c.json({ network: created }, 201);
  });

  router.post(`${GUARDED}/network/guilds`, async (c) => {
    const guildId = c.req.param('guildId')!;
    const userId = c.var.auth.userId;
    const raw = await c.req.json().catch(() => ({})) as { targetGuildId?: string; mode?: string };
    const targetGuildId = raw.targetGuildId?.trim() ?? '';
    // merge : les données du sous-serveur rejoignent le principal ; fresh : on repart du principal.
    const mode = raw.mode === 'fresh' ? 'fresh' : 'merge';
    if (!/^\d{17,20}$/.test(targetGuildId)) {
      return c.json({ error: 'Identifiant de serveur invalide.' }, 400);
    }

    const membership = await prisma.guildNetworkMember.findFirst({
      where: { guildId },
      include: { network: { include: { members: true } } },
    });
    if (!membership) {
      return c.json({ error: "Créez d'abord le réseau sur ce serveur." }, 404);
    }
    if (membership.role !== 'PRIMARY') return c.json({ error: PRIMARY_ONLY }, 403);
    if (membership.network.members.length >= membership.network.maxGuilds) {
      return c.json({ error: `Limite atteinte (${membership.network.maxGuilds} serveurs max).` }, 400);
    }

    const already = await prisma.guildNetworkMember.findFirst({ where: { guildId: targetGuildId } });
    if (already) {
      return c.json({ error: 'Ce serveur appartient déjà à un réseau.' }, 409);
    }

    const targetAccess = await resolveDashboardAccess(client, targetGuildId, userId);
    if (!targetAccess.canManageSettings) {
      return c.json({ error: 'Vous devez administrer le serveur à rattacher.' }, 403);
    }

    // Chaque sous-serveur doit lui aussi avoir une offre payante (Plus, Pro, Ultimate ou sur mesure).
    if ((await getGuildPlan(targetGuildId)) === 'FREE') {
      return c.json({ error: 'Le serveur à rattacher doit avoir l’offre Plus (ou sur mesure).' }, 402);
    }

    // La fusion doit précéder le rattachement : ensuite, la redirection s'applique.
    const primary = await prisma.guildNetworkMember.findFirst({
      where: { networkId: membership.networkId, role: 'PRIMARY' },
      select: { guildId: true },
    });
    const merge = mode === 'merge' && primary
      ? await mergeGuildIntoPrimary(targetGuildId, primary.guildId)
      : null;

    await prisma.guildNetworkMember.create({
      data: {
        networkId: membership.networkId,
        guildId: targetGuildId,
        role: 'MEMBER',
        addedById: userId,
      },
    });
    invalidateNetworkScope();

    return c.json({ ok: true, mode, merge }, 201);
  });

  // Ce qu'un serveur rattaché partage avec le principal, groupe par groupe.
  router.patch(`${GUARDED}/network/guilds/:targetGuildId`, async (c) => {
    const guildId = c.req.param('guildId')!;
    const targetGuildId = c.req.param('targetGuildId')!;
    const raw = await c.req.json().catch(() => ({})) as { group?: string; synced?: boolean; mode?: string };
    const group = raw.group ?? '';
    if (!Object.hasOwn(SYNC_GROUPS, group) || typeof raw.synced !== 'boolean') {
      return c.json({ error: 'Réglage de synchronisation invalide.' }, 400);
    }
    const membership = await prisma.guildNetworkMember.findFirst({ where: { guildId } });
    if (!membership) return c.json({ error: 'Réseau introuvable.' }, 404);
    if (membership.role !== 'PRIMARY') return c.json({ error: PRIMARY_ONLY }, 403);
    const target = await prisma.guildNetworkMember.findFirst({
      where: { networkId: membership.networkId, guildId: targetGuildId, role: 'MEMBER' },
    });
    if (!target) return c.json({ error: 'Réseau introuvable.' }, 404);
    if (!(await resolveDashboardAccess(client, targetGuildId, c.var.auth.userId)).canManageSettings) {
      return c.json({ error: 'Vous devez administrer le serveur à rattacher.' }, 403);
    }

    // La fusion précède le réglage : ensuite, la redirection s'applique. Elle est irréversible.
    const merge = raw.synced && raw.mode === 'merge' && target.localGroups.includes(group)
      ? await mergeGuildIntoPrimary(targetGuildId, guildId, SYNC_GROUPS[group])
      : null;
    const others = target.localGroups.filter((g) => g !== group);
    await prisma.guildNetworkMember.update({
      where: { id: target.id },
      data: { localGroups: raw.synced ? others : [...others, group] },
    });
    invalidateNetworkScope();
    return c.json({ ok: true, merge });
  });

  router.delete(`${GUARDED}/network/guilds/:targetGuildId`, async (c) => {
    const guildId = c.req.param('guildId')!;
    const targetGuildId = c.req.param('targetGuildId')!;
    const membership = await prisma.guildNetworkMember.findFirst({ where: { guildId } });
    if (!membership) return c.json({ error: 'Réseau introuvable.' }, 404);
    // Seule exception : un serveur rattaché peut se retirer lui-même.
    if (membership.role !== 'PRIMARY' && targetGuildId !== guildId) return c.json({ error: PRIMARY_ONLY }, 403);
    if (membership.role === 'PRIMARY' && targetGuildId === guildId) {
      return c.json({ error: 'Impossible de retirer le serveur principal.' }, 400);
    }

    await prisma.guildNetworkMember.deleteMany({
      where: { networkId: membership.networkId, guildId: targetGuildId },
    });
    invalidateNetworkScope();
    return c.json({ ok: true });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Vue d'ensemble : tous les serveurs que l'utilisateur paye
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Hors `GUARDED` : elle ne dépend d'aucun serveur, seulement du payeur
   * (`billingOwnerId`) ; on ne liste donc que ce que l'appelant a lui-même engagé.
   * Les montants sont ceux du catalogue : un code de parrainage ou une remise
   * Stripe n'y apparaît pas (shortcut: lire l'abonnement Stripe si on veut le réel).
   */
  router.get('/api/dashboard/billing/overview', requireAuth, async (c) => {
    const userId = c.var.auth.userId;
    const rows = await prisma.guild.findMany({
      where: {
        billingOwnerId: userId,
        OR: [{ plan: { not: 'FREE' } }, { stripeSubscriptionId: { not: null } }],
      },
      select: {
        id: true,
        plan: true,
        stripePriceId: true,
        stripeSubscriptionStatus: true,
        stripeCurrentPeriodEnd: true,
        stripeCancelAtPeriodEnd: true,
        accessExpiresAt: true,
        stripeCustomerId: true,
      },
    });

    // Le réseau est un plus : si ses tables manquent, la liste doit quand même s'afficher.
    const networkOf = new Map<string, { name: string; role: string }>();
    try {
      const memberships = await prisma.guildNetworkMember.findMany({
        where: { guildId: { in: rows.map((r) => r.id) } },
        select: { guildId: true, role: true, network: { select: { name: true } } },
      });
      for (const m of memberships) networkOf.set(m.guildId, { name: m.network.name, role: m.role });
    } catch (err) {
      logger.warn('Billing', 'Réseaux illisibles dans la vue d\'ensemble :', err);
    }

    let totalMonthlyCents = 0;
    const guilds = rows.map((row) => {
      const plan = normalizePlanKey(row.plan);
      const live = LIVE_STATUSES.has(row.stripeSubscriptionStatus ?? '');
      const interval = row.stripePriceId ? planForPriceId(row.stripePriceId)?.interval ?? null : null;
      // Rien n'est débité sans abonnement Stripe en cours (cadeau, accès offert).
      const amountCents = live && interval ? getPlanDefinition(plan).displayPriceCents?.[interval] ?? 0 : 0;
      const monthlyCents = interval === 'year' ? Math.round(amountCents / 12) : amountCents;
      // Une résiliation demandée ne reviendra pas : elle ne compte plus dans le mensuel.
      if (!row.stripeCancelAtPeriodEnd) totalMonthlyCents += monthlyCents;
      const cached = client.guilds.cache.get(row.id);
      return {
        guildId: row.id,
        name: cached?.name ?? row.id,
        iconUrl: cached?.iconURL({ size: 64, extension: 'png' }) ?? null,
        plan,
        planName: getPlanDefinition(plan).name,
        status: row.stripeSubscriptionStatus ?? null,
        interval,
        amountCents,
        currentPeriodEnd: row.stripeCurrentPeriodEnd?.toISOString() ?? null,
        cancelAtPeriodEnd: row.stripeCancelAtPeriodEnd,
        accessExpiresAt: row.accessExpiresAt?.toISOString() ?? null,
        network: networkOf.get(row.id) ?? null,
        // Factures et résiliation restent accessibles par le portail, même
        // quand le serveur ne s'ouvre plus dans le dashboard.
        hasPortal: Boolean(row.stripeCustomerId),
      };
    });

    guilds.sort((a, b) => a.name.localeCompare(b.name));
    return c.json({ guilds, totalMonthlyCents });
  });

  /**
   * Portail Stripe d'un serveur que l'appelant paie, hors `GUARDED` : un bot
   * retiré du serveur, ou un payeur qui l'a quitté, ne doit pas l'empêcher de
   * consulter ses factures ni de résilier. Seul le payeur y a droit ; tout
   * autre compte reçoit la même réponse qu'un serveur inconnu.
   */
  const OWNED_PORTAL = '/api/dashboard/billing/owned/:guildId/portal';
  router.use(OWNED_PORTAL, rateLimit(dashboardSensitiveRateLimiter, 10, 60 * 1000));
  router.post(OWNED_PORTAL, requireAuth, async (c) => {
    if (!isBillingEnabled()) return c.json({ error: 'Facturation non configurée sur cette instance.' }, 503);

    const guildId = c.req.param('guildId');
    const guild = await prisma.guild.findUnique({
      where: { id: guildId },
      select: { billingOwnerId: true, stripeCustomerId: true, stripeSubscriptionId: true },
    });
    if (!guild?.stripeCustomerId || guild.billingOwnerId !== c.var.auth.userId) {
      return c.json({ error: "Aucun abonnement à ton nom sur ce serveur." }, 404);
    }
    await forgetCard(guild.stripeSubscriptionId);

    try {
      const url = await createPortalSession(guildId, guild.stripeCustomerId);
      return c.json({ url }, 200);
    } catch (err) {
      logger.error('Billing', `Ouverture du portail impossible pour ${guildId}:`, err);
      throw new HTTPException(502, { message: "Stripe n'a pas pu ouvrir le portail client." });
    }
  });

  return router;
}
