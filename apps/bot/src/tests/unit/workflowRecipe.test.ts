import { describe, expect, test } from 'bun:test';
import { evaluatePureNode } from '../../services/features/workflow/engine';
import {
  availableActions,
  availableConditions,
  compileRecipe,
  contextTokens,
  decompileGraph,
  hasBlockingIssue,
  isEmptyValue,
  TRIGGER_CHANNEL_FILTER_KEY,
  validateGraph,
  type Recipe,
  type RecipeStep,
} from '@kotbo/shared';

/**
 * Le modèle « recette » n'est jamais stocké : il est compilé vers le graphe à
 * l'enregistrement et relu depuis le graphe à l'ouverture. L'aller-retour est
 * donc le seul invariant qui compte - s'il se perd, l'utilisateur voit son
 * automatisation se transformer toute seule entre deux visites.
 */

/**
 * Les identifiants de tests ne survivent pas à l'aller-retour : ils ne servent
 * qu'à la boucle de rendu de l'éditeur et n'ont pas d'équivalent dans le
 * graphe, où un test est un nœud repéré par sa position. On les neutralise
 * avant comparaison plutôt que d'alourdir la compilation pour les conserver.
 */
function withoutTestIds(recipe: Recipe | null): unknown {
  return JSON.parse(JSON.stringify(recipe), (_key, value) => (
    value && typeof value === 'object' && 'condition' in value ? { ...value, id: 'ID' } : value
  ));
}

/** Retire les valeurs vides, qui ne survivent pas à la compilation. */
function withoutEmptyValues(recipe: Recipe): Recipe {
  return JSON.parse(JSON.stringify(recipe), (_key, value) => {
    // `'values' in value` est vrai pour un tableau - d'où le garde-fou.
    if (value && typeof value === 'object' && !Array.isArray(value) && 'values' in value) {
      const kept = Object.entries(value.values as Record<string, { from: string } & Record<string, unknown>>)
        .filter(([, ref]) => !isEmptyValue(ref as never));
      return { ...value, values: Object.fromEntries(kept) };
    }
    return value;
  });
}

const welcome: Recipe = {
  trigger: { type: 'OnMemberJoin' },
  steps: [
    {
      id: 's1',
      kind: 'action',
      action: 'SendMessage',
      values: {
        text: { from: 'text', template: 'Bienvenue {member.displayName} sur {guild.name} !' },
        channel: { from: 'channel', channelId: '1234' },
      },
    },
    {
      id: 's2',
      kind: 'condition',
      match: 'all',
      tests: [
        { id: 't1', condition: 'member.accountAge', operator: 'lt', value: { from: 'number', value: 7 } },
      ],
      then: [
        {
          id: 's3',
          kind: 'action',
          action: 'AddRole',
          values: { role: { from: 'role', roleId: '999' }, member: { from: 'context', path: 'member' } },
        },
      ],
      otherwise: [
        { id: 's4', kind: 'wait', seconds: 120 },
      ],
    },
  ],
};

describe('compilation des recettes', () => {
  test('produit un graphe valide pour le moteur', () => {
    const graph = compileRecipe(welcome);
    expect(hasBlockingIssue(validateGraph(graph))).toBe(false);
  });

  test('est déterministe : deux compilations donnent le même graphe', () => {
    expect(compileRecipe(welcome)).toEqual(compileRecipe(welcome));
  });

  test('mutualise les nœuds auxiliaires partagés entre deux étapes', () => {
    const recipe: Recipe = {
      trigger: { type: 'OnMemberJoin' },
      steps: [
        {
          id: 'a', kind: 'action', action: 'SendDM',
          values: { text: { from: 'text', template: 'Salut {member.tag}' }, member: { from: 'context', path: 'member' } },
        },
        {
          id: 'b', kind: 'action', action: 'SendDM',
          values: { text: { from: 'text', template: 'Encore {member.tag}' }, member: { from: 'context', path: 'member' } },
        },
      ],
    };

    const graph = compileRecipe(recipe);
    expect(graph.nodes.filter((node) => node.type === 'MemberInfo')).toHaveLength(1);
  });

  test('traduit un texte à jetons en emplacements branchés', () => {
    const graph = compileRecipe(welcome);
    const format = graph.nodes.find((node) => node.type === 'FormatText');

    expect(format?.config?.template).toBe('Bienvenue {slot0} sur {slot1} !');
    expect(graph.edges.filter((edge) => edge.target === format?.id)).toHaveLength(2);
  });

  test('un texte sans jeton reste une simple constante', () => {
    const graph = compileRecipe({
      trigger: { type: 'OnMemberJoin' },
      steps: [{
        id: 'a', kind: 'action', action: 'SendMessage',
        values: { text: { from: 'text', template: 'Coucou' }, channel: { from: 'channel', channelId: '1' } },
      }],
    });

    expect(graph.nodes.some((node) => node.type === 'ConstText')).toBe(true);
    expect(graph.nodes.some((node) => node.type === 'FormatText')).toBe(false);
  });
});

