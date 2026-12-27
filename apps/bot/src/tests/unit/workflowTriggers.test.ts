import { describe, expect, test } from 'bun:test';
import {
  availableConditions,
  BAN_APPEAL_DECISION_LABELS,
  CHANNEL_HEALTH_STATUS_LABELS,
  DROP_REWARD_LABELS,
  FISH_RARITY_LABELS,
  compileRecipe,
  contextTokens,
  decompileGraph,
  hasBlockingIssue,
  validateGraph,
  getNodeDef,
  NODE_CATALOG,
  normalizeEmoji,
  parseEmojiFilter,
  parseMessageFilter,
  readTriggerChannelFilter,
  readTriggerThreshold,
  RECIPE_TEMPLATES,
  SUGGESTION_STATUS_LABELS,
  TRIGGER_GROUP_LABELS,
  TRIGGER_LIBRARY,
  type Recipe,
  type WorkflowGraph,
} from '@kotbo/shared';
import { RUN_INFO_KEY, runWorkflow, type WorkflowEffects } from '../../services/features/workflow/engine';
import { matchesTriggerChannelFilter } from '../../services/features/workflow/channelFilter';
import { matchesTriggerRoleFilter } from '../../services/features/workflow/roleFilter';
import { matchesTriggerThreshold } from '../../services/features/workflow/thresholdFilter';
import { matchesTriggerReactionFilter } from '../../services/features/workflow/reactionFilter';
import { isMessageEdit } from '../../services/features/workflow/messageEdit';
import { expectBotNickname, isBotNicknameEcho } from '../../services/features/workflow/nicknameEcho';
import type { MemberValue } from '../../services/features/workflow/values';
import { ticketGuildChannelId } from '../../services/features/ticketGuildChannel';
import { labelFormAnswers } from '../../services/features/customFormAnswers';
import { newTimeoutUntil, stoppedBoosting } from '../../events/memberUpdateReading';

function makeEffects() {
  const calls: string[] = [];
  const effects: WorkflowEffects = {
    getRole: async () => null,
    getChannel: async (channelId) => (channelId ? { kind: 'Channel', id: channelId, name: 'salon', categoryName: null } : null),
    getMember: async () => null,
    getGuildInfo: async () => ({ name: 'Serveur test', memberCount: 42 }),
    runAction: async (type) => {
      calls.push(type);
      return {};
    },
  };
  return { effects, calls };
}

const member: MemberValue = {
  kind: 'Member',
  id: 'u1',
  tag: 'Alice#0001',
  displayName: 'Alice',
  isBot: false,
  roleIds: [],
  accountCreatedAt: null,
  joinedAt: null,
};

const limited: Recipe = {
  trigger: { type: 'OnMemberJoin' },
  steps: [{
    id: 'c', kind: 'condition', match: 'all',
    tests: [{ id: 't', condition: 'member.runsToday', operator: 'lte', value: { from: 'number', value: 3 } }],
    then: [{
      id: 'a', kind: 'action', action: 'SendMessage',
      values: {
        text: { from: 'text', template: 'Récompense n°{run.memberToday}' },
        channel: { from: 'channel', channelId: '1' },
      },
    }],
    otherwise: [],
  }],
};

describe('limite de déclenchements par membre', () => {
  test('la condition se compile et se relit à l\'identique', () => {
    const graph = compileRecipe(limited);
    expect(hasBlockingIssue(validateGraph(graph))).toBe(false);

    const read = decompileGraph(graph);
    expect(read?.steps[0]).toMatchObject({
      kind: 'condition',
      tests: [{ condition: 'member.runsToday', operator: 'lte', value: { from: 'number', value: 3 } }],
    });
  });

  test('n\'est proposée qu\'aux déclencheurs qui fournissent un membre', () => {
    expect(availableConditions('OnMemberJoin').map((c) => c.key)).toContain('member.runsToday');
    expect(availableConditions('OnSchedule').map((c) => c.key)).not.toContain('member.runsToday');
    expect(contextTokens('OnSchedule').map((t) => t.path)).not.toContain('run.memberToday');
  });

  test('laisse passer tant que le compteur reste sous la limite', async () => {
    const { effects, calls } = makeEffects();
    const result = await runWorkflow({
      graph: compileRecipe(limited),
      effects,
      triggerOutputs: { member, [RUN_INFO_KEY]: { memberToday: 3, memberThisHour: 1 } },
    });
    expect(result.status).toBe('COMPLETED');
    expect(calls).toEqual(['SendMessage']);
  });

  test('bloque au-delà de la limite', async () => {
    const { effects, calls } = makeEffects();
    const result = await runWorkflow({
      graph: compileRecipe(limited),
      effects,
      triggerOutputs: { member, [RUN_INFO_KEY]: { memberToday: 4, memberThisHour: 1 } },
    });
    expect(result.status).toBe('COMPLETED');
    expect(calls).toEqual([]);
  });

  test('sans compteur transmis, le nœud vaut zéro plutôt que de faire échouer l\'exécution', async () => {
    const { effects, calls } = makeEffects();
    const result = await runWorkflow({ graph: compileRecipe(limited), effects, triggerOutputs: { member } });
    expect(result.status).toBe('COMPLETED');
    expect(calls).toEqual(['SendMessage']);
  });
});

describe('filtre de salons du déclencheur', () => {
  /** Catégorie `cat` > salon `general` > fil `thread` ; `other` hors catégorie. */
  const guild = {
    channels: {
      cache: new Map<string, { parentId: string | null }>([
        ['cat', { parentId: null }],
        ['general', { parentId: 'cat' }],
        ['thread', { parentId: 'general' }],
        ['other', { parentId: null }],
      ]),
    },
  };

  const filtered = (channelIds: unknown, type = 'OnMessageSend') => compileRecipe({
    trigger: { type, config: { channelIds } },
    steps: [],
  });

  test('sans salon choisi, tout passe', () => {
    expect(matchesTriggerChannelFilter(guild, filtered([]), { channelId: 'other' })).toBe(true);
    expect(matchesTriggerChannelFilter(guild, compileRecipe({ trigger: { type: 'OnMessageSend' }, steps: [] }), { channelId: 'other' })).toBe(true);
  });

  test('un salon retenu couvre ses fils, une catégorie ses salons', () => {
    expect(matchesTriggerChannelFilter(guild, filtered(['general']), { channelId: 'general' })).toBe(true);
    expect(matchesTriggerChannelFilter(guild, filtered(['general']), { channelId: 'thread' })).toBe(true);
    expect(matchesTriggerChannelFilter(guild, filtered(['cat']), { channelId: 'thread' })).toBe(true);
    expect(matchesTriggerChannelFilter(guild, filtered(['general']), { channelId: 'other' })).toBe(false);
  });

  test('un événement sans salon ne passe pas un filtre posé', () => {
    expect(matchesTriggerChannelFilter(guild, filtered(['general']), {})).toBe(false);
  });

  test('une valeur restée d\'un autre déclencheur ne filtre rien', () => {
    expect(readTriggerChannelFilter(filtered(['general'], 'OnMemberJoin'))).toEqual([]);
  });

  test('ignore les entrées qui ne sont pas des identifiants', () => {
    expect(readTriggerChannelFilter(filtered(['general', 42, '', null]))).toEqual(['general']);
  });

  test('le filtre survit à l\'enregistrement et à la réouverture', () => {
    const recipe: Recipe = { trigger: { type: 'OnReactionAdd', config: { channelIds: ['general'] } }, steps: [] };
    expect(decompileGraph(compileRecipe(recipe))).toEqual(recipe);
  });
});

