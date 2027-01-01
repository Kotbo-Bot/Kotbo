import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Context } from 'hono';
import { localizeApiErrors, translateApiError } from '../../api/shared/apiErrorLocale.js';

/** Passe une réponse dans le middleware, comme si une route venait de la rendre. */
async function through(body: unknown, status: number, acceptLanguage?: string, contentType = 'application/json') {
  const c = {
    req: { header: (name: string) => (name === 'accept-language' ? acceptLanguage : undefined) },
    res: new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': contentType, 'Retry-After': '30' },
    }),
  };
  await localizeApiErrors(c as unknown as Context, async () => {});
  return c.res;
}

describe('translateApiError', () => {
  test('un refus connu, avec ou sans point final', () => {
    expect(translateApiError('Accès refusé')).toBe('Access denied');
    expect(translateApiError('Accès refusé.')).toBe('Access denied.');
  });

  test('apostrophe typographique et espace insécable ne changent rien', () => {
    expect(translateApiError('Aucune détection pour ce membre')).toBe('No detection for this member');
    expect(translateApiError('Le chiffrement des secrets n\'est pas configuré sur cette instance.'))
      .toBe('Secret encryption isn\'t configured on this instance.');
  });

  test('les valeurs d\'un message à variables sont reprises', () => {
    expect(translateApiError('Salon invalide pour MESSAGE_DELETE')).toBe('Invalid channel for MESSAGE_DELETE');
    expect(translateApiError('Le seuil doit être un entier entre 1 et 50')).toBe('The threshold must be a whole number between 1 and 50');
  });

  test('un détail lui-même connu est traduit', () => {
    expect(translateApiError('Erreur lors de la restauration: Sauvegarde non trouvée')).toBe('The restore failed: Backup not found');
  });

  test('un échec de route est rendu selon l\'opération', () => {
    expect(translateApiError('Erreur lors de la récupération des tickets')).toBe('Couldn\'t load the data. Try again in a moment.');
    expect(translateApiError('Erreur lors de la mise à jour du ticket')).toBe('Couldn\'t save the changes. Try again in a moment.');
    expect(translateApiError('Erreur Shield')).toBe('Something went wrong. Try again in a moment.');
  });

  test('le détail inconnu d\'un échec reste lisible en français', () => {
    expect(translateApiError('Erreur Stripe : carte refusée')).toBeUndefined();
  });

  test('le symbole d\'un message écrit aussi pour Discord est gardé', () => {
    expect(translateApiError('\u274C Accès refusé.')).toBe('\u274C Access denied.');
    expect(translateApiError('\u274C Texte jamais vu')).toBeUndefined();
  });

  test('les noms repris dans un message de service sont traduits aussi', () => {
    expect(translateApiError('Étage 2 : La carte doit avoir exactement une salle de départ.'))
      .toBe('Floor 2: The map must have exactly one starting room.');
    expect(translateApiError('Structure de sauvegarde invalide : format')).toBe('Invalid backup structure: format');
  });

  test('un réglage nommé garde son nom, traduit, devant le refus', () => {
    expect(translateApiError('Seuil de revue : entre 50 et 99.')).toBe('Review threshold: between 50 and 99.');
    expect(translateApiError('Choix 2, pièces : entre -10 et 10.')).toBe('Choice 2, coins: between -10 and 10.');
    expect(translateApiError('Le plan Gratuit est limité à 3 sauvegardes : supprimes-en ou passe à Plus pour en créer davantage.'))
      .toBe('The Free plan is limited to 3 backups: delete some or switch to Plus to create more.');
    expect(translateApiError("Impossible de lancer cette opération : le rééquilibrage des clans (3/10) est encore en cours sur ce serveur. Sa progression est affichée sur le Dashboard, réessayez une fois terminée."))
      .toBe("Can't start this operation: the clan rebalancing (3/10) is still running on this server. Its progress is shown on the dashboard, try again once it is done.");
  });

  test('un texte inconnu n\'a pas de traduction', () => {
    expect(translateApiError('Texte jamais vu')).toBeUndefined();
    expect(translateApiError('constructor')).toBeUndefined();
  });
});

