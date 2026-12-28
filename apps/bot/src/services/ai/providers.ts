/**
 * Fournisseurs de modèles : une même demande (consigne, texte, images, schéma
 * de sortie) traduite pour l'API de chacun. Rien ici ne connaît les serveurs ni
 * leurs plafonds, voir aiAccess.ts.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod/v4';

export const AI_PROVIDERS = ['anthropic', 'openai', 'mistral', 'gemini', 'groq', 'openrouter'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

const ANTHROPIC_MODEL = 'claude-opus-5-5';
/**
 * Fournisseurs qui parlent le format « chat completions ». Adresses fixes : une
 * adresse saisie par un serveur ferait appeler au bot n'importe quel hôte.
 */
const COMPATIBLE_URLS: Record<Exclude<AiProvider, 'anthropic'>, string> = {
  openai: 'https://api.openai.com/v1',
  mistral: 'https://api.mistral.ai/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
};

export type AiImage = { media_type: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'; data: string };
export type AiRequest = { system: string; text: string; images?: AiImage[]; maxTokens?: number };
/** `apiKey` nulle : la clé Anthropic de l'instance. `model` : choisi par le serveur, hors Anthropic. */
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

/** Une réponse d'erreur ne reprend jamais la clé : son début peut aller au journal. */
async function compatibleFetch(cred: AiCredentials, path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(`${COMPATIBLE_URLS[cred.provider as keyof typeof COMPATIBLE_URLS]}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${cred.apiKey}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(body ? 120_000 : 10_000),
  });
  if (response.ok) return response.json();
  const detail = `${cred.provider} ${response.status} ${(await response.text().catch(() => '')).slice(0, 300)}`;
  if (response.status === 401 || response.status === 403) throw new AiProviderError('auth', detail);
  if (response.status === 429) throw new AiProviderError('busy', detail);
  if (response.status >= 400 && response.status < 500) throw new AiProviderError('bad_request', detail);
  throw new Error(detail);
}

type ChatResponse = {
  choices?: Array<{
    finish_reason?: string;
    message?: { refusal?: string | null; content?: string | Array<{ type?: string; text?: string }> | null };
  }>;
};

export function readChatResponse(raw: unknown): { text: string; truncated: boolean } {
  const choice = (raw as ChatResponse).choices?.[0];
  if (choice?.message?.refusal || choice?.finish_reason === 'content_filter') throw new AiProviderError('refused');
  const content = choice?.message?.content;
  // Les modèles à raisonnement de Mistral rendent des morceaux : seul le texte compte.
  const text = (Array.isArray(content) ? content.map((part) => (part.type === 'text' ? part.text ?? '' : '')).join('') : content ?? '').trim();
  if (!text) throw new AiProviderError('empty');
  return { text, truncated: choice?.finish_reason === 'length' };
}

async function compatibleChat(cred: AiCredentials, request: AiRequest, schema?: z.ZodType) {
  if (!cred.model) throw new AiProviderError('bad_request', 'aucun modèle choisi');
  const images = (request.images ?? []).map((image) => ({ type: 'image_url', image_url: { url: `data:${image.media_type};base64,${image.data}` } }));
  const jsonSchema = schema ? (({ $schema: _, ...rest }) => rest)(z.toJSONSchema(schema) as Record<string, unknown>) : null;
  // Pas de plafond de jetons : son nom change d'un fournisseur et d'un modèle à l'autre.
  return readChatResponse(await compatibleFetch(cred, '/chat/completions', {
    model: cred.model,
    messages: [
      { role: 'system', content: request.system },
      { role: 'user', content: images.length ? [...images, { type: 'text', text: request.text }] : request.text },
    ],
    ...(jsonSchema ? { response_format: { type: 'json_schema', json_schema: { name: 'reponse', strict: true, schema: jsonSchema } } } : {}),
  }));
}

export async function generateText(cred: AiCredentials, request: AiRequest): Promise<string> {
  if (cred.provider !== 'anthropic') return (await compatibleChat(cred, request)).text;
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
  if (cred.provider !== 'anthropic') {
    const { text, truncated } = await compatibleChat(cred, request, schema);
    if (truncated) throw new AiProviderError('truncated');
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new AiProviderError('empty', 'réponse hors JSON');
    }
    // Le fournisseur n'est pas cru sur parole : la forme est revérifiée ici.
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new AiProviderError('empty', 'réponse hors schéma');
    return parsed.data;
  }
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
  if (cred.provider !== 'anthropic') {
    try {
      // La liste d'OpenRouter est publique : seule la fiche de la clé la vérifie.
      if (cred.provider === 'openrouter') await compatibleFetch(cred, '/key');
      const body = (await compatibleFetch(cred, '/models')) as { data?: Array<{ id?: string }> };
      return (body.data ?? []).flatMap((model) => (model.id ? [model.id] : [])).sort();
    } catch (err) {
      // Google répond 400, et non 401, à une clé inconnue.
      if (err instanceof AiProviderError && err.kind === 'bad_request') throw new AiProviderError('auth', err.message);
      throw err;
    }
  }
  try {
    const page = await new Anthropic({ apiKey: cred.apiKey, maxRetries: 0, timeout: 10_000 }).models.list({ limit: 100 });
    return page.data.map((model) => model.id);
  } catch (err) {
    throw anthropicError(err);
  }
}