describe('filtre de rôles du déclencheur', () => {
  const filtered = (roleIds: unknown, type = 'OnRoleAdded') => compileRecipe({
    trigger: { type, config: { roleIds } },
    steps: [],
  });

  test('sans rôle retenu, tous les rôles passent', () => {
    expect(matchesTriggerRoleFilter(filtered([]), { roleId: 'vip' })).toBe(true);
    expect(matchesTriggerRoleFilter(compileRecipe({ trigger: { type: 'OnRoleAdded' }, steps: [] }), { roleId: 'vip' })).toBe(true);
  });

  test('seuls les rôles retenus passent', () => {
    expect(matchesTriggerRoleFilter(filtered(['vip']), { roleId: 'vip' })).toBe(true);
    expect(matchesTriggerRoleFilter(filtered(['vip']), { roleId: 'membre' })).toBe(false);
    expect(matchesTriggerRoleFilter(filtered(['vip'], 'OnRoleRemoved'), { roleId: 'membre' })).toBe(false);
  });

  test('un événement sans rôle ne passe pas un filtre posé', () => {
    expect(matchesTriggerRoleFilter(filtered(['vip']), {})).toBe(false);
  });

  test('une valeur restée d\'un autre déclencheur ne filtre rien', () => {
    expect(matchesTriggerRoleFilter(filtered(['vip'], 'OnMemberJoin'), {})).toBe(true);
  });

  test('le filtre survit à l\'enregistrement et à la réouverture', () => {
    const recipe: Recipe = { trigger: { type: 'OnRoleAdded', config: { roleIds: ['vip'] } }, steps: [] };
    expect(decompileGraph(compileRecipe(recipe))).toEqual(recipe);
  });
});

describe('nouveaux déclencheurs', () => {
  test('chaque déclencheur de l\'éditeur simple existe dans le catalogue, avec un groupe nommé', () => {
    for (const trigger of TRIGGER_LIBRARY) {
      expect(getNodeDef(trigger.type)?.category).toBe('trigger');
      expect(TRIGGER_GROUP_LABELS[trigger.group]).toBeTruthy();
    }
  });

  test('chaque déclencheur du catalogue est proposé dans l\'éditeur simple', () => {
    const listed = new Set(TRIGGER_LIBRARY.map((trigger) => trigger.type));
    const missing = NODE_CATALOG.filter((node) => node.category === 'trigger' && !listed.has(node.type));
    expect(missing.map((node) => node.type)).toEqual([]);
  });

  test('les déclencheurs liés à un salon proposent le filtre, pas ceux de structure', () => {
    const filterable = (type: string) => getNodeDef(type)?.config?.some((field) => field.key === 'channelIds') ?? false;
    expect(filterable('OnMessageDelete')).toBe(true);
    expect(filterable('OnAutoModTriggered')).toBe(true);
    expect(filterable('OnChannelCreated')).toBe(false);
    expect(filterable('OnSanctionRevoked')).toBe(false);
    expect(filterable('OnMessageEdit')).toBe(true);
    expect(filterable('OnVoiceMove')).toBe(true);
    expect(filterable('OnThreadCreated')).toBe(true);
    expect(filterable('OnMemberInvited')).toBe(false);
    expect(filterable('OnNicknameChanged')).toBe(false);
    expect(filterable('OnMemberBoost')).toBe(false);
  });

  test('un salon supprimé garde son nom utilisable dans un texte', async () => {
    const calls: { type: string; inputs: Record<string, unknown> }[] = [];
    const effects: WorkflowEffects = {
      ...makeEffects().effects,
      runAction: async (type, inputs) => {
        calls.push({ type, inputs });
        return {};
      },
    };

    const recipe: Recipe = {
      trigger: { type: 'OnChannelDeleted' },
      steps: [{
        id: 'log', kind: 'action', action: 'SendLogMessage',
        values: { text: { from: 'text', template: 'Salon supprimé : {channel.name}' } },
      }],
    };

    const graph = compileRecipe(recipe);
    expect(hasBlockingIssue(validateGraph(graph))).toBe(false);
    expect(decompileGraph(graph)).toEqual(recipe);

    const result = await runWorkflow({
      graph,
      effects,
      triggerOutputs: { channel: { kind: 'Channel', id: 'c1', name: 'annonces', categoryName: null } },
    });
    expect(result.status).toBe('COMPLETED');
    expect(calls[0]?.inputs.text).toBe('Salon supprimé : annonces');
  });
});

