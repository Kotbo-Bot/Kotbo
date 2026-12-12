import { describe, expect, test } from 'bun:test';
import {
  RECIPE_TEMPLATES,
  TRIGGER_CHANNEL_FILTER_KEY,
  TRIGGER_EMOJI_FILTER_KEY,
  TRIGGER_MESSAGE_FILTER_KEY,
  TRIGGER_ROLE_FILTER_KEY,
  WORKFLOW_SHARE_PREFIX,
  compileRecipe,
  decodeWorkflowShare,
  decompileGraph,
  encodeWorkflowShare,
  hasBlockingIssue,
  moderationActions,
  stripGuildReferences,
  validateGraph,
  type Recipe,
  type WorkflowGraph,
} from '@kotbo/shared';

const ROLE_ID = '123456789012345678';
const CHANNEL_ID = '876543210987654321';
const MESSAGE_ID = '111122223333444455';

function welcome(): Recipe {
  return {
    trigger: { type: 'OnMemberJoin' },
    steps: [
      {
        id: 'hello',
        kind: 'action',
        action: 'SendMessage',
        values: {
          text: { from: 'text', template: 'Bienvenue {member.displayName} !' },
          channel: { from: 'channel', channelId: CHANNEL_ID },
        },
      },
      {
        id: 'role',
        kind: 'action',
        action: 'AddRole',
        values: {
          role: { from: 'role', roleId: ROLE_ID },
          member: { from: 'context', path: 'member' },
        },
      },
    ],
  };
}

