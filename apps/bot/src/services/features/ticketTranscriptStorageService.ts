/**
 * Copie des transcriptions de tickets vers le stockage du serveur (bucket
 * compatible S3 : AWS, Cloudflare R2, Backblaze B2, MinIO).
 *
 * L'adresse est saisie par l'administrateur : elle passe par les mêmes gardes
 * que les webhooks sortants (https, port 443, jamais un réseau interne, adresse
 * vérifiée au moment de la connexion). La clé secrète est chiffrée en base et
 * ne ressort jamais.
 *
 * shortcut: une seule tentative par transcription, sans file de reprise ; un échec
 * se lit dans le dashboard (`lastError`). À reprendre si des pertes se produisent.
 */
import type { TicketTranscriptStorage } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { openSecret, sealSecret } from '../../utils/secretBox.js';
import { encodeS3Segment, signS3Request } from '../../utils/s3SigV4.js';
import { assertWebhookUrlShape, pinnedWebhookFetch, WebhookUrlError } from '../integrations/outgoingWebhookSecurity.js';
import { getGuildPlan } from '../system/planService.js';

const LOG = 'TranscriptStorage';
/** Au-delà, la transcription n'est pas copiée : on n'envoie pas des centaines de Mo en une requête. */
export const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 30_000;

export type StorageInput = {
  enabled: boolean;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  /** Absente ou vide : on garde celle déjà enregistrée. */
  secretAccessKey?: string;
};

const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const REGION = /^[a-z0-9-]{1,30}$/;
const ACCESS_KEY = /^[\w+=,.@-]{8,128}$/;
const PREFIX = /^[\w./-]{0,100}$/;

/** Valide la saisie du dashboard. Une valeur refusée dit laquelle, sans écho du secret. */
export function parseStorageInput(
  body: Record<string, unknown>,
  existing: Pick<TicketTranscriptStorage, 'secretKeyEnc'> | null,
): { data: Omit<StorageInput, 'secretAccessKey'> & { secretKeyEnc: string } } | { error: string } {
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

  let endpoint: string;
  try {
    endpoint = assertWebhookUrlShape(text(body.endpoint, 300));
  } catch (err) {
    return { error: err instanceof WebhookUrlError ? err.message : 'Adresse invalide.' };
  }
  const url = new URL(endpoint);
  // Adressage par chemin : /bucket/cle. Un chemin ou une requête dans l'adresse fausserait la signature.
  if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
    return { error: "L'adresse ne doit contenir que le domaine, par exemple https://s3.eu-west-1.amazonaws.com." };
  }

  const region = text(body.region, 30) || 'auto';
  if (!REGION.test(region)) return { error: 'Région invalide.' };
  const bucket = text(body.bucket, 63);
  if (!BUCKET.test(bucket)) return { error: 'Nom de bucket invalide (minuscules, chiffres, points et tirets).' };
  const prefix = text(body.prefix, 100).replace(/^\/+|\/+$/g, '');
  if (!PREFIX.test(prefix) || prefix.split('/').some((part) => part === '..' || part === '.')) return { error: 'Préfixe invalide.' };
  const accessKeyId = text(body.accessKeyId, 128);
  if (!ACCESS_KEY.test(accessKeyId)) return { error: "Identifiant de clé d'accès invalide." };

  const secret = typeof body.secretAccessKey === 'string' ? body.secretAccessKey.trim() : '';
  if (!secret && !existing) return { error: "La clé secrète est obligatoire." };
  if (secret && (secret.length < 8 || secret.length > 256 || /\s/.test(secret))) return { error: 'Clé secrète invalide.' };

  return {
    data: {
      enabled: body.enabled === true,
      endpoint: `${url.protocol}//${url.host}`,
      region,
      bucket,
      prefix,
      accessKeyId,
      secretKeyEnc: secret ? sealSecret(secret) : existing!.secretKeyEnc,
    },
  };
}

/** Clé de l'objet : préfixe, année, mois, puis le ticket et la transcription. */
export function buildObjectKey(prefix: string, ticketId: string, transcriptId: string, at: Date): string {
  const month = String(at.getUTCMonth() + 1).padStart(2, '0');
  return [prefix, String(at.getUTCFullYear()), month, `ticket-${ticketId}-${transcriptId}.json`].filter(Boolean).join('/');
}

