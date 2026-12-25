<script lang="ts">
  /**
   * Console admin du Wrapped 2026 : outils de test sur la bêta. Générer un snapshot, lire son JSON brut et ses
   * lacunes, ouvrir ou fermer le verrou de publication d'un serveur, purger, et jouer les stories sur le
   * snapshot choisi (« prévisualiser comme membre »).
   */
  import { onMount } from 'svelte';
  import { errorMessage } from '@kotbo/shared';
  import type {
    WrappedAdminStatusResponse, WrappedGenerationState, WrappedGlobalSnapshot, WrappedKind,
  } from '@kotbo/contracts';
  import { fetchAdminGuilds } from '../../lib/api';
  import { m } from '../../lib/i18n';
  import {
    fetchAdminWrappedSnapshot, fetchAdminWrappedStatus, generateAdminWrapped, purgeAdminWrapped, setAdminWrappedLock,
  } from '../../lib/api/wrapped';
  import { authStore } from '../../lib/stores/auth.svelte';
  import { toast } from '../../lib/stores/toast.svelte';
  import { confirmDialog } from '../../lib/stores/confirmDialog.svelte';
  import AdminShell from '../../lib/components/admin/AdminShell.svelte';
  import AdminCard from '../../lib/components/admin/AdminCard.svelte';
  import AdminBadge from '../../lib/components/admin/AdminBadge.svelte';
  import { Button, Callout, Field, FilterPills } from '../../lib/components/ui';
  import WrappedAnnouncePanel from './WrappedAnnouncePanel.svelte';
  import WrappedExperience, { type ExperienceKind, type ExperienceSnapshot } from '../../lib/components/wrapped/WrappedExperience.svelte';

  interface AdminGuild { id: string; name: string }

  const KIND_LABEL: Record<WrappedKind, string> = { member: 'Membre', server: 'Serveur', global: 'Global', staff: 'Staff' };

  let guilds = $state<AdminGuild[]>([]);
  let guildId = $state(new URLSearchParams(location.search).get('guild') ?? '');
  let userId = $state(authStore.user?.id ?? '');
  let kind = $state<WrappedKind>('member');
  let asOf = $state('');
  let status = $state<WrappedAdminStatusResponse | null>(null);
  let raw = $state<{ state: WrappedGenerationState; snapshot: unknown } | null>(null);
  let loading = $state(true);
  let busy = $state('');
  let error = $state<string | null>(null);
  let preview = $state<{ kind: ExperienceKind; snapshot: ExperienceSnapshot } | null>(null);

  const idOk = (value: string) => /^\d{17,20}$/.test(value);
  const needsGuild = $derived(kind !== 'global');
  const needsUser = $derived(kind === 'member' || kind === 'global');
  const targetOk = $derived((!needsGuild || idOk(guildId)) && (!needsUser || idOk(userId)));

  async function refresh() {
    error = null;
    try {
      status = await fetchAdminWrappedStatus(idOk(guildId) ? guildId : undefined);
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }

  onMount(async () => {
    try {
      guilds = ((await fetchAdminGuilds()).guilds ?? []) as AdminGuild[];
      if (!guildId && guilds[0]) guildId = guilds[0].id;
    } catch { /* la liste n'est qu'un confort : on peut saisir l'identifiant */ }
    await refresh();
  });

  async function run<T>(label: string, action: () => Promise<T>): Promise<T | null> {
    busy = label;
    try {
      return await action();
    } catch (err) {
      toast.error(errorMessage(err));
      return null;
    } finally {
      busy = '';
    }
  }

  const target = () => ({ kind, guildId: needsGuild ? guildId : undefined, userId: needsUser ? userId : undefined });

  async function generate() {
    const result = await run('generate', () => generateAdminWrapped({ ...target(), asOf: asOf ? new Date(asOf).toISOString() : undefined }));
    if (!result) return;
    raw = result;
    toast.success(m.wr_admin_generated({ kind: KIND_LABEL[kind].toLowerCase(), ms: result.state.durationMs ?? '?' }));
    await refresh();
  }

  async function showRaw() {
    const result = await run('raw', () => fetchAdminWrappedSnapshot(target()));
    if (result) raw = result;
  }

  async function setLock(open: boolean | null) {
    if (!idOk(guildId)) return;
    if (open === true && !(await confirmDialog.ask({ title: 'Ouvrir le Wrapped à tous les membres de ce serveur ?', description: 'Ils verront leur Wrapped avant la date de publication. À réserver aux serveurs de test.', confirmLabel: 'Ouvrir le verrou', variant: 'warning' }))) return;
    if (await run('lock', () => setAdminWrappedLock(guildId, { open }))) {
      toast.success(open === null ? m.wr_admin_lock_reset() : open ? m.wr_admin_lock_open() : m.wr_admin_lock_closed());
      await refresh();
    }
  }

  async function purge() {
    if (!idOk(guildId)) return;
    if (!(await confirmDialog.danger('Purger les snapshots de ce serveur ?', 'Les Wrapped déjà calculés seront supprimés et recalculés à la prochaine lecture. Les liens de partage cessent de fonctionner.', 'Purger'))) return;
    const result = await run('purge', () => purgeAdminWrapped(guildId));
    if (result) {
      toast.success(m.wr_admin_purged({ n: result.deleted }));
      raw = null;
      await refresh();
    }
  }

  /** Joue les stories sur le snapshot choisi (le génère d'abord s'il n'existe pas). */
  async function previewAs() {
    let result = await run('preview', async () => {
      try { return await fetchAdminWrappedSnapshot(target()); } catch { return generateAdminWrapped(target()); }
    });
    if (!result) return;
    raw = result;
    preview = { kind, snapshot: result.snapshot as ExperienceSnapshot };
  }

  const loadGlobal = async (): Promise<WrappedGlobalSnapshot> => {
    const result = await generateAdminWrapped({ kind: 'global', userId });
    return result.snapshot as WrappedGlobalSnapshot;
  };

  const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
  const fmtSize = (bytes: number) => (bytes > 1024 ? `${(bytes / 1024).toFixed(1)} ko` : `${bytes} o`);
  const gaps = $derived(raw ? Object.entries(raw.state.since) : []);
  const dropped = $derived((raw?.snapshot as { dropped?: string[] } | undefined)?.dropped ?? []);
  const json = $derived(raw ? JSON.stringify(raw.snapshot, null, 2) : '');
</script>

{#if preview}
  <WrappedExperience
    kind={preview.kind}
    snapshot={preview.snapshot}
    guildId={idOk(guildId) ? guildId : null}
    viewerId={userId}
    canShare={false}
    {loadGlobal}
    onexit={() => (preview = null)}
  />
{/if}

<AdminShell title="Wrapped 2026" description="Génération, verrou de publication et aperçu des Wrapped, pour tester sur la bêta.">
  {#if error}<Callout variant="danger" title="Erreur de chargement">{error}</Callout>{/if}

  <AdminCard title="Cible" icon="Target" tone="primary" description="Le serveur et le membre sur lesquels agissent les boutons ci-dessous.">
    <div class="flex flex-wrap items-end gap-4">
      <Field label="Serveur" class="min-w-[220px] flex-1">
        {#snippet children(id)}
          {#if guilds.length}
            <select {id} class="input" bind:value={guildId} onchange={refresh}>
              {#each guilds as g (g.id)}<option value={g.id}>{g.name} ({g.id})</option>{/each}
            </select>
          {:else}
            <input {id} class="input" placeholder="ID du serveur" bind:value={guildId} onchange={refresh} />
          {/if}
        {/snippet}
      </Field>
      <Field label="Membre (ID Discord)" class="min-w-[220px] flex-1">
        {#snippet children(id)}<input {id} class="input" placeholder="ID du membre" bind:value={userId} />{/snippet}
      </Field>
      <div class="space-y-1.5">
        <span class="field-label">Type</span>
        <FilterPills
          label="Type de Wrapped"
          options={[{ value: 'member', label: 'Membre' }, { value: 'server', label: 'Serveur' }, { value: 'global', label: 'Global' }, { value: 'staff', label: 'Staff' }]}
          value={kind}
          onchange={(value) => (kind = value as WrappedKind)}
        />
      </div>
      <Field label="Comme au (facultatif)">
        {#snippet children(id)}<input {id} type="date" class="input" bind:value={asOf} />{/snippet}
      </Field>
    </div>
    <div class="mt-4 flex flex-wrap gap-2">
      <Button variant="primary" icon="RefreshCw" loading={busy === 'generate'} disabled={!targetOk} onclick={generate}>Générer maintenant</Button>
      <Button icon="Code" loading={busy === 'raw'} disabled={!targetOk} onclick={showRaw}>Voir le JSON brut et les lacunes</Button>
      <Button icon="Play" loading={busy === 'preview'} disabled={!targetOk} onclick={previewAs}>Prévisualiser comme membre</Button>
    </div>
  </AdminCard>

  <AdminCard title="Verrou de publication" icon="Lock" description="Avant la date d'ouverture, seuls les admins du bot lisent le Wrapped. L'override l'ouvre à tous pour un serveur de test.">
    {#if status}
      <div class="flex flex-wrap items-center gap-3 text-sm">
        <AdminBadge label={status.publicOpen ? 'Ouvert à tous' : 'Verrouillé'} tone={status.publicOpen ? 'success' : 'warning'} dot />
        <span>Ouverture publique : <b>{fmtDate(status.publicFrom)}</b></span>
        <span>Gel : <b>{fmtDate(status.freezeAfter)}</b></span>
        <span>Override du serveur : <b>{status.guildOverride === null ? 'aucun' : status.guildOverride ? 'ouvert' : 'fermé'}</b></span>
      </div>
    {/if}
    <div class="mt-4 flex flex-wrap gap-2">
      <Button icon="Unlock" disabled={!idOk(guildId) || busy === 'lock'} onclick={() => setLock(true)}>Ouvrir le verrou pour ce serveur</Button>
      <Button icon="Lock" disabled={!idOk(guildId) || busy === 'lock'} onclick={() => setLock(false)}>Fermer le verrou</Button>
      <Button variant="ghost" disabled={!idOk(guildId) || busy === 'lock'} onclick={() => setLock(null)}>Retirer l’override</Button>
      <Button variant="danger" icon="Trash" loading={busy === 'purge'} disabled={!idOk(guildId)} onclick={purge}>Purger les snapshots</Button>
    </div>
  </AdminCard>

  {#if idOk(guildId)}<WrappedAnnouncePanel {guildId} guildName={guilds.find((g) => g.id === guildId)?.name} />{/if}

  <AdminCard title="Générations" icon="Database" description="Dernier calcul, durée et taille de chaque snapshot stocké pour ce serveur.">
    {#if loading}
      <p class="text-sm text-on-surface-variant">Chargement…</p>
    {:else if !status?.generations.length}
      <p class="text-sm text-on-surface-variant">Aucun snapshot pour ce serveur. Génère-le ci-dessus.</p>
    {:else}
      <div class="overflow-x-auto">
        <table aria-label="Snapshots Wrapped" class="w-full text-sm">
          <thead><tr class="text-left text-on-surface-variant"><th scope="col" class="py-2 pr-4 font-semibold">Type</th><th scope="col" class="pr-4 font-semibold">Parcours</th><th scope="col" class="pr-4 font-semibold">Dernier calcul</th><th scope="col" class="pr-4 font-semibold">Durée</th><th scope="col" class="pr-4 font-semibold">Taille</th><th scope="col" class="font-semibold">Gel</th></tr></thead>
          <tbody>
            {#each status.generations as g (`${g.kind}-${g.userId}-${g.guildId}`)}
              <tr class="border-t border-outline-variant">
                <td class="py-2 pr-4 font-semibold">{KIND_LABEL[g.kind]}{#if g.userId}<span class="block font-mono text-2xs font-normal text-on-surface-variant">{g.userId}</span>{/if}</td>
                <td class="pr-4">{g.route === 'small' ? 'Petit serveur' : 'Complet'}</td>
                <td class="pr-4">{fmtDate(g.computedAt)}</td>
                <td class="pr-4">{g.durationMs !== null ? `${g.durationMs} ms` : '—'}</td>
                <td class="pr-4">{fmtSize(g.sizeBytes)}</td>
                <td>{g.frozenAt ? fmtDate(g.frozenAt) : '—'}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </AdminCard>

  {#if raw}
    <AdminCard title="Snapshot brut" icon="Code" description="Tel que stocké. Les lacunes disent depuis quand une donnée couvre le serveur.">
      <div class="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <AdminBadge label={`${KIND_LABEL[raw.state.kind]} · ${raw.state.route === 'small' ? 'petit serveur' : 'complet'}`} tone="primary" />
        <span>Calculé {fmtDate(raw.state.computedAt)}, {raw.state.durationMs ?? '?'} ms, {fmtSize(raw.state.sizeBytes)}, schéma {raw.state.schemaVersion}</span>
      </div>
      <div class="mb-3 grid gap-1 text-sm">
        <p class="font-semibold">Lacunes ({gaps.length})</p>
        {#if gaps.length}
          {#each gaps as [key, since] (key)}<p class="text-on-surface-variant"><span class="font-mono">{key}</span> : couvert depuis le {since}</p>{/each}
        {:else}<p class="text-on-surface-variant">Aucune : toutes les données couvrent l’année entière.</p>{/if}
        {#if dropped.length}<p class="text-on-surface-variant">Slides écartées par le plafond : <span class="font-mono">{dropped.join(', ')}</span></p>{/if}
      </div>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <pre class="max-h-[420px] overflow-auto rounded-xl bg-surface-container p-4 font-mono text-xs leading-relaxed" role="region" tabindex="0" aria-label="JSON du snapshot">{json}</pre>
    </AdminCard>
  {/if}
</AdminShell>
