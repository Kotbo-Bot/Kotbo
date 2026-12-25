<script lang="ts">
  /**
   * Annonce du lancement du Wrapped par le bot (`/api/admin/wrapped-announce/*`) : état de la file, journal par
   * serveur, message de test, envoi réel, passage du cron et effacement du journal. Chaque action qui poste un message
   * dans un vrai salon, ou qui efface un journal, demande une confirmation.
   */
  import { onMount } from 'svelte';
  import { errorMessage } from '@kotbo/shared';
  import { m } from '../../lib/i18n';
  import {
    fetchAnnounceAdminStatus, resetAnnounce, runAnnounce, sendAnnounce, testAnnounce, type WrappedAnnounceAdminStatus,
  } from '../../lib/api/wrapped';
  import { announceStatus, describeOutcome, describeRun } from '../../lib/wrapped/announceAdmin';
  import { confirmDialog } from '../../lib/stores/confirmDialog.svelte';
  import { toast } from '../../lib/stores/toast.svelte';
  import AdminCard from '../../lib/components/admin/AdminCard.svelte';
  import AdminBadge from '../../lib/components/admin/AdminBadge.svelte';
  import { Button, Callout, Field } from '../../lib/components/ui';

  const { guildId, guildName = '' }: { guildId: string; guildName?: string } = $props();

  const idOk = (value: string) => /^\d{17,20}$/.test(value);

  let status = $state<WrappedAnnounceAdminStatus | null>(null);
  let error = $state<string | null>(null);
  let channelId = $state('');
  let busy = $state('');
  /** Ce qui s'est passé depuis l'ouverture de la page, le plus récent en haut. */
  let journal = $state<Array<{ at: string; text: string; ok: boolean }>>([]);

  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
  const target = $derived(guildName ? `${guildName} (${guildId})` : guildId);

  async function refresh() {
    try {
      status = await fetchAnnounceAdminStatus();
      error = null;
    } catch (err) {
      error = errorMessage(err);
    }
  }
  onMount(refresh);

  function note(text: string, ok = true) {
    journal = [{ at: new Date().toISOString(), text, ok }, ...journal].slice(0, 30);
  }

  async function act<T>(key: string, label: string, action: () => Promise<T>, describe: (result: T) => { text: string; ok: boolean }) {
    busy = key;
    try {
      const result = await action();
      const { text, ok } = describe(result);
      note(`${label} : ${text}`, ok);
      (ok ? toast.success : toast.error)(`${label} : ${text}`);
      await refresh();
    } catch (err) {
      note(`${label} : ${errorMessage(err)}`, false);
      toast.error(errorMessage(err));
    } finally {
      busy = '';
    }
  }

  async function test() {
    if (!idOk(guildId) || !idOk(channelId)) return;
    if (!(await confirmDialog.ask({
      title: 'Envoyer un message de test ?',
      description: `Un message de test sera posté dans le salon ${channelId} de ${target}. Il ne compte pas comme l’annonce officielle et n’écrit rien au journal.`,
      confirmLabel: 'Envoyer le test',
      variant: 'warning',
    }))) return;
    await act('test', 'Test', () => testAnnounce(guildId, channelId), ({ outcome }) => ({ text: describeOutcome(outcome), ok: outcome.status === 'SENT' }));
  }

  async function send() {
    if (!idOk(guildId)) return;
    if (!(await confirmDialog.danger(
      'Annoncer le Wrapped maintenant ?',
      `Le vrai message d’annonce sera posté dans le salon choisi de ${target}, hors fenêtre d’envoi. L’opération est irréversible : un message envoyé ne se rappelle pas, et le serveur ne sera plus annoncé de nouveau.`,
      'Envoyer l’annonce',
    ))) return;
    await act('send', 'Envoi', () => sendAnnounce(guildId), ({ outcome }) => ({ text: describeOutcome(outcome), ok: outcome.status === 'SENT' || outcome.status === 'ALREADY' }));
  }

  async function run() {
    if (!(await confirmDialog.danger(
      'Lancer le passage de l’annonce ?',
      'Le passage du cron s’exécute maintenant : si la fenêtre d’envoi est ouverte, jusqu’à 30 serveurs reçoivent leur annonce. Les messages envoyés sont irréversibles.',
      'Lancer le passage',
    ))) return;
    await act('run', 'Passage', () => runAnnounce(), ({ summary }) => ({ text: describeRun(summary), ok: summary.failed === 0 }));
  }

  async function reset() {
    if (!idOk(guildId)) return;
    if (!(await confirmDialog.danger(
      'Effacer le journal d’annonce de ce serveur ?',
      `${target} pourra être annoncé de nouveau. Le message déjà posté dans Discord reste en place : seul le journal est effacé (outil de bêta).`,
      'Effacer le journal',
    ))) return;
    await act('reset', 'Journal effacé', () => resetAnnounce(guildId), ({ deleted }) => ({ text: `${deleted} entrée(s)`, ok: true }));
  }
