import { describe, expect, test, mock, beforeEach, afterEach } from 'bun:test';
import { Hono } from 'hono';
import path from 'node:path';
import nodeCrypto from 'node:crypto';
import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { Socket, type AddressInfo } from 'node:net';
import { completeModuleMock } from '../helpers/moduleMock.js';
import { resetCurrentInstance } from '../../utils/instanceContext.js';
import { PermissionFlagsBits, type Client } from 'discord.js';

// Setup DB Mock before importing route modules
const mockDb = {
  memberProfile: {
    findUnique: mock(() => Promise.resolve<unknown>(null)),
    update: mock(() => Promise.resolve({})),
    findMany: mock(() => Promise.resolve([])),
  },
  guild: {
    findUnique: mock(() => Promise.resolve<unknown>(null)),
    findMany: mock(() => Promise.resolve([])),
  },
  newsArticle: {
    findMany: mock(() => Promise.resolve([])),
  },
  transcript: {
    findUnique: mock(() => Promise.resolve(null)),
  },
  globalAdmin: {
    findMany: mock(() => Promise.resolve([])),
    findUnique: mock(() => Promise.resolve(null)),
    upsert: mock(() => Promise.resolve({})),
    delete: mock(() => Promise.resolve({})),
  },
  sanction: {
    count: mock(() => Promise.resolve(0)),
    findMany: mock(() => Promise.resolve([])),
  },
  globalBlacklist: {
    findMany: mock(() => Promise.resolve([])),
    upsert: mock(() => Promise.resolve({})),
    delete: mock(() => Promise.resolve({})),
  },
  bannedWord: {
    findMany: mock(() => Promise.resolve([])),
    findFirst: mock(() => Promise.resolve(null)),
    create: mock(() => Promise.resolve({})),
    update: mock(() => Promise.resolve({})),
    delete: mock(() => Promise.resolve({})),
  },
  botGlobalConfig: {
    findUnique: mock(() => Promise.resolve(null)),
    upsert: mock(() => Promise.resolve({})),
  },
  botErrorResolution: {
    findMany: mock(() => Promise.resolve<unknown[]>([])),
    upsert: mock(() => Promise.resolve({})),
    deleteMany: mock(() => Promise.resolve({ count: 0 })),
  },
  botErrorLog: {
    findMany: mock(() => Promise.resolve<unknown[]>([])),
    findUnique: mock(() => Promise.resolve<unknown>(null)),
    groupBy: mock(() => Promise.resolve<unknown[]>([])),
    deleteMany: mock(() => Promise.resolve({ count: 0 })),
  },
  activationCode: {
    findMany: mock(() => Promise.resolve([])),
    create: mock(() => Promise.resolve({})),
    findUnique: mock(() => Promise.resolve(null)),
    update: mock(() => Promise.resolve({})),
    delete: mock(() => Promise.resolve({})),
  },
  adminAuditLog: {
    create: mock(() => Promise.resolve({})),
  },
  whiteLabelInstance: {
    findUnique: mock(() => Promise.resolve<unknown>(null)),
    update: mock(() => Promise.resolve<unknown>({})),
  },
  dashboardAuditLog: {
    create: mock(() => Promise.resolve({})),
  },
  mcpKeyFeatureAccess: {
    findMany: mock(() => Promise.resolve([])),
  },
  dashboardFeatureConfig: {
    findMany: mock(() => Promise.resolve([])),
    createManyAndReturn: mock(() => Promise.resolve([])),
    findUnique: mock(() => Promise.resolve(null)),
    update: mock(() => Promise.resolve({})),
  },
  dashboardRoleAccess: {
    createMany: mock(() => Promise.resolve({ count: 0 })),
  },
  $transaction: mock(async (run: (tx: unknown) => unknown): Promise<unknown> => run(mockDb)),
};

const dbPath = path.resolve(import.meta.dir, '../../utils/db.ts');
const dbJsPath = path.resolve(import.meta.dir, '../../utils/db.js');

mock.module(dbPath, () => ({
  default: mockDb,
  prisma: mockDb,
  prismaRead: mockDb,
}));

mock.module(dbJsPath, () => ({
  default: mockDb,
  prisma: mockDb,
  prismaRead: mockDb,
}));

// Setup Access Code Mock
const mockActivation = {
  redeemActivationCode: mock(() => Promise.resolve({})),
  revokeCodeAccess: mock(() => Promise.resolve(true)),
  syncStaffGuildPlan: mock(() => Promise.resolve('unchanged')),
  syncLinkedStaffGuilds: mock(() => Promise.resolve()),
  generateActivationCode: mock(() => 'CODE-SECRET-1234'),
};
const activationPath = path.resolve(import.meta.dir, '../../utils/activation.ts');
const activationJsPath = path.resolve(import.meta.dir, '../../utils/activation.js');

mock.module(activationPath, () => mockActivation);
mock.module(activationJsPath, () => mockActivation);

// Authentification du dashboard.
//
// `verifyAuth` n'accepte plus l'en-tete `Authorization: Bearer <jwt>` : ce
// chemin est desormais conditionne a la variable AUTH_LEGACY_BEARER_UNTIL et
// destine a disparaitre. L'authentification reelle passe par une session
// serveur referencee par un cookie. On mocke donc le magasin de sessions
// plutot que de tester un mecanisme obsolete.
const TEST_SESSION_ID = 'test-session-id';
const TEST_SESSION = {
  userId: '123456789012345678',
  username: 'TestUser',
  avatar: null,
  discordAccessToken: 'discord-access-token',
  discordRefreshToken: 'discord-refresh-token',
  expiresAt: Date.now() + 3_600_000,
};

// Admin global distinct de l'utilisateur de test : l'acces admin est mis en
// cache par utilisateur, et un cas plus haut y laisse un refus pour ce dernier.
const ADMIN_SESSION_ID = 'admin-session-id';
const ADMIN_SESSION = { ...TEST_SESSION, userId: 'audit-admin-1', username: 'AuditAdmin' };

const sessionStorePath = path.resolve(import.meta.dir, '../../api/auth/sessionStore.ts');
const sessionStoreJsPath = path.resolve(import.meta.dir, '../../api/auth/sessionStore.js');
const mockSessionStore = () => completeModuleMock(sessionStorePath, {
  getDashboardSession: mock(async (sessionId: string | null) => {
    if (sessionId === TEST_SESSION_ID) return TEST_SESSION;
    if (sessionId === ADMIN_SESSION_ID) return ADMIN_SESSION;
    return null;
  }),
  sessionIdFromRequest: (req: { headers: Record<string, unknown> }) => {
    const raw = req.headers?.cookie;
    const cookie = Array.isArray(raw) ? raw[0] : raw;
    const match = typeof cookie === 'string' ? cookie.match(/(?:^|;\s*)kotbo_session=([^;]+)/) : null;
    return match ? match[1] : null;
  },
  sessionIdFromCookieHeader: (cookie?: string) => {
    const match = typeof cookie === 'string' ? cookie.match(/(?:^|;\s*)kotbo_session=([^;]+)/) : null;
    return match ? match[1] : null;
  },
});

mock.module(sessionStorePath, mockSessionStore);
mock.module(sessionStoreJsPath, mockSessionStore);

/** En-tetes d'une requete authentifiee, au format attendu aujourd'hui. */
const authenticatedHeaders = (extra: Record<string, string> = {}) => ({
  cookie: `kotbo_session=${TEST_SESSION_ID}`,
  ...extra,
});

const mockMcpKeyService = {
  verifyMcpKey: mock((): Promise<unknown> => Promise.resolve(null)),
  verifyMcpKeyByClientCredentials: mock((): Promise<unknown> => Promise.resolve(null)),
  getActiveMcpKeyById: mock((): Promise<unknown> => Promise.resolve(null)),
  findActiveMcpKeyById: mock((): Promise<unknown> => Promise.resolve(null)),
  createMcpKey: mock(() => Promise.resolve({})),
  getMcpKeys: mock(() => Promise.resolve([])),
  deactivateMcpKey: mock(() => Promise.resolve({ count: 1 })),
};
const mcpKeyServicePath = path.resolve(import.meta.dir, '../../api/mcp/mcpKeyService.ts');
const mcpKeyServiceJsPath = path.resolve(import.meta.dir, '../../api/mcp/mcpKeyService.js');

