import { describe, expect, test } from 'bun:test';
import {
  availableConditions,
  compileRecipe,
  contextTokens,
  getNodeDef,
  normalizeButtonKey,
  parseButtonKeyFilter,
  readTriggerButtonFilter,
  RECIPE_TEMPLATES,
  type Recipe,
  type WorkflowGraph,
} from '@kotbo/shared';
import {
  BUTTON_PREFIX,
  MAX_BUTTONS,
  buttonCustomId,
  parseButtonCustomId,
  parseWorkflowButtons,
} from '../../services/features/workflow/buttons';
import { matchesTriggerButtonFilter } from '../../services/features/workflow/buttonFilter';

describe('normalizeButtonKey', () => {
  test('minuscules, sans accents, mots reliés par des tirets', () => {
    expect(normalizeButtonKey("  S'inscrire au Tournoi ")).toBe('s-inscrire-au-tournoi');
    expect(normalizeButtonKey('Équipe Rouge')).toBe('equipe-rouge');
  });

  test('un libellé sans lettre ni chiffre ne donne aucune clé', () => {
    expect(normalizeButtonKey('🎉')).toBe('');
  });

  test('plafonne la longueur sans finir par un tiret', () => {
    const key = normalizeButtonKey(`${'a'.repeat(31)} b`);
    expect(key.length).toBeLessThanOrEqual(32);
    expect(key.endsWith('-')).toBe(false);
  });
});

describe('parseWorkflowButtons', () => {
  test('une ligne par bouton, « Libellé | clé | réponse privée »', () => {
    expect(parseWorkflowButtons("S'inscrire | inscription | Tu es inscrit !\nAnnuler | annulation")).toEqual([
      { label: "S'inscrire", key: 'inscription', reply: 'Tu es inscrit !' },
      { label: 'Annuler', key: 'annulation', reply: '' },
    ]);
  });

  test('sans clé, la clé est tirée du libellé', () => {
    expect(parseWorkflowButtons('Rejoindre l’équipe')).toEqual([
      { label: 'Rejoindre l’équipe', key: 'rejoindre-l-equipe', reply: '' },
    ]);
  });

  test('garde les barres verticales de la réponse et convertit \\n en retour à la ligne', () => {
    expect(parseWorkflowButtons('A | a | un | deux\\nligne 2')).toEqual([
      { label: 'A', key: 'a', reply: 'un | deux\nligne 2' },
    ]);
  });

  test('ignore les lignes vides, sans libellé, sans clé possible ou en double', () => {
    expect(parseWorkflowButtons('\n | cle\n🎉\nOk | ok\nOK bis | ok')).toEqual([
      { label: 'Ok', key: 'ok', reply: '' },
    ]);
  });

  test('plafonne au nombre de boutons d’une rangée Discord', () => {
    const raw = Array.from({ length: 9 }, (_, i) => `B${i}`).join('\n');
    expect(parseWorkflowButtons(raw)).toHaveLength(MAX_BUTTONS);
  });

  test('valeur absente ou non textuelle : aucun bouton', () => {
    expect(parseWorkflowButtons(undefined)).toEqual([]);
    expect(parseWorkflowButtons(42)).toEqual([]);
  });
});

describe('identifiant Discord du bouton', () => {
  test('aller-retour entre l’identifiant et ses parties', () => {
    const id = buttonCustomId('wf1', 'n1', 'inscription');
    expect(id).toBe(`${BUTTON_PREFIX}:wf1:n1:inscription`);
    expect(parseButtonCustomId(id!)).toEqual({ workflowId: 'wf1', nodeId: 'n1', key: 'inscription' });
  });

  test('un identifiant de nœud contenant « : » reste lisible', () => {
    expect(parseButtonCustomId(buttonCustomId('wf1', 'a:b', 'k')!)).toEqual({ workflowId: 'wf1', nodeId: 'a:b', key: 'k' });
  });

  test('refuse ce qui dépasse la limite de 100 caractères de Discord', () => {
    expect(buttonCustomId('w'.repeat(60), 'n'.repeat(30), 'cle')).toBeNull();
  });

  test('refuse un identifiant étranger ou incomplet', () => {
    expect(parseButtonCustomId('wfinfo:wf1:n1')).toBeNull();
    expect(parseButtonCustomId(`${BUTTON_PREFIX}:wf1`)).toBeNull();
  });
});