</script>

<AdminCard title="Annonce du lancement" icon="Send" description="Le message que Kotbo poste dans chaque serveur éligible le jour J. Les actions agissent sur le serveur de la cible ci-dessus.">
  {#if error}<Callout variant="danger" title="État illisible">{error}</Callout>{/if}

  {#if status}
    <div class="flex flex-wrap items-center gap-3 text-sm">
      <AdminBadge label={status.windowOpen ? 'Fenêtre d’envoi ouverte' : 'Hors fenêtre d’envoi'} tone={status.windowOpen ? 'success' : 'warning'} dot />
      <span>Jour J : <b>{fmt(status.announceAt)}</b></span>
      {#each Object.entries(status.counts) as [key, count] (key)}
        <AdminBadge label={`${announceStatus(key).label} : ${count}`} tone={announceStatus(key).tone} />
      {/each}
    </div>
  {/if}

  <div class="mt-4 flex flex-wrap items-end gap-3">
    <Field label="Salon du message de test (ID)" class="min-w-[220px] flex-1">
      {#snippet children(id)}<input {id} class="input" inputmode="numeric" placeholder="ID du salon" bind:value={channelId} />{/snippet}
    </Field>
    <Button icon="Send" loading={busy === 'test'} disabled={!idOk(guildId) || !idOk(channelId) || Boolean(busy)} onclick={test}>Envoyer un test</Button>
  </div>

  <div class="mt-3 flex flex-wrap gap-2">
    <Button variant="primary" icon="Send" loading={busy === 'send'} disabled={!idOk(guildId) || Boolean(busy)} onclick={send}>Annoncer ce serveur maintenant</Button>
    <Button icon="Play" loading={busy === 'run'} disabled={Boolean(busy)} onclick={run}>Lancer le passage</Button>
    <Button variant="danger" icon="Trash" loading={busy === 'reset'} disabled={!idOk(guildId) || Boolean(busy)} onclick={reset}>Effacer le journal du serveur</Button>
    <Button variant="ghost" icon="RefreshCw" disabled={Boolean(busy)} onclick={refresh}>Actualiser</Button>
  </div>

  {#if journal.length}
    <div class="mt-4">
      <p class="mb-1 text-sm font-semibold">Depuis l’ouverture de la page</p>
      <ul class="grid gap-1 text-sm" aria-live="polite">
        {#each journal as line (line.at + line.text)}
          <li class={line.ok ? 'text-on-surface-variant' : 'text-error'}><span class="font-mono text-2xs">{fmt(line.at)}</span> {line.text}</li>
        {/each}
      </ul>
    </div>
  {/if}

  {#if status}
    <div class="mt-4">
      <p class="mb-1 text-sm font-semibold">Journal des serveurs ({status.entries.length})</p>
      {#if status.entries.length}
        <div class="overflow-x-auto">
          <table class="w-full text-sm" aria-label="Journal des annonces par serveur">
            <thead><tr class="text-left text-on-surface-variant"><th scope="col" class="py-2 pr-4 font-semibold">Serveur</th><th scope="col" class="pr-4 font-semibold">Statut</th><th scope="col" class="pr-4 font-semibold">Essais</th><th scope="col" class="pr-4 font-semibold">Raison</th><th scope="col" class="font-semibold">Date</th></tr></thead>
            <tbody>
              {#each status.entries as entry (`${entry.guildId}-${entry.at}`)}
                <tr class="border-t border-outline-variant">
                  <td class="py-2 pr-4 font-mono text-xs">{entry.guildId ?? '—'}</td>
                  <td class="pr-4"><AdminBadge label={announceStatus(entry.status).label} tone={announceStatus(entry.status).tone} /></td>
                  <td class="pr-4">{entry.attempts}</td>
                  <td class="pr-4 text-on-surface-variant">{entry.reason ?? '—'}</td>
                  <td>{fmt(entry.at)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {:else}
        <p class="text-sm text-on-surface-variant">Aucune annonce enregistrée pour l’instant.</p>
      {/if}
    </div>
  {:else if !error}
    <p class="mt-4 text-sm text-on-surface-variant">{m.wr_loading()}</p>
  {/if}
</AdminCard>