describe('relecture des graphes', () => {
  test('retrouve la recette d\'origine', () => {
    const recipe = decompileGraph(compileRecipe(welcome));
    expect(withoutTestIds(recipe)).toEqual(withoutTestIds(welcome));
  });

  test('conserve la négation d\'une condition', () => {
    const recipe: Recipe = {
      trigger: { type: 'OnMemberJoin' },
      steps: [{
        id: 'c', kind: 'condition', match: 'all',
        tests: [{ id: 't', condition: 'member.hasRole', negate: true, value: { from: 'role', roleId: '42' } }],
        then: [], otherwise: [],
      }],
    };

    expect(withoutTestIds(decompileGraph(compileRecipe(recipe)))).toEqual(withoutTestIds(recipe));
  });

  test('conserve plusieurs conditions combinées', () => {
    const recipe: Recipe = {
      trigger: { type: 'OnMessageSend' },
      steps: [{
        id: 'c', kind: 'condition', match: 'any',
        tests: [
          { id: 't1', condition: 'message.contains', value: { from: 'text', template: 'discord.gg' } },
          { id: 't2', condition: 'message.length', operator: 'gt', value: { from: 'number', value: 500 } },
        ],
        then: [], otherwise: [],
      }],
    };

    expect(withoutTestIds(decompileGraph(compileRecipe(recipe)))).toEqual(withoutTestIds(recipe));
  });

  test('distingue les deux mini-jeux après relecture', () => {
    // Deux conditions sans valeur sur le même déclencheur : si la relecture les
    // confondait, un « rébus emoji » redeviendrait « nombre mystère » au
    // prochain enregistrement.
    const recipe: Recipe = {
      trigger: { type: 'OnFunGameWon' },
      steps: [{
        id: 'c', kind: 'condition', match: 'all',
        tests: [
          { id: 't1', condition: 'fun.isEmojiRiddle' },
          { id: 't2', condition: 'fun.isGuessNumber', negate: true },
        ],
        then: [{
          id: 'a', kind: 'action', action: 'SendMessage',
          values: {
            text: { from: 'text', template: '{member.displayName} a trouvé {answer} ({game})' },
            channel: { from: 'context', path: 'channel' },
          },
        }],
        otherwise: [],
      }],
    };

    const graph = compileRecipe(recipe);
    expect(hasBlockingIssue(validateGraph(graph))).toBe(false);
    expect(withoutTestIds(decompileGraph(graph))).toEqual(withoutTestIds(recipe));
  });

  test('refuse un graphe qui sort du modèle linéaire', () => {
    const graph = compileRecipe(welcome);
    graph.nodes.push({ id: 'loop', type: 'ForEach', position: { x: 0, y: 0 } });

    expect(decompileGraph(graph)).toBeNull();
  });

  test('refuse un graphe sans déclencheur', () => {
    expect(decompileGraph({ nodes: [], edges: [] })).toBeNull();
  });
});

