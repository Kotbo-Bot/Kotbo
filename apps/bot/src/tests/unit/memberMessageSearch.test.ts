import { expect, test } from 'bun:test';
import { ChannelType, Collection, PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { searchMemberMessages } from '../../services/moderation/memberMessageSearch.js';

const READ = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory];
const AUTHOR = 'author';

/** `rights` : droits du demandeur ; le bot lit tout. */
function channel(id: string, rights: bigint[], type = ChannelType.GuildText, threadMember = false) {
  return {
    id,
    name: id,
    type,
    permissionsFor: (who: { id: string }) => new PermissionsBitField(who.id === 'bot' ? [...READ, PermissionFlagsBits.Connect] : rights),
    isThread: () => type === ChannelType.PrivateThread,
    isVoiceBased: () => type === ChannelType.GuildVoice,
    members: { fetch: () => (threadMember ? Promise.resolve({}) : Promise.reject(new Error('absent'))) },
  };
}

function fakeGuild(channels: ReturnType<typeof channel>[], options: { admin?: boolean; present?: boolean } = {}) {
  const calls: Array<{ channelIds?: string[] }> = [];
  const requester = { id: 'staff', permissions: new PermissionsBitField(options.admin ? PermissionFlagsBits.Administrator : 0n) };
  const guild = {
    id: 'g',
    channels: { cache: new Collection(channels.map((c) => [c.id, c])) },
    members: {
      me: { id: 'bot' },
      fetch: () => (options.present === false ? Promise.reject(new Error('absent')) : Promise.resolve(requester)),
    },
    // Discord renvoie un message par salon, quels que soient les `channelIds` demandés.
    searchMessages: async (query: { channelIds?: string[] }) => {
      calls.push(query);
      return {
        totalResults: channels.length,
        threads: new Collection(),
        messages: new Collection(channels.map((c) => [`m-${c.id}`, {
          id: `m-${c.id}`, channelId: c.id, author: { id: AUTHOR }, createdAt: new Date(0), content: c.id, attachments: new Collection(),
        }])),
      };
    },
  };
  return { guild: guild as never, calls };
}

const channels = () => [
  channel('ouvert', READ),
  channel('cache', []),
  channel('sans-historique', [PermissionFlagsBits.ViewChannel]),
  channel('vocal-sans-connexion', READ, ChannelType.GuildVoice),
  channel('fil-prive-etranger', READ, ChannelType.PrivateThread),
  channel('fil-prive-membre', READ, ChannelType.PrivateThread, true),
];

test('seuls les salons lisibles par le demandeur sont cherchés et renvoyés', async () => {
  const { guild, calls } = fakeGuild(channels());
  const { results } = await searchMemberMessages(guild, 'staff', AUTHOR);
  expect(calls[0]!.channelIds).toEqual(['ouvert', 'fil-prive-membre']);
  expect(results.map((r) => r.channelId)).toEqual(['ouvert', 'fil-prive-membre']);
});

test('aucun salon lisible ou demandeur hors serveur : Discord n’est pas interrogé', async () => {
  for (const { guild, calls } of [fakeGuild([channel('cache', [])]), fakeGuild(channels(), { present: false })]) {
    expect((await searchMemberMessages(guild, 'staff', AUTHOR)).results).toEqual([]);
    expect(calls).toHaveLength(0);
  }
});

test('un administrateur Discord cherche sans restriction de salons', async () => {
  const { guild, calls } = fakeGuild([channel('ouvert', READ)], { admin: true });
  await searchMemberMessages(guild, 'staff', AUTHOR);
  expect(calls[0]!.channelIds).toBeUndefined();
});