async function request(
  storage: Pick<TicketTranscriptStorage, 'endpoint' | 'region' | 'bucket' | 'accessKeyId' | 'secretKeyEnc'>,
  method: 'PUT' | 'DELETE',
  key: string,
  body = '',
  contentType?: string,
): Promise<number> {
  const secret = openSecret(storage.secretKeyEnc);
  if (!secret) throw new Error('Clé secrète illisible.');
  const url = new URL(storage.endpoint);
  url.pathname = `/${storage.bucket}/${key.split('/').map(encodeS3Segment).join('/')}`;
  const headers = signS3Request({
    method, url, body, region: storage.region, accessKeyId: storage.accessKeyId, secretAccessKey: secret,
    ...(contentType ? { headers: { 'content-type': contentType } } : {}),
  });
  const response = await pinnedWebhookFetch(url, { method, headers, body }, UPLOAD_TIMEOUT_MS);
  return response.status;
}

const failure = (status: number) => (status === 403 ? 'HTTP 403 : clés ou droits refusés.' : status === 404 ? 'HTTP 404 : bucket introuvable.' : `HTTP ${status}`);

/** Écrit puis efface un petit objet : prouve que les clés, le bucket et l'adresse fonctionnent. */
export async function testStorage(
  storage: Pick<TicketTranscriptStorage, 'endpoint' | 'region' | 'bucket' | 'prefix' | 'accessKeyId' | 'secretKeyEnc'>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const key = [storage.prefix, 'kotbo-test.txt'].filter(Boolean).join('/');
  try {
    const put = await request(storage, 'PUT', key, 'Kotbo : test de connexion', 'text/plain');
    if (put < 200 || put >= 300) return { ok: false, error: failure(put) };
    await request(storage, 'DELETE', key).catch(() => undefined);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof WebhookUrlError ? err.message : 'Connexion impossible.' };
  }
}

export type PendingArchive = { upload: (transcriptId: string, payload: unknown, createdAt: Date) => Promise<void> };

/**
 * Si cette transcription est celle d'un ticket d'un serveur qui archive, rend de
 * quoi l'envoyer. À appeler AVANT que le ticket perde son salon : l'identification
 * se fait par le salon, que la fermeture vide aussitôt après.
 */
export async function beginTicketArchive(channelId: string): Promise<PendingArchive | null> {
  // Le stockage est celui du serveur du ticket : un salon relayé vit sur le serveur du staff, qui n'en a pas.
  const ticket = await prisma.ticket.findFirst({
    where: { OR: [{ channelId }, { threadId: channelId }] },
    select: { id: true, guildId: true },
  });
  if (!ticket) return null;
  const { guildId } = ticket;
  const storage = await prisma.ticketTranscriptStorage.findUnique({ where: { guildId } });
  if (!storage?.enabled) return null;
  if ((await getGuildPlan(guildId)) === 'FREE') return null;

  return {
    async upload(transcriptId, payload, createdAt) {
      const body = JSON.stringify(payload);
      try {
        if (Buffer.byteLength(body) > MAX_ARCHIVE_BYTES) throw new Error('Transcription trop volumineuse.');
        const status = await request(storage, 'PUT', buildObjectKey(storage.prefix, ticket.id, transcriptId, createdAt), body, 'application/json');
        if (status < 200 || status >= 300) throw new Error(failure(status));
        await prisma.ticketTranscriptStorage.update({
          where: { guildId },
          data: { archivedCount: { increment: 1 }, lastOkAt: new Date(), lastError: null, lastErrorAt: null },
        });
      } catch (err) {
        const message = err instanceof Error ? err.message.slice(0, 200) : 'Échec.';
        logger.warn(LOG, `Copie impossible (${guildId}, ${transcriptId}) : ${message}`);
        await prisma.ticketTranscriptStorage
          .update({ where: { guildId }, data: { lastError: message, lastErrorAt: new Date() } })
          .catch(() => undefined);
      }
    },
  };
}
