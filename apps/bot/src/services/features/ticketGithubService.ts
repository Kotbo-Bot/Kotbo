/**
 * Création d'une issue GitHub depuis un ticket.
 *
 * Une issue peut être publique : le contenu du ticket n'y est jamais copié, ni
 * messages, ni nom ou identifiant du membre. Seuls figurent le résumé écrit par
 * le staff, le type du ticket et son numéro interne. Le jeton est chiffré en
 * base et ne ressort jamais ; l'adresse de l'API est fixe.
 */
import type { Ticket, TicketGithubIntegration } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { openSecret, sealSecret } from '../../utils/secretBox.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import type { BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { getGuildPlan } from '../system/planService.js';

const API = 'https://api.github.com';
const TIMEOUT_MS = 10_000;
export const TITLE_MAX = 256;
export const SUMMARY_MAX = 1500;
const MAX_LABELS = 10;

const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
/** Jeton classique (`ghp_`, `gho_`) ou à portée fine (`github_pat_`). */
const TOKEN = /^(ghp_|gho_|github_pat_)[A-Za-z0-9_]{20,255}$/;

export function parseGithubInput(
  body: Record<string, unknown>,
  existing: Pick<TicketGithubIntegration, 'tokenEnc'> | null,
): { data: { repo: string; labels: string[]; tokenEnc: string } } | { error: string } {
  const repo = typeof body.repo === 'string' ? body.repo.trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$|\/$/g, '') : '';
  if (!REPO.test(repo) || repo.split('/').some((part) => part === '.' || part === '..')) {
    return { error: 'Dépôt invalide : écris « propriétaire/dépôt », par exemple Kotbo-Bot/Kotbo.' };
  }
  const labels = Array.isArray(body.labels)
    ? [...new Set(body.labels.filter((l): l is string => typeof l === 'string').map((l) => l.trim().slice(0, 50)).filter(Boolean))].slice(0, MAX_LABELS)
    : [];
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  if (!token && !existing) return { error: 'Le jeton est obligatoire.' };
  if (token && !TOKEN.test(token)) return { error: 'Ce jeton n’a pas la forme d’un jeton GitHub (ghp_… ou github_pat_…).' };
  return { data: { repo, labels, tokenEnc: token ? sealSecret(token) : existing!.tokenEnc } };
}

/** Corps de l'issue : aucune donnée du ticket au-delà de son type et de son numéro. */
export function buildIssueBody(ticket: Pick<Ticket, 'id' | 'ticketTypeLabel' | 'createdAt'>, summary: string, locale: BotLocale): string {
  const text = summary.trim().slice(0, SUMMARY_MAX);
  return [
    ...(text ? [text, ''] : []),
    '---',
    m.tkg_issue_footer({ ticket: ticket.id, type: ticket.ticketTypeLabel ?? '—', date: ticket.createdAt.toISOString().slice(0, 10) }, { locale }),
  ].join('\n');
}