describe('modèles proposés à la création', () => {
  /** Les modèles partagés doivent rester compilables par le moteur du bot. */
  test('se compilent et se relisent tous', async () => {
    const { RECIPE_TEMPLATES } = await import('@kotbo/shared');

    for (const template of RECIPE_TEMPLATES) {
      const recipe = template.build();
      const graph = compileRecipe(recipe);

      // Un champ laissé vide ne produit aucun nœud : il revient absent plutôt
      // que vide, ce que l'éditeur affiche de la même façon.
      expect(withoutTestIds(decompileGraph(graph))).toEqual(withoutTestIds(withoutEmptyValues(recipe)));

      // Les rôles et salons sont laissés vides à dessein : seules ces entrées
      // manquantes doivent être signalées, pas une erreur de construction.
      const codes = new Set(validateGraph(graph).filter((i) => i.severity === 'error').map((i) => i.code));
      expect([...codes].every((code) => code === 'MISSING_INPUT')).toBe(true);
    }
  });
});

describe('rôles par réaction emoji', () => {
  // La page des rôles par réaction renvoie ici pour les réactions emoji : il
  // faut un modèle pour la prise et un pour le retrait, sinon le rôle reste.
  test('un modèle donne le rôle à la réaction, l’autre le retire quand elle part', async () => {
    const { RECIPE_TEMPLATES } = await import('@kotbo/shared');
    const byId = (id: string) => RECIPE_TEMPLATES.find((template) => template.id === id)?.build();

    const add = byId('reaction-role');
    const remove = byId('reaction-role-remove');

    expect(add?.trigger.type).toBe('OnReactionAdd');
    expect(add?.steps.map((step) => step.kind === 'action' && step.action)).toEqual(['AddRole']);
    expect(remove?.trigger.type).toBe('OnReactionRemove');
    expect(remove?.steps.map((step) => step.kind === 'action' && step.action)).toEqual(['RemoveRole']);
  });
});