describe('déclencheurs d\'invitation, d\'édition, de vocal, de fil, de surnom et de boost', () => {
  const edit = (overrides: Partial<Parameters<typeof isMessageEdit>[0]>) => isMessageEdit({
    guildId: 'g',
    channelId: 'c',
    authorId: 'u',
    messageId: 'm',
    oldContent: 'avant',
    newContent: 'après',
    editedTimestamp: 1_000_000,
    timestamp: 1_000_500,
    ...overrides,
  });

  test('une modification récente du texte est une édition', () => {
    expect(edit({})).toBe(true);
    expect(edit({ oldContent: null })).toBe(true);
  });

  test('un aperçu de lien ou un épinglage n\'est pas une édition', () => {
    expect(edit({ oldContent: 'même', newContent: 'même' })).toBe(false);
    expect(edit({ editedTimestamp: null })).toBe(false);
    expect(edit({ editedTimestamp: undefined })).toBe(false);
    expect(edit({ oldContent: null, editedTimestamp: 1_000_500 - 3_600_000 })).toBe(false);
  });

  test('une mise à jour sans auteur ou sans texte est ignorée', () => {
    expect(edit({ authorId: null })).toBe(false);
    expect(edit({ newContent: null })).toBe(false);
  });

  test('un surnom posé par le bot est ignoré une fois, pas celui du membre', () => {
    expectBotNickname('g', 'u1', 'Alice [VIP]', 0);
    expect(isBotNicknameEcho('g', 'u1', 'Autre', 10)).toBe(false);
    expect(isBotNicknameEcho('g', 'u1', 'Alice [VIP]', 10)).toBe(true);
    expect(isBotNicknameEcho('g', 'u1', 'Alice [VIP]', 20)).toBe(false);
  });

  test('un surnom annoncé expire ou s\'oublie après un échec', () => {
    expectBotNickname('g', 'u2', null, 0);
    expect(isBotNicknameEcho('g', 'u2', '', 60_000)).toBe(false);

    const forget = expectBotNickname('g', 'u3', 'Bob', 0);
    forget();
    expect(isBotNicknameEcho('g', 'u3', 'Bob', 10)).toBe(false);
  });

  test('chaque déclencheur expose ses valeurs dans les textes', () => {
    const paths = (type: string) => contextTokens(type).map((token) => token.path);
    expect(paths('OnMemberInvited')).toEqual(expect.arrayContaining(['inviter.displayName', 'inviteCode', 'run.memberToday']));
    expect(paths('OnMessageEdit')).toEqual(expect.arrayContaining(['message.content', 'oldContent', 'channel.name']));
    expect(paths('OnVoiceMove')).toEqual(expect.arrayContaining(['channel.name', 'fromChannel.name', 'minutes']));
    expect(paths('OnThreadCreated')).toEqual(expect.arrayContaining(['thread.name', 'member.displayName', 'channel.name']));
    expect(paths('OnNicknameChanged')).toEqual(expect.arrayContaining(['oldNickname', 'newNickname']));
    expect(paths('OnMemberBoost')).toEqual(expect.arrayContaining(['member.displayName', 'boostCount']));
  });

  test('l\'anniversaire d\'un membre expose le membre et dépend du module Anniversaires', () => {
    expect(getNodeDef('OnMemberBirthday')?.event).toBe('member:birthday');
    expect(getNodeDef('OnMemberBirthday')?.module).toBe('birthdays');
    expect(contextTokens('OnMemberBirthday').map((token) => token.path)).toEqual(expect.arrayContaining(['member.displayName']));
  });

  test('les tournois exposent leurs valeurs et dépendent du module Tournois', () => {
    const tokens = (type: string) => contextTokens(type).map((token) => token.path);
    expect(getNodeDef('OnTournamentStarted')?.event).toBe('tournament:started');
    expect(getNodeDef('OnTournamentMatchPlayed')?.event).toBe('tournament:match-played');
    expect(getNodeDef('OnTournamentFinished')?.event).toBe('tournament:finished');
    for (const type of ['OnTournamentStarted', 'OnTournamentMatchPlayed', 'OnTournamentFinished']) {
      expect(getNodeDef(type)?.module).toBe('tournaments');
      expect(tokens(type)).toEqual(expect.arrayContaining(['tournament', 'link']));
    }
    expect(tokens('OnTournamentMatchPlayed')).toEqual(expect.arrayContaining(['member.displayName', 'match', 'opponents', 'score']));
    expect(tokens('OnTournamentFinished')).toEqual(expect.arrayContaining(['member.displayName', 'participants']));
  });

  test('le code d\'invitation n\'est proposé qu\'au déclencheur qui le fournit', () => {
    expect(availableConditions('OnMemberInvited').map((condition) => condition.key)).toContain('invite.code');
    expect(availableConditions('OnMemberJoin').map((condition) => condition.key)).not.toContain('invite.code');
  });

  const invited: Recipe = {
    trigger: { type: 'OnMemberInvited' },
    steps: [{
      id: 'c', kind: 'condition', match: 'all',
      tests: [{ id: 't', condition: 'invite.code', value: { from: 'text', template: 'partenaire' } }],
      then: [{
        id: 'log', kind: 'action', action: 'SendLogMessage',
        values: { text: { from: 'text', template: '{member.displayName} invité par [{inviter.displayName}]' } },
      }],
      otherwise: [],
    }],
  };

  test('une condition sur le code d\'invitation survit à la réouverture', () => {
    const graph = compileRecipe(invited);
    expect(hasBlockingIssue(validateGraph(graph))).toBe(false);
    const withoutTestId = (recipe: Recipe | null) => JSON.parse(JSON.stringify(recipe), (_key, value) => (
      value && typeof value === 'object' && 'condition' in value ? { ...value, id: 'ID' } : value
    ));
    expect(withoutTestId(decompileGraph(graph))).toEqual(withoutTestId(invited));
  });

  test('un auteur d\'invitation parti laisse un texte vide sans faire échouer', async () => {
    const calls: { type: string; inputs: Record<string, unknown> }[] = [];
    const effects: WorkflowEffects = {
      ...makeEffects().effects,
      runAction: async (type, inputs) => {
        calls.push({ type, inputs });
        return {};
      },
    };
    const member: MemberValue = {
      kind: 'Member', id: 'u1', tag: 'alice', displayName: 'Alice', isBot: false,
      roleIds: [], accountCreatedAt: null, joinedAt: null,
    };

    const run = (inviteCode: string) => runWorkflow({
      graph: compileRecipe(invited),
      effects,
      triggerOutputs: { member, inviter: null, inviteCode },
    });

    expect((await run('autre')).status).toBe('COMPLETED');
    expect(calls).toEqual([]);

    expect((await run('partenaire')).status).toBe('COMPLETED');
    expect(calls[0]?.inputs.text).toBe('Alice invité par []');
  });
});

describe('déclencheurs de ticket', () => {
  test('chaque déclencheur expose ses valeurs et propose le filtre de salons', () => {
    const paths = (type: string) => contextTokens(type).map((token) => token.path);
    expect(paths('OnTicketClosed')).toEqual(expect.arrayContaining([
      'member.displayName', 'closedBy.displayName', 'staff.displayName', 'channel.name', 'subject', 'ticketType', 'minutes',
    ]));
    expect(paths('OnTicketRated')).toEqual(expect.arrayContaining(['member.displayName', 'staff.displayName', 'rating', 'ticketType']));

    const filterable = (type: string) => getNodeDef(type)?.config?.some((field) => field.key === 'channelIds') ?? false;
    expect(filterable('OnTicketClosed')).toBe(true);
    expect(filterable('OnTicketRated')).toBe(true);
    expect(filterable('OnTicketCreated')).toBe(true);
    expect(paths('OnTicketCreated')).toContain('ticketType');
  });

  test('la note n\'est proposée qu\'à l\'avis, le type de ticket aux trois', () => {
    const keys = (type: string) => availableConditions(type).map((condition) => condition.key);
    expect(keys('OnTicketRated')).toEqual(expect.arrayContaining(['ticket.rating', 'ticket.type']));
    expect(keys('OnTicketClosed')).toContain('ticket.type');
    expect(keys('OnTicketClosed')).not.toContain('ticket.rating');
    expect(keys('OnTicketCreated')).toContain('ticket.type');
    expect(keys('OnTicketCreated')).not.toContain('ticket.rating');
  });

  const badReview: Recipe = {
    trigger: { type: 'OnTicketRated' },
    steps: [{
      id: 'c', kind: 'condition', match: 'all',
      tests: [{ id: 't', condition: 'ticket.rating', operator: 'lte', value: { from: 'number', value: 2 } }],
      then: [{
        id: 'log', kind: 'action', action: 'SendLogMessage',
        values: { text: { from: 'text', template: '{rating}/5 pour [{staff.displayName}] sur {subject}' } },
      }],
      otherwise: [],
    }],
  };

  test('une condition sur la note survit à la réouverture et filtre à l\'exécution', async () => {
    const graph = compileRecipe(badReview);
    expect(hasBlockingIssue(validateGraph(graph))).toBe(false);
    const withoutTestId = (recipe: Recipe | null) => JSON.parse(JSON.stringify(recipe), (_key, value) => (
      value && typeof value === 'object' && 'condition' in value ? { ...value, id: 'ID' } : value
    ));
    expect(withoutTestId(decompileGraph(graph))).toEqual(withoutTestId(badReview));

    const calls: { type: string; inputs: Record<string, unknown> }[] = [];
    const effects: WorkflowEffects = {
      ...makeEffects().effects,
      runAction: async (type, inputs) => {
        calls.push({ type, inputs });
        return {};
      },
    };
    const run = (rating: number) => runWorkflow({
      graph,
      effects,
      triggerOutputs: { member, staff: null, channel: null, rating, subject: 'Remboursement', ticketType: 'Support' },
    });

    expect((await run(4)).status).toBe('COMPLETED');
    expect(calls).toEqual([]);

    expect((await run(1)).status).toBe('COMPLETED');
    expect(calls[0]?.inputs.text).toBe('1/5 pour [] sur Remboursement');
  });

  test('le salon annoncé est celui du serveur du ticket', () => {
    const base = { mode: 'CHANNEL', staffServerGuildId: null, channelId: 'c1', threadId: null };
    expect(ticketGuildChannelId(base)).toBe('c1');
    expect(ticketGuildChannelId({ ...base, mode: 'THREAD', channelId: null, threadId: 't1' })).toBe('t1');
    expect(ticketGuildChannelId({ ...base, mode: 'DM', channelId: null, threadId: 't1' })).toBeNull();
    expect(ticketGuildChannelId({ ...base, staffServerGuildId: 'staff' })).toBeNull();
  });
});

