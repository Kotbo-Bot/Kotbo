/** Appels d'un outil MCP vers une route du dashboard : adresse, refus, identité. */
import { describe, expect, test } from 'bun:test';
import { ToolRefusal, dashboardData, dashboardPath, provided } from '../../api/mcp/dashboardRequest.js';
import { internalActorOf, internalEnv } from '../../api/shared/internalActor.js';

function refusalOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof ToolRefusal) return JSON.stringify(error.response.content);
    throw error;
  }
  throw new Error('Aucun refus');
}

describe('adresse de la route', () => {
  test('assemble les morceaux et la recherche, sans les champs vides', () => {
    expect(dashboardPath('1', ['lotteries', 'a b', 2], { limit: 5, who: ['x', 'y'], cursor: undefined }))
      .toBe('/api/dashboard/guilds/1/lotteries/a%20b/2?limit=5&who=x&who=y');
  });

  test.each(['', ' ', '.', '..', ' .. '])("refuse l'identifiant « %s », qui mènerait à une autre route", (id) => {
    expect(refusalOf(() => dashboardPath('1', ['lotteries', id, 'publish']))).toContain('Identifiant invalide');
  });

  test("une barre oblique dans un identifiant n'ajoute pas de morceau", () => {
    const path = dashboardPath('1', ['lotteries', '../settings']);
    expect(new URL(path, 'http://localhost').pathname).toBe('/api/dashboard/guilds/1/lotteries/..%2Fsettings');
  });
});

describe('réponse de la route', () => {
  test('rend le contenu décodé', () => {
    expect(dashboardData(200, '{"ok":true}')).toEqual({ ok: true });
    expect(dashboardData(204, '')).toBeNull();
  });

  test('un refus garde le message de la route', () => {
    expect(refusalOf(() => dashboardData(409, '{"error":"Déjà publiée."}'))).toContain('Déjà publiée.');
    expect(refusalOf(() => dashboardData(500, 'oups'))).toContain('500');
  });

  test("une panne est marquée, pas un refus", () => {
    const metaOf = (status: number) => {
      try { dashboardData(status, ''); } catch (error) { return (error as ToolRefusal).response._meta; }
    };
    expect(metaOf(500)).toEqual({ 'kotbo/internal_failure': true });
    expect(metaOf(409)).toBeUndefined();
  });
});

test('seuls les champs fournis partent, null compris', () => {
  expect(provided({ a: 1, b: undefined, c: null, d: false })).toEqual({ a: 1, c: null, d: false });
});

describe('identité interne', () => {
  test("tient à l'objet créé, pas à son contenu", () => {
    const env = internalEnv({ userId: '42' });
    expect(internalActorOf(env)?.userId).toBe('42');
    expect(internalActorOf({ ...env })).toBeNull();
    expect(internalActorOf({ userId: '42' })).toBeNull();
    expect(internalActorOf({ ip: '1.2.3.4' })).toBeNull();
    expect(internalActorOf(undefined)).toBeNull();
  });
});
