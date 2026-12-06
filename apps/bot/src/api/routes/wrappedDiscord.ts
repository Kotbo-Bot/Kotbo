/**
 * « Envoyer sur Discord » du Wrapped (voir docs/wrapped-partage.md) :
 *
 *   GET  /api/user/wrapped/share/discord/targets
 *   POST /api/user/wrapped/share/discord/send
 *   POST /api/user/wrapped/share/discord/dm
 *   GET  /api/user/wrapped/share/discord/webhook/start   (renvoie l'URL d'autorisation OAuth)
 *   GET  /api/user/wrapped/share/discord/webhook/callback (retour de Discord, redirige vers le dashboard)
 */
import { Hono, type Context } from 'hono';
import type { Client } from 'discord.js';
import type {
  WrappedDiscordDmBody, WrappedDiscordDmResponse, WrappedDiscordKind, WrappedDiscordSendBody, WrappedDiscordSendResponse,
  WrappedDiscordTargetsResponse, WrappedDiscordWebhookReason, WrappedDiscordWebhookStartResponse,
} from '@kotbo/contracts';
import {
  checkRateLimit, getApiUrl, getDashboardUrl, getDiscordClientId, getDiscordClientSecret, getJwtSecret, resolveAdminAccess, verifyAuthHeaders,
} from '../shared.js';
import { dashboardAuth, fail, readBody, send } from '../hono/dashboard/kit.js';
import { WrappedError } from '../../services/wrapped/wrappedContext.js';
import { assertGuildId } from '../../services/wrapped/wrappedReads.js';
import {
  ShareError, authorizeUrl, completeWebhookShare, listTargets, resolveShareUrl, sendToChannel, sendToDm, signState, verifyState,
  webhookEnabled, webhookRedirectUri,
} from '../../services/wrapped/share/wrappedDiscordShare.js';
import { fetchOAuthGuilds } from './user.js';
import { logger } from '../../utils/logger.js';

const LOG = 'WrappedDiscordAPI';
const COOKIE = 'kotbo_wrapped_share';
const targetsLimiter = new Map<string, number[]>();
const startLimiter = new Map<string, number[]>();
const DISCORD_ID = /^\d{17,20}$/;

function failure(c: Context, err: unknown, fallback: string): Response {
  if (err instanceof ShareError) return send(c, { error: err.message, ...(err.code ? { code: err.code } : {}) }, err.status);
  if (err instanceof WrappedError) return send(c, { error: err.message }, err.status);
  return fail(c, err, fallback, LOG);
}

const isKind = (v: unknown): v is WrappedDiscordKind => v === 'member' || v === 'server';
const bad = () => new ShareError(400, 'Requête invalide.', 'invalid_request');
const secure = () => (process.env.NODE_ENV === 'production' ? '; Secure' : '');

