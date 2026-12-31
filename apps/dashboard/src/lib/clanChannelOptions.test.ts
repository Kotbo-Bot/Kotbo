import { describe, expect, test } from 'bun:test';
import { postableChannels } from './components/clans/clanOptions';

describe('salons proposés dans les réglages des clans', () => {
  test('forums et salons média sont écartés, le reste garde son type et sa catégorie', () => {
    const channel = (id: string, type?: string) => ({ id, name: id, type, parentId: 'cat' });
    const kept = [channel('a', 'text'), channel('b', 'announcement'), channel('c', 'voice'), channel('d')];
    expect(postableChannels([channel('f', 'forum'), ...kept, channel('m', 'media')])).toEqual(kept);
  });
});
