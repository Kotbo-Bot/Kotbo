import { describe, expect, test } from 'bun:test';

/**
 * « Supprimer un message » après une attente (modèle « Messages éphémères ») :
 * l'auteur a souvent déjà effacé son message. Le but est atteint, l'exécution
 * ne doit pas finir en échec ni déclencher d'alerte.
 */
const { createWorkflowEffects } = await import('../../services/features/workflow/effects.js');

const MESSAGE = { kind: 'Message', id: 'm1', content: 'salut', channelId: 'c1', authorId: 'u1' };

function guildWith(fetchMessage: () => Promise<unknown>) {
  const channel = {
    id: 'c1',
    name: 'éphémère',
    isTextBased: () => true,
    isThread: () => false,
    permissionsFor: () => null,
    messages: { fetch: fetchMessage },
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