export function createWrappedDiscordRouter(client: Client) {
  const router = new Hono();
  const base = '/api/user/wrapped/share/discord';

  router.get(`${base}/targets`, dashboardAuth, async (c) => {
    const user = c.var.dashboardUser;
    if (!checkRateLimit(targetsLimiter, user.userId, 20, 60_000)) return send(c, { error: 'Trop de requêtes.', code: 'rate_limited' }, 429);
    try {
      // Les serveurs candidats viennent de la session ; l'appartenance et les permissions sont recalculées ici.
      const oauth = user.discordToken ? await fetchOAuthGuilds(user.discordToken).catch(() => []) : [];
      const guilds = await listTargets(client, user.userId, oauth.map((g) => g.id));
      return send(c, { guilds, webhookEnabled: webhookEnabled() } satisfies WrappedDiscordTargetsResponse);
    } catch (err) {
      return failure(c, err, 'Impossible de charger tes salons.');
    }
  });

  router.post(`${base}/send`, dashboardAuth, async (c) => {
    const user = c.var.dashboardUser;
    try {
      const body = await readBody<Partial<WrappedDiscordSendBody>>(c);
      if (!body || !isKind(body.kind) || !DISCORD_ID.test(String(body.guildId)) || !DISCORD_ID.test(String(body.targetGuildId)) || !DISCORD_ID.test(String(body.channelId))) throw bad();
      assertGuildId(body.guildId!);
      const { messageUrl } = await sendToChannel(client, {
        userId: user.userId, userName: user.username ?? '', kind: body.kind, guildId: body.guildId!, targetGuildId: body.targetGuildId!,
        channelId: body.channelId!, note: typeof body.message === 'string' ? body.message : undefined, confirmPublic: body.confirmPublic === true,
        isBotAdmin: await resolveAdminAccess(client, user.userId),
      });
      return send(c, { ok: true, messageUrl } satisfies WrappedDiscordSendResponse);
    } catch (err) {
      return failure(c, err, 'Impossible d’envoyer ton Wrapped.');
    }
  });

  router.post(`${base}/dm`, dashboardAuth, async (c) => {
    const user = c.var.dashboardUser;
    try {
      const body = await readBody<Partial<WrappedDiscordDmBody>>(c);
      if (!body || !isKind(body.kind) || !DISCORD_ID.test(String(body.guildId))) throw bad();
      await sendToDm(client, {
        userId: user.userId, userName: user.username ?? '', kind: body.kind, guildId: body.guildId!, confirmPublic: body.confirmPublic === true,
        isBotAdmin: await resolveAdminAccess(client, user.userId),
      });
      return send(c, { ok: true } satisfies WrappedDiscordDmResponse);
    } catch (err) {
      return failure(c, err, 'Impossible de t’envoyer ton Wrapped en message privé.');
    }
  });

  // --- Voie OAuth (webhook.incoming), désactivée par défaut.
  router.get(`${base}/webhook/start`, dashboardAuth, async (c) => {
    const user = c.var.dashboardUser;
    if (!webhookEnabled()) return send(c, { error: 'Cette option n’est pas disponible.', code: 'webhook_disabled' }, 404);
    if (!checkRateLimit(startLimiter, user.userId, 10, 3_600_000)) return send(c, { error: 'Trop de requêtes.', code: 'rate_limited' }, 429);
    try {
      const kind = c.req.query('kind');
      const guildId = c.req.query('guildId') ?? '';
      if (!isKind(kind) || !DISCORD_ID.test(guildId)) throw bad();
      const confirmPublic = c.req.query('confirmPublic') === '1';
      // Vérifie tout ce qui peut l'être avant d'envoyer la personne chez Discord (rien n'est créé).
      await resolveShareUrl(client, { userId: user.userId, kind, guildId, isBotAdmin: await resolveAdminAccess(client, user.userId), confirmPublic, dryRun: true });
      const note = c.req.query('message');
      const { state, nonce } = signState({ u: user.userId, k: kind, g: guildId, m: note ? note.slice(0, 400) : undefined, c: confirmPublic }, getJwtSecret());
      c.header('Set-Cookie', `${COOKIE}=${encodeURIComponent(nonce)}; Path=/; HttpOnly${secure()}; SameSite=Lax; Max-Age=600`);
      return send(c, { url: authorizeUrl({ clientId: getDiscordClientId(), redirectUri: webhookRedirectUri(getApiUrl()), state }) } satisfies WrappedDiscordWebhookStartResponse);
    } catch (err) {
      return failure(c, err, 'Impossible de démarrer l’envoi.');
    }
  });

  router.get(`${base}/webhook/callback`, async (c) => {
    const dashboard = getDashboardUrl().replace(/\/$/, '');
    const done = (guildId: string | null, reason?: WrappedDiscordWebhookReason) => {
      c.header('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly${secure()}; SameSite=Lax; Max-Age=0`);
      const q = new URLSearchParams(guildId ? { guild: guildId } : {});
      q.set('sent', reason ? '0' : '1');
      if (reason) q.set('reason', reason);
      return c.redirect(`${dashboard}/wrapped?${q}`, 302);
    };
    if (!webhookEnabled()) return done(null, 'failed');

    const cookie = (c.req.header('cookie') ?? '').split(';').map((p) => p.trim()).find((p) => p.startsWith(`${COOKIE}=`));
    let nonce: string | undefined;
    try { nonce = cookie ? decodeURIComponent(cookie.slice(COOKIE.length + 1)) : undefined; } catch { nonce = undefined; }
    const state = verifyState(c.req.query('state'), nonce, getJwtSecret());
    if (!state) return done(null, 'invalid_state');

    const user = await verifyAuthHeaders(c.req.header('authorization'), c.req.header('cookie')).catch(() => null);
    if (!user || user.userId !== state.u) return done(state.g, 'invalid_state');
    const code = c.req.query('code');
    if (!code) return done(state.g, 'cancelled'); // `error=access_denied` : l'utilisateur a refusé.

    try {
      await completeWebhookShare(client, {
        code, state, userName: user.username ?? '', isBotAdmin: await resolveAdminAccess(client, user.userId),
        clientId: getDiscordClientId(), clientSecret: getDiscordClientSecret(), redirectUri: webhookRedirectUri(getApiUrl()),
      });
      return done(state.g);
    } catch (err) {
      const code2 = err instanceof ShareError ? err.code : undefined;
      logger.warn(LOG, `Envoi webhook échoué user=${state.u} guild=${state.g} (${code2 ?? 'erreur'})`);
      return done(state.g, code2 === 'wrapped_locked' ? 'locked' : code2 === 'duplicate' ? 'duplicate'
        : code2 === 'confirm_public_required' || code2 === 'server_not_public' || code2 === 'wrapped_unavailable' ? 'not_shareable' : 'failed');
    }
  });

  return router;
}