mock.module(mcpKeyServicePath, () => mockMcpKeyService);
mock.module(mcpKeyServiceJsPath, () => mockMcpKeyService);

const mockMcpTools = {
  registerMcpTools: mock((server: { registerTool: (...args: unknown[]) => unknown }, _guildId: string, _permissions: string[], _client: Client, options?: { securitySchemes?: unknown }) => {
    const securitySchemes = options?.securitySchemes ?? [{ type: 'oauth2', scopes: ['mcp'] }];
    server.registerTool(
      'test_tool',
      {
        description: 'Test tool',
        inputSchema: {},
        _meta: { securitySchemes },
      },
      async () => ({ content: [{ type: 'text', text: '{}' }] })
    );
  }),
};
const mcpToolsPath = path.resolve(import.meta.dir, '../../api/mcp/mcpTools.ts');
const mcpToolsJsPath = path.resolve(import.meta.dir, '../../api/mcp/mcpTools.js');

mock.module(mcpToolsPath, () => mockMcpTools);
mock.module(mcpToolsJsPath, () => mockMcpTools);

// Le serveur MCP est reserve aux offres payantes : les cas MCP tournent sur PRO,
// un cas dedie verifie le refus en gratuit.
let mcpTestPlan = 'PRO';
const realPlanService = await import('../../services/system/planService.js');
const mockPlanService = { ...realPlanService, getGuildPlan: mock(async () => mcpTestPlan) };
mock.module(path.resolve(import.meta.dir, '../../services/system/planService.ts'), () => mockPlanService);
mock.module(path.resolve(import.meta.dir, '../../services/system/planService.js'), () => mockPlanService);

// Import router modules and helpers after mocks are set up
import { splitPath, resolveDashboardAccess } from '../../api/shared.js';
import { createPublicMiscRouter } from '../../api/hono/routes/public/publicMisc.js';
import { createPublicCommunityRouter } from '../../api/hono/routes/public/publicCommunity.js';
import { authRouter } from '../../api/hono/routes/auth.js';
import { createReportErrorRouter } from '../../api/routes/error.js';
import { createUserRouter } from '../../api/routes/user.js';
import { createAdminRouter } from '../../api/routes/admin.js';
import { createDashboardRouter } from '../../api/hono/dashboard/index.js';
import { getMcpConnectionLogs, handleMCPRoutes, makeMcpDirectToken, createMcpServerRouter } from '../../api/mcp/mcpServer.js';
import { dashboardCors } from '../../api/hono/middleware/cors.js';

// Helper mock req/res functions
function createMockRequest(options: {
  method?: string;
  url?: string;
  headers?: Record<string, string>;
  body?: string;
}): IncomingMessage {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  req.method = options.method || 'GET';
  req.url = options.url || '/';
  req.headers = options.headers || {};
  if (options.body) {
    (req as IncomingMessage & { bodyText?: string }).bodyText = options.body;
    req.push(options.body);
    req.push(null);
  } else {
    (req as IncomingMessage & { bodyText?: string }).bodyText = '';
    req.push(null);
  }
  return req;
}

interface MockResponse extends ServerResponse {
  body: string;
}

function createMockResponse(): MockResponse {
  const socket = new Socket();
  const res = new ServerResponse(new IncomingMessage(socket)) as MockResponse;
  
  let _statusCode = 200;
  let _body = '';
  const _headers: Record<string, string> = {};

  Object.defineProperty(res, 'statusCode', {
    get: () => _statusCode,
    set: (code: number) => {
      _statusCode = code;
    }
  });

  res.setHeader = (name: string, value: unknown) => {
    _headers[name.toLowerCase()] = String(value);
    return res;
  };

  res.getHeader = (name: string) => {
    return _headers[name.toLowerCase()];
  };

  res.writeHead = (statusCode: number, headers?: unknown) => {
    _statusCode = statusCode;
    if (headers) {
      for (const key of Object.keys(headers)) {
        res.setHeader(key, headers[key as keyof typeof headers]);
      }
    }
    return res;
  };

  res.write = (chunk: Record<string, unknown>) => {
    _body += chunk.toString();
    return true;
  };

  res.end = (chunk?: unknown) => {
    if (chunk) {
      _body += chunk.toString();
    }
    (res as unknown as { finished: boolean }).finished = true;
    res.body = _body;
    return res;
  };

  return res;
}

/** Droits de l'auteur dans le salon visé, tels que `permissionsFor(membre)` les rend. */
const noChannelPermissions = { has: () => false };
let authorChannelPermissions: { has: (flag: bigint) => boolean } = noChannelPermissions;
const channelSend = mock((options: Record<string, unknown>) => Promise.resolve({ id: 'sent-msg-id', ...options }));

// Mock Discord Client
const mockClient = {
  users: {
    fetch: mock((userId: string) => Promise.resolve({
      id: userId,
      tag: 'TestUser#1234',
      username: 'TestUser',
      globalName: 'Test User',
      displayAvatarURL: () => 'http://example.com/avatar.png',
      accentColor: 0xff0000,
      createdAt: new Date(),
      bot: false,
    })),
  },
  guilds: {
    cache: {
      get: mock((guildId: string) => ({
        id: guildId,
        name: 'Test Guild',
        memberCount: 100,
        roles: {
          cache: {
            get: () => null,
          },
        },
        channels: {
          cache: {
            get: mock((channelId: string) => ({
              id: channelId,
              isTextBased: () => true,
              // Comme discord.js : un identifiant ne se résout que dans le cache des membres, vide ici.
              permissionsFor: (cible: unknown) => (typeof cible === 'string' ? null : authorChannelPermissions),
              send: channelSend,
              messages: {
                fetch: mock((messageId: string) => Promise.resolve({
                  id: messageId,
                  edit: mock((options: Record<string, unknown>) => Promise.resolve({ id: messageId, ...options })),
                })),
              },
            })),
            values: () => [],
          },
        },
        members: {
          fetch: mock(() => Promise.resolve({
            id: '123456789012345678',
            roles: {
              cache: new Map(),
            },
            permissions: {
              has: () => true,
            },
          })),
        },
      })),
      find: mock(() => null),
      first: mock(() => ({ id: 'fallback-guild' })),
    },
    fetch: mock((guildId: string) => Promise.resolve({
      id: guildId,
      name: 'Test Guild',
      memberCount: 100,
    })),
  },
} as unknown as Client;

async function requestMcpOverHttp(body: unknown, extraHeaders: Record<string, string> = {}, requestPath = '/api/mcp/112233445566778899') {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.from(chunk));
    }

    (req as IncomingMessage & { bodyText?: string }).bodyText = Buffer.concat(chunks).toString('utf8');
    const url = new URL(req.url!, `http://${req.headers.host}`);
    const handled = await handleMCPRoutes(
      req as IncomingMessage & { bodyText?: string },
      res,
      splitPath(url.pathname),
      url,
      mockClient
    );
    if (!handled) {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'not_found' }));
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${address.port}${requestPath}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'api-kotbo.example',
        ...extraHeaders,
      },
      body: JSON.stringify(body),
    });

    return {
      status: response.status,
      body: await response.text(),
      headers: response.headers,
    };
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => err ? reject(err) : resolve());
    });
  }
}