async function github(token: string, method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> {
  return fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'Kotbo',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

const failure = (status: number) =>
  status === 401 ? 'HTTP 401 : jeton refusé ou expiré.'
    : status === 403 ? 'HTTP 403 : droits insuffisants ou limite atteinte.'
      : status === 404 ? 'HTTP 404 : dépôt introuvable, ou jeton sans accès à ce dépôt.'
        : status === 410 ? 'HTTP 410 : les issues sont désactivées sur ce dépôt.'
          : `HTTP ${status}`;

/** Lit le dépôt : prouve que le jeton y a accès, et dit s'il est public. */
export async function testGithub(integration: Pick<TicketGithubIntegration, 'repo' | 'tokenEnc'>):
Promise<{ ok: true; isPrivate: boolean; issuesEnabled: boolean } | { ok: false; error: string }> {
  const token = openSecret(integration.tokenEnc);
  if (!token) return { ok: false, error: 'Jeton illisible : saisis-le de nouveau.' };
  try {
    const res = await github(token, 'GET', `/repos/${integration.repo}`);
    if (!res.ok) return { ok: false, error: failure(res.status) };
    const repo = (await res.json()) as { private?: boolean; has_issues?: boolean };
    return { ok: true, isPrivate: repo.private === true, issuesEnabled: repo.has_issues !== false };
  } catch {
    return { ok: false, error: 'GitHub ne répond pas.' };
  }
}

/** Une réservation laissée par un arrêt en plein appel se reprend après ce délai. */
const PENDING_TTL_MS = 2 * 60_000;

/** Vrai si une création est en cours. Une réservation sans date (ancien format) est échue. */
export function issueCreationPending(url: string | null, now = Date.now()): boolean {
  return url?.startsWith('pending') === true && now - Number(url.slice('pending:'.length)) < PENDING_TTL_MS;
}

export async function createTicketIssue(params: {
  ticket: Ticket;
  title: string;
  summary: string;
  locale: BotLocale;
}): Promise<{ number: number; url: string }> {
  const { ticket, locale } = params;
  if ((await getGuildPlan(ticket.guildId)) === 'FREE') throw new UserFacingError(m.tkg_err_plan({}, { locale }));
  const integration = await prisma.ticketGithubIntegration.findUnique({ where: { guildId: ticket.guildId } });
  if (!integration) throw new UserFacingError(m.tkg_err_not_configured({}, { locale }));
  if (issueCreationPending(ticket.githubIssueUrl)) throw new UserFacingError(m.tkg_err_busy({}, { locale }));
  if (ticket.githubIssueUrl && !ticket.githubIssueUrl.startsWith('pending')) throw new UserFacingError(m.tkg_err_exists({ url: ticket.githubIssueUrl }, { locale }));
  const token = openSecret(integration.tokenEnc);
  if (!token) throw new UserFacingError(m.tkg_err_token({}, { locale }));

  // La place est prise avant l'appel : deux clics ne créent pas deux issues.
  const pending = `pending:${Date.now()}`;
  const claimed = await prisma.ticket.updateMany({ where: { id: ticket.id, githubIssueUrl: ticket.githubIssueUrl }, data: { githubIssueUrl: pending } });
  if (claimed.count === 0) throw new UserFacingError(m.tkg_err_busy({}, { locale }));

  try {
    const res = await github(token, 'POST', `/repos/${integration.repo}/issues`, {
      title: params.title.trim().slice(0, TITLE_MAX) || ticket.reason.slice(0, TITLE_MAX),
      body: buildIssueBody(ticket, params.summary, locale),
      ...(integration.labels.length > 0 ? { labels: integration.labels } : {}),
    });
    if (!res.ok) throw new Error(failure(res.status));
    const issue = (await res.json()) as { number: number; html_url: string };
    await prisma.ticket.update({ where: { id: ticket.id }, data: { githubIssueNumber: issue.number, githubIssueUrl: issue.html_url } });
    await prisma.ticketGithubIntegration.update({
      where: { guildId: ticket.guildId },
      data: { issuesCreated: { increment: 1 }, lastOkAt: new Date(), lastError: null, lastErrorAt: null },
    });
    return { number: issue.number, url: issue.html_url };
  } catch (err) {
    await prisma.ticket.updateMany({ where: { id: ticket.id, githubIssueUrl: pending }, data: { githubIssueUrl: null } });
    const message = err instanceof Error ? err.message.slice(0, 200) : 'Échec.';
    logger.warn('TicketGithub', `Issue non créée (${ticket.id}) : ${message}`);
    await prisma.ticketGithubIntegration
      .update({ where: { guildId: ticket.guildId }, data: { lastError: message, lastErrorAt: new Date() } })
      .catch(() => undefined);
    throw new UserFacingError(m.tkg_err_failed({ error: message }, { locale }));
  }
}
