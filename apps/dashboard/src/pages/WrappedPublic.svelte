<script lang="ts">
  /**
   * Wrapped partagé : lien public d'un Wrapped membre (jeton révocable) ou Wrapped serveur rendu public par un
   * administrateur. Aucune session : le serveur retire les autres membres nommés, on n'affiche rien de plus.
   */
  import { onMount } from 'svelte';
  import type { WrappedMemberSnapshot, WrappedServerSnapshot } from '@kotbo/contracts';
  import { m } from '../lib/i18n';
  import { fetchPublicServer, fetchPublicShared, wrappedFailure } from '../lib/api/wrapped';
  import { Button } from '../lib/components/ui';
  import PublicShell from '../lib/components/public/PublicShell.svelte';
  import WrappedExperience from '../lib/components/wrapped/WrappedExperience.svelte';

  const { mode, id }: { mode: 'share' | 'server'; id: string } = $props();

  let status = $state<'loading' | 'ready' | 'locked' | 'not_found' | 'error'>('loading');
  let snapshot = $state<WrappedMemberSnapshot | WrappedServerSnapshot | null>(null);
  let playing = $state(false);

  async function load() {
    status = 'loading';
    try {
      snapshot = mode === 'share' ? (await fetchPublicShared(id)).snapshot : (await fetchPublicServer(id)).snapshot;
      status = 'ready';
    } catch (err) {
      const failure = wrappedFailure(err);
      status = failure === 'locked' ? 'locked' : failure === 'not_found' || failure === 'forbidden' ? 'not_found' : 'error';
    }
  }
  onMount(load);

  const guild = $derived(snapshot?.guild ?? null);
  const subject = $derived(snapshot && 'subject' in snapshot ? snapshot.subject : null);
</script>

<svelte:head><title>{m.wr_title()}</title><meta name="robots" content="noindex" /></svelte:head>

{#if status === 'ready' && snapshot && guild}
  <PublicShell serverId={guild.id} subtitle={m.wr_title()} icon="sparkles" guildName={guild.name} guildIcon={guild.iconUrl} width="narrow">
    {#if playing}
      <WrappedExperience
        kind={mode === 'share' ? 'member' : 'server'}
        {snapshot}
        guildId={guild.id}
        isPublic
        canShare={false}
        share={mode === 'share' ? { shared: true, token: id, sharedAt: null } : null}
        visibility={mode === 'server' ? { publicEnabled: true } : null}
        onexit={() => (playing = false)}
      />
    {:else}
      <section class="pub-card grid justify-items-center gap-3.5 p-8 text-center">
        {#if subject?.avatarUrl}<img src={subject.avatarUrl} alt="" class="h-24 w-24 rounded-[30%] object-cover" />{/if}
        <p class="text-sm font-semibold text-on-surface-variant">{guild.name} · 2026</p>
        <h1 class="text-3xl font-extrabold tracking-tight">{subject?.displayName ?? guild.name}</h1>
        {#if subject?.displayName}<p class="text-on-surface-variant">{m.wr_public_note({ name: subject.displayName })}</p>{/if}
        <Button variant="primary" onclick={() => (playing = true)}>{m.wr_launch()}</Button>
      </section>
    {/if}
  </PublicShell>
{:else}
  <div class="grid min-h-screen place-items-center bg-background px-4 text-center text-on-surface">
    <section class="grid max-w-md justify-items-center gap-3" aria-live="polite">
      {#if status === 'loading'}
        <p class="text-on-surface-variant">{m.wr_loading()}</p>
      {:else if status === 'locked'}
        <h1 class="text-2xl font-extrabold">{m.wr_locked_title()}</h1>
        <p class="text-on-surface-variant">{m.wr_locked_desc_nodate()}</p>
      {:else if status === 'not_found'}
        <h1 class="text-2xl font-extrabold">{m.wr_notfound_title()}</h1>
        <p class="text-on-surface-variant">{m.wr_notfound_desc()}</p>
      {:else}
        <h1 class="text-2xl font-extrabold">{m.wr_error_title()}</h1>
        <p class="text-on-surface-variant">{m.wr_error_desc()}</p>
        <Button variant="primary" onclick={load}>{m.wr_retry()}</Button>
      {/if}
    </section>
  </div>
{/if}
