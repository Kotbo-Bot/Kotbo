/**
 * Fournisseurs de modèles : une même demande (consigne, texte, images, schéma
 * de sortie) traduite pour l'API de chacun. Rien ici ne connaît les serveurs ni
 * leurs plafonds, voir aiAccess.ts.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod/v4';

export const AI_PROVIDERS = ['anthropic'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

const ANTHROPIC_MODEL = 'claude-opus-5-5';

export type AiImage = { media_type: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'; data: string };
export type AiRequest = { system: string; text: string; images?: AiImage[]; maxTokens?: number };
/** `apiKey` nulle : la clé Anthropic de l'instance. */
export type AiCredentials = { provider: AiProvider; apiKey: string | null; model: string | null };

export type AiErrorKind = 'auth' | 'busy' | 'bad_request' | 'refused' | 'truncated' | 'empty';
export class AiProviderError extends Error {
  constructor(readonly kind: AiErrorKind, message: string = kind) {
    super(message);
  }
}

/** Forme d'une clé de l'API Messages. Une clé d'administration d'organisation ne peut pas écrire de message : refusée d'emblée. */
export function isAnthropicKeyShape(key: string): boolean {
  return /^sk-ant-[\w-]{20,300}$/.test(key) && !key.startsWith('sk-ant-admin');
}

const anthropicClient = (cred: AiCredentials) => (cred.apiKey ? new Anthropic({ apiKey: cred.apiKey }) : new Anthropic());

function anthropicParams(request: AiRequest) {
  return {
    model: ANTHROPIC_MODEL,
    max_tokens: request.maxTokens ?? 16000,
    betas: ['server-side-fallback-2026-07-01' as const],
    fallbacks: 'default' as const,
    system: request.system,
    messages: [{
      role: 'user' as const,
      content: [
        ...(request.images ?? []).map((source) => ({ type: 'image' as const, source: { type: 'base64' as const, ...source } })),
        { type: 'text' as const, text: request.text },
      ],
    }],
  };
}

function anthropicError(err: unknown): unknown {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return new AiProviderError('auth', err.message);
  if (err instanceof Anthropic.RateLimitError) return new AiProviderError('busy', err.message);
  if (err instanceof Anthropic.BadRequestError) return new AiProviderError('bad_request', err.message);
  return err;
}

export async function generateText(cred: AiCredentials, request: AiRequest): Promise<string> {
  // Tâches courtes et quelqu'un attend : un effort bas suffit.
  const response = await anthropicClient(cred).beta.messages
    .create({ ...anthropicParams(request), output_config: { effort: 'low' } })
    .catch((err: unknown) => { throw anthropicError(err); });
  if (response.stop_reason === 'refusal') throw new AiProviderError('refused');
  const answer = response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('').trim();
  if (!answer) throw new AiProviderError('empty');
  return answer;
}

/** Réponse contrainte par `schema`. */
export async function generateJson<T>(cred: AiCredentials, request: AiRequest, schema: z.ZodType<T>): Promise<T> {
  const response = await anthropicClient(cred).beta.messages
    .parse({ ...anthropicParams(request), output_config: { effort: 'low', format: betaZodOutputFormat(schema) } })
    .catch((err: unknown) => { throw anthropicError(err); });
  if (response.stop_reason === 'refusal') throw new AiProviderError('refused');
  if (response.stop_reason === 'max_tokens') throw new AiProviderError('truncated');
  if (!response.parsed_output) throw new AiProviderError('empty');
  return response.parsed_output as T;
}

/** Vérifie la clé auprès du fournisseur sans rien consommer : lire la liste des modèles est gratuit. */
export async function listModels(cred: AiCredentials & { apiKey: string }): Promise<string[]> {
  try {
    const page = await new Anthropic({ apiKey: cred.apiKey, maxRetries: 0, timeout: 10_000 }).models.list({ limit: 100 });
    return page.data.map((model) => model.id);
  } catch (err) {
    throw anthropicError(err);
  }
}