describe('déclencheurs de sanction', () => {
  const withoutTestId = (recipe: Recipe | null) => JSON.parse(JSON.stringify(recipe), (_key, value) => (
    value && typeof value === 'object' && 'condition' in value ? { ...value, id: 'ID' } : value
  ));

  test('la sanction expose le modérateur, la durée et le type traduit', () => {
    const paths = contextTokens('OnSanctionApplied').map((token) => token.path);
    expect(paths).toEqual(expect.arrayContaining(['moderator.displayName', 'minutes', 'typeLabel', 'reason']));
  });

  test('les conditions sur le type passent par des booléens propres à chaque déclencheur', () => {
    const keys = (type: string) => availableConditions(type).map((condition) => condition.key);
    expect(keys('OnSanctionApplied')).toEqual(expect.arrayContaining([
      'sanction.isWarn', 'sanction.isTimeout', 'sanction.isKick', 'sanction.isBan', 'sanction.isSoftban',
    ]));
    expect(keys('OnSanctionApplied')).not.toContain('sanction.isUnban');
    expect(keys('OnSanctionRevoked')).toEqual(expect.arrayContaining(['sanction.isUnban', 'sanction.isUntimeout']));
    expect(keys('OnSanctionRevoked')).not.toContain('sanction.isBan');
  });

  test('l\'ancienne condition sur le code n\'est plus proposée mais reste relisible', () => {
    expect(availableConditions('OnSanctionApplied').map((condition) => condition.key)).not.toContain('sanction.is');

    const legacy: Recipe = {
      trigger: { type: 'OnSanctionApplied' },
      steps: [{
        id: 'c', kind: 'condition', match: 'all',
        tests: [{ id: 't', condition: 'sanction.is', value: { from: 'text', template: 'BAN' } }],
        then: [{
          id: 'log', kind: 'action', action: 'SendLogMessage',
          values: { text: { from: 'text', template: '{typeLabel} pour {member.displayName}' } },
        }],
        otherwise: [],
      }],
    };
    expect(withoutTestId(decompileGraph(compileRecipe(legacy)))).toEqual(withoutTestId(legacy));
  });

  test('« la sanction est un bannissement » survit à la réouverture et filtre à l\'exécution', async () => {
    const recipe: Recipe = {
      trigger: { type: 'OnSanctionApplied' },
      steps: [{
        id: 'c', kind: 'condition', match: 'all',
        tests: [
          { id: 't1', condition: 'sanction.isBan' },
          { id: 't2', condition: 'sanction.isKick', negate: true },
        ],
        then: [{
          id: 'log', kind: 'action', action: 'SendLogMessage',
          values: { text: { from: 'text', template: '{typeLabel} ({minutes} min) par [{moderator.displayName}]' } },
        }],
        otherwise: [],
      }],
    };
    const graph = compileRecipe(recipe);
    expect(hasBlockingIssue(validateGraph(graph))).toBe(false);
    expect(withoutTestId(decompileGraph(graph))).toEqual(withoutTestId(recipe));

    const calls: { type: string; inputs: Record<string, unknown> }[] = [];
    const effects: WorkflowEffects = {
      ...makeEffects().effects,
      runAction: async (type, inputs) => {
        calls.push({ type, inputs });
        return {};
      },
    };
    const flags = { isWarn: false, isTimeout: false, isKick: false, isBan: false, isSoftban: false };
    const run = (outputs: Record<string, unknown>) => runWorkflow({
      graph,
      effects,
      triggerOutputs: { member, moderator: null, reason: 'Spam', minutes: 0, ...flags, ...outputs },
    });

    expect((await run({ type: 'KICK', typeLabel: 'Expulsion', isKick: true })).status).toBe('COMPLETED');
    expect(calls).toEqual([]);

    expect((await run({ type: 'TEMP_BAN', typeLabel: 'Bannissement temporaire', isBan: true, minutes: 1440 })).status).toBe('COMPLETED');
    expect(calls[0]?.inputs.text).toBe('Bannissement temporaire (1440 min) par []');
  });
});

describe('déclencheurs de réaction', () => {
  const MESSAGE = '1418000000000000001';
  const OTHER = '1418000000000000002';

  const filtered = (config: Record<string, unknown>, type = 'OnReactionAdd') => compileRecipe({
    trigger: { type, config },
    steps: [],
  });

  test('ajout et retrait exposent le message, son auteur et l\'émoji', () => {
    for (const type of ['OnReactionAdd', 'OnReactionRemove']) {
      const paths = contextTokens(type).map((token) => token.path);
      expect(paths).toEqual(expect.arrayContaining(['member.displayName', 'emoji', 'message.content', 'author.displayName']));
      expect(availableConditions(type).map((condition) => condition.key)).toEqual(
        expect.arrayContaining(['emoji.is', 'message.contains']),
      );
    }
  });

  test('un lien de message donne l\'identifiant du message, pas celui du serveur ni du salon', () => {
    expect(parseMessageFilter(`https://discord.com/channels/1418000000000000009/1418000000000000008/${MESSAGE}`)).toEqual([MESSAGE]);
    expect(parseMessageFilter(`${MESSAGE}, ${OTHER}\n${MESSAGE}`)).toEqual([MESSAGE, OTHER]);
    expect(parseMessageFilter('pas un lien')).toEqual([]);
  });

  test('les émojis se reconnaissent collés, séparés ou sous forme personnalisée', () => {
    expect(parseEmojiFilter('\u2705\u{1F3AE}')).toEqual(['\u2705', '\u{1F3AE}']);
    expect(parseEmojiFilter('<:kekw:1418000000000000003> :pog: gg')).toEqual(['kekw', 'pog', 'gg']);
    expect(parseEmojiFilter('\u{1F44D}\u{1F3FD}')).toEqual(['\u{1F44D}\u{1F3FD}']);
    expect(normalizeEmoji('\u2764\uFE0F')).toBe(normalizeEmoji('\u2764'));
  });

  test('sans filtre, toutes les réactions passent', () => {
    expect(matchesTriggerReactionFilter(filtered({}), { messageId: OTHER, emoji: '\u{1F3AE}' })).toBe(true);
    expect(matchesTriggerReactionFilter(filtered({ messages: '', emojis: '  ' }), { messageId: OTHER, emoji: '\u{1F3AE}' })).toBe(true);
  });

  test('seuls le message et les émojis retenus passent', () => {
    const graph = filtered({ messages: `https://discord.com/channels/1/2/${MESSAGE}`, emojis: '\u2705 :kekw:' });
    expect(matchesTriggerReactionFilter(graph, { messageId: MESSAGE, emoji: '\u2705' })).toBe(true);
    expect(matchesTriggerReactionFilter(graph, { messageId: MESSAGE, emoji: 'kekw' })).toBe(true);
    expect(matchesTriggerReactionFilter(graph, { messageId: MESSAGE, emoji: '\u{1F3AE}' })).toBe(false);
    expect(matchesTriggerReactionFilter(graph, { messageId: OTHER, emoji: '\u2705' })).toBe(false);
    expect(matchesTriggerReactionFilter(graph, {})).toBe(false);
  });

  test('le sélecteur de variante ne fait pas manquer un émoji', () => {
    expect(matchesTriggerReactionFilter(filtered({ emojis: '\u2764\uFE0F' }), { emoji: '\u2764' })).toBe(true);
    expect(matchesTriggerReactionFilter(filtered({ emojis: '\u2764' }), { emoji: '\u2764\uFE0F' })).toBe(true);
  });

  test('une valeur restée d\'un autre déclencheur ne filtre rien', () => {
    expect(matchesTriggerReactionFilter(filtered({ messages: MESSAGE }, 'OnMessageSend'), { messageId: OTHER })).toBe(true);
  });

  test('un rôle-réaction complet survit à la réouverture et retire le rôle au retrait', async () => {
    const recipe: Recipe = {
      trigger: { type: 'OnReactionRemove', config: { messages: MESSAGE, emojis: '\u2705' } },
      steps: [{
        id: 'a', kind: 'action', action: 'RemoveRole',
        values: { role: { from: 'role', roleId: 'r1' }, member: { from: 'context', path: 'member' } },
      }],
    };

    const graph = compileRecipe(recipe);
    expect(hasBlockingIssue(validateGraph(graph))).toBe(false);
    expect(decompileGraph(graph)).toEqual(recipe);

    const calls: { type: string; inputs: Record<string, unknown> }[] = [];
    const result = await runWorkflow({
      graph,
      effects: {
        ...makeEffects().effects,
        getRole: async (roleId) => ({ kind: 'Role', id: roleId, name: 'Joueur' }),
        runAction: async (type, inputs) => {
          calls.push({ type, inputs });
          return {};
        },
      },
      triggerOutputs: {
        member,
        emoji: '\u2705',
        channel: null,
        message: { kind: 'Message', id: MESSAGE, content: '', channelId: 'c1', authorId: '' },
        author: null,
      },
    });
    expect(result.status).toBe('COMPLETED');
    expect(calls.map((call) => call.type)).toEqual(['RemoveRole']);
    expect((calls[0]?.inputs.member as MemberValue | undefined)?.id).toBe('u1');
  });
});

