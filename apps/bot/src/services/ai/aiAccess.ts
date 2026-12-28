/**
 * Point de passage de toute demande d'IA : offre, clé choisie pour le module,
 * plafonds horaire et mensuel, et messages d'échec.
 */
import type { z } from 'zod/v4';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { openSecret } from '../../utils/secretBox.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { checkSharedRateLimit } from '../../api/shared/rateLimit.js';
import { getGuildPlan } from '../system/planService.js';
import type { BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { AiProviderError, generateJson, generateText, type AiCredentials, type AiProvider, type AiRequest } from './providers.js';

export const AI_MODULES = ['tickets', 'analytics', 'level_import', 'moderation', 'management', 'writing'] as const;
export type AiModule = (typeof AI_MODULES)[number];

/** `kotbo`, `off`, ou l'id d'une clé du serveur. Analytics, modération et gestion envoient au fournisseur des données sur les membres : éteints tant qu'on ne les allume pas. */
const DEFAULT_CHOICES: Record<AiModule, string> = { tickets: 'kotbo', analytics: 'off', level_import: 'kotbo', moderation: 'off', management: 'off', writing: 'kotbo' };
export const KOTBO_HOURLY_LIMITS: Record<AiModule, number> = { tickets: 30, analytics: 20, level_import: 20, moderation: 20, management: 20, writing: 20 };

const fallbackUsage = new Map<string, number[]>();

export function readChoices(raw: unknown): Record<AiModule, string> {
  const stored = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(
    AI_MODULES.map((module) => [module, typeof stored[module] === 'string' ? stored[module] : DEFAULT_CHOICES[module]]),
  ) as Record<AiModule, string>;
}

export const currentMonthKey = () => new Date().toISOString().slice(0, 7);

export async function getModuleChoice(guildId: string, module: AiModule): Promise<string> {
  const guild = await prisma.guild.findUnique({ where: { id: guildId }, select: { aiModules: true } });
  return readChoices(guild?.aiModules)[module];
}

export const hasOwnAiKey = async (guildId: string, module: AiModule) => !['kotbo', 'off'].includes(await getModuleChoice(guildId, module));

export type AiAccess = AiCredentials & { ownKey: boolean };

export async function resolveAiAccess(
  guildId: string,
  module: AiModule,
  locale: BotLocale,
  { requireOwnKey = false }: { requireOwnKey?: boolean } = {},
): Promise<AiAccess> {
  if ((await getGuildPlan(guildId)) === 'FREE') throw new UserFacingError(m.tkai_err_plan({}, { locale }));
  const choice = await getModuleChoice(guildId, module);
  if (choice === 'off') throw new UserFacingError(m.ai_err_module_off({}, { locale }));

  const key = choice === 'kotbo' ? null : await prisma.guildAiKey.findFirst({ where: { id: choice, guildId } });
  // Une clé choisie mais disparue ou illisible ne se remplace pas en silence par celle de Kotbo : le coût changerait de main.
  const apiKey = key ? openSecret(key.keyEnc) : null;
  if (choice !== 'kotbo' && !apiKey) throw new UserFacingError(m.tkai_err_key_invalid({}, { locale }));
  if (requireOwnKey && !key) throw new UserFacingError(m.tkai_err_key_needed({}, { locale }));
  if (!key && !process.env.ANTHROPIC_API_KEY) throw new UserFacingError(m.tkai_err_unconfigured({}, { locale }));

  const limit = key ? key.hourlyLimit : KOTBO_HOURLY_LIMITS[module];
  const bucket = `ai:${guildId}:${key ? key.id : `kotbo:${module}`}`;
  if (!(await checkSharedRateLimit(bucket, limit, 60 * 60_000, fallbackUsage))) {
    throw new UserFacingError(m.tkai_err_rate({ max: limit }, { locale }));
  }

  const keyRef = key?.id ?? 'kotbo';
  const monthKey = currentMonthKey();
  const { count } = await prisma.guildAiUsage.upsert({
    where: { guildId_keyRef_monthKey: { guildId, keyRef, monthKey } },
    create: { guildId, keyRef, monthKey, count: 1 },
    update: { count: { increment: 1 } },
  });
  if (key?.monthlyLimit && count > key.monthlyLimit) throw new UserFacingError(m.ai_err_month({ max: key.monthlyLimit }, { locale }));

  return { provider: (key?.provider ?? 'anthropic') as AiProvider, apiKey, model: key?.model ?? null, ownKey: !!key };
}

/** Échec du fournisseur dit à l'utilisateur, hors tickets qui ont leurs propres phrases. */
function aiError(err: unknown, locale: BotLocale): UserFacingError {
  if (err instanceof UserFacingError) return err;
  const kind = err instanceof AiProviderError ? err.kind : null;
  if (kind === 'auth') return new UserFacingError(m.tkai_err_key_invalid({}, { locale }));
  if (kind === 'busy') return new UserFacingError(m.tkai_err_busy({}, { locale }));
  if (kind === 'refused') return new UserFacingError(m.ai_err_refused({}, { locale }));
  if (kind === 'truncated') return new UserFacingError(m.ai_err_truncated({}, { locale }));
  if (kind === 'bad_request') {
    logger.warn('AI', 'Demande refusée par le fournisseur', err);
    return new UserFacingError(m.ai_err_model({}, { locale }));
  }
  logger.warn('AI', 'Demande d’IA en échec', err);
  return new UserFacingError(m.ai_err_failed({}, { locale }));
}

export const askAiText = (access: AiAccess, request: AiRequest, locale: BotLocale): Promise<string> =>
  generateText(access, request).catch((err: unknown) => { throw aiError(err, locale); });

export const askAiJson = <T>(access: AiAccess, request: AiRequest, schema: z.ZodType<T>, locale: BotLocale): Promise<T> =>
  generateJson(access, request, schema).catch((err: unknown) => { throw aiError(err, locale); });