describe('localizeApiErrors', () => {
  test('traduit l\'erreur d\'un dashboard anglais et garde le reste', async () => {
    const res = await through({ error: 'Accès refusé', code: 'x', params: { a: 1 } }, 403, 'en');
    expect(res.status).toBe(403);
    expect(res.headers.get('Retry-After')).toBe('30');
    expect(await res.json()).toEqual({ error: 'Access denied', code: 'x', params: { a: 1 } });
  });

  test('laisse le français par défaut, à un dashboard français et à une autre langue', async () => {
    for (const lang of [undefined, 'fr', '*', 'de']) {
      expect(await (await through({ error: 'Accès refusé' }, 403, lang)).json()).toEqual({ error: 'Accès refusé' });
    }
  });

  test('laisse passer un succès, un texte inconnu et un corps illisible', async () => {
    expect(await (await through({ error: 'Accès refusé' }, 200, 'en')).json()).toEqual({ error: 'Accès refusé' });
    expect(await (await through({ error: 'Texte jamais vu' }, 400, 'en')).json()).toEqual({ error: 'Texte jamais vu' });
    expect(await (await through('pas du json', 500, 'en')).text()).toBe('pas du json');
    expect(await (await through('Accès refusé', 502, 'en', 'text/html')).text()).toBe('Accès refusé');
  });
});

