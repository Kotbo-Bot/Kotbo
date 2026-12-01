<script lang="ts">
  /**
   * Renvoi de tout l'historique à AegisAI, pour les serveurs qui ont accepté
   * le partage de leurs messages. Le parcours tourne côté bot, salon par salon ;
   * cette carte le lance et en suit l'avancement.
   */
  import { onDestroy, onMount } from 'svelte';
  import { errorMessage } from '@kotbo/shared';
  import { fetchAegisTraining, startAegisTrainingSync, type AegisTraining, type AegisTrainingGuild, type AegisTrainingStatus } from '../../api/adminInsights';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { toast } from '../../stores/toast.svelte';
  import AdminCard from './AdminCard.svelte';
  import AdminBadge from './AdminBadge.svelte';
  import type { AdminTone } from './types';
  import { formatCompact, formatNumber, relativeTime } from './format';
  import { Button, Callout } from '../ui';

  const POLL_MS = 8000;

  let data = $state<AegisTraining | null>(null);
  let error = $state<string | null>(null);
  let busy = $state<string | null>(null);
  let timer: ReturnType<typeof setInterval> | null = null;

  async function load() {
    try {
      data = await fetchAegisTraining();
      error = null;
    } catch (err) {
      error = errorMessage(err);
    }
  }

  onMount(() => {
    void load();
    timer = setInterval(load, POLL_MS);
  });
  onDestroy(() => timer && clearInterval(timer));

  const STATUS: Record<AegisTrainingStatus, { label: string; tone: AdminTone }> = {
    NEVER: { label: 'Jamais lancé', tone: 'neutral' },
    PENDING: { label: 'En attente', tone: 'neutral' },
    IN_PROGRESS: { label: 'En cours', tone: 'primary' },
    COMPLETED: { label: 'Terminé', tone: 'success' },
    FAILED: { label: 'En échec', tone: 'danger' },
    CANCELLED: { label: 'Annulé', tone: 'neutral' },
    INTERRUPTED: { label: 'Interrompu', tone: 'warning' },
  };

  const guilds = $derived(data?.guilds ?? []);
  const active = (guild: AegisTrainingGuild) => guild.status === 'IN_PROGRESS' || guild.status === 'PENDING';
  const resumable = (guild: AegisTrainingGuild) => guild.status === 'FAILED' || guild.status === 'INTERRUPTED';
  const idle = $derived(guilds.filter((guild) => !active(guild)));

  function progress(guild: AegisTrainingGuild): string {
    if (guild.status === 'NEVER') return `A accepté ${relativeTime(guild.consentAt)}`;
    const parts = [`${formatCompact(guild.scanned)} messages lus`, `${formatCompact(guild.queued)} envoyés en file`];
    if (guild.channelsTotal > 0) parts.unshift(`salon ${formatNumber(Math.min(guild.channelsDone + (active(guild) ? 1 : 0), guild.channelsTotal))}/${formatNumber(guild.channelsTotal)}`);
    if (active(guild) && guild.currentChannel) parts.push(`#${guild.currentChannel}`);
    if (guild.status === 'COMPLETED') parts.push(`fini ${relativeTime(guild.completedAt)}`);
    if (guild.channelsSkipped > 0) parts.push(`${formatNumber(guild.channelsSkipped)} illisible${guild.channelsSkipped > 1 ? 's' : ''}`);
    return parts.join(' · ');
  }

  async function start(guild?: AegisTrainingGuild) {
    const target = guild ? (guild.name ?? guild.guildId) : `${formatNumber(idle.length)} serveur${idle.length > 1 ? 's' : ''}`;
    const accepted = await confirmDialog.ask({
      title: `Renvoyer l’historique de ${target} ?`,
      description: 'Tous les messages lisibles par Kotbo, depuis le début du serveur, sont envoyés à AegisAI pour son entraînement. Rien n’est modéré ni compté.',
      confirmLabel: guild && resumable(guild) ? 'Reprendre' : 'Lancer',
      variant: 'warning',
      impacts: [
        'Les messages déjà partis en direct sont renvoyés une seconde fois.',
        'Sur un gros serveur, cela peut durer des heures : la file passe avant le direct.',
        'Un serveur qui retire son consentement arrête le renvoi.',
      ],
    });
    if (!accepted) return;

    busy = guild?.guildId ?? 'all';
    try {
      const outcome = await startAegisTrainingSync(guild?.guildId);
      toast.success(outcome.started.length > 0
        ? `Renvoi lancé pour ${formatNumber(outcome.started.length)} serveur${outcome.started.length > 1 ? 's' : ''}.`
        : 'Un renvoi est déjà en cours.');
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      busy = null;
    }
  }
</script>

<AdminCard title="Entraînement d’AegisAI" description="Renvoie tous les messages, depuis le début, des serveurs qui ont accepté le partage.">
  {#snippet actions()}
    <Button
      size="sm"
      variant="primary"
      icon="RefreshCw"
      loading={busy === 'all'}
      disabled={!data?.configured || idle.length === 0 || busy !== null}
      disabledReason={!data?.configured ? 'La clé AegisAI est absente.' : idle.length === 0 ? 'Rien à lancer.' : ''}
      onclick={() => start()}
    >
      Tout resynchroniser
    </Button>
  {/snippet}

  {#if error}
    <Callout variant="danger">{error}</Callout>
  {:else if !data}
    <div class="h-16 admin-surface animate-pulse"></div>
  {:else if guilds.length === 0}
    <p class="text-body-sm text-on-surface-variant">Aucun serveur n’a accepté l’entraînement.</p>
  {:else}
    <ul class="divide-y divide-outline-variant">
      {#each guilds as guild (guild.guildId)}
        <li class="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
          <div class="min-w-0 flex-1">
            <p class="text-sm font-semibold text-on-surface truncate">{guild.name ?? guild.guildId}</p>
            <p class="text-xs text-on-surface-variant tabular-nums">{progress(guild)}</p>
            {#if guild.error}<p class="text-xs text-error mt-0.5">{guild.error}</p>{/if}
          </div>
          <AdminBadge label={STATUS[guild.status].label} tone={STATUS[guild.status].tone} dot pulse={guild.status === 'IN_PROGRESS'} />
          <Button
            size="sm"
            icon={resumable(guild) ? 'Play' : 'RefreshCw'}
            loading={busy === guild.guildId}
            disabled={active(guild) || !data.configured || busy !== null}
            onclick={() => start(guild)}
          >
            {resumable(guild) ? 'Reprendre' : guild.status === 'NEVER' ? 'Lancer' : 'Resynchroniser'}
          </Button>
        </li>
      {/each}
    </ul>
  {/if}
</AdminCard>
