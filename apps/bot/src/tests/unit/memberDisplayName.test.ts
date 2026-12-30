import { describe, it, expect } from 'bun:test';
import { effectiveMemberName, membersRenamedByUserUpdate } from '../../utils/memberDisplayName.js';

type FakeUser = { id: string; username: string; globalName: string | null; partial?: boolean };

const user = (over: Partial<FakeUser> = {}): FakeUser => ({ id: 'u1', username: 'nova', globalName: 'Nova', ...over });

function clientWith(nicknames: Array<string | null | undefined>, current: FakeUser) {
  const guilds = nicknames.map((nickname, index) => ({
    id: `g${index}`,
    members: {
      cache: new Map(nickname === undefined ? [] : [[current.id, { guild: { id: `g${index}` }, nickname, user: current }]]),
    },
  }));
  return { guilds: { cache: new Map(guilds.map((guild) => [guild.id, guild])) } };
}

const touched = (nicknames: Array<string | null | undefined>, before: FakeUser, after: FakeUser): string[] =>
  membersRenamedByUserUpdate(clientWith(nicknames, after) as never, before as never, after as never)
    .map((member) => member.guild.id);

describe('effectiveMemberName', () => {
  it('prend le pseudo du serveur, puis le nom d\'affichage, puis l\'identifiant', () => {
    expect(effectiveMemberName({ nickname: 'Chef', user: user() } as never)).toBe('Chef');
    expect(effectiveMemberName({ nickname: null, user: user() } as never)).toBe('Nova');
    expect(effectiveMemberName({ nickname: null, user: user({ globalName: null }) } as never)).toBe('nova');
  });
});

describe('membersRenamedByUserUpdate', () => {
  it('rend les serveurs où le nouveau nom d\'affichage se voit', () => {
    // g1 : un pseudo de serveur masque le nom d'affichage ; g2 : membre absent.
    expect(touched([null, 'Chef', undefined, null], user(), user({ globalName: 'Autre' }))).toEqual(['g0', 'g3']);
  });

  it('ignore un changement qui ne touche pas le nom visible', () => {
    expect(touched([null], user(), user())).toEqual([]);
    expect(touched([null], user(), user({ username: 'nova2' }))).toEqual([]);
  });

  it('suit l\'identifiant quand il n\'y a pas de nom d\'affichage', () => {
    const before = user({ globalName: null });
    expect(touched([null], before, user({ globalName: null, username: 'nova2' }))).toEqual(['g0']);
  });

  it('vérifie par prudence quand l\'ancien profil est inconnu', () => {
    expect(touched([null], user({ partial: true }), user())).toEqual(['g0']);
  });
});
