<script lang="ts">
  import { brandingStore } from '../lib/stores/branding.svelte';
  import { pageTitle } from '../lib/pageFocus';
  import { errorMessage } from '@kotbo/shared';
  import { m, dateLocale } from '../lib/i18n';
  import { onMount } from 'svelte';
  import { router } from 'tinro';
  import { API_BASE_URL } from '../lib/api/client';
  import { publicFetch } from '../lib/api/publicFetch';
  import { Button, Callout, SectionCard } from '../lib/components/ui';
  import Papicon from '../lib/components/Papicon.svelte';
  import PublicShell from '../lib/components/public/PublicShell.svelte';
  import { Markdown } from '@arcscord/discord-ui-svelte';
  import DiscordScope from '../lib/components/discord/DiscordScope.svelte';

  const parts = $derived($router.path.split('/').filter(Boolean));
  const isTrackMode = $derived(parts[1] === 'track' && !!parts[2]);
  const guildId = $derived(!isTrackMode ? (parts[1] ?? '') : '');
  const trackToken = $derived(isTrackMode ? (parts[2] ?? '') : '');

  let loading = $state(true);
  let error = $state('');
  let info = $state<{
    guildId: string;
    guildName: string;
    iconUrl: string | null;
    enabled: boolean;
    title: string;
    description: string;
    ticketTypes: Array<{ id: string; name: string; description: string; emoji: string }>;
  } | null>(null);

  let name = $state('');
  let email = $state('');
  let discordId = $state('');
  let ticketTypeId = $state('');
  let subject = $state('');
  let description = $state('');
  let submitting = $state(false);
  let createdToken = $state('');
  let createdTicketId = $state('');

  const STATUS_LABEL: Record<string, () => string> = {
    PENDING: m.e1_tickets_status_pending,
    OPEN: m.e1_tickets_status_open,
    CLAIMED: m.e1_tickets_status_claimed,
    CLOSED: m.e1_tickets_status_closed,
    ARCHIVED: m.e1_tickets_status_archived,
    REJECTED: m.e1_tickets_status_rejected,
  };
  let copied = $state(false);
  const trackUrl = $derived(createdToken ? `${window.location.origin}/support/track/${createdToken}` : '');
  async function copyTrackUrl() {
    try {
      await navigator.clipboard.writeText(trackUrl);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      /* presse-papiers indisponible : le lien reste affiché et sélectionnable */
    }
  }

  type TrackedTicket = {
    guildId: string;
    guildName: string;
    reason: string;
    status: string;
    messages: Array<{ id: string; authorName: string; isStaff: boolean; content: string; createdAt: string }>;
  };
  let trackedTicket = $state<TrackedTicket | null>(null);
  let replyContent = $state('');
  let replying = $state(false);

  /** Serveur de la coque publique, connu une fois la page chargée. */
  const shellGuildId = $derived(trackedTicket?.guildId ?? info?.guildId ?? '');

  async function loadPage() {
    loading = true;
    error = '';
    try {
      if (isTrackMode && trackToken) {
        const res = await publicFetch(`${API_BASE_URL}/api/public/tickets/track/${encodeURIComponent(trackToken)}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || m.pub_ticket_load_failed());
        trackedTicket = data.ticket;
      } else if (guildId) {
        const res = await publicFetch(`${API_BASE_URL}/api/public/tickets/${encodeURIComponent(guildId)}/info`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || m.pub_ticket_load_failed());
        info = data;
        if (data.ticketTypes?.length && !ticketTypeId) {
          ticketTypeId = data.ticketTypes[0].id;
        }
      }
    } catch (err) {
      error = errorMessage(err) || m.pub_ticket_load_failed();
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void loadPage();
  });

  async function submitTicket(event: SubmitEvent) {
    event.preventDefault();
    if (submitting || !info) return;
    submitting = true;
    error = '';
    try {
      const res = await publicFetch(`${API_BASE_URL}/api/public/tickets/${encodeURIComponent(info.guildId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim() || undefined,
          discordId: discordId.trim() || undefined,
          ticketTypeId: ticketTypeId || undefined,
          subject: subject.trim(),
          description: description.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || m.pub_ticket_create_failed());
      createdToken = data.trackingToken;
      createdTicketId = data.ticketId;
    } catch (err) {
      error = errorMessage(err) || m.pub_ticket_create_failed();
    } finally {
      submitting = false;
    }
  }

  async function sendReply(event: SubmitEvent) {
    event.preventDefault();
    if (replying || !trackToken || !replyContent.trim()) return;
    replying = true;
    error = '';
    try {
      const res = await publicFetch(`${API_BASE_URL}/api/public/tickets/track/${encodeURIComponent(trackToken)}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: replyContent.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || m.pub_ticket_reply_failed());
      trackedTicket = {
        ...trackedTicket!,
        messages: [...(trackedTicket?.messages ?? []), data.message],
      };
      replyContent = '';
    } catch (err) {
      error = errorMessage(err) || m.pub_ticket_reply_failed();
    } finally {
      replying = false;
    }
  }
</script>

<svelte:head><title>{pageTitle(info?.title ?? m.pub_ticket_track_title(), brandingStore.brandName)}</title></svelte:head>

{#snippet content()}
  {#if isTrackMode && trackedTicket}
    <div class="flex items-center justify-between gap-4">
      <h2 class="min-w-0 break-words text-xl font-semibold text-on-surface">{trackedTicket.reason}</h2>
      <span class="shrink-0 rounded-full bg-primary/15 px-2.5 py-1 text-xs font-semibold text-primary">
        {STATUS_LABEL[trackedTicket.status]?.() ?? trackedTicket.status}
      </span>
    </div>

    {#if error}
      <div role="alert"><Callout variant="danger">{error}</Callout></div>
    {/if}

    <SectionCard title={m.pub_ticket_messages()} icon="message-square">
      <div class="space-y-3 p-4">
        {#each trackedTicket.messages as msg (msg.id)}
          <div class="rounded-lg border border-outline-variant p-3 {msg.isStaff ? 'bg-primary/5 border-primary/25' : 'bg-surface-container-low'}">
            <div class="flex items-center justify-between gap-2 text-xs text-on-surface-variant mb-1">
              <span class="font-semibold text-on-surface">{msg.authorName} {msg.isStaff ? '· Staff' : ''}</span>
              <span>{new Date(msg.createdAt).toLocaleString(dateLocale())}</span>
            </div>
            <p class="text-sm whitespace-pre-wrap text-on-surface">{msg.content}</p>
          </div>
        {/each}

        <form onsubmit={sendReply} class="pt-3 border-t border-outline-variant space-y-3">
          <textarea
            bind:value={replyContent}
            aria-label={m.a11y_public_reply()}
            rows={3}
            required
            placeholder={m.pub_ticket_reply_ph()}
            class="w-full rounded-lg border border-field-border bg-surface-container-lowest px-3 py-2 text-sm text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-primary resize-y"
          ></textarea>
          <div class="flex justify-end">
            <Button type="submit" variant="primary" loading={replying}>{m.tkt2_send()}</Button>
          </div>
        </form>
      </div>
    </SectionCard>
  {:else if createdToken}
    <SectionCard title={m.pub_ticket_saved()} icon="check-circle">
      <div class="p-5 space-y-4">
        <Callout variant="success" title={m.pub_ticket_created({ id: createdTicketId.slice(-6) })}>
          {m.pub_ticket_keep_link()}
        </Callout>
        <div class="flex flex-wrap items-center gap-2 rounded-lg border border-outline-variant bg-surface-container-low px-3 py-2 text-xs font-mono">
          <span class="truncate flex-1 min-w-0 select-all">{trackUrl}</span>
          <Button size="sm" variant="ghost" onclick={copyTrackUrl}>{copied ? m.pwp_copied() : m.common_copy()}</Button>
          <Button size="sm" variant="primary" onclick={() => router.goto(`/support/track/${createdToken}`)}>
            {m.pub_ticket_track()}
          </Button>
        </div>
        {#if !email.trim()}
          <p class="text-xs text-on-surface-variant">{m.pub_ticket_no_email()}</p>
        {/if}
      </div>
    </SectionCard>
  {:else if info}
    <!-- La description est celle de l'embed Discord : rendue en Markdown, sinon ses ** et > s'affichaient tels quels. -->
    {#if info.description}
      <DiscordScope class="public-ticket-intro"><Markdown content={info.description} /></DiscordScope>
    {/if}

    {#if !info.enabled}
      <Callout variant="warning">{m.pub_ticket_disabled()}</Callout>
    {:else}
      {#if error}
        <div role="alert"><Callout variant="danger">{error}</Callout></div>
      {/if}
      <SectionCard title={m.pub_ticket_new()} description={m.pub_ticket_new_desc()} icon="life-buoy">
        <form onsubmit={submitTicket} class="p-5 space-y-4">
          <p class="text-xs text-on-surface-variant">{m.a11y_required_legend()}</p>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label for="sup-name" class="field-label">{m.pub_ticket_name()}</label>
              <input id="sup-name" autocomplete="name" bind:value={name} required maxlength={80} class="input w-full" placeholder={m.pub_ticket_name_ph()} />
            </div>
            <div>
              <label for="sup-email" class="field-label">{m.pub_ticket_email()}</label>
              <input id="sup-email" type="email" autocomplete="email" bind:value={email} maxlength={160} class="input w-full" placeholder={m.pub_ticket_email_ph()} />
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label for="sup-discord" class="field-label">{m.pub_ticket_discord_id()}</label>
              <input id="sup-discord" bind:value={discordId} maxlength={20} class="input w-full font-mono" placeholder={m.pub_ticket_discord_id_ph()} />
            </div>
            {#if info.ticketTypes.length > 0}
              <div>
                <label for="sup-type" class="field-label">{m.lg_col_category()}</label>
                <select id="sup-type" bind:value={ticketTypeId} class="input w-full">
                  {#each info.ticketTypes as t (t.id)}
                    <option value={t.id}>{t.name}</option>
                  {/each}
                </select>
              </div>
            {/if}
          </div>

          <div>
            <label for="sup-subject" class="field-label">{m.pub_ticket_subject()}</label>
            <input id="sup-subject" bind:value={subject} required maxlength={200} class="input w-full" placeholder={m.pub_ticket_subject_ph()} />
          </div>

          <div>
            <label for="sup-desc" class="field-label">{m.pub_ticket_description()}</label>
            <textarea
              id="sup-desc"
              bind:value={description}
              required
              rows={5}
              maxlength={4000}
              class="w-full rounded-lg border border-field-border bg-surface-container-lowest px-3 py-2 text-sm text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-primary resize-y"
              placeholder={m.pub_ticket_description_ph()}
            ></textarea>
          </div>

          <div class="flex justify-end">
            <Button type="submit" variant="primary" loading={submitting}>{m.pub_ticket_submit()}</Button>
          </div>
        </form>
      </SectionCard>
    {/if}
  {/if}
{/snippet}

{#if shellGuildId}
  <PublicShell
    serverId={shellGuildId}
    subtitle={info?.title ?? m.pub_ticket_track_title()}
    icon="life-buoy"
    guildName={info?.guildName ?? trackedTicket?.guildName}
    guildIcon={info?.iconUrl}
    width="narrow"
  >
    {@render content()}
  </PublicShell>
{:else}
  <main class="min-h-screen bg-surface px-4 py-10 text-on-surface">
    <div class="mx-auto max-w-2xl">
      {#if loading}
        <div class="flex items-center justify-center py-20 text-sm text-on-surface-variant">
          <Papicon icon="loader-2" size={18} class="mr-2 animate-spin" />
          {m.common_loading()}
        </div>
      {:else}
        <Callout variant="danger">{error || m.pub_ticket_not_found()}</Callout>
      {/if}
    </div>
  </main>
{/if}

<style>
  :global(.arcscord-discord-ui.public-ticket-intro) {
    border-radius: var(--pub-radius, 14px);
    padding: 0.875rem 1rem;
  }
</style>