describe('modèles de la galerie', () => {
  /**
   * Forme d'une étape : une action par son type, une attente par sa durée en
   * secondes, une condition par ses tests suivis de sa branche « alors ».
   */
  type Shape = string | number | { if: string[]; then: Shape[] };
  const shape = (step: RecipeStep): Shape => {
    if (step.kind === 'wait') return step.seconds;
    if (step.kind === 'action') return step.action;
    if (step.kind === 'condition') {
      return { if: step.tests.map((test) => test.condition), then: step.then.map(shape) };
    }
    return step.kind;
  };

  const EXPECTED: Record<string, { trigger: string; days?: number; cron?: string; steps: Shape[] }> = {
    'welcome-followup': { trigger: 'OnMemberJoin', steps: ['SendMessage', 86_400, 'SendDM'] },
    'newcomer-role': { trigger: 'OnMemberJoin', steps: ['AddTemporaryRole'] },
    'boost-thanks': { trigger: 'OnMemberBoost', steps: ['SendMessage', 'AddRole', 'GiveCoins'] },
    'inactive-reminder': { trigger: 'OnMemberInactive', days: 30, steps: ['SendDM'] },
    'tenure-anniversary': { trigger: 'OnMemberTenure', days: 365, steps: ['SendMessage', 'AddRole'] },
    'anti-flood': {
      trigger: 'OnMessageSend',
      steps: [{ if: ['member.runsThisHour'], then: ['TimeoutMember', 'SendLogMessage'] }],
    },
    'suspicious-account': {
      trigger: 'OnVerificationPassed',
      steps: [{ if: ['member.riskScore'], then: ['AddMemberNote', 'SendLogMessage'] }],
    },
    'warn-escalation': {
      trigger: 'OnSanctionApplied',
      steps: [{
        if: ['sanction.isWarn'],
        then: ['AddToVariable', { if: ['variable.member'], then: ['TimeoutMember', 'SetVariable'] }],
      }],
    },
    'distress-ticket': {
      trigger: 'OnAegisAlert',
      steps: [{ if: ['aegis.isDistress'], then: ['CreateTicket'] }],
    },
    'conflict-slowmode': {
      trigger: 'OnAegisAlert',
      steps: [{ if: ['aegis.isConflict'], then: ['SetSlowmode', 900, 'SetSlowmode'] }],
    },
    'auto-thread': { trigger: 'OnMessageSend', steps: ['CreateThread'] },
    'keyword-reply': {
      trigger: 'OnMessageSend',
      steps: [{ if: ['message.contains'], then: ['cooldown', 'ReplyToMessage'] }],
    },
    'introductions': { trigger: 'OnMessageSend', steps: ['AddReaction', 'AddRole'] },
    'weekly-reminder': { trigger: 'OnSchedule', cron: '0 9 * * 1', steps: ['SendMessage'] },
    'night-lock': { trigger: 'OnSchedule', cron: '0 23 * * *', steps: ['LockChannel'] },
    'morning-unlock': { trigger: 'OnSchedule', cron: '0 8 * * *', steps: ['UnlockChannel'] },
    'ticket-low-rating': {
      trigger: 'OnTicketRated',
      steps: [{ if: ['ticket.rating'], then: ['SendLogMessage'] }],
    },
    'suggestion-approved': {
      trigger: 'OnSuggestionResolved',
      steps: [{ if: ['suggestion.isApproved'], then: ['SendDM', 'GiveCoins'] }],
    },
  };

  for (const [id, expected] of Object.entries(EXPECTED)) {
    test(`« ${id} » enchaîne les étapes prévues`, async () => {
      const { RECIPE_TEMPLATES } = await import('@kotbo/shared');
      const recipe = RECIPE_TEMPLATES.find((template) => template.id === id)?.build();

      expect(recipe?.trigger.type).toBe(expected.trigger);
      expect(recipe?.trigger.config?.days).toBe(expected.days);
      expect(recipe?.trigger.config?.cron).toBe(expected.cron);
      expect(recipe?.steps.map(shape)).toEqual(expected.steps);
    });
  }

  test('l escalade compte les avertissements et repart de zéro après l exclusion', async () => {
    const { RECIPE_TEMPLATES } = await import('@kotbo/shared');
    const [warn] = RECIPE_TEMPLATES.find((template) => template.id === 'warn-escalation')!.build().steps;
    if (warn.kind !== 'condition') throw new Error('condition attendue');
    const [add, threshold] = warn.then;
    if (add.kind !== 'action' || threshold.kind !== 'condition') throw new Error('forme inattendue');
    const [timeout, reset] = threshold.then;

    expect(add.values.name).toEqual({ from: 'text', template: 'avertissements' });
    expect(threshold.tests[0]).toMatchObject({ name: 'avertissements', operator: 'gte', value: { from: 'number', value: 3 } });
    expect(timeout.kind === 'action' && timeout.values.minutes).toEqual({ from: 'number', value: 1440 });
    expect(reset.kind === 'action' && reset.values.amount).toEqual({ from: 'number', value: 0 });
  });

  test('le fil automatique s accroche au message posté', async () => {
    const { RECIPE_TEMPLATES } = await import('@kotbo/shared');
    const [thread] = RECIPE_TEMPLATES.find((template) => template.id === 'auto-thread')!.build().steps;
    expect(thread.kind === 'action' && thread.values.message).toEqual({ from: 'context', path: 'message' });
    expect(thread.kind === 'action' && thread.values.channel).toEqual({ from: 'context', path: 'channel' });
  });

  test('l avis signalé est de 2 étoiles ou moins', async () => {
    const { RECIPE_TEMPLATES } = await import('@kotbo/shared');
    const [low] = RECIPE_TEMPLATES.find((template) => template.id === 'ticket-low-rating')!.build().steps;
    expect(low.kind === 'condition' && low.tests[0]).toMatchObject({ operator: 'lte', value: { from: 'number', value: 2 } });
  });

  test('le mode lent vise le salon de l alerte puis se retire', async () => {
    const { RECIPE_TEMPLATES } = await import('@kotbo/shared');
    const [conflict] = RECIPE_TEMPLATES.find((template) => template.id === 'conflict-slowmode')!.build().steps;
    if (conflict.kind !== 'condition') throw new Error('condition attendue');
    const [slow, , restore] = conflict.then;

    for (const step of [slow, restore]) {
      expect(step.kind === 'action' && step.values.channel).toEqual({ from: 'context', path: 'channel' });
    }
    expect(slow.kind === 'action' && slow.values.seconds).toEqual({ from: 'number', value: 30 });
    expect(restore.kind === 'action' && restore.values.seconds).toEqual({ from: 'number', value: 0 });
  });

  test('le rôle de nouveau dure une semaine', async () => {
    const { RECIPE_TEMPLATES } = await import('@kotbo/shared');
    const [step] = RECIPE_TEMPLATES.find((template) => template.id === 'newcomer-role')!.build().steps;
    expect(step.kind === 'action' && step.values.minutes).toEqual({ from: 'number', value: 10_080 });
  });
});