async function requestMcpWithMismatchedRawContentType(body: unknown) {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.from(chunk));
    }

    (req as IncomingMessage & { bodyText?: string }).bodyText = Buffer.concat(chunks).toString('utf8');
    req.headers['content-type'] = 'application/json';
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      if (req.rawHeaders[i]?.toLowerCase() === 'content-type') {
        req.rawHeaders[i + 1] = 'text/plain';
      }
    }

    const url = new URL(req.url!, `http://${req.headers.host}`);
    const handled = await handleMCPRoutes(
      req as IncomingMessage & { bodyText?: string },
      res,
      splitPath(url.pathname),
      url,
      mockClient
    );
    if (!handled) {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'not_found' }));
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${address.port}/api/mcp/112233445566778899`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'api-kotbo.example',
      },
      body: JSON.stringify(body),
    });

    return {
      status: response.status,
      body: await response.text(),
      headers: response.headers,
    };
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => err ? reject(err) : resolve());
    });
  }
}

describe('Modular Routers Unit Tests', () => {

  beforeEach(() => {
    // Reset all mock functions
    mockDb.memberProfile.findUnique.mockClear();
    mockDb.memberProfile.update.mockClear();
    mockDb.memberProfile.findMany.mockClear();
    mockDb.guild.findUnique.mockClear();
    mockDb.guild.findMany.mockClear();
    mockDb.newsArticle.findMany.mockClear();
    mockDb.transcript.findUnique.mockClear();
    mockDb.globalAdmin.findMany.mockClear();
    mockDb.globalAdmin.findUnique.mockClear();
    mockDb.sanction.count.mockClear();
    mockDb.sanction.findMany.mockClear();
    mockDb.globalBlacklist.findMany.mockClear();
    mockDb.globalBlacklist.upsert.mockClear();
    mockDb.globalBlacklist.delete.mockClear();
    mockDb.bannedWord.findMany.mockClear();
    mockDb.bannedWord.findFirst.mockClear();
    mockDb.bannedWord.create.mockClear();
    mockDb.bannedWord.update.mockClear();
    mockDb.bannedWord.delete.mockClear();
    mockDb.botGlobalConfig.findUnique.mockClear();
    mockDb.botGlobalConfig.upsert.mockClear();
    mockDb.botErrorLog.findMany.mockClear();
    mockDb.botErrorLog.deleteMany.mockClear();
    mockDb.activationCode.findMany.mockClear();
    mockDb.activationCode.create.mockClear();
    mockDb.activationCode.findUnique.mockClear();
    mockDb.activationCode.update.mockClear();
    mockDb.dashboardAuditLog.create.mockClear();
    mockDb.dashboardFeatureConfig.findMany.mockClear();
    mockDb.dashboardFeatureConfig.createManyAndReturn.mockClear();
    mockDb.dashboardFeatureConfig.findUnique.mockClear();
    mockDb.dashboardFeatureConfig.update.mockClear();
    mockMcpKeyService.verifyMcpKey.mockClear();
    mockMcpKeyService.verifyMcpKeyByClientCredentials.mockClear();
    mockMcpKeyService.getActiveMcpKeyById.mockClear();
    mockMcpKeyService.findActiveMcpKeyById.mockClear();
    mockMcpKeyService.createMcpKey.mockClear();
    mockMcpKeyService.getMcpKeys.mockClear();
    mockMcpKeyService.deactivateMcpKey.mockClear();
    mockMcpTools.registerMcpTools.mockClear();

    mockActivation.redeemActivationCode.mockClear();
    mockActivation.revokeCodeAccess.mockClear();

    // Ce fichier s'appuie sur les valeurs de repli lues dans l'environnement
    // (DISCORD_CLIENT_ID, JWT_SECRET...). `setCurrentInstance` etant un etat
    // global au process, un autre fichier de test peut l'avoir renseigne : on
    // repart d'un contexte vierge pour ne pas dependre de l'ordre d'execution.
    resetCurrentInstance();

  });

  describe('1. Public Routes', () => {
    const fwd = { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'api-kotbo.example' };
    const publicApp = () => createPublicMiscRouter(mockClient);

    test('GET root OAuth discovery refuses templated MCP endpoints', async () => {
      const res = await publicApp().request('/.well-known/oauth-authorization-server', { headers: fwd });
      expect(res.status).toBe(400);
      const data = await res.json() as { error: string; endpoint_format: string };
      expect(data.error).toBe('guild_scoped_mcp_endpoint_required');
      expect(data.endpoint_format).toBe('https://api-kotbo.example/api/mcp/:guildId');
    });

    test('GET standard MCP protected resource metadata returns guild-scoped issuer', async () => {
      const res = await publicApp().request('/.well-known/oauth-protected-resource/api/mcp/112233445566778899', { headers: fwd });
      expect(res.status).toBe(200);
      const data = await res.json() as { resource: string; authorization_servers: string[] };
      expect(data.resource).toBe('https://api-kotbo.example/api/mcp/112233445566778899');
      expect(data.authorization_servers).toEqual(['https://api-kotbo.example/api/mcp/112233445566778899']);
    });

    test('GET standard MCP authorization server metadata returns concrete endpoints', async () => {
      const res = await publicApp().request('/.well-known/oauth-authorization-server/api/mcp/112233445566778899', { headers: fwd });
      expect(res.status).toBe(200);
      const data = await res.json() as {
        issuer: string;
        authorization_endpoint: string;
        token_endpoint: string;
        grant_types_supported: string[];
        token_endpoint_auth_methods_supported: string[];
        client_id_metadata_document_supported: boolean | undefined;
      };
      expect(data.issuer).toBe('https://api-kotbo.example/api/mcp/112233445566778899');
      expect(data.authorization_endpoint).toBe('https://api-kotbo.example/api/mcp/112233445566778899/oauth/authorize');
      expect(data.token_endpoint).toBe('https://api-kotbo.example/api/mcp/112233445566778899/oauth/token');
      expect(data.authorization_endpoint).not.toContain('{guildId}');
      expect(data.grant_types_supported).toEqual(['authorization_code', 'refresh_token']);
      expect(data.token_endpoint_auth_methods_supported[0]).toBe('none');
      expect(data.client_id_metadata_document_supported).toBeUndefined();
    });

    test('GET well-known with an invalid guild id answers 400', async () => {
      const res = await publicApp().request('/.well-known/oauth-protected-resource/api/mcp/abc', { headers: fwd });
      expect(res.status).toBe(400);
    });

    test('GET root protected resource metadata supports resource query parameter', async () => {
      const res = await publicApp().request('/.well-known/oauth-protected-resource?resource=https%3A%2F%2Fapi-kotbo.example%2Fapi%2Fmcp%2F112233445566778899');
      expect(res.status).toBe(200);
      const data = await res.json() as { resource: string };
      expect(data.resource).toBe('https://api-kotbo.example/api/mcp/112233445566778899');
    });

    test('GET root authorization server metadata supports resource query parameter', async () => {
      const res = await publicApp().request('/.well-known/oauth-authorization-server?resource=https%3A%2F%2Fapi-kotbo.example%2Fapi%2Fmcp%2F112233445566778899');
      expect(res.status).toBe(200);
      const data = await res.json() as { issuer: string };
      expect(data.issuer).toBe('https://api-kotbo.example/api/mcp/112233445566778899');
    });

    test('GET root authorization server metadata supports signed direct MCP resource URLs', async () => {
      const directToken = makeMcpDirectToken('112233445566778899', 'direct-key-id');
      const directResource = `https://api-kotbo.example/api/mcp-direct/112233445566778899/${directToken}`;
      const res = await publicApp().request(`/.well-known/oauth-authorization-server?resource=${encodeURIComponent(directResource)}`);
      expect(res.status).toBe(200);
      const data = await res.json() as Record<string, string>;
      expect(data.issuer).toBe(directResource);
      expect(data.registration_endpoint).toBe(`${directResource}/oauth/register`);
      expect(data.authorization_endpoint).toBe(`${directResource}/oauth/authorize`);
      expect(data.token_endpoint).toBe(`${directResource}/oauth/token`);
    });

    test('public pages refuse a malformed guild id before touching the database', async () => {
      const misc = createPublicMiscRouter(mockClient);
      const community = createPublicCommunityRouter(mockClient);
      expect((await misc.request('/api/public/guilds/abc/news')).status).toBe(400);
      expect((await misc.request('/api/public/rss/abc')).status).toBe(400);
      expect((await community.request('/api/public/guilds/abc/giveaways')).status).toBe(400);
      expect((await community.request('/api/public/guilds/abc/quizzes/q1', { method: 'GET' })).status).toBe(400);
    });
  });

  describe('1b. MCP OAuth Routes', () => {
    test('refuses MCP on the free plan with an explicit 402', async () => {
      mcpTestPlan = 'FREE';
      const req = createMockRequest({ method: 'POST', url: '/api/mcp/112233445566778899' });
      const res = createMockResponse();
      const parts = splitPath(new URL(req.url!, 'http://localhost').pathname);
      const url = new URL(req.url!, 'http://localhost');

      const handled = await handleMCPRoutes(req as IncomingMessage & { bodyText?: string }, res, parts, url, mockClient);
      mcpTestPlan = 'PRO';
      expect(handled).toBeTrue();
      expect(res.statusCode).toBe(402);
      expect(JSON.parse(res.body).error).toBe('plan_required');
    });

    async function registerOAuthClient(redirectUri: string): Promise<string> {
      const regReq = createMockRequest({
        method: 'POST',
        url: '/api/mcp/112233445566778899/oauth/register',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ client_name: 'Test client', redirect_uris: [redirectUri] }),
      });
      const regRes = createMockResponse();
      await handleMCPRoutes(
        regReq as IncomingMessage & { bodyText?: string },
        regRes,
        splitPath(new URL(regReq.url!, 'http://localhost').pathname),
        new URL(regReq.url!, 'http://localhost'),
        mockClient,
      );
      expect(regRes.statusCode).toBe(201);
      return JSON.parse(regRes.body).client_id as string;
    }

    test('rejects encoded guildId template from OAuth discovery', async () => {
      const req = createMockRequest({
        method: 'GET',
        url: '/api/mcp/%7BguildId%7D/oauth/authorize?client_id=test&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&code_challenge=abc',
      });
      const res = createMockResponse();
      const parts = splitPath(new URL(req.url!, 'http://localhost').pathname);
      const url = new URL(req.url!, 'http://localhost');

      const handled = await handleMCPRoutes(req as IncomingMessage & { bodyText?: string }, res, parts, url, mockClient);
      expect(handled).toBeTrue();
      expect(res.statusCode).toBe(400);
      const data = JSON.parse(res.body);
      expect(data.error).toBe('invalid_guild_id');
    });

    test('OAuth authorize page overrides global CSP so inline CSS can render', async () => {
      const registeredId = await registerOAuthClient('https://claude.ai/api/mcp/auth_callback');
      const req = createMockRequest({
        method: 'GET',
        url: `/api/mcp/112233445566778899/oauth/authorize?client_id=${registeredId}&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&code_challenge=abc`,
      });
      const res = createMockResponse();
      const parts = splitPath(new URL(req.url!, 'http://localhost').pathname);
      const url = new URL(req.url!, 'http://localhost');

      const handled = await handleMCPRoutes(req as IncomingMessage & { bodyText?: string }, res, parts, url, mockClient);
      expect(handled).toBeTrue();
      expect(res.statusCode).toBe(200);
      expect(res.getHeader('content-security-policy')).toContain("style-src 'unsafe-inline'");
      expect(res.getHeader('content-type')).toContain('text/html');
      expect(res.body).toContain('<style>');
    });

    test('OAuth authorize page keeps inline CSS CSP when served through Hono + dashboardCors', async () => {
      const registeredId = await registerOAuthClient('https://claude.ai/api/mcp/auth_callback');
      const app = new Hono();
      app.use('*', dashboardCors());
      app.route('/', createMcpServerRouter(mockClient));

      const response = await app.request(
        `/api/mcp/112233445566778899/oauth/authorize?client_id=${registeredId}&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&code_challenge=abc`,
      );
      expect(response.status).toBe(200);
      const csp = response.headers.get('content-security-policy') ?? '';
      expect(csp).toContain("style-src 'unsafe-inline'");
      expect(csp).not.toContain("default-src 'self'");
    });

    test('OAuth client_id is self-contained: refuses forged or tampered ids', async () => {
      const registeredId = await registerOAuthClient('https://claude.ai/api/mcp/auth_callback');
      const authorize = async (clientId: string) => {
        const req = createMockRequest({
          method: 'GET',
          url: `/api/mcp/112233445566778899/oauth/authorize?client_id=${clientId}&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&code_challenge=abc`,
        });
        const res = createMockResponse();
        const url = new URL(req.url!, 'http://localhost');
        await handleMCPRoutes(req as IncomingMessage & { bodyText?: string }, res, splitPath(url.pathname), url, mockClient);
        return res.statusCode;
      };
      expect(registeredId.startsWith('kotbo_cl_')).toBeTrue();
      expect(await authorize(registeredId)).toBe(200);
      const flipped = registeredId.slice(0, 20) + (registeredId[20] === 'A' ? 'B' : 'A') + registeredId.slice(21);
      expect(await authorize(flipped)).toBe(400);
      expect(await authorize('4f6c1c52-0000-4000-8000-000000000000')).toBe(400);
    });

    test('OAuth authorize refuses a redirect_uri the client never registered', async () => {
      const registeredId = await registerOAuthClient('https://claude.ai/api/mcp/auth_callback');
      const req = createMockRequest({
        method: 'GET',
        url: `/api/mcp/112233445566778899/oauth/authorize?client_id=${registeredId}&redirect_uri=https%3A%2F%2Fevil.example%2Fcb&code_challenge=abc`,
      });
      const res = createMockResponse();
      const url = new URL(req.url!, 'http://localhost');
      await handleMCPRoutes(req as IncomingMessage & { bodyText?: string }, res, splitPath(url.pathname), url, mockClient);
      expect(res.statusCode).toBe(400);

      const unknownReq = createMockRequest({
        method: 'GET',
        url: '/api/mcp/112233445566778899/oauth/authorize?client_id=never-registered&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&code_challenge=abc',
      });
      const unknownRes = createMockResponse();
      const unknownUrl = new URL(unknownReq.url!, 'http://localhost');
      await handleMCPRoutes(unknownReq as IncomingMessage & { bodyText?: string }, unknownRes, splitPath(unknownUrl.pathname), unknownUrl, mockClient);
      expect(unknownRes.statusCode).toBe(400);
    });

    test('OAuth authorize accepts a key id as client_id only toward a known callback, with that very key', async () => {
      const keyId = 'cmrmhfy9800sb7oqn6r98qzg7';
      const callback = 'https://claude.ai/api/mcp/auth_callback';
      mockMcpKeyService.findActiveMcpKeyById.mockImplementation(() => Promise.resolve({ id: keyId } as unknown));
      const authorize = async (method: 'GET' | 'POST', redirectUri: string, pastedKeyId = keyId) => {
        mockMcpKeyService.verifyMcpKey.mockImplementation(() => Promise.resolve({ id: pastedKeyId, permissions: [] } as unknown));
        const params = new URLSearchParams({ client_id: keyId, redirect_uri: redirectUri, code_challenge: 'abc' });
        const base = '/api/mcp/112233445566778899/oauth/authorize';
        const req = createMockRequest(method === 'GET'
          ? { method, url: `${base}?${params}` }
          : { method, url: base, body: `${params}&api_key=mcp_test` });
        const res = createMockResponse();
        const url = new URL(req.url!, 'http://localhost');
        await handleMCPRoutes(req as IncomingMessage & { bodyText?: string }, res, splitPath(url.pathname), url, mockClient);
        return res;
      };

      expect((await authorize('GET', callback)).statusCode).toBe(200);
      expect((await authorize('GET', 'https://evil.example/cb')).statusCode).toBe(400);
      expect((await authorize('POST', 'https://evil.example/cb')).statusCode).toBe(400);
      expect((await authorize('POST', callback)).statusCode).toBe(302);
      expect((await authorize('POST', callback, 'another-key')).statusCode).toBe(200);
      mockMcpKeyService.findActiveMcpKeyById.mockImplementation(() => Promise.resolve(null));
      mockMcpKeyService.verifyMcpKey.mockImplementation(() => Promise.resolve(null));
    });

    test('OAuth authorize page lets the form redirect back to the client callback', async () => {
      const registeredId = await registerOAuthClient('http://localhost:33418/callback');
      const req = createMockRequest({
        method: 'GET',
        url: `/api/mcp/112233445566778899/oauth/authorize?client_id=${registeredId}&redirect_uri=http%3A%2F%2Flocalhost%3A33418%2Fcallback&code_challenge=abc`,
      });
      const res = createMockResponse();
      const parts = splitPath(new URL(req.url!, 'http://localhost').pathname);
      const url = new URL(req.url!, 'http://localhost');

      const handled = await handleMCPRoutes(req as IncomingMessage & { bodyText?: string }, res, parts, url, mockClient);
      expect(handled).toBeTrue();
      expect(res.statusCode).toBe(200);
      expect(res.getHeader('content-security-policy')).toContain("form-action 'self' http://localhost:33418;");
    });

    test('OAuth authorize rejects a redirect_uri that would run script', async () => {
      const req = createMockRequest({
        method: 'GET',
        url: '/api/mcp/112233445566778899/oauth/authorize?client_id=test&redirect_uri=javascript%3Aalert(1)&code_challenge=abc',
      });
      const res = createMockResponse();
      const parts = splitPath(new URL(req.url!, 'http://localhost').pathname);
      const url = new URL(req.url!, 'http://localhost');

      const handled = await handleMCPRoutes(req as IncomingMessage & { bodyText?: string }, res, parts, url, mockClient);
      expect(handled).toBeTrue();
      expect(res.statusCode).toBe(400);
    });

    test('GET MCP endpoint without token starts OAuth discovery instead of returning 405', async () => {
      const req = createMockRequest({
        method: 'GET',
        url: '/api/mcp/112233445566778899',
        headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'api-kotbo.example' },
      });
      const res = createMockResponse();
      const parts = splitPath(new URL(req.url!, 'http://localhost').pathname);
      const url = new URL(req.url!, 'http://localhost');

      const handled = await handleMCPRoutes(req as IncomingMessage & { bodyText?: string }, res, parts, url, mockClient);
      expect(handled).toBeTrue();
      expect(res.statusCode).toBe(401);
      expect(res.getHeader('www-authenticate')).toContain('Bearer realm="kotbo"');
      expect(res.getHeader('www-authenticate')).toContain('resource_metadata="https://api-kotbo.example/.well-known/oauth-protected-resource/api/mcp/112233445566778899"');
    });

    test('POST initialize without token is allowed for MCP client discovery', async () => {
      const response = await requestMcpOverHttp({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'ChatGPT', version: 'test' },
        },
      });

      expect(response.status).toBe(200);
      const data = JSON.parse(response.body);
      expect(data.result.serverInfo.name).toBe('kotbo');
      expect(mockMcpKeyService.verifyMcpKey).not.toHaveBeenCalled();
      expect(mockMcpTools.registerMcpTools).toHaveBeenCalledWith(
        expect.anything(),
        '112233445566778899',
        [],
        mockClient,
        expect.objectContaining({ listAllTools: true })
      );
    });

    test('POST initialize tolerates Claude httpx loose transport headers', async () => {
      const response = await requestMcpOverHttp(
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'Claude', version: 'httpx' },
          },
        },
        { accept: '*/*', 'content-type': 'text/plain', 'user-agent': 'python-httpx/0.28.1' }
      );

      expect(response.status).toBe(200);
      const data = JSON.parse(response.body);
      expect(data.result.serverInfo.name).toBe('kotbo');
    });

    test('POST initialize normalizes raw content-type even when parsed header looks valid', async () => {
      const response = await requestMcpWithMismatchedRawContentType({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'Claude', version: 'raw-header-mismatch' },
        },
      });

      expect(response.status).toBe(200);
      const data = JSON.parse(response.body);
      expect(data.result.serverInfo.name).toBe('kotbo');
    });

    test('POST tools/list without token lists public tool descriptors instead of HTTP 401', async () => {
      const response = await requestMcpOverHttp({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: {},
      });

      expect(response.status).toBe(200);
      const data = JSON.parse(response.body);
      expect(data.result.tools).toEqual([
        expect.objectContaining({
          name: 'test_tool',
          securitySchemes: [{ type: 'oauth2', scopes: ['mcp'] }],
          _meta: { securitySchemes: [{ type: 'oauth2', scopes: ['mcp'] }] },
        }),
      ]);
      expect(response.headers.get('www-authenticate')).toBeNull();
      expect(mockMcpTools.registerMcpTools).toHaveBeenCalledWith(
        expect.anything(),
        '112233445566778899',
        [],
        mockClient,
        expect.objectContaining({ listAllTools: true })
      );
    });

    test('POST tools/call without token returns HTTP OAuth challenge for Claude lazy auth', async () => {
      const response = await requestMcpOverHttp(
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'test_tool',
            arguments: {},
          },
        },
        { 'user-agent': 'Claude MCP Connector' }
      );

      expect(response.status).toBe(401);
      expect(response.headers.get('www-authenticate')).toContain('Bearer realm="kotbo"');
      expect(response.headers.get('www-authenticate')).toContain('error="insufficient_scope"');
      expect(response.headers.get('www-authenticate')).toContain('resource_metadata="https://api-kotbo.example/.well-known/oauth-protected-resource/api/mcp/112233445566778899"');
      const data = JSON.parse(response.body);
      expect(data.error).toBe('authorization_required');
    });

    test('OAuth token endpoint supports client_credentials with MCP key client ID and secret', async () => {
      const clientId = 'mcp-key-id';
      const clientSecret = 'mcp_test_secret';
      mockMcpKeyService.verifyMcpKeyByClientCredentials.mockImplementation(() => Promise.resolve({
        id: clientId,
        guildId: '112233445566778899',
        isActive: true,
      } as unknown));

      const req = createMockRequest({
        method: 'POST',
        url: '/api/mcp/112233445566778899/oauth/token',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: clientId,
          client_secret: clientSecret,
        }).toString(),
      });
      const res = createMockResponse();
      const parts = splitPath(new URL(req.url!, 'http://localhost').pathname);
      const url = new URL(req.url!, 'http://localhost');

      const handled = await handleMCPRoutes(req as IncomingMessage & { bodyText?: string }, res, parts, url, mockClient);
      expect(handled).toBeTrue();
      expect(res.statusCode).toBe(200);
      const data = JSON.parse(res.body);
      expect(data.access_token).toBe(clientSecret);
      expect(data.token_type).toBe('Bearer');
    });

    test('OAuth authorization_code returns JWT access token and refresh token accepted by MCP endpoint', async () => {
      const keyId = 'mcp-key-id';
      const rawKey = 'mcp_test_secret';
      const redirectUri = 'https://claude.ai/api/mcp/auth_callback';
      const clientId = await registerOAuthClient(redirectUri);
      const codeVerifier = 'test-verifier';
      const codeChallenge = nodeCrypto.createHash('sha256').update(codeVerifier).digest('base64url');
      const resource = 'https://api-kotbo.example/api/mcp/112233445566778899';

      mockMcpKeyService.verifyMcpKey.mockImplementation(() => Promise.resolve({
        id: keyId,
        guildId: '112233445566778899',
        permissions: ['READ_STATS'],
        isActive: true,
      } as unknown));
      mockMcpKeyService.getActiveMcpKeyById.mockImplementation(() => Promise.resolve({
        id: keyId,
        guildId: '112233445566778899',
        permissions: ['READ_STATS'],
        isActive: true,
      } as unknown));

      const authorizeReq = createMockRequest({
        method: 'POST',
        url: `/api/mcp/112233445566778899/oauth/authorize?resource=${encodeURIComponent(resource)}`,
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'api-kotbo.example',
        },
        body: new URLSearchParams({
          client_id: clientId,
          redirect_uri: redirectUri,
          state: 'state',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          api_key: rawKey,
          resource,
        }).toString(),
      });
      const authorizeRes = createMockResponse();
      await handleMCPRoutes(
        authorizeReq as IncomingMessage & { bodyText?: string },
        authorizeRes,
        splitPath(new URL(authorizeReq.url!, 'http://localhost').pathname),
        new URL(authorizeReq.url!, 'http://localhost'),
        mockClient
      );
      const callbackUrl = new URL(String(authorizeRes.getHeader('location')));
      const code = callbackUrl.searchParams.get('code')!;

      const tokenReq = createMockRequest({
        method: 'POST',
        url: '/api/mcp/112233445566778899/oauth/token',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'api-kotbo.example',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          code,
          code_verifier: codeVerifier,
          redirect_uri: redirectUri,
          resource,
        }).toString(),
      });
      const tokenRes = createMockResponse();
      await handleMCPRoutes(
        tokenReq as IncomingMessage & { bodyText?: string },
        tokenRes,
        splitPath(new URL(tokenReq.url!, 'http://localhost').pathname),
        new URL(tokenReq.url!, 'http://localhost'),
        mockClient
      );
      expect(tokenRes.statusCode).toBe(200);
      const tokenData = JSON.parse(tokenRes.body);
      expect(tokenData.access_token).not.toBe(rawKey);
      expect(tokenData.refresh_token).toStartWith('kotbo_rt_');
      expect(tokenData.token_type).toBe('Bearer');

      const response = await requestMcpOverHttp(
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/list',
          params: {},
        },
        { authorization: `Bearer ${tokenData.access_token}` }
      );

      expect(response.status).toBe(200);
      expect(mockMcpKeyService.getActiveMcpKeyById).toHaveBeenCalledWith(keyId, '112233445566778899', expect.anything());
    });

    test('signed direct MCP URL authenticates without OAuth and hides token in logs', async () => {
      const keyId = 'direct-key-id';
      const directToken = makeMcpDirectToken('112233445566778899', keyId);
      mockMcpKeyService.getActiveMcpKeyById.mockImplementation(() => Promise.resolve({
        id: keyId,
        guildId: '112233445566778899',
        permissions: ['READ_STATS'],
        isActive: true,
      } as unknown));

      const initializeResponse = await requestMcpOverHttp(
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'initialize',
          params: {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'Claude', version: 'httpx' },
          },
        },
        { 'user-agent': 'Claude MCP Connector', accept: '*/*' },
        `/api/mcp-direct/112233445566778899/${directToken}`
      );
      expect(initializeResponse.status).toBe(200);
      const initializeData = JSON.parse(initializeResponse.body);
      expect(initializeData.result.protocolVersion).toBe('2025-06-18');
      expect(initializeData.result.capabilities.tools).toEqual({});
      expect(initializeData.result.serverInfo.name).toBe('kotbo');

      const response = await requestMcpOverHttp(
        {
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/list',
          params: {},
        },
        { 'user-agent': 'Claude MCP Connector' },
        `/api/mcp-direct/112233445566778899/${directToken}`
      );

      expect(response.status).toBe(200);
      expect(mockMcpKeyService.getActiveMcpKeyById).toHaveBeenCalledWith(keyId, '112233445566778899', expect.anything());
      expect(mockMcpTools.registerMcpTools).toHaveBeenCalledWith(
        expect.anything(),
        '112233445566778899',
        ['READ_STATS'],
        mockClient,
        expect.objectContaining({ listAllTools: false, securitySchemes: [{ type: 'noauth' }] })
      );
      const data = JSON.parse(response.body);
      expect(data.result.tools[0].securitySchemes).toEqual([{ type: 'noauth' }]);
      expect(JSON.stringify(data.result.tools[0])).not.toContain('oauth2');

      const logs = getMcpConnectionLogs('112233445566778899', 20);
      expect(JSON.stringify(logs)).not.toContain(directToken);
      expect(logs.some((entry) => entry.url.includes('/api/mcp-direct/112233445566778899/[token]'))).toBeTrue();
    });

    test('signed direct MCP URL supports automatic OAuth registration flow for Claude fallback', async () => {
      const keyId = 'direct-key-id';
      const directToken = makeMcpDirectToken('112233445566778899', keyId);
      const redirectUri = 'https://claude.ai/api/mcp/auth_callback';
      const codeVerifier = 'direct-verifier';
      const codeChallenge = nodeCrypto.createHash('sha256').update(codeVerifier).digest('base64url');
      const directResource = `https://api-kotbo.example/api/mcp-direct/112233445566778899/${directToken}`;

      mockMcpKeyService.getActiveMcpKeyById.mockImplementation(() => Promise.resolve({
        id: keyId,
        guildId: '112233445566778899',
        permissions: ['READ_STATS'],
        isActive: true,
      } as unknown));

      const registerReq = createMockRequest({
        method: 'POST',
        url: `/api/mcp-direct/112233445566778899/${directToken}/oauth/register`,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          client_name: 'Claude',
          redirect_uris: [redirectUri],
        }),
      });
      const registerRes = createMockResponse();
      await handleMCPRoutes(
        registerReq as IncomingMessage & { bodyText?: string },
        registerRes,
        splitPath(new URL(registerReq.url!, 'http://localhost').pathname),
        new URL(registerReq.url!, 'http://localhost'),
        mockClient
      );
      expect(registerRes.statusCode).toBe(201);
      const registered = JSON.parse(registerRes.body);

      const authorizeReq = createMockRequest({
        method: 'GET',
        url: `/api/mcp-direct/112233445566778899/${directToken}/oauth/authorize?${new URLSearchParams({
          response_type: 'code',
          client_id: registered.client_id,
          redirect_uri: redirectUri,
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          state: 'state',
          resource: directResource,
        }).toString()}`,
        headers: {
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'api-kotbo.example',
        },
      });
      const authorizeRes = createMockResponse();
      await handleMCPRoutes(
        authorizeReq as IncomingMessage & { bodyText?: string },
        authorizeRes,
        splitPath(new URL(authorizeReq.url!, 'http://localhost').pathname),
        new URL(authorizeReq.url!, 'http://localhost'),
        mockClient
      );
      expect(authorizeRes.statusCode).toBe(302);
      const callbackUrl = new URL(String(authorizeRes.getHeader('location')));
      const code = callbackUrl.searchParams.get('code')!;
      expect(code).toStartWith('kotbo_ac_');

      const tokenReq = createMockRequest({
        method: 'POST',
        url: `/api/mcp-direct/112233445566778899/${directToken}/oauth/token`,
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'api-kotbo.example',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: registered.client_id,
          code,
          code_verifier: codeVerifier,
          redirect_uri: redirectUri,
          resource: directResource,
        }).toString(),
      });
      const tokenRes = createMockResponse();
      await handleMCPRoutes(
        tokenReq as IncomingMessage & { bodyText?: string },
        tokenRes,
        splitPath(new URL(tokenReq.url!, 'http://localhost').pathname),
        new URL(tokenReq.url!, 'http://localhost'),
        mockClient
      );
      expect(tokenRes.statusCode).toBe(200);
      const tokenData = JSON.parse(tokenRes.body);
      expect(typeof tokenData.access_token).toBe('string');
      expect(tokenData.token_type).toBe('Bearer');

      const logs = getMcpConnectionLogs('112233445566778899', 30);
      expect(JSON.stringify(logs)).not.toContain(directToken);
    });

    test('createMcpServerRouter routes requests correctly through Hono', async () => {
      const router = createMcpServerRouter(mockClient);
      const res = await router.request('/api/mcp/112233445566778899/.well-known/oauth-protected-resource', {
        headers: {
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'api-kotbo.example',
        },
      });
      expect(res.status).toBe(200);
      const data = await res.json() as { resource: string; authorization_servers: string[] };
      expect(data.resource).toBe('https://api-kotbo.example/api/mcp/112233445566778899');
      expect(data.authorization_servers).toEqual(['https://api-kotbo.example/api/mcp/112233445566778899']);
    });

    test('le transport web répond à une méthode JSON-RPC hors du mode compat', async () => {
      const token = makeMcpDirectToken('112233445566778899', 'direct-key-id');
      mockMcpKeyService.getActiveMcpKeyById.mockImplementation(() => Promise.resolve({
        id: 'direct-key-id',
        guildId: '112233445566778899',
        permissions: ['READ_STATS'],
        isActive: true,
      } as unknown));
      const res = await createMcpServerRouter(mockClient).request(`/api/mcp-direct/112233445566778899/${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'resources/list' }),
      });
      expect(res.status).toBe(200);
      const data = await res.json() as { jsonrpc: string; id: number };
      expect(data.jsonrpc).toBe('2.0');
      expect(data.id).toBe(7);
    });

    test("un GET authentifié reçoit 405 au lieu d'un flux SSE jamais refermé", async () => {
      const token = makeMcpDirectToken('112233445566778899', 'direct-key-id');
      mockMcpKeyService.getActiveMcpKeyById.mockImplementation(() => Promise.resolve({
        id: 'direct-key-id',
        guildId: '112233445566778899',
        permissions: ['READ_STATS'],
        isActive: true,
      } as unknown));
      const res = await Promise.race([
        createMcpServerRouter(mockClient).request(`/api/mcp-direct/112233445566778899/${token}`),
        Bun.sleep(2000).then(() => null),
      ]);
      expect(res?.status).toBe(405);
      expect(res?.headers.get('allow')).toBe('POST, DELETE');
    });
  });

  describe('2. Auth Routes', () => {
    test('legacy implicit token exchange is retired', async () => {
      const res = await authRouter.request('/api/auth/discord/token-exchange', { method: 'POST' });
      expect(res.status).toBe(410);
    });
  });

  describe('3. Error Routes', () => {
    test('POST /api/report-error returns 400 for invalid payload', async () => {
      const router = createReportErrorRouter(mockClient);
      const res = await router.request('/api/report-error', {
        method: 'POST',
        headers: authenticatedHeaders({ 'content-type': 'application/json' }),
        body: '{}',
      });
      expect(res.status).toBe(400);
    });
  });

  describe('4. User Routes', () => {
    test('GET /api/user/me returns user info when authenticated', async () => {
      const router = createUserRouter(mockClient);
      const res = await router.request('/api/user/me', {
        method: 'GET',
        headers: authenticatedHeaders(),
      });
      expect(res.status).toBe(200);
      const data = await res.json() as { id?: string; username?: string };
      expect(data.id).toBe('123456789012345678');
      expect(data.username).toBe('TestUser');
    });
  });

  describe('5. Admin Routes', () => {
    test('GET /api/admin/stats is blocked without admin access', async () => {
      mockDb.globalAdmin.findUnique.mockResolvedValue(null);
      const router = createAdminRouter(mockClient);
      const res = await router.request('/api/admin/stats', {
        headers: authenticatedHeaders(),
      });
      expect(res.status).toBe(403);
    });
  });

  describe('6. Dashboard Router dispatcher', () => {
    test('Bypasses auth for recruitment webhook', async () => {
      // Route servie par Hono : sans session ni clé, c'est le webhook qui refuse.
      const res = await createDashboardRouter(mockClient).request('/api/dashboard/guilds/1122334455667788/recruitment/candidatures', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ data: { name: 'Applicant' } }),
      });
      expect(res.status).toBe(401);
      const data = await res.json() as { error?: string; reason?: string };
      expect(data.error).toBe('Non authentifié');
      expect(data.reason).toBe('missing_credentials');
    });

    test('Le script Google Forms n\'embarque jamais la clé masquée et vise l\'URL publique', async () => {
      mockDb.guild.findUnique.mockResolvedValue({ id: '1122334455667788' });
      mockDb.dashboardFeatureConfig.findMany.mockResolvedValue([]);
      Object.assign(mockDb, {
        recruitmentForm: { findFirst: mock(async () => ({ id: 'f1', name: 'Staff', apiKeyId: 'k1' })) },
        aPIKey: { findUnique: mock(async () => ({ id: 'k1', displayKey: 'abcd...wxyz' })) },
      });

      const res = await createDashboardRouter(mockClient).request(
        '/api/dashboard/guilds/1122334455667788/recruitment/forms/f1/script',
        { headers: authenticatedHeaders({ 'x-forwarded-proto': 'https' }) },
      );
      expect(res.status).toBe(200);
      const { script } = await res.json() as { script: string };
      expect(script).toContain("'Authorization': 'Bearer YOUR_API_KEY'");
      expect(script).not.toContain('abcd...wxyz');
      expect(script).toContain("UrlFetchApp.fetch('https://");
    });

    test('Requires user authentication for general guild settings', async () => {
      const res = await createDashboardRouter(mockClient).request('/api/dashboard/guilds/1122334455667788/state');
      expect(res.status).toBe(401);
    });

    test('GET /api/dashboard/guilds/:guildId/notifications/features returns 200', async () => {
      // Mock db feature configs and guild info
      mockDb.guild.findUnique.mockResolvedValue({ id: '1122334455667788' });
      mockDb.dashboardFeatureConfig.findMany.mockResolvedValue([]);
      
      // Route servie par Hono depuis la migration.
      const res = await createDashboardRouter(mockClient).request(
        '/api/dashboard/guilds/1122334455667788/notifications/features',
        { headers: authenticatedHeaders() },
      );
      expect(res.status).toBe(200);
      const data = await res.json() as { features?: unknown };
      expect(data.features).toBeDefined();
    });

    test('POST /api/dashboard/guilds/:guildId/embed-builder parses content and V2 embed fields', async () => {
      mockDb.guild.findUnique.mockResolvedValue({ id: '1122334455667788' });
      mockDb.dashboardFeatureConfig.findMany.mockResolvedValue([]);

      const payload = {
        channelId: '12345678',
        content: 'This is test content outside the embed',
        embed: {
          title: 'V2 Title',
          description: 'V2 Description',
          color: '#ff0000',
          url: 'https://title-url.com',
          authorName: 'V2 Author',
          authorUrl: 'https://author-url.com',
          timestamp: true,
        },
      };

      const res = await createDashboardRouter(mockClient).request(
        '/api/dashboard/guilds/1122334455667788/embed-builder',
        {
          method: 'POST',
          headers: authenticatedHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify(payload),
        },
      );
      expect(res.status).toBe(200);

      const data = await res.json() as { ok?: boolean; messageId?: string };
      expect(data.ok).toBeTrue();
      expect(data.messageId).toBe('sent-msg-id');
    });

    test('POST embed-builder ne notifie @everyone et les rôles que si l\'auteur peut les mentionner dans le salon', async () => {
      mockDb.guild.findUnique.mockResolvedValue({ id: '1122334455667788' });
      mockDb.dashboardFeatureConfig.findMany.mockResolvedValue([]);
      const post = () => createDashboardRouter(mockClient).request(
        '/api/dashboard/guilds/1122334455667788/embed-builder',
        {
          method: 'POST',
          headers: authenticatedHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ channelId: '12345678', content: '@everyone <@&998877665544332211> nouvelle annonce' }),
        },
      );

      try {
        // Sans « Mentionner @everyone » dans ce salon : seules les mentions d'utilisateurs notifient.
        authorChannelPermissions = { has: (flag) => flag !== PermissionFlagsBits.MentionEveryone };
        expect((await post()).status).toBe(200);
        expect(channelSend).toHaveBeenLastCalledWith(expect.objectContaining({
          content: '@everyone <@&998877665544332211> nouvelle annonce',
          allowedMentions: { parse: ['users'] },
        }));

        // Avec ce droit, le message notifie comme l'auteur l'a écrit, même absent du cache des membres.
        authorChannelPermissions = { has: (flag) => flag === PermissionFlagsBits.MentionEveryone };
        expect((await post()).status).toBe(200);
        expect(channelSend).toHaveBeenLastCalledWith(expect.objectContaining({ allowedMentions: undefined }));
      } finally {
        authorChannelPermissions = noChannelPermissions;
      }
    });
  });
});

describe('Accès dashboard des admins globaux', () => {
  const guildWithoutMember = (guildId: string) => ({
    id: guildId,
    name: 'Serveur client',
    members: { fetch: () => Promise.resolve(null) },
  });
  const getGuild = mockClient.guilds.cache.get as unknown as ReturnType<typeof mock>;

  test('un admin global non membre obtient un accès admin marqué', async () => {
    mockDb.guild.findUnique.mockResolvedValueOnce({ moderatorRoleId: null });
    mockDb.globalAdmin.findUnique.mockResolvedValueOnce({ userId: 'global-admin-1' } as never);
    getGuild.mockImplementationOnce(guildWithoutMember);

    const access = await resolveDashboardAccess(mockClient, 'guild-ga-1', 'global-admin-1');

    expect(access.level).toBe('admin');
    expect(access.canManageSettings).toBeTrue();
    expect(access.viaGlobalAdmin).toBeTrue();
  });

  test('un utilisateur ordinaire non membre reste sans accès', async () => {
    mockDb.guild.findUnique.mockResolvedValueOnce({ moderatorRoleId: null });
    mockDb.globalAdmin.findUnique.mockResolvedValueOnce(null);
    getGuild.mockImplementationOnce(guildWithoutMember);

    const access = await resolveDashboardAccess(mockClient, 'guild-ga-2', 'plain-user-1');

    expect(access.canViewDashboard).toBeFalse();
    expect(access.viaGlobalAdmin).toBeUndefined();
  });

  test('un serveur pas encore reçu de Discord répond 503 au lieu de planter', async () => {
    mockDb.guild.findUnique.mockResolvedValueOnce({ moderatorRoleId: null });
    getGuild.mockImplementationOnce((() => ({ available: false })) as never);

    await expect(resolveDashboardAccess(mockClient, 'guild-down-1', 'plain-user-2'))
      .rejects.toMatchObject({ statusCode: 503 });
  });

  test('un admin Discord du serveur garde son accès, sans marque admin global', async () => {
    mockDb.guild.findUnique.mockResolvedValueOnce({ moderatorRoleId: null });

    const access = await resolveDashboardAccess(mockClient, 'guild-ga-3', 'server-admin-1');

    expect(access.level).toBe('admin');
    expect(access.viaGlobalAdmin).toBeUndefined();
  });
});

const ADMIN_ID = ADMIN_SESSION.userId;

/** Requête sur une route `/api/admin`, au nom de l'admin global de test. */
async function adminRequest(method: string, url: string, body?: unknown) {
  const res = await createAdminRouter(mockClient).request(url, {
    method,
    headers: {
      cookie: `kotbo_session=${ADMIN_SESSION_ID}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { statusCode: res.status, body: await res.text() };
}

/** Entrées d'audit écrites pendant le cas, dans l'ordre. */
function audits(): Array<Record<string, unknown>> {
  return mockDb.adminAuditLog.create.mock.calls.map((call) => (call as unknown as [{ data: Record<string, unknown> }])[0].data);
}

/** Le bloc qui l'appelle s'exécute en admin global, journal d'audit vidé. */
function asGlobalAdmin() {
  beforeEach(() => {
    mockDb.globalAdmin.findUnique.mockResolvedValue({ userId: ADMIN_ID } as never);
    mockDb.adminAuditLog.create.mockClear();
  });

  afterEach(() => {
    mockDb.globalAdmin.findUnique.mockResolvedValue(null);
  });
}

describe('Journal d\'audit des actions admin sensibles', () => {
  asGlobalAdmin();

  test('la création d\'un code d\'activation est tracée, sans le code lui-même', async () => {
    mockDb.activationCode.create.mockResolvedValueOnce({ id: 'code-1', code: 'CODE-SECRET-1234', accessType: 'PERMANENT' } as never);
    const res = await adminRequest('POST', '/api/admin/activation-codes', {});
    expect(res.statusCode).toBe(201);
    expect(audits()).toHaveLength(1);
    expect(audits()[0]).toMatchObject({ action: 'activation_code.create', actorId: ADMIN_ID, targetId: 'code-1' });
    expect(JSON.stringify(audits()[0])).not.toContain('CODE-SECRET-1234');
  });

  test('la révocation d\'un code d\'activation est tracée', async () => {
    mockDb.activationCode.findUnique.mockResolvedValueOnce({ id: 'code-2', code: 'CODE-SECRET-1234', usedByGuildId: null } as never);
    const res = await adminRequest('DELETE', '/api/admin/activation-codes/code-2');
    expect(res.statusCode).toBe(200);
    expect(audits()[0]).toMatchObject({ action: 'activation_code.revoke', actorId: ADMIN_ID, targetId: 'code-2' });
  });

  test('la bascule de la maintenance globale est tracée', async () => {
    const res = await adminRequest('POST', '/api/admin/config', { maintenance: true });
    // La route pose l'état sur le process : on le rend, d'autres suites le lisent.
    globalThis.KOTBO_MAINTENANCE_MODE = false;
    expect(res.statusCode).toBe(200);
    expect(audits()[0]).toMatchObject({ action: 'maintenance.enable', actorId: ADMIN_ID });
  });

  test('la purge du journal d\'erreurs est tracée', async () => {
    const res = await adminRequest('DELETE', '/api/admin/errors');
    expect(res.statusCode).toBe(200);
    expect(audits()[0]).toMatchObject({ action: 'errors.purge', actorId: ADMIN_ID });
  });

  test('la modification d\'une marque blanche nomme les champs, jamais les secrets', async () => {
    mockDb.whiteLabelInstance.findUnique.mockResolvedValueOnce({ id: 'wl-1', slug: 'acme' });
    mockDb.whiteLabelInstance.update.mockResolvedValueOnce({ id: 'wl-1', slug: 'acme', name: 'Acme' });
    const res = await adminRequest('PATCH', '/api/admin/whitelabel/wl-1', { name: 'Acme', discordToken: 'JETON-TRES-SECRET' });
    expect(res.statusCode).toBe(200);
    expect(audits()[0]).toMatchObject({
      action: 'whitelabel.update',
      targetId: 'wl-1',
      metadata: { fields: ['name', 'discordToken'] },
    });
    expect(JSON.stringify(audits()[0])).not.toContain('JETON-TRES-SECRET');
  });
});

describe('Journal des erreurs du bot', () => {
  asGlobalAdmin();

  const GROUPE = { message: 'boom', source: 'uncaughtException' };

  beforeEach(() => {
    mockDb.botErrorLog.findMany.mockClear();
    mockDb.botErrorLog.deleteMany.mockClear();
  });

  test('un groupe marqué corrigé est enregistré avec la version', async () => {
    mockDb.botErrorLog.findUnique.mockResolvedValueOnce(GROUPE);
    const res = await adminRequest('POST', '/api/admin/errors/resolve?group=erreur-3');
    expect(res.statusCode).toBe(200);
    const [call] = mockDb.botErrorResolution.upsert.mock.calls.at(-1) as unknown as [{ create: Record<string, unknown> }];
    expect(call.create).toMatchObject({ ...GROUPE, resolvedBy: ADMIN_ID });
    expect(String(call.create.version)).toMatch(/^\d+\.\d+/);
  });

  test('les erreurs identiques sont regroupées, la plus récente en tête', async () => {
    mockDb.botErrorLog.groupBy.mockResolvedValueOnce([{
      ...GROUPE,
      _count: { _all: 3 },
      _min: { createdAt: new Date('2026-11-01T10:00:00Z') },
      _max: { createdAt: new Date('2026-11-02T10:00:00Z'), id: 'erreur-3' },
    }]);
    const res = await adminRequest('GET', '/api/admin/errors?view=groups');
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).groups).toEqual([{
      id: 'erreur-3',
      ...GROUPE,
      count: 3,
      firstAt: '2026-11-01T10:00:00.000Z',
      lastAt: '2026-11-02T10:00:00.000Z',
      status: 'open',
      fixedIn: null,
    }]);
  });

  test('les occurrences d\'un groupe se lisent page par page', async () => {
    mockDb.botErrorLog.findUnique.mockResolvedValueOnce(GROUPE);
    mockDb.botErrorLog.findMany.mockResolvedValueOnce([
      { id: 'erreur-3', ...GROUPE, stack: 'pile 3', createdAt: new Date('2026-11-02T10:00:00Z') },
      { id: 'erreur-2', ...GROUPE, stack: 'pile 2', createdAt: new Date('2026-11-01T10:00:00Z') },
    ]);
    const res = await adminRequest('GET', '/api/admin/errors?group=erreur-3&limit=1');
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.errors.map((e: { id: string }) => e.id)).toEqual(['erreur-3']);
    expect(body.errors[0].stack).toBe('pile 3');
    expect(body.nextCursor).toBe('erreur-3');
    const query = (mockDb.botErrorLog.findMany.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(query).toMatchObject({ where: GROUPE, take: 2 });
  });

  test('la page suivante repart du curseur', async () => {
    mockDb.botErrorLog.findUnique.mockResolvedValueOnce(GROUPE);
    await adminRequest('GET', '/api/admin/errors?group=erreur-3&cursor=erreur-3&limit=1');
    const query = (mockDb.botErrorLog.findMany.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(query).toMatchObject({ cursor: { id: 'erreur-3' }, skip: 1 });
  });

  test('un groupe disparu entre-temps répond 404', async () => {
    const res = await adminRequest('GET', '/api/admin/errors?group=purgee');
    expect(res.statusCode).toBe(404);
  });

  test('purger un groupe ne retire que ses erreurs, et c\'est tracé', async () => {
    mockDb.botErrorLog.findUnique.mockResolvedValueOnce(GROUPE);
    mockDb.botErrorLog.deleteMany.mockResolvedValueOnce({ count: 3 });
    const res = await adminRequest('DELETE', '/api/admin/errors?group=erreur-3');
    expect(res.statusCode).toBe(200);
    expect(mockDb.botErrorLog.deleteMany).toHaveBeenCalledWith({ where: GROUPE });
    expect(audits()[0]).toMatchObject({ action: 'errors.purge', metadata: { count: 3, group: GROUPE } });
  });

  test('un groupe vide est refusé : il ne vaut jamais « tout le journal »', async () => {
    const res = await adminRequest('DELETE', '/api/admin/errors?group=');
    expect(res.statusCode).toBe(404);
    expect(mockDb.botErrorLog.deleteMany).not.toHaveBeenCalled();
  });

  test('sans groupe, la purge vide tout le journal', async () => {
    await adminRequest('DELETE', '/api/admin/errors');
    expect(mockDb.botErrorLog.deleteMany).toHaveBeenCalledWith({ where: {} });
  });
});
