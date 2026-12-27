import { describe, expect, mock, test } from 'bun:test';
import { registerStudioTools } from '../../api/mcp/tools/studio.js';
import { renderRoleIcon, renderStudioTiles } from '../../services/studio/studioRender.js';
import { renderPoster } from '../../services/studio/studioExtras.js';
import type { McpToolContext } from '../../api/mcp/toolkit.js';

type Result = { isError?: boolean; content: Array<{ type: string; text?: string; mimeType?: string }> };

function setup(taken: number, roleIcons = true, extraRoles: Array<{ id: string; name: string }> = []) {
  let n = 0;
  const create = mock(async (_: unknown) => ({ id: `${++n}` }));
  const setIcon = mock(async (_: unknown) => undefined);
  const role = { id: 'r', name: 'VIP', editable: true, setIcon };
  const guild = {
    premiumTier: 0,
    features: roleIcons ? ['ROLE_ICONS'] : [],
    roles: { cache: new Map([['r', role], ...extraRoles.map((r) => [r.id, r] as const)]) },
    members: { me: { permissions: { has: () => true, any: () => true } } },
    emojis: {
      create,
      fetch: async () => ({ filter: () => ({ size: taken }) }),
    },
  };
  const handlers: Record<string, (args: Record<string, unknown>) => Promise<Result>> = {};
  registerStudioTools({
    server: { registerTool: (name: string, _config: unknown, cb: (typeof handlers)[string]) => { handlers[name] = cb; } },
    guildId: 'g',
    client: { guilds: { cache: new Map([['g', guild]]) } },
    shouldRegister: () => true,
    guard: (_permission: string, h: unknown) => h,
    audit: async () => undefined,
    toolMeta: { securitySchemes: [] },
  } as unknown as McpToolContext);
  return {
    run: (args: Record<string, unknown>) => handlers.create_studio_emojis!({ style: 'text', text: 'ab', prefix: 'kt', ...args }),
    roleIcon: (args: Record<string, unknown>) => handlers.create_studio_role_icon!(args),
    tool: (name: string, args: Record<string, unknown>) => handlers[name]!(args),
    create,
    setIcon,
  };
}

describe('create_studio_emojis', () => {
  test('l’aperçu montre l’image sans rien créer', async () => {
    const { run, create } = setup(0);
    const result = await run({});
    expect(result.content[0]).toMatchObject({ type: 'image', mimeType: 'image/png' });
    expect(create).not.toHaveBeenCalled();
  });

  test('preview=false crée un emoji par tuile et rend le bloc', async () => {
    const { run, create } = setup(0);
    const result = await run({ preview: false });
    expect(create).toHaveBeenCalledTimes(2);
    expect(result.content[0]!.text).toContain('<:kt_0:1><:kt_1:2>');
  });

  test('refuse avant de créer quand la place manque', async () => {
    const { run, create } = setup(49);
    expect((await run({ preview: false })).isError).toBe(true);
    expect(create).not.toHaveBeenCalled();
  });

  test('une icône inconnue est refusée', async () => {
    expect((await setup(0).run({ style: 'badge', icon: 'licorne' })).isError).toBe(true);
  });
});

describe('create_studio_role_icon', () => {
  test('l’aperçu dessine sans rien poser', async () => {
    const { roleIcon, setIcon } = setup(0);
    expect((await roleIcon({ layers: [{ type: 'text', text: 'A' }] })).content[0]).toMatchObject({ type: 'image', mimeType: 'image/png' });
    expect(setIcon).not.toHaveBeenCalled();
  });

  test('preview=false pose l’icône sur le rôle', async () => {
    const { roleIcon, setIcon } = setup(0);
    expect((await roleIcon({ role: 'r', preview: false })).isError).toBeFalsy();
    expect(setIcon).toHaveBeenCalledTimes(1);
  });

  test('l’ombre et les icônes illustrées sont dessinées', async () => {
    const pixels = async (o: Parameters<typeof renderRoleIcon>[0]) =>
      Buffer.from((await renderRoleIcon(o)).getContext('2d').getImageData(0, 0, 256, 256).data);
    const bare = { shape: { type: 'none' as const }, layers: [{ type: 'icon' as const, size: 100 }] };
    const shadowed = { ...bare, layers: [{ ...bare.layers[0]!, shadow: {} }] };
    expect((await pixels(shadowed)).equals(await pixels(bare))).toBe(false);
    const disco = await pixels({ ...bare, layers: [{ type: 'icon', icon: 'disco-129' }] });
    expect(disco.some((v) => v > 0)).toBe(true);
  });

  test('chaque réglage de badge et de lettre change le dessin', async () => {
    const pixels = async (o: Parameters<typeof renderStudioTiles>[0]) =>
      Buffer.concat((await renderStudioTiles(o)).map((t) => Buffer.from(t.getContext('2d').getImageData(0, 0, 128, 128).data)));
    const badge = { style: 'badge' as const, text: 'Kotbo' };
    for (const change of [{ shadow: {} }, { border_width: 8 }, { height: 50 }, { letter_spacing: 8 }, { uppercase: true }, { icon_color: '#ff0000' }, { icon_filled: true }, { italic: true }, { heavy: true }]) {
      expect([Object.keys(change)[0], (await pixels({ ...badge, ...change })).equals(await pixels(badge))]).toEqual([Object.keys(change)[0], false]);
    }
    const letter = { style: 'text' as const, text: 'K' };
    for (const change of [{ shadow: {} }, { outline_width: 8 }, { size: 50 }, { italic: true }, { heavy: true }]) {
      expect([Object.keys(change)[0], (await pixels({ ...letter, ...change })).equals(await pixels(letter))]).toEqual([Object.keys(change)[0], false]);
    }
  });

  test('un calque incomplet est refusé', async () => {
    expect((await setup(0).roleIcon({ layers: [{ type: 'image' }] })).isError).toBe(true);
    expect((await setup(0).roleIcon({ layers: [{ type: 'icon', icon: 'licorne' }] })).isError).toBe(true);
  });

  test('refuse sans le niveau de boost', async () => {
    const { roleIcon, setIcon } = setup(0, false);
    expect((await roleIcon({ role: 'r', preview: false })).isError).toBe(true);
    expect(setIcon).not.toHaveBeenCalled();
  });
});

describe('reste du Studio', () => {
  test.each([
    ['create_studio_gif', { text: 'GG', name: 'gg' }, 'image/gif'],
    ['create_studio_sticker', { layers: [{ type: 'text', text: 'GG', color2: '#ff0000', shadow: '#000000', blur: 1 }] }, 'image/png'],
    ['create_studio_banner', { title: 'Annonce', subtitle: 'ce soir' }, 'image/png'],
  ])('%s : l’aperçu dessine une image', async (name, args, mimeType) => {
    expect((await setup(0).tool(name, args)).content[0]).toMatchObject({ type: 'image', mimeType });
  });

  test('l’affiche se dessine avec un évènement sur plusieurs jours', async () => {
    const png = await renderPoster({
      month: new Date(2027, 0, 1),
      title: 'Janvier',
      locale: 'fr',
      timeZone: 'Europe/Paris',
      events: [{ title: 'Tournoi au nom beaucoup trop long pour la case', giveaway: false, start: new Date('2027-01-04T18:00:00Z'), end: new Date('2027-01-06T18:00:00Z') }],
    });
    expect(png.subarray(1, 4).toString()).toBe('PNG');
  });

  test('un sticker sans texte ni image est refusé', async () => {
    expect((await setup(0).tool('create_studio_sticker', { layers: [] })).isError).toBe(true);
  });
});
