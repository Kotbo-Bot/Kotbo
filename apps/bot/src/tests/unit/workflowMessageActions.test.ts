import { describe, expect, test } from 'bun:test';

/**
 * Actions de workflow qui visent un message, sur un faux serveur d'un salon.
 *
 * « Supprimer un message » après une attente (modèle « Messages éphémères ») :
 * l'auteur a souvent déjà effacé son message. Le but est atteint, l'exécution
 * ne doit pas finir en échec ni déclencher d'alerte.
 */
const { createWorkflowEffects } = await import('../../services/features/workflow/effects.js');

const MESSAGE = { kind: 'Message', id: 'm1', content: 'salut', channelId: 'c1', authorId: 'u1' };
const CHANNEL = { kind: 'Channel', id: 'c1', name: 'éphémère', categoryName: null };

function guildWith(fetchMessage: () => Promise<unknown>, extra: Record<string, unknown> = {}) {
  const channel = {
    id: 'c1',
    name: 'éphémère',
    isTextBased: () => true,
    isThread: () => false,
    permissionsFor: () => null,
    messages: { fetch: fetchMessage },
    ...extra,
  };
  return {
    id: 'guilde-1',
    members: { me: null },
    channels: { cache: new Map([['c1', channel]]), fetch: async () => channel },
  } as never;
}

describe('supprimer un message', () => {
  test('un message déjà disparu compte comme supprimé', async () => {
    const effects = createWorkflowEffects(guildWith(async () => { throw new Error('Unknown Message'); }));
    expect(await effects.runAction('DeleteMessage' as never, { message: MESSAGE } as never, {})).toEqual({});
  });

  test('supprime le message encore présent', async () => {
    let deleted = false;
    const effects = createWorkflowEffects(guildWith(async () => ({
      deletable: true,
      delete: async () => { deleted = true; },
    })));
    await effects.runAction('DeleteMessage' as never, { message: MESSAGE } as never, {});
    expect(deleted).toBeTrue();
  });

  test('refuse toujours quand le bot n a pas le droit de supprimer', async () => {
    const effects = createWorkflowEffects(guildWith(async () => ({ deletable: false })));
    await expect(effects.runAction('DeleteMessage' as never, { message: MESSAGE } as never, {}))
      .rejects.toThrow('le bot n\'a pas le droit de le supprimer');
  });
});

describe('ouvrir un fil', () => {
  const THREAD = { id: 't1', name: 'Réponses', parent: { name: 'éphémère' } };

  // Modèle « Fil automatique » : le fil s'accroche au message qui l'a lancé.
  test('sous le message indiqué, le fil part de ce message', async () => {
    let startedWith: unknown = null;
    const effects = createWorkflowEffects(guildWith(async () => ({
      startThread: async (options: unknown) => { startedWith = options; return THREAD; },
    })));

    const outputs = await effects.runAction('CreateThread' as never, { channel: CHANNEL, message: MESSAGE, name: 'Réponses' } as never, {});

    expect(startedWith).toMatchObject({ name: 'Réponses' });
    expect((outputs as { thread: { id: string } }).thread.id).toBe('t1');
  });

  test('sans message, le fil reste ouvert dans le salon', async () => {
    let created = false;
    const effects = createWorkflowEffects(guildWith(async () => null, {
      threads: { create: async () => { created = true; return THREAD; } },
    }));

    await effects.runAction('CreateThread' as never, { channel: CHANNEL, name: 'Réponses' } as never, {});
    expect(created).toBeTrue();
  });

  test('refuse quand le message a disparu', async () => {
    const effects = createWorkflowEffects(guildWith(async () => { throw new Error('Unknown Message'); }));
    await expect(effects.runAction('CreateThread' as never, { channel: CHANNEL, message: MESSAGE, name: 'Réponses' } as never, {}))
      .rejects.toThrow('le message n\'existe plus');
  });
});

describe('réagir à un message', () => {
  // L'alerte accusait l'émoji quelle que soit la cause.
  test('un droit manquant ne passe pas pour un émoji refusé', async () => {
    const effects = createWorkflowEffects(guildWith(async () => ({
      react: async () => { throw Object.assign(new Error('Missing Permissions'), { code: 50013 }); },
    })));
    await expect(effects.runAction('AddReaction' as never, { message: MESSAGE, emoji: '✨' } as never, {}))
      .rejects.toThrow(/missing a permission|manque au bot une permission/);
  });
});