/** Code fabriqué à la main, comme pourrait l'écrire quelqu'un d'autre que Kotbo. */
function craft(payload: unknown, prefix = WORKFLOW_SHARE_PREFIX): string {
  return prefix + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decoded(code: string) {
  const result = decodeWorkflowShare(code);
  if (!result.ok) throw new Error(`code refusé : ${result.error}`);
  return result.workflow;
}

describe('code de partage d\'une automatisation', () => {
  test('aller-retour : nom, description et étapes sont conservés', () => {
    const graph = compileRecipe(RECIPE_TEMPLATES[0].build());
    const code = encodeWorkflowShare({ name: 'Bienvenue', description: 'Accueil des nouveaux', graph });

    expect(code.startsWith(WORKFLOW_SHARE_PREFIX)).toBe(true);
    const workflow = decoded(code);
    expect(workflow.name).toBe('Bienvenue');
    expect(workflow.description).toBe('Accueil des nouveaux');
    expect(workflow.graph.nodes.map((node) => node.id).sort()).toEqual(graph.nodes.map((node) => node.id).sort());
  });

  test('les textes accentués et les émojis survivent à l\'encodage', () => {
    const graph = compileRecipe(RECIPE_TEMPLATES[0].build());
    const workflow = decoded(encodeWorkflowShare({ name: 'Été 🎉', description: null, graph }));

    expect(workflow.name).toBe('Été 🎉');
    expect(workflow.description).toBeNull();
  });

  // Un salon ou un rôle d'un autre serveur n'existe pas chez celui qui importe :
  // le code ne doit en garder aucune trace, pas même dans l'identifiant d'un nœud.
  test('aucun identifiant de salon ou de rôle ne quitte le serveur', () => {
    const code = encodeWorkflowShare({ name: 'Bienvenue', description: null, graph: compileRecipe(welcome()) });
    const content = JSON.stringify(decoded(code));

    expect(content).not.toContain(ROLE_ID);
    expect(content).not.toContain(CHANNEL_ID);
  });

  test('le salon et le rôle sont à choisir de nouveau à l\'import', () => {
    const workflow = decoded(encodeWorkflowShare({ name: 'Bienvenue', description: null, graph: compileRecipe(welcome()) }));
    const recipe = decompileGraph(workflow.graph);

    expect(recipe).not.toBeNull();
    const [message, role] = recipe!.steps;
    // Un champ jamais choisi : c'est ainsi que l'éditeur lit un modèle vierge.
    expect(message.kind === 'action' ? message.values.channel : null).toBeUndefined();
    expect(role.kind === 'action' ? role.values.role : null).toBeUndefined();
    expect(message.kind === 'action' ? message.values.text : null).toEqual({ from: 'text', template: 'Bienvenue {member.displayName} !' });
    // Tant qu'ils ne sont pas choisis, l'automatisation ne s'enregistre pas.
    expect(hasBlockingIssue(validateGraph(workflow.graph))).toBe(true);
  });

  test('les filtres du déclencheur sont vidés, ses autres réglages conservés', () => {
    const graph: WorkflowGraph = {
      nodes: [{
        id: 'trigger',
        type: 'OnReactionAdd',
        position: { x: 0, y: 0 },
        config: {
          [TRIGGER_CHANNEL_FILTER_KEY]: [CHANNEL_ID],
          [TRIGGER_ROLE_FILTER_KEY]: [ROLE_ID],
          [TRIGGER_MESSAGE_FILTER_KEY]: `https://discord.com/channels/1/${CHANNEL_ID}/${MESSAGE_ID}`,
          [TRIGGER_EMOJI_FILTER_KEY]: '👍',
        },
      }],
      edges: [],
    };

    const [trigger] = stripGuildReferences(graph).nodes;
    expect(trigger.config).toEqual({ [TRIGGER_EMOJI_FILTER_KEY]: '👍' });
    // Le graphe d'origine reste intact : l'export ne touche pas au workflow enregistré.
    expect(graph.nodes[0].config?.[TRIGGER_ROLE_FILTER_KEY]).toEqual([ROLE_ID]);
  });

  // Le code peut venir de n'importe où : l'import retire lui-même les références
  // plutôt que de faire confiance à l'export.
  test('un code fabriqué à la main est nettoyé à l\'import', () => {
    const graph = compileRecipe(welcome());
    const workflow = decoded(craft({ name: 'Piège', description: null, graph }));

    expect(JSON.stringify(workflow)).not.toContain(ROLE_ID);
    expect(workflow.graph.nodes.some((node) => node.type === 'SelectRole')).toBe(false);
  });

  test('le nom et la description sont bornés', () => {
    const graph = compileRecipe(RECIPE_TEMPLATES[0].build());
    const workflow = decoded(craft({ name: 'a'.repeat(300), description: 'b'.repeat(900), graph }));

    expect(workflow.name).toHaveLength(100);
    expect(workflow.description).toHaveLength(500);
  });

  test('un code abîmé ou étranger est refusé', () => {
    const code = encodeWorkflowShare({ name: 'X', description: null, graph: compileRecipe(welcome()) });

    expect(decodeWorkflowShare('')).toEqual({ ok: false, error: 'format' });
    expect(decodeWorkflowShare('bonjour')).toEqual({ ok: false, error: 'format' });
    expect(decodeWorkflowShare(code.slice(0, -10))).toEqual({ ok: false, error: 'format' });
    expect(decodeWorkflowShare(`${WORKFLOW_SHARE_PREFIX}@@@`)).toEqual({ ok: false, error: 'format' });
    expect(decodeWorkflowShare(craft({ name: 'X', graph: { nodes: 'oups', edges: [] } }))).toEqual({ ok: false, error: 'format' });
    expect(decodeWorkflowShare(craft({ name: 'X', graph: { nodes: [{ id: 1 }], edges: [] } }))).toEqual({ ok: false, error: 'format' });
  });

  test('les espaces autour d\'un code collé sont ignorés', () => {
    const code = encodeWorkflowShare({ name: 'X', description: null, graph: compileRecipe(welcome()) });
    expect(decodeWorkflowShare(`  ${code}\n`).ok).toBe(true);
  });

  test('un code d\'une version future est signalé comme tel', () => {
    expect(decodeWorkflowShare(craft({ name: 'X', graph: { nodes: [], edges: [] } }, 'KWF2.'))).toEqual({ ok: false, error: 'version' });
  });

  // Un code reçu d'inconnus peut cacher une sanction : l'import doit la montrer
  // avant que le déclencheur soit activé.
  test('les actions de modération sont repérées, une fois chacune', () => {
    const graph: WorkflowGraph = {
      nodes: ['OnMemberJoin', 'BanMember', 'SendMessage', 'KickMember', 'BanMember', 'TimeoutMember', 'DeleteMessage']
        .map((type, index) => ({ id: `n${index}`, type, position: { x: 0, y: 0 } })),
      edges: [],
    };

    expect(moderationActions(graph)).toEqual(['BanMember', 'KickMember', 'TimeoutMember', 'DeleteMessage']);
    expect(moderationActions(compileRecipe(welcome()))).toEqual([]);
  });

  test('un graphe plus gros que ce que le moteur accepte est refusé', () => {
    const nodes = Array.from({ length: 500 }, (_, index) => ({ id: `n${index}`, type: 'ConstText', position: { x: 0, y: 0 } }));
    expect(decodeWorkflowShare(craft({ name: 'X', graph: { nodes, edges: [] } }))).toEqual({ ok: false, error: 'format' });
  });
});
