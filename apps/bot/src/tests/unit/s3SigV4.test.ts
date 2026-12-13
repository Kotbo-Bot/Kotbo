import { describe, expect, it } from 'bun:test';
import { encodeS3Segment, signS3Request } from '../../utils/s3SigV4.js';

// Exemple « GET Object » de la documentation AWS Signature V4 (clés d'exemple publiques).
const ACCESS = 'AKIAIOSFODNN7EXAMPLE';
const SECRET = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';

describe('signature S3 (SigV4)', () => {
  it('reproduit la signature de référence d\'AWS', () => {
    const headers = signS3Request({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      region: 'us-east-1',
      accessKeyId: ACCESS,
      secretAccessKey: SECRET,
      headers: { Range: 'bytes=0-9' },
      now: new Date('2013-05-24T00:00:00Z'),
    });
    expect(headers.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, '
      + 'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, '
      + 'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('reproduit aussi l\'exemple « PUT Object » d\'AWS (corps signé)', () => {
    const headers = signS3Request({
      method: 'PUT',
      url: new URL('https://examplebucket.s3.amazonaws.com/test%24file.text'),
      body: 'Welcome to Amazon S3.',
      region: 'us-east-1',
      accessKeyId: ACCESS,
      secretAccessKey: SECRET,
      headers: { date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' },
      now: new Date('2013-05-24T00:00:00Z'),
    });
    expect(headers.authorization).toContain('Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd');
  });

  it('le corps change la signature', () => {
    const sign = (body: string) => signS3Request({
      method: 'PUT', url: new URL('https://s3.example.com/b/k'), body, region: 'auto',
      accessKeyId: ACCESS, secretAccessKey: SECRET, now: new Date('2026-12-14T10:00:00Z'),
    });
    expect(sign('a').authorization).not.toBe(sign('b').authorization);
    expect(sign('a')['x-amz-content-sha256']).not.toBe(sign('b')['x-amz-content-sha256']);
  });

  it('encode les caractères que encodeURIComponent laisse passer', () => {
    expect(encodeS3Segment("a b!'()*é")).toBe('a%20b%21%27%28%29%2A%C3%A9');
  });
});
