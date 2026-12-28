/**
 * Fonctionnalités IA du serveur : ses clés API et le choix fait pour chaque
 * module. Réservé aux administrateurs du dashboard. Une clé est vérifiée auprès
 * du fournisseur avant d'être enregistrée, chiffrée ; elle ne ressort jamais.
 */
import { Hono, type Context } from 'hono';
import type { Client } from 'discord.js';
import prisma from '../../../utils/db.js';
import { errorMessage } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { SecretBoxUnavailableError, openSecret, sealSecret } from '../../../utils/secretBox.js';
import { AI_MODULES, KOTBO_HOURLY_LIMITS, currentMonthKey, readChoices, type AiModule } from '../../../services/ai/aiAccess.js';
import { AI_PROVIDERS, AiProviderError, isAnthropicKeyShape, listModels, type AiProvider } from '../../../services/ai/providers.js';
import { getGuildPlan } from '../../../services/system/planService.js';
import { getGuildName, pushAudit } from '../../shared.js';
import { checkRateLimit } from '../../shared/rateLimit.js';
import { auditUserOf, fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';

const limiter = new Map<string, number[]>();
const MAX_KEYS = 10;
const MAX_HOURLY = 5000;
const MAX_MONTHLY = 1_000_000;

const clampInt = (value: unknown, min: number, max: number): number | null => {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

export function createAiSettingsRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId/ai';
  const gate = guildRoute(client);

  const adminOnly = (c: Context) =>
    c.var.effectiveAccess.level === 'admin' ? null : send(c, { error: 'Réservé aux administrateurs du dashboard.' }, 403);

  const view = async (guildId: string) => {
    const [guild, keys, usage, plan] = await Promise.all([
      prisma.guild.findUnique({ where: { id: guildId }, select: { aiModules: true } }),
      prisma.guildAiKey.findMany({
        where: { guildId },
        orderBy: { createdAt: 'asc' },
        select: { id: true, label: true, provider: true, model: true, hourlyLimit: true, monthlyLimit: true },
      }),
      prisma.guildAiUsage.findMany({ where: { guildId, monthKey: currentMonthKey() } }),
      getGuildPlan(guildId),
    ]);
    const used = new Map(usage.map((row) => [row.keyRef, row.count]));
    return {
      planOk: plan !== 'FREE',
      kotboAvailable: !!process.env.ANTHROPIC_API_KEY,
      kotboHourlyLimits: KOTBO_HOURLY_LIMITS,
      kotboUsed: used.get('kotbo') ?? 0,
      providers: AI_PROVIDERS,
      modules: readChoices(guild?.aiModules),
      keys: keys.map((key) => ({
        ...key,
        // Les demandes refusées au plafond sont comptées aussi : on n'affiche pas plus que lui.
        usedThisMonth: key.monthlyLimit ? Math.min(used.get(key.id) ?? 0, key.monthlyLimit) : used.get(key.id) ?? 0,
      })),
    };
  };

  const audit = (c: Context, action: string) =>
    pushAudit(c.req.param('guildId')!, {
      user: auditUserOf(c),
      action,
      context: getGuildName(client, c.req.param('guildId')!),
      module: 'Dashboard',
      eventType: 'Settings',
      details: '',
      channelId: null,
    }).catch((err) => logger.warn('AiAPI', `Journal non écrit : ${errorMessage(err)}`));

  /** Écrit un choix ; sans clé du serveur sur les tickets, la réponse automatique n'a plus le droit de tourner. */
  const saveChoices = (guildId: string, choices: Partial<Record<AiModule, string>>) => {
    const ticketsKeepKey = !['kotbo', 'off'].includes(readChoices(choices).tickets);
    return prisma.guild.update({
      where: { id: guildId },
      data: { aiModules: choices, ...(ticketsKeepKey ? {} : { ticketAiAutoReplyEnabled: false }) },
    });
  };
  const storedChoices = async (guildId: string) => {
    const guild = await prisma.guild.findUnique({ where: { id: guildId }, select: { aiModules: true } });
    return { ...((guild?.aiModules ?? {}) as Partial<Record<AiModule, string>>) };
  };

  router.get(base, ...gate, async (c) => adminOnly(c) ?? send(c, await view(c.req.param('guildId')!)));

  router.post(`${base}/keys`, ...gate, async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const guildId = c.req.param('guildId')!;
    if ((await getGuildPlan(guildId)) === 'FREE') return send(c, { error: "L'assistance IA fait partie de l'offre complète." }, 402);
    if (!checkRateLimit(limiter, guildId, 10, 60_000)) return send(c, { error: 'Trop d’essais : réessaie dans une minute.' }, 429);

    const body = (await readBody<{ label?: unknown; provider?: unknown; apiKey?: unknown }>(c)) ?? {};
    const label = String(body.label ?? '').trim().slice(0, 40);
    const provider = String(body.provider ?? 'anthropic') as AiProvider;
    const apiKey = String(body.apiKey ?? '').trim();
    if (!label) return send(c, { error: 'Donne un nom à la clé.' }, 400);
    if (!AI_PROVIDERS.includes(provider)) return send(c, { error: 'Fournisseur inconnu.' }, 400);
    if (provider === 'anthropic' && !isAnthropicKeyShape(apiKey)) {
      return send(c, { error: 'Cette clé n’a pas la forme d’une clé API Anthropic (sk-ant-…).' }, 400);
    }
    if (!/^[\x21-\x7e]{20,300}$/.test(apiKey)) return send(c, { error: 'Cette clé n’a pas la forme d’une clé API.' }, 400);
    if ((await prisma.guildAiKey.count({ where: { guildId } })) >= MAX_KEYS) {
      return send(c, { error: 'Nombre maximum de clés atteint.' }, 400);
    }

    try {
      await listModels({ provider, apiKey, model: null });
    } catch (err) {
      if (err instanceof AiProviderError && err.kind === 'auth') return send(c, { error: 'Le fournisseur refuse cette clé.' }, 400);
      logger.warn('AiAPI', `Vérification de la clé d'IA impossible : ${errorMessage(err)}`);
      return send(c, { error: 'Impossible de vérifier la clé pour le moment. Réessaie plus tard.' }, 502);
    }

    try {
      await prisma.guildAiKey.create({ data: { guildId, label, provider, keyEnc: sealSecret(apiKey) } });
    } catch (err) {
      if (err instanceof SecretBoxUnavailableError) return send(c, { error: 'Le chiffrement des secrets n’est pas configuré sur cette instance.' }, 503);
      return fail(c, err, "Impossible d'enregistrer la clé", 'AiAPI');
    }
    await audit(c, 'Clé API d’IA enregistrée');
    return send(c, await view(guildId));
  });

  // Les modèles que la clé ouvre : hors Anthropic, le serveur choisit le sien.
  router.get(`${base}/keys/:keyId/models`, ...gate, async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const guildId = c.req.param('guildId')!;
    if (!checkRateLimit(limiter, guildId, 10, 60_000)) return send(c, { error: 'Trop d’essais : réessaie dans une minute.' }, 429);
    const key = await prisma.guildAiKey.findFirst({ where: { id: c.req.param('keyId'), guildId } });
    if (!key) return send(c, { error: 'Clé API introuvable' }, 404);
    const apiKey = openSecret(key.keyEnc);
    if (!apiKey) return send(c, { error: 'Clé secrète illisible' }, 400);
    try {
      return send(c, { models: await listModels({ provider: key.provider as AiProvider, apiKey, model: null }) });
    } catch (err) {
      logger.warn('AiAPI', `Liste des modèles impossible : ${errorMessage(err)}`);
      return send(c, { error: 'Impossible de vérifier la clé pour le moment. Réessaie plus tard.' }, 502);
    }
  });

  router.put(`${base}/keys/:keyId/model`, ...gate, async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const guildId = c.req.param('guildId')!;
    const model = String(((await readBody<{ model?: unknown }>(c)) ?? {}).model ?? '').trim();
    if (!/^[\w./:~-]{1,100}$/.test(model)) return send(c, { error: 'Modèle invalide.' }, 400);
    const { count } = await prisma.guildAiKey.updateMany({
      where: { id: c.req.param('keyId'), guildId, provider: { not: 'anthropic' } },
      data: { model },
    });
    if (!count) return send(c, { error: 'Clé API introuvable' }, 404);
    await audit(c, 'Modèle d’une clé d’IA modifié');
    return send(c, await view(guildId));
  });

  router.put(`${base}/keys/:keyId`, ...gate, async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const guildId = c.req.param('guildId')!;
    const body = (await readBody<{ hourlyLimit?: unknown; monthlyLimit?: unknown }>(c)) ?? {};
    const hourlyLimit = clampInt(body.hourlyLimit, 1, MAX_HOURLY);
    const monthlyLimit = clampInt(body.monthlyLimit, 0, MAX_MONTHLY);
    if (hourlyLimit === null || monthlyLimit === null) return send(c, { error: 'Plafond invalide.' }, 400);
    const { count } = await prisma.guildAiKey.updateMany({ where: { id: c.req.param('keyId'), guildId }, data: { hourlyLimit, monthlyLimit } });
    if (!count) return send(c, { error: 'Clé API introuvable' }, 404);
    await audit(c, 'Plafonds d’une clé d’IA modifiés');
    return send(c, await view(guildId));
  });

  router.delete(`${base}/keys/:keyId`, ...gate, async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const guildId = c.req.param('guildId')!;
    const keyId = c.req.param('keyId');
    const { count } = await prisma.guildAiKey.deleteMany({ where: { id: keyId, guildId } });
    if (!count) return send(c, { error: 'Clé API introuvable' }, 404);
    // Les modules qui l'utilisaient reviennent à leur réglage par défaut.
    const choices = await storedChoices(guildId);
    for (const module of AI_MODULES) if (choices[module] === keyId) delete choices[module];
    await saveChoices(guildId, choices);
    await audit(c, 'Clé API d’IA supprimée');
    return send(c, await view(guildId));
  });

  router.put(`${base}/modules`, ...gate, async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const guildId = c.req.param('guildId')!;
    const body = (await readBody<{ module?: unknown; choice?: unknown }>(c)) ?? {};
    const module = body.module as AiModule;
    const choice = String(body.choice ?? '');
    if (!AI_MODULES.includes(module)) return send(c, { error: 'Module inconnu.' }, 400);
    if (choice !== 'kotbo' && choice !== 'off') {
      const key = await prisma.guildAiKey.findFirst({ where: { id: choice, guildId } });
      if (!key) return send(c, { error: 'Clé API introuvable' }, 404);
      if (key.provider !== 'anthropic' && !key.model) return send(c, { error: 'Choisis d’abord le modèle de cette clé.' }, 400);
    }
    await saveChoices(guildId, { ...(await storedChoices(guildId)), [module]: choice });
    await audit(c, 'Choix d’IA d’un module modifié');
    return send(c, await view(guildId));
  });

  return router;
}
