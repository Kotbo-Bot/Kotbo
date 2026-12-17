import { describe, expect, test } from 'bun:test';
import { captureError, drainErrors, requeueErrors } from '../../utils/errorCapture.js';

describe('errorCapture', () => {
  test('masque les secrets et regroupe par delà les identifiants', () => {
    drainErrors();
    captureError('Db', 'postgres://kotbo:motdepasse@db/x serveur 123456789012345678\0');
    const [row] = drainErrors();
    expect(row.message).toBe('postgres://***@db/x serveur <id>');
    expect(row.stack).toContain('123456789012345678');
    expect(row.stack).not.toContain('motdepasse');
  });

  test('le tampon reste borné, même remis en file', () => {
    for (let i = 0; i < 600; i++) captureError('X', 'boom');
    const rows = drainErrors();
    expect(rows).toHaveLength(500);
    captureError('X', 'neuf');
    requeueErrors(rows);
    expect(drainErrors()).toHaveLength(500);
  });
});