describe('déclencheurs de formulaire et de suggestion', () => {
  const keys = (type: string) => availableConditions(type).map((condition) => condition.key);
  const paths = (type: string) => contextTokens(type).map((token) => token.path);
  const withoutTestId = (recipe: Recipe | null) => JSON.parse(JSON.stringify(recipe), (_key, value) => (
    value && typeof value === 'object' && 'condition' in value ? { ...value, id: 'ID' } : value
  ));

  test('le formulaire expose son nom, les réponses et le nom indiqué', () => {
    expect(paths('OnFormSubmitted')).toEqual(expect.arrayContaining(['member', 'formName', 'answers', 'authorName']));
    expect(keys('OnFormSubmitted')).toEqual(expect.arrayContaining(['form.is', 'form.answersContain']));
    expect(keys('OnMemberJoin')).not.toContain('form.is');
  });

  test('les réponses suivent l\'ordre du formulaire, sous le libellé de chaque question', () => {
    const structure = {
      title: 'Candidature',
      fields: [
        { id: 'f1', label: 'Pseudo en jeu', type: 'short_text', required: true },
        { id: 'f2', label: 'Disponibilités', type: 'checkboxes', required: false },
        { id: 'f3', label: 'Motivation', type: 'paragraph', required: false },
      ],
    };
    expect(labelFormAnswers(structure, { f3: '  ', f2: ['Soir', 'Week-end'], f1: 'Alice', inconnu: 'x' })).toEqual([
      { label: 'Pseudo en jeu', value: 'Alice' },
      { label: 'Disponibilités', value: 'Soir, Week-end' },
      { label: 'inconnu', value: 'x' },
    ]);
  });

  test('le champ ajouté aux formulaires sans texte garde un libellé lisible', () => {
    expect(labelFormAnswers({ fields: [] }, { default_response: 'Bonjour' })).toEqual([{ label: 'Votre message', value: 'Bonjour' }]);
    expect(labelFormAnswers(null, { a: 'b' })).toEqual([{ label: 'a', value: 'b' }]);
  });

  test('la suggestion publiée expose son message, la suggestion traitée la décision et les votes', () => {
    expect(paths('OnSuggestionCreated')).toEqual(expect.arrayContaining(['member', 'content', 'channel', 'message']));
    expect(paths('OnSuggestionResolved')).toEqual(expect.arrayContaining([
      'member', 'staff.displayName', 'content', 'response', 'statusLabel', 'upvotes', 'downvotes',
    ]));
    expect(keys('OnSuggestionResolved')).toEqual(expect.arrayContaining([
      'suggestion.isApproved', 'suggestion.isRejected', 'suggestion.isImplemented',
    ]));
    expect(keys('OnSuggestionCreated')).not.toContain('suggestion.isApproved');
  });

  test('la suggestion traitée expose aussi le statut précédent, « en cours », le titre et la catégorie', () => {
    expect(paths('OnSuggestionResolved')).toEqual(expect.arrayContaining(['previousStatusLabel', 'title', 'category']));
    expect(keys('OnSuggestionResolved')).toContain('suggestion.isInProgress');
    expect(SUGGESTION_STATUS_LABELS.IN_PROGRESS).toBeDefined();
  });

  test('le seuil de votes atteint expose la suggestion, ses votes et son message', () => {
    expect(paths('OnSuggestionThresholdReached')).toEqual(expect.arrayContaining([
      'member', 'content', 'title', 'category', 'upvotes', 'downvotes', 'threshold', 'message',
    ]));
  });

  test('« la suggestion est approuvée » survit à la réouverture et filtre à l\'exécution', async () => {
    const recipe: Recipe = {
      trigger: { type: 'OnSuggestionResolved' },
      steps: [{
        id: 'c', kind: 'condition', match: 'all',
        tests: [{ id: 't', condition: 'suggestion.isApproved' }],
        then: [{
          id: 'dm', kind: 'action', action: 'SendDM',
          values: {
            text: { from: 'text', template: 'Suggestion {statusLabel} ({upvotes} votes pour)' },
            member: { from: 'context', path: 'member' },
          },
        }],
        otherwise: [],
      }],
    };

    const graph = compileRecipe(recipe);
    expect(hasBlockingIssue(validateGraph(graph))).toBe(false);
    expect(withoutTestId(decompileGraph(graph))).toEqual(withoutTestId(recipe));

    const run = async (outputs: Record<string, unknown>) => {
      const calls: { type: string; inputs: Record<string, unknown> }[] = [];
      const effects: WorkflowEffects = {
        ...makeEffects().effects,
        runAction: async (type, inputs) => {
          calls.push({ type, inputs });
          return {};
        },
      };
      const result = await runWorkflow({
        graph,
        effects,
        triggerOutputs: {
          member, staff: null, content: 'Un salon musique', response: 'Bonne idée',
          upvotes: 12, downvotes: 1, isApproved: false, isRejected: false, isImplemented: false,
          ...outputs,
        },
      });
      return { result, calls };
    };

    const approved = await run({ statusLabel: 'Approuvée', isApproved: true });
    expect(approved.result.status).toBe('COMPLETED');
    expect(approved.calls[0]?.inputs.text).toBe('Suggestion Approuvée (12 votes pour)');

    const rejected = await run({ statusLabel: 'Refusée', isRejected: true });
    expect(rejected.calls).toEqual([]);
  });
});

