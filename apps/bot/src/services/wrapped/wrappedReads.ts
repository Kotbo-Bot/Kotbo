/**
 * Lectures du Wrapped avec leurs règles de droits et de vie privée : verrou de publication, appartenance au
 * serveur, parcours staff à trois niveaux, jeton de partage. Les routes ne font que traduire ces résultats
 * en réponses HTTP.
 */
import { Routes, type Client } from 'discord.js';
import {
  WRAPPED_RPG_SLIDES,
  type WrappedGlobalReadResponse,
  type WrappedGlobalSnapshot,
  type WrappedMemberReadResponse,
  type WrappedMemberSnapshot,
  type WrappedPublicResponse,
  type WrappedPublicServerResponse,
  type WrappedServerReadResponse,
  type WrappedServerSnapshot,
  type WrappedStaffReadResponse,
  type WrappedStaffSnapshot,
  type WrappedViewerRole,
} from '@kotbo/contracts';
import { isModuleEnabled } from '../core/moduleGate.js';
import { isDomainOnlyElsewhere, isOutOfDomainScope } from '../system/customDomain.js';
import { WrappedError } from './wrappedContext.js';
import {
  findSharedByToken, getGuildSetting, getOrComputeRow, shareStateOf, snapshotOf,
} from './wrappedService.js';
import { publicationState, redactMemberForPublic, redactServerForPublic } from './wrappedPolicy.js';

const DISCORD_ID = /^\d{17,20}$/;

export function assertGuildId(guildId: string): void {
  if (!DISCORD_ID.test(guildId) || isOutOfDomainScope(guildId) || isDomainOnlyElsewhere(guildId)) {
    throw new WrappedError(404, 'Serveur introuvable.');
  }
}

/** L'identifiant de l'URL ne prouve rien : on vérifie que la personne est encore membre. */
export async function isGuildMember(client: Client, guildId: string, userId: string): Promise<boolean> {
  try {
    const local = client.guilds.cache.get(guildId);
    if (local) {
      await local.members.fetch(userId);
      return true;
    }
    await client.rest.get(Routes.guildMember(guildId, userId));
    return true;
  } catch {
    return false;
  }
}

/** Retire les slides RPG si le module Économie & RPG est éteint (le snapshot a pu être calculé avant). */
async function withoutClosedModules<S extends { slides: Array<{ id: string }> }>(guildId: string, snapshot: S): Promise<S> {
  if (await isModuleEnabled(guildId, 'economy')) return snapshot;
  return { ...snapshot, slides: snapshot.slides.filter((slide) => !WRAPPED_RPG_SLIDES.includes(slide.id)) };
}

/** Refuse tant que le verrou de publication est fermé pour ce demandeur. */
async function requireOpen(guildId: string | null, isBotAdmin: boolean, now: Date) {
  const setting = guildId ? await getGuildSetting(guildId) : { publicEnabled: false, lockOverride: null };
  const publication = publicationState({ now, isBotAdmin, lockOverride: setting.lockOverride });
  if (!publication.open) {
    throw new WrappedError(403, `Le Wrapped ouvre le ${new Date(publication.publicFrom).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'Europe/Paris' })}.`);
  }
  return { publication, setting };
}

export async function readMemberWrapped(
  client: Client,
  opts: { viewerId: string; guildId: string; isBotAdmin: boolean; now?: Date },
): Promise<WrappedMemberReadResponse> {
  const now = opts.now ?? new Date();
  assertGuildId(opts.guildId);
  const { publication } = await requireOpen(opts.guildId, opts.isBotAdmin, now);
  if (!(await isGuildMember(client, opts.guildId, opts.viewerId))) throw new WrappedError(404, 'Serveur introuvable.');
  // Un Wrapped membre n'a qu'un lecteur : son propriétaire. Aucun identifiant de membre ne vient de l'URL.
  const row = await getOrComputeRow(client, 'member', opts.guildId, opts.viewerId, { now });
  const snapshot = await withoutClosedModules(opts.guildId, snapshotOf<WrappedMemberSnapshot>(row));
  return { snapshot, publication, viewer: 'owner', share: shareStateOf(row) };
}

