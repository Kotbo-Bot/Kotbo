import { describe, expect, mock, test } from 'bun:test';
import { PermissionFlagsBits } from 'discord.js';
import { describeToolArgs, markAudited, withAuditTrail, withKeyName } from '../../api/mcp/auditTrail.js';
import { autoGrantedRoleRefs, gainedElevatedPermissions, withAutoGrantGuard } from '../../api/mcp/elevatedPermissions.js';
import { mcpKeyModule, mcpToolRight, withKeyAccessGate, type McpKeyRule } from '../../api/mcp/toolModules.js';
import { workflowOwnerRefusal } from '../../api/mcp/workflowOwnerGuard.js';
import { refersToCellRole, refersToChannel, withCellRoleGuard, withWellbeingChannelGuard } from '../../api/mcp/wellbeingGuard.js';

const reply = () => mock(async () => ({ content: [{ type: 'text' as const, text: 'ok' }] }));
const failure = async () => ({ content: [{ type: 'text' as const, text: 'non' }], isError: true });

describe('salon des alertes de la cellule', () => {
  const alert = { id: '300000000000000001', name: 'alertes-suivi' };

  test("un morceau du nom le désigne, sauf si un autre salon porte exactement ce nom", () => {
    expect(refersToChannel('alertes', alert)).toBe(true);
    expect(refersToChannel('#Suivi', alert)).toBe(true);
    expect(refersToChannel('suivi', alert, new Set(['suivi']))).toBe(false);
    expect(refersToChannel('general', alert)).toBe(false);
  });

  test("un fil du salon est refusé comme le salon", async () => {
    const handler = reply();
    const guarded = withWellbeingChannelGuard(handler, async () => alert, async (id) => (id === '400000000000000001' ? alert.id : null));
    expect((await guarded({ thread: '400000000000000001' })).isError).toBe(true);
    expect(handler).not.toHaveBeenCalled();
    await guarded({ thread: '400000000000000002' });
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe('rôles de la cellule', () => {
  const cell = [{ id: '500000000000000001', name: 'Cellule' }];

  test('id ou nom exact, y compris dans une liste', () => {
    expect(refersToCellRole({ role: 'cellule' }, cell)).toBe(true);
    expect(refersToCellRole({ items: [{ role: '500000000000000001', position: 2 }] }, cell)).toBe(true);
    expect(refersToCellRole({ role: 'Membre' }, cell)).toBe(false);
  });

  test('modifier ou supprimer le rôle est refusé, le citer dans un réglage non', async () => {
    const handler = reply();
    for (const name of ['update_role', 'delete_role', 'update_role_permissions', 'reorder_roles']) {
      expect((await withCellRoleGuard(name, handler, async () => cell)({ role: 'Cellule' })).isError).toBe(true);
    }
    expect(handler).not.toHaveBeenCalled();
    expect(withCellRoleGuard('set_feature_configuration', handler, async () => cell)).toBe(handler);
  });
});

describe('permissions sensibles', () => {
  const { Administrator, ManageGuild, ManageRoles, KickMembers } = PermissionFlagsBits;

  test('seules les permissions sensibles gagnées demandent un accord', () => {
    expect(gainedElevatedPermissions(0n, KickMembers)).toEqual([]);
    expect(gainedElevatedPermissions(0n, ManageGuild | ManageRoles)).toEqual(['ManageGuild', 'ManageRoles']);
    expect(gainedElevatedPermissions(ManageGuild, ManageGuild | KickMembers)).toEqual([]);
  });

  test('Administrateur les contient déjà toutes', () => {
    expect(gainedElevatedPermissions(Administrator, Administrator | ManageGuild)).toEqual([]);
    expect(gainedElevatedPermissions(ManageGuild, Administrator)).toEqual(['Administrator']);
  });
});

describe('rôle attribué par un réglage', () => {
  test('le rôle que le réglage donnera est repéré, celui qui sert de condition non', () => {
    expect(autoGrantedRoleRefs('create_level_role_reward', { level: 1, role: 'Admin' })).toEqual(['Admin']);
    expect(autoGrantedRoleRefs('create_season', { top_role_id: '1', rewards: [{ rank: 1, role_id: '2' }] })).toEqual(['1', '2']);
    expect(autoGrantedRoleRefs('save_shop_offer', { role_id: null, required_role_ids: ['3'] })).toEqual([]);
    expect(autoGrantedRoleRefs('update_ticket_system_config', { staff_role_id: '4' })).toEqual([]);
  });

  test('une macro de ticket et une quête donnent aussi des rôles', () => {
    expect(autoGrantedRoleRefs('create_ticket_macro', { add_role_id: '1', remove_role_id: '2', allowed_role_ids: ['3'] })).toEqual(['1']);
    expect(autoGrantedRoleRefs('update_ticket_macro', { macro_id: 'm', content: 'Bonjour' })).toEqual([]);
    const quest = { conditions: { roleIds: ['4'] }, rewards: [{ type: 'LEVEL_XP', amount: 5 }, { type: 'ROLE', roleId: '5' }] };
    for (const tool of ['create_quest_definition', 'update_quest_definition', 'save_rpg_quest']) {
      expect(autoGrantedRoleRefs(tool, quest)).toEqual(['5']);
    }
  });

  test('un lot, un menu de rôles, un palier et la vérification donnent aussi des rôles', () => {
    expect(autoGrantedRoleRefs('create_lottery', { required_role_ids: ['1'], prizes: [{ kind: 'COINS', coins: 5 }, { kind: 'ROLE', roleId: '2' }] })).toEqual(['2']);
    expect(autoGrantedRoleRefs('update_reaction_role_menu', { buttons: [{ label: 'A', role_id: '3' }, { label: 'B', new_role: { name: 'Bleu' } }] })).toEqual(['3']);
    expect(autoGrantedRoleRefs('set_prestige_tier_role', { tier_key: 'or', role_id: '4' })).toEqual(['4']);
    expect(autoGrantedRoleRefs('update_security_verification', { role_id: '5' })).toEqual(['5']);
  });

  test('dans une automatisation, seules les étapes qui donnent un rôle comptent, même sous une condition', () => {
    const give = (action: string, roleId: string) => ({ kind: 'action', action, values: { member: { from: 'context', path: 'member' }, role: { from: 'role', roleId } } });
    const recipe = {
      trigger: { type: 'OnRoleAdded', config: { roleId: '9' } },
      steps: [
        give('RemoveRole', '1'),
        { kind: 'condition', tests: [{ condition: 'member.hasRole', value: { from: 'role', roleId: '2' } }], then: [give('AddRole', '3')], otherwise: [give('AddTemporaryRole', '4')] },
      ],
    };
    expect(autoGrantedRoleRefs('create_workflow', { recipe })).toEqual(['3', '4']);
  });

  test('un rôle puissant est refusé sans appeler le gestionnaire, un rôle ordinaire passe', async () => {
    const handler = reply();
    const refusalOf = async (ref: string) => (ref === 'Admin' ? 'rôle puissant' : null);
    expect((await withAutoGrantGuard('create_staff_role', handler, refusalOf)({ discord_role_id: 'Admin' })).isError).toBe(true);
    expect(handler).not.toHaveBeenCalled();
    await withAutoGrantGuard('create_staff_role', handler, refusalOf)({ discord_role_id: 'Membre' });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(withAutoGrantGuard('get_staff_roles', handler, refusalOf)).toBe(handler);
  });
});

describe("automatisation et droits du propriétaire de la clé", () => {
  const graph = (type: string) => ({ nodes: [{ id: 'a', type, position: { x: 0, y: 0 }, config: {} }], edges: [] }) as never;
  const ctx = (ownerId: string | null) => ({ client: {} as never, guildId: 'g', ownerId });
  const deps = (admin: boolean, refusal: string | null) => ({ isAdmin: mock(async () => admin), refusalFor: mock(async () => refusal) });

  test('sans sanction ni rôle, rien à vérifier', async () => {
    const d = deps(false, 'non');
    expect(await workflowOwnerRefusal(ctx(null), graph('SendMessage'), d)).toBeNull();
    expect(d.refusalFor).not.toHaveBeenCalled();
  });

  test('un bannissement suit les droits du propriétaire', async () => {
    expect(await workflowOwnerRefusal(ctx('u'), graph('BanMember'), deps(false, 'droit manquant'))).toContain('droit manquant');
    expect(await workflowOwnerRefusal(ctx('u'), graph('BanMember'), deps(false, null))).toBeNull();
    expect(await workflowOwnerRefusal(ctx('u'), graph('BanMember'), deps(true, 'droit manquant'))).toBeNull();
  });

  test('une clé sans propriétaire est refusée', async () => {
    expect(await workflowOwnerRefusal(ctx(null), graph('BanMember'), deps(true, null))).toContain('aucun compte');
  });
});

describe('clé limitée par module', () => {
  const rule = (featureKey: string): McpKeyRule => ({ featureKey, canView: true, canModerate: true, canConfigure: true, canDelete: true });

  test.each([
    ['update_antiraid_config', 'raid_protection'],
    ['add_role', 'members'],
    ['search_audit_logs', 'activity'],
    ['set_module_activation', 'modules'],
    ['create_staff_api_key', 'recruitment'],
    ['delete_channel', 'settings'],
    ['send_message', 'settings'],
    ['reply_ticket', 'tickets'],
  ])('%s relève de %s', (name, key) => {
    expect(mcpKeyModule(name)).toBe(key);
  });

  test("un geste Discord générique est fermé tant que son module n'est pas coché", async () => {
    const handler = reply();
    expect((await withKeyAccessGate('delete_channel', handler, async () => [rule('tickets')])({})).isError).toBe(true);
    expect(handler).not.toHaveBeenCalled();
    await withKeyAccessGate('delete_channel', handler, async () => [rule('settings')])({});
    await withKeyAccessGate('delete_channel', handler, async () => [])({});
    expect(handler).toHaveBeenCalledTimes(2);
  });

  test("les repères du serveur et la demande d'accord restent ouverts", () => {
    const handler = reply();
    for (const name of ['get_guide', 'list_channels', 'list_roles', 'get_server_info', 'request_staff_approval']) {
      expect(withKeyAccessGate(name, handler, async () => [rule('tickets')])).toBe(handler);
    }
  });

  test('exporter ou vérifier est une lecture', () => {
    for (const name of ['export_workflow', 'check_workflow_recipe', 'analyze_channel_health']) expect(mcpToolRight(name)).toBe('canView');
  });
});

describe('journal des actions', () => {
  test("une écriture réussie qui n'a rien inscrit laisse une ligne", async () => {
    const write = mock(async () => undefined);
    await withAuditTrail('create_staff_task', reply(), write)({ title: 'Relire', description: 'privé' });
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0] as unknown).toEqual(['title: Relire']);
  });

  test('ni doublon, ni ligne pour un échec ou une lecture', async () => {
    const write = mock(async () => undefined);
    await withAuditTrail('create_role', async () => { markAudited(); return reply()(); }, write)({});
    await withAuditTrail('create_role', failure, write)({});
    await withAuditTrail('get_sanctions', reply(), write)({});
    expect(write).not.toHaveBeenCalled();
  });

  test('le contenu libre reste hors du journal', () => {
    expect(describeToolArgs({ member: 'Ana', content: 'note confidentielle', key_name: 'x', status: 'CLOSED' })).toBe('member: Ana | status: CLOSED');
  });

  test("le nom de la vraie clé remplace celui que l'agent déclare", async () => {
    const seen: unknown[] = [];
    const handler = async (args: unknown) => { seen.push(args); return reply()(); };
    await withKeyName({ inputSchema: { key_name: {} } }, handler, 'Clé Ana')({ key_name: 'Propriétaire', a: 1 });
    await withKeyName({ inputSchema: { a: {} } }, handler, 'Clé Ana')({ a: 1 });
    expect(seen).toEqual([{ key_name: 'Clé Ana', a: 1 }, { a: 1 }]);
  });
});