describe('filtre du déclencheur « Clic sur un bouton »', () => {
  const graph = (buttonKeys: string, type = 'OnButtonClick'): WorkflowGraph => ({
    nodes: [{ id: 't', type, position: { x: 0, y: 0 }, config: { buttonKeys } }],
    edges: [],
  });

  test('les clés saisies sont normalisées comme à l’envoi', () => {
    expect(parseButtonKeyFilter("S'inscrire, Annulation;\nautre")).toEqual(['s-inscrire', 'annulation', 'autre']);
  });

  test('un filtre vide laisse passer tous les boutons', () => {
    expect(matchesTriggerButtonFilter(graph(''), { buttonKey: 'nimporte' })).toBe(true);
  });

  test('seules les clés retenues passent', () => {
    expect(matchesTriggerButtonFilter(graph('inscription'), { buttonKey: 'inscription' })).toBe(true);
    expect(matchesTriggerButtonFilter(graph('inscription'), { buttonKey: 'annulation' })).toBe(false);
    expect(matchesTriggerButtonFilter(graph('inscription'), {})).toBe(false);
  });

  test('une valeur restée d’un autre déclencheur ne filtre rien', () => {
    expect(matchesTriggerButtonFilter(graph('inscription', 'OnMemberJoin'), { buttonKey: 'x' })).toBe(true);
  });
});

describe('catalogue', () => {
  test('le déclencheur expose le membre, la clé, le libellé, le salon et le message', () => {
    const def = getNodeDef('OnButtonClick');
    expect(def?.category).toBe('trigger');
    expect(def?.event).toBe('button:click');
    expect(contextTokens('OnButtonClick').map((token) => token.path)).toEqual(
      expect.arrayContaining(['member', 'button', 'label', 'channel', 'message']),
    );
  });

  test('les envois de message et d’embed proposent des boutons', () => {
    for (const type of ['SendMessage', 'SendEmbed']) {
      expect(getNodeDef(type)?.config?.some((field) => field.key === 'buttons' && field.type === 'textarea')).toBe(true);
    }
  });

  test('les boutons saisis dans l’éditeur simple sont rangés dans la configuration du nœud', () => {
    const recipe: Recipe = {
      trigger: { type: 'OnMemberJoin' },
      steps: [{
        id: 's1',
        kind: 'action',
        action: 'SendMessage',
        values: {
          text: { from: 'text', template: 'Bienvenue' },
          channel: { from: 'channel', channelId: 'c1' },
          buttons: { from: 'text', template: 'Règlement | regles' },
        },
      }],
    };
    const node = compileRecipe(recipe).nodes.find((candidate) => candidate.type === 'SendMessage');
    expect(node?.config?.buttons).toBe('Règlement | regles');
  });
});

describe('condition « la clé du bouton est »', () => {
  test('proposée seulement au clic sur un bouton', () => {
    expect(availableConditions('OnButtonClick').map((condition) => condition.key)).toContain('button.is');
    expect(availableConditions('OnMemberJoin').map((condition) => condition.key)).not.toContain('button.is');
  });
});

describe('modèles « Inscription par bouton »', () => {
  const template = (id: string) => RECIPE_TEMPLATES.find((entry) => entry.id === id)?.build();

  test('l’annonce pose les boutons que le traitement du clic écoute', () => {
    const post = template('button-signup-post');
    const click = template('button-signup');
    expect(post).toBeDefined();
    expect(click).toBeDefined();

    const send = compileRecipe(post!).nodes.find((node) => node.type === 'SendEmbed');
    const posted = parseWorkflowButtons(send?.config?.buttons).map((button) => button.key);
    expect(posted).toEqual(['inscription', 'desinscription']);

    const listened = readTriggerButtonFilter(compileRecipe(click!));
    expect(listened).toEqual(posted);
  });

  test('le clic distingue l’inscription de la désinscription par la clé', () => {
    const [step] = template('button-signup')!.steps;
    expect(step?.kind).toBe('condition');
    if (step?.kind !== 'condition') return;
    expect(step.tests[0]?.condition).toBe('button.is');
    expect(step.tests[0]?.value).toEqual({ from: 'text', template: 'inscription' });
    expect(step.then.map((child) => child.kind === 'action' && child.action)).toEqual(['AddRole']);
    expect(step.otherwise.map((child) => child.kind === 'action' && child.action)).toEqual(['RemoveRole']);
  });
});