describe('messages éphémères', () => {
  // Demande d'un serveur : effacer chaque message d'un salon après un délai.
  test('le modèle attend puis supprime le message posté', async () => {
    const { RECIPE_TEMPLATES } = await import('@kotbo/shared');
    const recipe = RECIPE_TEMPLATES.find((template) => template.id === 'ephemeral-messages')?.build();

    expect(recipe?.trigger.type).toBe('OnMessageSend');
    expect(recipe?.steps.map((step) => step.kind)).toEqual(['wait', 'action']);
    const [wait, remove] = recipe!.steps;
    expect(wait.kind === 'wait' && wait.seconds).toBe(3600);
    expect(remove.kind === 'action' && remove.action).toBe('DeleteMessage');
    expect(remove.kind === 'action' && remove.values.message).toEqual({ from: 'context', path: 'message' });
  });

  // Sans salon choisi, le déclencheur écoute tout le serveur : le modèle tel
  // quel effacerait chaque message. On le signale tant que rien ne le borne.
  const wideDelete = (graph: ReturnType<typeof compileRecipe>) =>
    validateGraph(graph).find((issue) => issue.code === 'SERVER_WIDE_DELETE');

  const ephemeral = (config?: Record<string, unknown>): Recipe => ({
    trigger: { type: 'OnMessageSend', config },
    steps: [
      { id: 'wait', kind: 'wait', seconds: 60 },
      { id: 'drop', kind: 'action', action: 'DeleteMessage', values: { message: { from: 'context', path: 'message' } } },
    ],
  });

  test('prévient quand la suppression vise tous les salons sans condition', () => {
    const issue = wideDelete(compileRecipe(ephemeral()));
    expect(issue?.severity).toBe('warning');
  });

  test('se tait dès qu un salon est choisi', () => {
    expect(wideDelete(compileRecipe(ephemeral({ [TRIGGER_CHANNEL_FILTER_KEY]: ['123'] })))).toBeUndefined();
  });

  test('se tait quand une condition trie les messages', () => {
    const filtered: Recipe = {
      trigger: { type: 'OnMessageSend' },
      steps: [{
        id: 'check',
        kind: 'condition',
        match: 'all',
        tests: [{ id: 't', condition: 'message.contains', value: { from: 'text', template: 'discord.gg' } }],
        then: ephemeral().steps,
        otherwise: [],
      }],
    };
    expect(wideDelete(compileRecipe(filtered))).toBeUndefined();
  });
});

describe('bibliothèque humaine', () => {
  test('n\'expose que les actions réalisables avec le contexte du déclencheur', () => {
    const types = availableActions('OnMemberJoin').map((action) => action.type);
    expect(types).toContain('AddRole');

    // Un ticket n'expose pas de membre : les actions qui en réclament un sont
    // masquées plutôt que proposées puis refusées.
    const forGuildOnly = availableActions('Inconnu').map((action) => action.type);
    expect(forGuildOnly).not.toContain('AddRole');
    expect(forGuildOnly).toContain('SendMessage');
  });

  test('n\'expose que les conditions formulables', () => {
    const keys = availableConditions('OnMemberJoin').map((condition) => condition.key);
    expect(keys).toContain('member.hasRole');
    expect(keys).not.toContain('message.contains');
  });

  test('réserve les conditions de mini-jeu au déclencheur de victoire', () => {
    const keys = availableConditions('OnFunGameWon').map((condition) => condition.key);
    expect(keys).toContain('fun.isGuessNumber');
    expect(keys).toContain('fun.isEmojiRiddle');
    expect(keys).toContain('message.contains');

    const elsewhere = availableConditions('OnMessageSend').map((condition) => condition.key);
    expect(elsewhere).not.toContain('fun.isGuessNumber');
  });

  test('dérive les propriétés accessibles depuis le catalogue', () => {
    const paths = contextTokens('OnMessageSend').map((token) => token.path);
    expect(paths).toContain('message.content');
    expect(paths).toContain('member.accountAgeDays');
    expect(paths).toContain('guild.memberCount');
  });
});

