import { describe, expect, test } from 'bun:test';
import { clampMessage, discordErrorKey, discordReasonKey, parseSentReturn } from './discordSend';

describe('discordSend', () => {
  test('codes connus et inconnus', () => {
    expect(discordErrorKey('dm_closed')).toBe('wr_dc_err_dm_closed');
    expect(discordErrorKey('???')).toBe('wr_dc_err_unknown');
    expect(discordErrorKey(undefined)).toBe('wr_dc_err_unknown');
    expect(discordReasonKey('expired')).toBe('wr_dc_reason_expired');
    expect(discordReasonKey('x')).toBe('wr_dc_reason_failed');
  });
  test('retour OAuth', () => {
    expect(parseSentReturn('?guild=1&sent=1')).toEqual({ ok: true, reason: null });
    expect(parseSentReturn('?sent=0&reason=cancelled')).toEqual({ ok: false, reason: 'cancelled' });
    expect(parseSentReturn('?guild=1')).toBeNull();
    expect(parseSentReturn('?sent=2')).toBeNull();
  });
  test('message rogné', () => {
    expect(clampMessage('a'.repeat(250))).toHaveLength(200);
    expect(clampMessage('ok')).toBe('ok');
  });
});