export async function readGlobalWrapped(
  client: Client,
  opts: { viewerId: string; isBotAdmin: boolean; now?: Date },
): Promise<WrappedGlobalReadResponse> {
  const now = opts.now ?? new Date();
  const { publication } = await requireOpen(null, opts.isBotAdmin, now);
  const row = await getOrComputeRow(client, 'global', null, opts.viewerId, { now });
  return { snapshot: snapshotOf<WrappedGlobalSnapshot>(row), publication, viewer: 'owner' };
}

export async function readServerWrapped(
  client: Client,
  opts: { viewerId: string; guildId: string; isBotAdmin: boolean; canManageSettings: boolean; now?: Date },
): Promise<WrappedServerReadResponse> {
  const now = opts.now ?? new Date();
  assertGuildId(opts.guildId);
  const { publication, setting } = await requireOpen(opts.guildId, opts.isBotAdmin, now);
  if (!(await isGuildMember(client, opts.guildId, opts.viewerId)) && !opts.isBotAdmin) throw new WrappedError(404, 'Serveur introuvable.');
  const row = await getOrComputeRow(client, 'server', opts.guildId, null, { now });
  const snapshot = await withoutClosedModules(opts.guildId, snapshotOf<WrappedServerSnapshot>(row));
  const viewer: WrappedViewerRole = opts.isBotAdmin ? 'botAdmin' : opts.canManageSettings ? 'admin' : 'member';
  return { snapshot, publication, viewer, visibility: { publicEnabled: setting.publicEnabled }, canManageVisibility: opts.canManageSettings };
}

/**
 * Wrapped staff. `access.canManageSettings` : admin, toutes les fiches ; `access.canViewDashboard` : staff, le
 * bilan d'équipe et sa seule fiche ; sinon refus.
 */
export async function readStaffWrapped(
  client: Client,
  opts: { viewerId: string; guildId: string; isBotAdmin: boolean; access: { canViewDashboard: boolean; canManageSettings: boolean }; now?: Date },
): Promise<WrappedStaffReadResponse> {
  const now = opts.now ?? new Date();
  assertGuildId(opts.guildId);
  if (!opts.access.canViewDashboard) throw new WrappedError(403, 'Le Wrapped staff est réservé à l’équipe du serveur.');
  const { publication } = await requireOpen(opts.guildId, opts.isBotAdmin, now);
  const row = await getOrComputeRow(client, 'staff', opts.guildId, null, { now });
  const stored = snapshotOf<WrappedStaffSnapshot>(row);
  const admin = opts.access.canManageSettings;
  const own = stored.sheets[opts.viewerId];
  const snapshot: WrappedStaffSnapshot = { ...stored, sheets: admin ? stored.sheets : own ? { [opts.viewerId]: own } : {} };
  return { snapshot, publication, viewer: opts.isBotAdmin ? 'botAdmin' : admin ? 'admin' : 'staff' };
}

/** Lecture publique d'un Wrapped membre partagé : sans compte, sans autre membre nommé. */
export async function readPublicShared(token: string, now: Date = new Date()): Promise<WrappedPublicResponse> {
  const row = await findSharedByToken(token);
  if (!row) throw new WrappedError(404, 'Ce Wrapped n’est pas (ou plus) partagé.');
  // Le verrou ferme aussi les liens : un serveur refermé par un admin Kotbo n'expose plus rien.
  const setting = await getGuildSetting(row.guildId);
  if (!publicationState({ now, isBotAdmin: false, lockOverride: setting.lockOverride }).open) {
    throw new WrappedError(404, 'Ce Wrapped n’est pas (ou plus) partagé.');
  }
  const snapshot = redactMemberForPublic(await withoutClosedModules(row.guildId, snapshotOf<WrappedMemberSnapshot>(row)));
  return { snapshot };
}

/** Version publique du Wrapped serveur : seulement si un admin l'a activée. */
export async function readPublicServer(client: Client, guildId: string, now: Date = new Date()): Promise<WrappedPublicServerResponse> {
  assertGuildId(guildId);
  const setting = await getGuildSetting(guildId);
  if (!setting.publicEnabled || !publicationState({ now, isBotAdmin: false, lockOverride: setting.lockOverride }).open) {
    throw new WrappedError(404, 'Ce Wrapped n’est pas public.');
  }
  const row = await getOrComputeRow(client, 'server', guildId, null, { now });
  return { snapshot: redactServerForPublic(await withoutClosedModules(guildId, snapshotOf<WrappedServerSnapshot>(row))) };
}