describe('déclencheurs de réputation', () => {
  test('remercier et être remercié partent du même vote, rattachés au module Réputation', () => {
    for (const type of ['OnReputationGiven', 'OnReputationReceived']) {
      const def = getNodeDef(type);
      expect(def?.category).toBe('trigger');
      expect(def?.event).toBe('reputation:given');
      expect(def?.module).toBe('reputation');
      expect(def?.config?.some((field) => field.key === 'channelIds')).toBe(true);
    }
  });

  test('« membre » désigne celui qui remercie, puis celui qui est remercié', () => {
    const paths = (type: string) => contextTokens(type).map((token) => token.path);
    expect(paths('OnReputationGiven')).toEqual(expect.arrayContaining(['member.displayName', 'receiver.displayName', 'reason', 'reputation', 'channel.name']));
    expect(paths('OnReputationReceived')).toEqual(expect.arrayContaining(['member.displayName', 'giver.displayName', 'reason', 'reputation', 'channel.name']));
    expect(paths('OnReputationGiven')).not.toContain('giver.displayName');
    expect(paths('OnReputationReceived')).not.toContain('receiver.displayName');
  });

  test('une recette « être remercié » se compile et se relit à l\'identique', () => {
    const recipe: Recipe = {
      trigger: { type: 'OnReputationReceived' },
      steps: [{
        id: 'log', kind: 'action', action: 'SendLogMessage',
        values: { text: { from: 'text', template: '{giver.displayName} remercie {member.displayName} ({reputation} points) : {reason}' } },
      }],
    };
    const graph = compileRecipe(recipe);
    expect(hasBlockingIssue(validateGraph(graph))).toBe(false);
    expect(decompileGraph(graph)).toEqual(recipe);
  });

  test('la condition sur la réputation n\'est proposée qu\'aux deux déclencheurs de remerciement', () => {
    const keys = (type: string) => availableConditions(type).map((condition) => condition.key);
    expect(keys('OnReputationGiven')).toContain('reputation.points');
    expect(keys('OnReputationReceived')).toContain('reputation.points');
    // La dette de clan expose aussi un total : la condition ne doit pas s'y glisser.
    expect(keys('OnClanDebtOpened')).not.toContain('reputation.points');
    expect(keys('OnLevelUp')).not.toContain('reputation.points');
  });

  test('les modèles de réputation se compilent et se relisent à l\'identique', () => {
    for (const id of ['reputation-thanks-dm', 'reputation-milestone']) {
      const template = RECIPE_TEMPLATES.find((entry) => entry.id === id);
      expect(template).toBeDefined();
      const recipe = template!.build();
      expect(recipe.trigger.type).toBe('OnReputationReceived');
      // L'id d'un test de condition est tiré au hasard, et un salon laissé vide à choisir n'est pas relu.
      const normalize = (value: Recipe | null) => JSON.parse(JSON.stringify(value), (key, node) => {
        if (node && typeof node === 'object' && 'condition' in node) return { ...node, id: 'ID' };
        return key === 'channel' && node?.channelId === '' ? undefined : node;
      });
      expect(normalize(decompileGraph(compileRecipe(recipe)))).toEqual(normalize(recipe));
    }
  });

  test('le message privé au membre remercié est prêt à l\'emploi, sans réglage', () => {
    const recipe = RECIPE_TEMPLATES.find((entry) => entry.id === 'reputation-thanks-dm')!.build();
    expect(hasBlockingIssue(validateGraph(compileRecipe(recipe)))).toBe(false);
  });
});

describe('déclencheurs de saison', () => {
  test('ouverture et clôture sont rattachées au module Saisons', () => {
    expect(getNodeDef('OnSeasonStarted')).toMatchObject({ category: 'trigger', event: 'season:started', module: 'seasons' });
    expect(getNodeDef('OnSeasonEnded')).toMatchObject({ category: 'trigger', event: 'season:ended', module: 'seasons' });
  });

  test('la clôture expose le premier comme membre, avec la saison et ses chiffres', () => {
    const paths = (type: string) => contextTokens(type).map((token) => token.path);
    expect(paths('OnSeasonStarted')).toEqual(expect.arrayContaining(['season', 'number']));
    expect(paths('OnSeasonStarted')).not.toContain('member.displayName');
    expect(paths('OnSeasonEnded')).toEqual(expect.arrayContaining(['member.displayName', 'season', 'number', 'participants', 'winnerXp']));
  });

  test('une recette « fin de saison » se compile et se relit à l\'identique', () => {
    const recipe: Recipe = {
      trigger: { type: 'OnSeasonEnded' },
      steps: [{
        id: 'log', kind: 'action', action: 'SendLogMessage',
        values: { text: { from: 'text', template: '{season} terminée : {member.displayName} gagne avec {winnerXp} XP ({participants} participants)' } },
      }],
    };
    const graph = compileRecipe(recipe);
    expect(hasBlockingIssue(validateGraph(graph))).toBe(false);
    expect(decompileGraph(graph)).toEqual(recipe);
  });
});

describe('déclencheurs de Starlight', () => {
  test('mise à la une et retrait, rattachés au module Starlight, filtrables par salon', () => {
    for (const [type, event] of [['OnStarboardFeatured', 'starboard:featured'], ['OnStarboardRemoved', 'starboard:removed']]) {
      const def = getNodeDef(type);
      expect(def?.category).toBe('trigger');
      expect(def?.event).toBe(event);
      expect(def?.module).toBe('starboard');
      expect(def?.config?.some((field) => field.key === 'channelIds')).toBe(true);
    }
  });

  test('« membre » est l’auteur ; score, compte et motif exposés', () => {
    const paths = (type: string) => contextTokens(type).map((token) => token.path);
    expect(paths('OnStarboardFeatured')).toEqual(expect.arrayContaining(['member.displayName', 'channel.name', 'score', 'featuredCount', 'messageUrl', 'starMessageUrl']));
    expect(paths('OnStarboardRemoved')).toEqual(expect.arrayContaining(['member.displayName', 'channel.name', 'score', 'reason']));
  });

  test('une recette « message à la une » se compile et se relit à l\'identique', () => {
    const recipe: Recipe = {
      trigger: { type: 'OnStarboardFeatured' },
      steps: [{
        id: 'log', kind: 'action', action: 'SendLogMessage',
        values: { text: { from: 'text', template: '{member.displayName} passe à la une ({score} points, {featuredCount} au total) : {messageUrl}' } },
      }],
    };
    const graph = compileRecipe(recipe);
    expect(hasBlockingIssue(validateGraph(graph))).toBe(false);
    expect(decompileGraph(graph)).toEqual(recipe);
  });
});

describe('déclencheurs Vérification réussie et Alerte AegisAI', () => {
  const keys = (type: string) => availableConditions(type).map((condition) => condition.key);

  test('chacun écoute son événement', () => {
    expect(getNodeDef('OnVerificationPassed')).toMatchObject({ category: 'trigger', event: 'verification:passed' });
    expect(getNodeDef('OnAegisAlert')).toMatchObject({ category: 'trigger', event: 'aegis:alert' });
  });

  test('l’alerte expose le membre, le salon, la catégorie et le score, et se filtre par salon', () => {
    const paths = contextTokens('OnAegisAlert').map((token) => token.path);
    expect(paths).toEqual(expect.arrayContaining(['member.displayName', 'channel.name', 'categoryLabel', 'score']));
    expect(getNodeDef('OnAegisAlert')?.config?.some((field) => field.key === 'channelIds')).toBe(true);
  });

  test('conditions sur la catégorie, le score et le traitement automatique', () => {
    expect(keys('OnAegisAlert')).toEqual(expect.arrayContaining([
      'aegis.isToxic', 'aegis.isHarassment', 'aegis.isConflict', 'aegis.isDistress', 'aegis.isAutomatic', 'aegis.score',
    ]));
    expect(keys('OnStarboardFeatured')).not.toContain('aegis.score');
  });

  test('la vérification distingue le captcha du parcours web', () => {
    expect(contextTokens('OnVerificationPassed').map((token) => token.path)).toEqual(expect.arrayContaining(['member.displayName', 'methodLabel']));
    expect(keys('OnVerificationPassed')).toContain('verification.isCaptcha');
  });
});

