<!--
  Partage d'une transcription : lien public à jeton (désactivé par défaut,
  expiration au choix, connexion Discord en option, révocable), export JSON ou
  HTML, envoi dans un salon.
-->
<script lang="ts">
  import { dateLocale, m } from '../../i18n';
  import {
    downloadTranscriptExport,
    postTranscriptToChannel,
    shareTranscript,
    unshareTranscript,
    type ShareExpiry,
    type TranscriptMeta,
  } from '../../api';
  import { channelDisplayName } from '../../channelUtils';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { toast } from '../../stores/toast.svelte';
  import Modal from '../Modal.svelte';
  import SearchableSelect from '../SearchableSelect.svelte';
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import { Button, ListGroup, ListRow, Segmented } from '../ui';

  let { open = $bindable(false), meta, canWrite, onchanged }: {
    open: boolean;
    meta: TranscriptMeta;
    canWrite: boolean;
    onchanged: () => void;
  } = $props();

  let expiresIn = $state<ShareExpiry>('7d');
  let requireLogin = $state(true);
  let link = $state<{ url: string; expiresAt: string | null } | null>(null);
  let busy = $state(false);
  let channelId = $state<string | null>(null);

  // Le lien déjà actif de la transcription l'emporte tant qu'on n'en crée pas un autre.
  $effect(() => {
    link = meta.share ? { url: meta.share.url, expiresAt: meta.share.expiresAt } : null;
  });

  const channels = $derived((dashboardStore.state.discordChannels || []).map((c) => ({ id: c.id, name: channelDisplayName(c) })));
  const fileName = $derived((meta.title || meta.id).replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 60));

  async function createLink() {
    busy = true;
    try {
      const result = await shareTranscript(meta.id, { expiresIn, requireLogin });
      if (result) {
        link = { url: result.url, expiresAt: result.expiresAt };
        onchanged();
      }
    } catch {
      toast.error(m.tl_err_share());
    } finally {
      busy = false;
    }
  }

  async function revoke() {
    busy = true;
    try {
      if (await unshareTranscript(meta.id)) {
        link = null;
        onchanged();
      }
    } finally {
      busy = false;
    }
  }

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      toast.success(m.tkr2_link_copied());
    } catch {
      toast.error(m.tkr2_link_copy_failed());
    }
  }

  async function exportAs(format: 'json' | 'html') {
    busy = true;
    try {
      if (!(await downloadTranscriptExport(meta.id, format, fileName))) toast.error(m.tl_err_export());
    } catch {
      toast.error(m.tl_err_export());
    } finally {
      busy = false;
    }
  }

  async function post() {
    if (!channelId) return;
    busy = true;
    try {
      await postTranscriptToChannel(meta.id, channelId);
    } finally {
      busy = false;
    }
  }
</script>

<Modal bind:open title={m.tl_share_title()} size="md" aboveCase>
  <div class="flex flex-col gap-4">
    {#if canWrite}
      <ListGroup title={m.tl_share_link()} footer={m.tl_share_link_hint()}>
        {#if link}
          <ListRow label={link.url} description={link.expiresAt ? m.tl_share_expires_on({ date: new Date(link.expiresAt).toLocaleString(dateLocale()) }) : m.tl_share_never_expires()}>
            <Button size="sm" icon="copy" onclick={copyLink}>{m.tkr2_copy_link()}</Button>
            <Button size="sm" variant="danger" icon="x" disabled={busy} onclick={revoke}>{m.tl_share_revoke()}</Button>
          </ListRow>
        {:else}
          <ListRow label={m.tl_share_expiry()} stacked>
            <Segmented
              label={m.tl_share_expiry()}
              options={[
                { value: '24h', label: m.tl_exp_24h() },
                { value: '7d', label: m.tl_exp_7d() },
                { value: '30d', label: m.tl_exp_30d() },
                { value: 'never', label: m.tl_exp_never() },
              ]}
              value={expiresIn}
              onchange={(next) => (expiresIn = next)}
              stretch
            />
          </ListRow>
          <ListRow label={m.tl_share_require_login()} description={m.tl_share_require_login_desc()}>
            <ToggleSwitch checked={requireLogin} onToggle={(next) => (requireLogin = next)} ariaLabel={m.tl_share_require_login()} />
          </ListRow>
          <ListRow label={m.tl_share_create()}>
            <Button size="sm" variant="primary" icon="link" loading={busy} onclick={createLink}>{m.tl_share_create()}</Button>
          </ListRow>
        {/if}
      </ListGroup>
    {/if}

    <ListGroup title={m.tl_export_title()}>
      <ListRow label="JSON" description={m.tl_export_json_desc()}>
        <Button size="sm" icon="download" disabled={busy} onclick={() => exportAs('json')}>{m.tl_export_download()}</Button>
      </ListRow>
      <ListRow label="HTML" description={m.tl_export_html_desc()}>
        <Button size="sm" icon="download" disabled={busy} onclick={() => exportAs('html')}>{m.tl_export_download()}</Button>
      </ListRow>
    </ListGroup>

    {#if canWrite}
      <ListGroup title={m.tl_post_title()}>
        <ListRow label={m.tl_post_channel()} stacked>
          <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div class="min-w-0 flex-1">
              <SearchableSelect bind:value={channelId} options={channels} placeholder={m.lg_select_channel_ph()} />
            </div>
            <Button variant="primary" icon="send" loading={busy} disabled={!channelId} onclick={post}>{m.tl_post_send()}</Button>
          </div>
        </ListRow>
      </ListGroup>
    {/if}
  </div>
</Modal>
