import { describe, expect, test } from 'bun:test';
import { LOCAL_MODELS, SYNC_GROUPS, isSynced, redirectGuildIds, resolveDataGuild, stampOrigin } from '../../services/network/networkScope.js';

const resolve = async (id: string) => (id === 'sub' ? 'primary' : id);

describe('redirectGuildIds', () => {
  test('redirige un where simple et une création', async () => {
    expect(await redirectGuildIds({ where: { guildId: 'sub', userId: 'u' } }, resolve))
      .toEqual({ where: { guildId: 'primary', userId: 'u' } });
    expect(await redirectGuildIds({ data: { guildId: 'sub', xp: 3 } }, resolve))
      .toEqual({ data: { guildId: 'primary', xp: 3 } });
  });

  test('redirige les clés composées et les AND/OR', async () => {
    const out = await redirectGuildIds({
      where: { guildId_userId: { guildId: 'sub', userId: 'u' }, OR: [{ guildId: 'sub' }, { guildId: 'other' }] },
    }, resolve);
    expect(out).toEqual({
      where: { guildId_userId: { guildId: 'primary', userId: 'u' }, OR: [{ guildId: 'primary' }, { guildId: 'other' }] },
    });
  });

  test('ne touche ni aux select ni aux dates, et ne mute pas les arguments', async () => {
    const date = new Date();
    const args = { where: { guildId: 'sub', createdAt: { gte: date } }, select: { guildId: true } };
    const out = await redirectGuildIds(args, resolve);
    expect(out).toEqual({ where: { guildId: 'primary', createdAt: { gte: date } }, select: { guildId: true } });
    expect(args.where.guildId).toBe('sub');
  });

  test('préserve les instances de classe (ex. FieldRef Prisma) sans les aplatir', async () => {
    class FakeFieldRef {
      constructor(public readonly modelName: string, public readonly name: string) {}
    }
    const ref = new FakeFieldRef('Ticket', 'lastStaffMessageAt');
    const out = await redirectGuildIds({
      where: { guildId: 'sub', lastMemberMessageAt: { gt: ref } },
    }, resolve);
    expect(out.where.guildId).toBe('primary');
    expect(out.where.lastMemberMessageAt.gt).toBe(ref);
    expect(out.where.lastMemberMessageAt.gt instanceof FakeFieldRef).toBe(true);
  });
});

describe('resolveDataGuild', () => {
  test('retombe sur le serveur lui-même si la recherche échoue', async () => {
    expect(await resolveDataGuild('failing', 'Ticket', async () => { throw new Error('db'); })).toBe('failing');
  });
  test('renvoie le principal, sauf pour un groupe gardé en propre', async () => {
    const lookup = async () => ({ primary: 'main-1', localGroups: ['staff'] });
    expect(await resolveDataGuild('member-1', 'Ticket', lookup)).toBe('main-1');
    expect(await resolveDataGuild('member-1', 'StaffRole', lookup)).toBe('member-1');
    // Un seul planning pour le réseau.
    expect(await resolveDataGuild('member-1', 'StaffTask', lookup)).toBe('main-1');
  });
  test('les groupes ne citent que des modèles partagés', () => {
    for (const model of Object.values(SYNC_GROUPS).flat()) expect(isSynced(model)).toBe(true);
  });
});

describe('LOCAL_MODELS', () => {
  test('tickets, sanctions, niveaux, RPG et formulaires sont partagés', () => {
    for (const m of ['Ticket', 'Sanction', 'MemberLevel', 'RpgProfile', 'CustomForm', 'Event', 'StaffHierarchy', 'StaffRole']) {
      expect(isSynced(m)).toBe(true);
    }
  });
  test('un modèle inconnu (future fonctionnalité) est partagé par défaut', () => {
    expect(isSynced('FutureFeatureModel')).toBe(true);
    expect(LOCAL_MODELS.has('FutureFeatureModel')).toBe(false);
  });
  test('chaque serveur garde ses fêtes d\'anniversaire, la date du membre est partagée', () => {
    expect(isSynced('BirthdayCelebration')).toBe(false);
    expect(isSynced('BirthdayAnnouncement')).toBe(false);
    expect(isSynced('MemberBirthday')).toBe(true);
  });
  test('la mémoire des salons reste à son serveur : la synchro y marque les absents', () => {
    expect(isSynced('GuildChannelRecord')).toBe(false);
  });
  test('un rôle temporaire se retire sur le serveur qui l\'a donné', () => {
    expect(isSynced('WorkflowTemporaryRole')).toBe(false);
  });
  test('chaque serveur a son Wrapped, son annonce et ses réglages', () => {
    for (const model of ['WrappedAnnouncement', 'WrappedSnapshot', 'WrappedGuildSetting', 'WrappedSlideReaction']) {
      expect(isSynced(model)).toBe(false);
    }
  });
  test('le message de bienvenue désigne un salon : il reste à son serveur', () => {
    expect(isSynced('WelcomeMessage')).toBe(false);
  });
  test('les dossiers de la cellule de suivi restent sur leur serveur', () => {
    // La composition de la cellule est propre à chaque serveur : partager les
    // dossiers ouvrirait ceux du principal à la cellule d'un sous-serveur.
    expect(isSynced('WellbeingCase')).toBe(false);
  });
});

describe('stampOrigin', () => {
  test('marque le serveur demandeur sur create, createMany et upsert', () => {
    expect(stampOrigin({ data: { guildId: 'sub', x: 1 } }, 'create') as unknown).toEqual({ data: { guildId: 'sub', x: 1, originGuildId: 'sub' } });
    expect(stampOrigin({ data: [{ guildId: 'a' }, { guildId: 'b' }] }, 'createMany') as unknown)
      .toEqual({ data: [{ guildId: 'a', originGuildId: 'a' }, { guildId: 'b', originGuildId: 'b' }] });
    expect(stampOrigin({ where: {}, create: { guildId: 'sub' }, update: {} }, 'upsert') as unknown)
      .toEqual({ where: {}, create: { guildId: 'sub', originGuildId: 'sub' }, update: {} });
  });

  test('respecte une origine déjà fournie et ignore les lectures', () => {
    expect(stampOrigin({ data: { guildId: 'sub', originGuildId: 'x' } }, 'create') as unknown).toEqual({ data: { guildId: 'sub', originGuildId: 'x' } });
    const where = { where: { guildId: 'sub' } };
    expect(stampOrigin(where, 'findMany')).toBe(where);
  });
});
