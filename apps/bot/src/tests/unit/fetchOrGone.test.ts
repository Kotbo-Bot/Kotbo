import { expect, test } from 'bun:test';
import { fetchOrGone } from '../../utils/fetchOrGone.js';

const failWith = (code: unknown) => Promise.reject(Object.assign(new Error('Discord'), { code }));

test('membre ou rôle disparu : null', async () => {
  expect(await fetchOrGone(failWith(10007))).toBeNull();
  expect(await fetchOrGone(failWith(10011))).toBeNull();
});

test('une panne n’est jamais prise pour une disparition', async () => {
  expect(fetchOrGone(failWith('ECONNRESET'))).rejects.toThrow('Discord');
  expect(fetchOrGone(failWith(50013))).rejects.toThrow('Discord');
});