describe('déclencheurs des modules Loterie, Twitch, Boutique, Appels, Recrutement, Absences et Événements', () => {
  const tokens = (type: string) => contextTokens(type).map((token) => token.path);
  const expected: Array<[type: string, event: string, module: string, paths: string[]]> = [
    ['OnLotteryTicketsBought', 'lottery:tickets-bought', 'lottery', ['member.displayName', 'lottery', 'tickets', 'held', 'total']],
    ['OnLotteryWinner', 'lottery:winner', 'lottery', ['member.displayName', 'lottery', 'rank', 'prize']],
    ['OnStreamStarted', 'twitch:live-started', 'twitch', ['streamer', 'title', 'game', 'link']],
    ['OnStreamEnded', 'twitch:live-ended', 'twitch', ['streamer', 'title', 'minutes', 'link']],
    ['OnShopPurchase', 'shop:order-completed', 'economy', ['member.displayName', 'buyer.displayName', 'offer', 'price']],
    ['OnShopOrderRefused', 'shop:order-refused', 'economy', ['member.displayName', 'staff.displayName', 'offer', 'price', 'reason']],
    ['OnBanAppealSubmitted', 'ban-appeal:submitted', 'ban_appeals', ['member.displayName', 'sanctions']],
    ['OnBanAppealDecided', 'ban-appeal:decided', 'ban_appeals', ['member.displayName', 'staff.displayName', 'decisionLabel', 'reason']],
    ['OnCandidatureAccepted', 'recruitment:hired', 'recruitment', ['member.displayName', 'staff.displayName', 'grade']],
    ['OnCandidatureRejected', 'recruitment:rejected', 'recruitment', ['member.displayName', 'staff.displayName', 'reason']],
    ['OnStaffAbsenceApproved', 'absence:approved', 'absences', ['member.displayName', 'absenceType', 'reason', 'startDate', 'endDate']],
    ['OnStaffAbsenceEnded', 'absence:ended', 'absences', ['member.displayName', 'absenceType', 'reason']],
    ['OnEventRegistered', 'event:registered', 'events', ['member.displayName', 'event', 'registrations', 'maxEntries']],
    ['OnEventPublished', 'event:published', 'events', ['event', 'channel.name']],
  ];

  test.each(expected)('%s écoute %s, dépend du module %s et expose ses valeurs', (type, event, module, paths) => {
    expect(getNodeDef(type)).toMatchObject({ category: 'trigger', event, module });
    expect(tokens(type)).toEqual(expect.arrayContaining(paths));
  });

  test('un événement du bus ne réveille qu\'un seul déclencheur', () => {
    const events = NODE_CATALOG.filter((node) => node.category === 'trigger' && node.event).map((node) => node.event);
    for (const [, event] of expected) expect(events.filter((other) => other === event)).toHaveLength(1);
  });

  test('la décision d\'un appel se lit en clair et se teste par des booléens', () => {
    expect(BAN_APPEAL_DECISION_LABELS).toEqual({ ACCEPTED: 'Accepté', DENIED: 'Refusé', DENIED_PERMANENT: 'Refusé définitivement' });
    const ports = getNodeDef('OnBanAppealDecided')?.outputs.map((port) => port.id) ?? [];
    expect(ports).toEqual(expect.arrayContaining(['isAccepted', 'isDenied', 'isPermanent']));
  });

  test('une recette « gagnant de la loterie » se compile et se relit à l\'identique', () => {
    const recipe: Recipe = {
      trigger: { type: 'OnLotteryWinner' },
      steps: [{
        id: 'log', kind: 'action', action: 'SendLogMessage',
        values: { text: { from: 'text', template: '{lottery} : {member.displayName} gagne {prize} (rang {rank})' } },
      }],
    };
    const graph = compileRecipe(recipe);
    expect(hasBlockingIssue(validateGraph(graph))).toBe(false);
    expect(decompileGraph(graph)).toEqual(recipe);
  });
});

describe('déclencheurs Discord : fin de boost, exclusion, épingle, invitation, post de forum', () => {
  const tokens = (type: string) => contextTokens(type).map((token) => token.path);
  const expected: Array<[type: string, event: string, paths: string[]]> = [
    ['OnMemberUnboost', 'member:unboost', ['member.displayName', 'boostCount']],
    ['OnMemberTimedOut', 'member:timeout', ['member.displayName', 'minutes']],
    ['OnMessagePinned', 'message:pinned', ['member.displayName', 'message.content', 'channel.name']],
    ['OnInviteCreated', 'invite:create', ['member.displayName', 'inviteCode', 'channel.name', 'maxUses', 'hours']],
  ];

  test.each(expected)('%s écoute %s et expose ses valeurs', (type, event, paths) => {
    expect(getNodeDef(type)).toMatchObject({ category: 'trigger', event });
    expect(tokens(type)).toEqual(expect.arrayContaining(paths));
  });

  test('épingle et invitation se filtrent par salon, pas la fin de boost ni l\'exclusion', () => {
    const filterable = (type: string) => getNodeDef(type)?.config?.some((field) => field.key === 'channelIds') ?? false;
    expect(filterable('OnMessagePinned')).toBe(true);
    expect(filterable('OnInviteCreated')).toBe(true);
    expect(filterable('OnMemberUnboost')).toBe(false);
    expect(filterable('OnMemberTimedOut')).toBe(false);
  });

  test('un fil créé dit s\'il est un post de forum et porte ses tags', () => {
    expect(tokens('OnThreadCreated')).toEqual(expect.arrayContaining(['tags', 'isForumPost']));
  });
});

describe('lecture des mises à jour de membre', () => {
  const now = 1_000_000;
  test('une exclusion posée part, une exclusion prolongée ou déjà échue non', () => {
    expect(newTimeoutUntil(null, now + 60_000, now)).toBe(now + 60_000);
    expect(newTimeoutUntil(now - 1, now + 60_000, now)).toBe(now + 60_000);
    expect(newTimeoutUntil(now + 30_000, now + 60_000, now)).toBeNull();
    expect(newTimeoutUntil(null, now - 1, now)).toBeNull();
    expect(newTimeoutUntil(null, null, now)).toBeNull();
  });

  test('la fin de boost se lit à la disparition de la date de boost', () => {
    expect(stoppedBoosting(new Date(now), null)).toBe(true);
    expect(stoppedBoosting(null, null)).toBe(false);
    expect(stoppedBoosting(new Date(now), new Date(now))).toBe(false);
  });
});