describe('conditions membre et salon', () => {
  test.each([
    'member.hasServerTag', 'member.serverTag', 'member.isBooster', 'member.isAdmin', 'member.roleCount',
    'member.level', 'member.nameContains', 'member.usernameContains', 'channel.nameContains', 'channel.category',
    'member.hasAnyRole', 'message.is', 'message.startsWith', 'message.hasLink', 'message.hasAttachment', 'message.hasMention',
    'guild.hour', 'guild.weekday', 'guild.isWeekend',
  ])('%s se compile puis se relit en phrase', (condition) => {
    const def = availableConditions('OnMessageSend').find((c) => c.key === condition)!;
    const value = def.valueKind === 'number'
      ? { from: 'number' as const, value: 3 }
      : def.valueKind ? { from: 'text' as const, template: 'abc' } : undefined;
    const graph = compileRecipe({
      trigger: { type: 'OnMessageSend', config: {} },
      steps: [{
        id: 'c', kind: 'condition', match: 'all', otherwise: [], then: [],
        tests: [{ id: 't', condition, negate: true, value, operator: def.defaultOperator }],
      }],
    });
    const step = decompileGraph(graph)?.steps[0];
    expect(step?.kind === 'condition' ? step.tests[0] : null).toMatchObject({ condition, negate: true });
  });
});

describe('message exactement égal', () => {
  // « !regles » seul doit répondre, « lis les !regles » non : « contient » ne
  // suffit pas, il faut comparer tout le message.
  test('compare tout le contenu du message au texte saisi', () => {
    const graph = compileRecipe({
      trigger: { type: 'OnMessageSend' },
      steps: [{
        id: 'c', kind: 'condition', match: 'all', otherwise: [], then: [],
        tests: [{ id: 't', condition: 'message.is', value: { from: 'text', template: '!regles' } }],
      }],
    });

    expect(graph.nodes.some((node) => node.type === 'TextEquals')).toBeTrue();
    expect(graph.nodes.some((node) => node.type === 'TextContains')).toBeFalse();
  });

  test('ignore les majuscules, comme les autres conditions de texte', async () => {
    const run = (a: string, b: string) => evaluatePureNode('TextEquals', { a, b }, {}, {} as never, 0);
    expect(await run('!Regles', '!regles')).toEqual({ result: true });
    expect(await run('lis les !regles', '!regles')).toEqual({ result: false });
  });
});

describe('nouveaux nœuds de condition', () => {
  const run = (type: string, inputs: Record<string, unknown>) => evaluatePureNode(type, inputs, {}, {} as never, 0);
  const member = { kind: 'Member', roleIds: ['2'] };

  test('au moins un des rôles', async () => {
    expect((await run('HasAnyRole', { member, roles: '1,2' })).result).toBe(true);
    expect((await run('HasAnyRole', { member, roles: '3' })).result).toBe(false);
    expect((await run('HasAnyRole', { member, roles: '' })).result).toBe(false);
  });

  test('lien, mention, pièce jointe et début de message', async () => {
    const message = { content: 'voir https://kotbo.fr <@123>', attachmentCount: 1 };
    expect(await run('MessageInfo', { message })).toMatchObject({ hasLink: true, hasMention: true, hasAttachment: true });
    expect(await run('MessageInfo', { message: { content: 'rien' } })).toMatchObject({ hasLink: false, hasMention: false, hasAttachment: false });
    expect((await run('TextStartsWith', { text: 'Salut toi', search: 'salut' })).result).toBe(true);
    expect((await run('TextStartsWith', { text: 'Salut', search: '' })).result).toBe(false);
  });
});
