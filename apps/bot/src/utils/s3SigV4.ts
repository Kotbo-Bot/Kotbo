/**
 * Signature AWS Signature Version 4 d'une requête S3, sans dépendance.
 *
 * Suffit pour `PutObject` et `DeleteObject` sur un stockage compatible S3
 * (AWS, Cloudflare R2, Backblaze B2, MinIO). Le chemin de l'URL est signé tel
 * quel, déjà encodé : S3 ne double pas l'encodage.
 */
import crypto from 'node:crypto';

const sha256Hex = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, data: string) => crypto.createHmac('sha256', key).update(data).digest();

/** Encodage RFC 3986 d'un segment de clé : `encodeURIComponent` laisse passer `!'()*`. */
export const encodeS3Segment = (segment: string) =>
  encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export interface SignS3Params {
  method: 'PUT' | 'GET' | 'DELETE';
  url: URL;
  body?: string | Buffer;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** En-têtes supplémentaires à signer (`content-type`, `range`…). */
  headers?: Record<string, string>;
  now?: Date;
}

/** En-têtes complets de la requête, `authorization` compris. */
export function signS3Request(params: SignS3Params): Record<string, string> {
  const { method, url, region, accessKeyId, secretAccessKey } = params;
  const payloadHash = sha256Hex(params.body ?? '');
  const amzDate = (params.now ?? new Date()).toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);

  const headers: Record<string, string> = {
    ...Object.fromEntries(Object.entries(params.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v.trim()])),
    host: url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((name) => `${name}:${headers[name]}\n`).join('');
  const signedHeaders = names.join(';');

  const canonicalQuery = [...url.searchParams.entries()]
    .map(([k, v]) => [encodeS3Segment(k), encodeS3Segment(v)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');

  const canonicalRequest = [method, url.pathname, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${date}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');

  const signingKey = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, date), region), 's3'), 'aws4_request');
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}