describe('déclencheurs : santé des salons, paliers de messages et de vocal, raid et donjon', () => {
  const tokens = (type: string) => contextTokens(type).map((token) => token.path);
  const expected: Array<[type: string, event: string, paths: string[]]> = [
    ['OnChannelHealthAlert', 'channel:health-alert', ['channel.name', 'status', 'reason', 'messagesPerDay', 'applied']],
    ['OnMessageMilestone', 'member:messages-counted', ['member.displayName', 'messages']],
    ['OnVoiceMilestone', 'member:voice-counted', ['member.displayName', 'hours']],
    ['OnRaidFinished', 'rpg:raid-rewarded', ['member.displayName', 'boss', 'victory', 'xp', 'coins']],
    ['OnDungeonCleared', 'rpg:dungeon-cleared', ['member.displayName', 'dungeon', 'floors', 'xp', 'coins', 'firstClear']],
  ];

  test.each(expected)('%s écoute %s et expose ses valeurs', (type, event, paths) => {
    expect(getNodeDef(type)).toMatchObject({ category: 'trigger', event });
    expect(tokens(type)).toEqual(expect.arrayContaining(paths));
  });

  test('chacun a sa carte dans la bibliothèque', () => {
    for (const [type] of expected) expect(TRIGGER_LIBRARY.some((entry) => entry.type === type)).toBe(true);
  });

  test('les déclencheurs de modules dépendent de leur module', () => {
    expect(getNodeDef('OnChannelHealthAlert')?.module).toBe('channel_health');
    expect(getNodeDef('OnRaidFinished')?.module).toBe('economy');
    expect(getNodeDef('OnDungeonCleared')?.module).toBe('economy');
  });

  test('chaque état de santé a son libellé', () => {
    expect(Object.keys(CHANNEL_HEALTH_STATUS_LABELS).sort()).toEqual(['DEAD', 'OVERLOADED', 'UNDERUSED']);
  });
});

describe('palier du déclencheur (N messages, N heures de vocal)', () => {
  const graph = (threshold: unknown, type = 'OnMessageMilestone'): WorkflowGraph => ({
    nodes: [{ id: 't', type, position: { x: 0, y: 0 }, config: { threshold } }],
    edges: [],
  });

  test('le palier se lit sur les seuls déclencheurs qui en ont un', () => {
    expect(readTriggerThreshold(graph(100))).toBe(100);
    expect(readTriggerThreshold(graph(10, 'OnVoiceMilestone'))).toBe(10);
    expect(readTriggerThreshold(graph(100, 'OnMemberJoin'))).toBeNull();
  });

  test('un palier absent ou invalide revient à la valeur par défaut', () => {
    expect(readTriggerThreshold(graph(undefined))).toBe(getNodeDef('OnMessageMilestone')?.config?.find((f) => f.key === 'threshold')?.defaultValue as number);
    expect(readTriggerThreshold(graph(-5))).toBe(1);
  });

  test('ne part qu\'au franchissement du palier, une seule fois', () => {
    expect(matchesTriggerThreshold(graph(100), { before: 99, after: 100 })).toBe(true);
    expect(matchesTriggerThreshold(graph(100), { before: 95, after: 103 })).toBe(true);
    expect(matchesTriggerThreshold(graph(100), { before: 100, after: 101 })).toBe(false);
    expect(matchesTriggerThreshold(graph(100), { before: 50, after: 99 })).toBe(false);
    expect(matchesTriggerThreshold(graph(100), {})).toBe(false);
  });

  test('un déclencheur sans palier laisse tout passer', () => {
    expect(matchesTriggerThreshold(graph(100, 'OnMemberJoin'), {})).toBe(true);
  });

  test('un palier hors bornes bloque l\'enregistrement, un palier absent non', () => {
    const codes = (threshold: unknown) => validateGraph(graph(threshold)).map((issue) => issue.code);
    expect(codes(0)).toContain('INVALID_THRESHOLD');
    expect(codes(2.5)).toContain('INVALID_THRESHOLD');
    expect(codes(100)).not.toContain('INVALID_THRESHOLD');
    expect(codes(undefined)).not.toContain('INVALID_THRESHOLD');
  });
});

describe('déclencheurs : tickets, jeu, salons fun, confessions, vocal temporaire, drops, tâches, paliers', () => {
  const tokens = (type: string) => contextTokens(type).map((token) => token.path);
  const expected: Array<[type: string, event: string, module: string | undefined, paths: string[]]> = [
    ['OnTicketMessage', 'ticket:message', 'tickets', ['member.displayName', 'owner.displayName', 'channel.name', 'fromOwner']],
    ['OnTicketClaimed', 'ticket:claimed', 'tickets', ['member.displayName', 'staff.displayName', 'channel.name', 'subject', 'ticketType']],
    ['OnTicketUnclaimed', 'ticket:unclaimed', 'tickets', ['member.displayName', 'staff.displayName', 'channel.name', 'subject', 'ticketType']],
    ['OnTicketReopened', 'ticket:reopened', 'tickets', ['member.displayName', 'reopenedBy.displayName', 'channel.name', 'subject', 'ticketType']],
    ['OnFishCaught', 'rpg:fish-caught', 'economy', ['member.displayName', 'fish', 'rarity', 'coins', 'xp', 'newSpecies']],
    ['OnTowerClimbed', 'rpg:tower-climbed', 'economy', ['member.displayName', 'floor']],
    ['OnCampaignChapter', 'rpg:campaign-chapter', 'economy', ['member.displayName', 'chapter', 'finished']],
    ['OnGuildBuildingBuilt', 'rpg:guild-building', 'economy', ['member.displayName', 'guild', 'building', 'level', 'cost']],
    ['OnArenaDuel', 'rpg:arena-duel', 'economy', ['member.displayName', 'opponent.displayName', 'victory', 'rating', 'streak']],
    ['OnCountingMilestone', 'counting:counted', 'fun', ['member.displayName', 'count', 'channel.name']],
    ['OnCountingBroken', 'counting:broken', 'fun', ['member.displayName', 'count', 'channel.name']],
    ['OnConfessionPosted', 'confession:posted', 'confessions', ['number', 'content', 'channel.name', 'message.content']],
    ['OnTempVoiceCreated', 'tempvoice:created', undefined, ['member.displayName', 'channel.name']],
    ['OnDropClaimed', 'drop:claimed', 'drops', ['member.displayName', 'reward', 'amount', 'channel.name']],
    ['OnStaffTaskCompleted', 'staff:task-completed', undefined, ['member.displayName', 'title', 'priority']],
    ['OnReputationMilestone', 'reputation:given', 'reputation', ['member.displayName', 'total']],
    ['OnReactionMilestone', 'reaction:add', undefined, ['member.displayName', 'emoji', 'count', 'message.content']],
  ];

  test.each(expected)('%s écoute %s', (type, event, module, paths) => {
    expect(getNodeDef(type)).toMatchObject({ category: 'trigger', event });
    expect(getNodeDef(type)?.module).toBe(module);
    expect(tokens(type)).toEqual(expect.arrayContaining(paths));
    expect(TRIGGER_LIBRARY.some((entry) => entry.type === type)).toBe(true);
  });

  test('les paliers se règlent sur la tour, le comptage, la réputation et les réactions', () => {
    for (const type of ['OnTowerClimbed', 'OnCountingMilestone', 'OnReputationMilestone', 'OnReactionMilestone']) {
      expect(getNodeDef(type)?.config?.some((field) => field.key === 'threshold')).toBe(true);
    }
  });

  test('une confession ne livre jamais son auteur', () => {
    expect(getNodeDef('OnConfessionPosted')?.outputs.some((port) => port.type === 'Member')).toBe(false);
  });

  test('chaque rareté et chaque récompense de drop ont leur libellé', () => {
    expect(Object.keys(FISH_RARITY_LABELS).sort()).toEqual(['COMMON', 'EPIC', 'LEGENDARY', 'RARE', 'UNCOMMON']);
    expect(Object.keys(DROP_REWARD_LABELS).sort()).toEqual(['CLAN_POINTS', 'COINS', 'RPG_ITEM', 'RPG_XP', 'XP']);
  });
});
