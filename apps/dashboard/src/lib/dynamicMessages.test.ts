import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const COMPUTED = /^(mod_.+_(name|desc)|mgmt_cat_|wr_dc_(err|reason)_|wr_arch_(?!night_percent)|wr_s_cl_(trend|emo)_|pph_(bg|density)_|rsg_(day|type|src)_)/;
const messages: object = JSON.parse(readFileSync(join(import.meta.dir, '../../messages/fr.json'), 'utf8'));
// Lu dans la source : importer le module chargerait les traductions compilées.
const source = readFileSync(join(import.meta.dir, 'dynamicMessages.ts'), 'utf8');

describe('messages à clé calculée', () => {
  it('sont tous listés', () => {
    const listed = [...source.matchAll(/^ {2}(\w+): m\.\1,$/gm)].map(([, key]) => key);
    expect(listed.sort()).toEqual(Object.keys(messages).filter((key) => COMPUTED.test(key)).sort());
  });
});