describe('catalogue anglais des erreurs de l\'API', () => {
  const API = path.resolve(import.meta.dir, '../../api');
  const QUOTED = String.raw`(?:'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|` + '`(?:[^`\\\\]|\\\\.)*`)';
  /** Un texte, d'un seul tenant ou coupé en morceaux par des `+`. */
  const LITERAL = String.raw`(${QUOTED}(?:\s*\+\s*${QUOTED})*)`;
  /** Là où une route écrit un texte d'erreur : corps de réponse, `fail`, `HttpError`. */
  const WRITTEN = [
    new RegExp(String.raw`\berror:\s*${LITERAL}`, 'g'),
    new RegExp(String.raw`\berror:\s*[^'"\`,{}\n]+(?:\|\||\?\?)\s*${LITERAL}`, 'g'),
    new RegExp(String.raw`\bfail\(c,\s*\w+,\s*${LITERAL}`, 'g'),
    new RegExp(String.raw`\bHttpError\(\s*\d+,\s*${LITERAL}`, 'g'),
    new RegExp(String.raw`\bfailure\(c,\s*\w+,\s*${LITERAL}`, 'g'),
    new RegExp(String.raw`\bHTTPException\(\s*\d+,\s*\{\s*message:\s*${LITERAL}`, 'g'),
    new RegExp(String.raw`\brateLimit\([^()]*,\s*${LITERAL}`, 'g'),
  ];
  /** Tables de refus : `BAD_ROLE: 'Chaque palier doit désigner un rôle',` */
  const TABLES = new RegExp(String.raw`(?:_ERRORS\b[^={]*|\bmessages: Record<string, string> )=\s*\{([^}]*(?:\$\{[^}]*\}[^}]*)*)\}`, 'g');
  /** Là où un service refuse : erreur levée, avec ou sans code, ou résultat `{ error }`. */
  const THROWN = [
    new RegExp(String.raw`\bnew \w*Error\(\s*(?:['"]\w+['"],\s*|\d+,\s*)?${LITERAL}`, 'g'),
    new RegExp(String.raw`\berror:\s*${LITERAL}`, 'g'),
  ];

  function files(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? files(full) : full.endsWith('.ts') ? [full] : [];
    });
  }

  /** Texte tel que l'utilisateur le lirait, une valeur quelconque à la place des `${…}`. */
  const rendered = (literal: string) =>
    [...literal.matchAll(new RegExp(QUOTED, 'g'))].map(([part]) => part.slice(1, -1)).join('')
      .replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, '42').replace(/\\(['"`])/g, '$1');

  /** Un code (`site_missing`, `OFFERS_LOCKED`) ou un message déjà en anglais n'est pas un texte à traduire. */
  const isCode = (text: string) => /^(?:[a-z0-9_:.-]*|[A-Z0-9_]+|Not found)$/.test(text);

  function missingIn(paths: string[], sources: RegExp[]): { seen: number; missing: string[] } {
    const missing = new Set<string>();
    let seen = 0;
    for (const file of paths) {
      const source = readFileSync(file, 'utf8');
      for (const pattern of sources) {
        for (const match of source.matchAll(pattern)) {
          const literals = pattern === TABLES
            ? [...match[1]!.matchAll(new RegExp(String.raw`:\s*${LITERAL}`, 'g'))].map((m) => m[1]!)
            : [match[1]!];
          for (const text of literals.map(rendered)) {
            if (isCode(text)) continue;
            seen += 1;
            if (translateApiError(text) === undefined) missing.add(`${path.basename(file)} : ${text}`);
          }
        }
      }
    }
    return { seen, missing: [...missing] };
  }

  /** Back-office, et réponses lues par une sonde ou un robot plutôt que par quelqu'un. */
  const NOT_PUBLIC = new Set(['adminSites.ts', 'health.ts', 'stats.ts', 'og.ts', 'ogWrapped.ts']);

  const routes = [
    ...files(path.join(API, 'routes/dashboard')),
    ...files(path.join(API, 'hono/dashboard')),
    // Hors dashboard : pages publiques, vérification, connexion, espace membre, facturation.
    ...readdirSync(path.join(API, 'routes')).filter((name) => name.endsWith('.ts') && name !== 'admin.ts').map((name) => path.join(API, 'routes', name)),
    ...files(path.join(API, 'hono/routes')).filter((file) => !NOT_PUBLIC.has(path.basename(file))),
    ...files(path.join(API, 'hono/middleware')),
    ...files(path.join(API, 'shared')).filter((file) => !file.endsWith('apiErrorCatalogEn.ts')),
    path.join(API, 'hono/app.ts'),
  ];

  /** Pannes internes, écrites en anglais, et gabarits dont chaque forme réelle est au catalogue. */
  const TECHNICAL = new RegExp([
    'Timeout fetching stickers', 'guild config missing', 'Form not found', 'Discord client has not been initialized',
    'Webhook Discord : statut 42', 'Échange du code refusé \\(42\\)',
    'Invalid JSON', 'Discord guilds API: 42', 'Discord token exchange failed: 42', 'Discord user fetch failed', 'git log: code 42',
    'DISCORD_TOKEN ou DISCORD_CLIENT_ID manquant', 'Discord API 42', 'publicError.ts : …', 'rpgBestiaryTransferService.ts : 42 : 42$',
    'actionMenu.ts : 42 boutons visibles', 'panelRerenderService.ts : 42/42$',
    // Journalisées puis rattrapées sur place.
    'shopService.ts : XP non versée', 'rpgClanTowerService.ts : salon 42 injoignable',
  ].join('|'));

  test('tout texte d\'erreur des routes a une traduction', () => {
    const { seen, missing } = missingIn(routes, [...WRITTEN, ...THROWN, TABLES]);
    expect(seen).toBeGreaterThan(1500);
    expect(missing.filter((line) => !TECHNICAL.test(line))).toEqual([]);
  });

  /** Modules importés par ces fichiers, sans le dossier `api`. */
  const importedBy = (paths: string[]) => [...new Set(paths.flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/(?:from|import\()\s*'(\.[^']+)\.js'/g)]
      .map((match) => path.resolve(path.dirname(file), `${match[1]}.ts`))
      .filter((target) => !target.startsWith(API) && existsSync(target)),
  ))];

  /** Services dont les erreurs ne s'affichent pas dans le dashboard client. */
  const NOT_SHOWN = new Set([
    // Back-office Kotbo.
    'broadcastService.ts', 'broadcastMediaService.ts', 'accessService.ts', 'featurePageService.ts',
    // Historique d'exécution des automatisations, enregistré avec elles.
    'effects.ts', 'engine.ts', 'dryRun.ts',
    // Table de symboles Discord.
    'emojis.ts',
    // Pannes techniques : la route répond par son texte de secours.
    'redis.ts', 'db.ts', 'wellbeingAlerts.ts', 'twitchService.ts', 'instanceContext.ts',
    'aegisClient.ts', 'translationService.ts', 'cloudflareHostnames.ts', 'siteVoteVerifier.ts', 'devutils.ts',
  ]);

  test('toute erreur levée par un service appelé par une route a une traduction', () => {
    const called = importedBy(routes);
    const services = [...new Set([...called, ...importedBy(called)])].filter((file) => !NOT_SHOWN.has(path.basename(file)));
    const { seen, missing } = missingIn(services, THROWN);
    expect(seen).toBeGreaterThan(200);
    expect(missing.filter((line) => !TECHNICAL.test(line))).toEqual([]);
  });
});
