<script lang="ts">
  /**
   * « Envoyer sur Discord » : trois voies. Un salon d'un serveur où Kotbo est présent (serveur, salon, mot facultatif),
   * n'importe quel serveur (autorisation Discord, qui demande lui-même le salon) ou un MP. Le message posté contient le
   * lien de la page publique : Discord le déplie avec l'aperçu. Un Wrapped membre pas encore partagé devient public par
   * lien à l'envoi, d'où la confirmation explicite.
   */
  import { publicOrigin } from '../../publicPaths';
  import type { WrappedShareState } from '@kotbo/contracts';
  import { Button, ListGroup, ListRow, Modal } from '../ui';
  import SearchableSelect from '../SearchableSelect.svelte';
  import { m, dynamicMessage } from '../../i18n';
  import { toast } from '../../stores/toast.svelte';
  import {
    fetchDiscordTargets, sendToDiscord, sendToDiscordDm, setServerVisibility, shareUrl, startDiscordWebhook,
    WRAPPED_DISCORD_MESSAGE_MAX, type WrappedDiscordKind, type WrappedDiscordTargets,
  } from '../../api/wrapped';
  import { clampMessage, discordErrorKey } from '../../wrapped/discordSend';
  import { resolveGuildIconSrc } from '../../discordMedia';

  let {
    open = $bindable(false),
    kind,
    guildId,
    share,
    visibility,
    canManageVisibility = false,
    onvisibility,
  }: {
    open: boolean;
    kind: WrappedDiscordKind;
    guildId: string;
    share: WrappedShareState | null;
    visibility: { publicEnabled: boolean } | null;
    canManageVisibility?: boolean;
    /** Le serveur est devenu public pendant l'envoi : la feuille de partage met son interrupteur à jour. */
    onvisibility?: (visibility: { publicEnabled: boolean }) => void;
  } = $props();

  type View = 'choose' | 'channel' | 'webhook' | 'dm';
  let view = $state<View>('choose');
  let targets = $state<WrappedDiscordTargets | null>(null);
  let loadingTargets = $state(false);
  let targetsFailed = $state(false);
  let targetGuildId = $state<string | null>(null);
  let channelId = $state<string | null>(null);
  let message = $state('');
  let confirmed = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let sent = $state<{ messageUrl: string | null } | null>(null);

  // Ce qui doit être confirmé avant l'envoi : le lien public d'un Wrapped membre, ou la version publique d'un serveur.
  const needsPublic = $derived(kind === 'member' ? !share?.shared : !visibility?.publicEnabled);
  const blockedServer = $derived(kind === 'server' && needsPublic && !canManageVisibility);
  const ready = $derived(!blockedServer && (!needsPublic || confirmed));
  const target = $derived(targets?.guilds.find((g) => g.id === targetGuildId) ?? null);
  const link = $derived(kind === 'member' ? (share?.token ? shareUrl(share.token) : `${publicOrigin()}/w/…`) : `${publicOrigin()}/w/s/${guildId}`);
  const guildOptions = $derived((targets?.guilds ?? []).map((g) => ({ id: g.id, name: g.name })));
  const channelOptions = $derived((target?.channels ?? []).map((c) => ({ id: c.id, name: `${c.announcement ? '📢' : '#'} ${c.name}` })));

  async function loadTargets() {
    if (targets || loadingTargets) return;
    loadingTargets = true;
    targetsFailed = false;
    try {
      targets = await fetchDiscordTargets();
      targetGuildId = targets.guilds.find((g) => g.id === guildId)?.id ?? targets.guilds[0]?.id ?? null;
    } catch {
      targetsFailed = true;
    } finally {
      loadingTargets = false;
    }
  }

  $effect(() => {
    if (!open) return;
    view = 'choose'; error = null; sent = null; confirmed = false;
    void loadTargets();
  });

  function pick(next: View) {
    view = next;
    error = null;
    sent = null;
    if (next === 'channel') void loadTargets();
  }
  $effect(() => {
    // Un autre serveur : son premier salon.
    if (target && !target.channels.some((c) => c.id === channelId)) channelId = target.channels[0]?.id ?? null;
  });

  const messageOf = (err: unknown) => dynamicMessage(discordErrorKey((err as { code?: string } | null)?.code)) ?? m.wr_dc_err_unknown();

  /** Le serveur n'accepte l'envoi d'un Wrapped serveur que s'il est public : un admin peut l'activer d'ici. */
  async function ensurePublicServer(): Promise<boolean> {
    if (kind !== 'server' || visibility?.publicEnabled) return true;
    const response = await setServerVisibility(guildId, { publicEnabled: true });
    onvisibility?.(response.visibility);
    return true;
  }

  async function run(action: () => Promise<void>) {
    if (busy || !ready) return;
    busy = true;
    error = null;
    try {
      await ensurePublicServer();
      await action();
    } catch (err) {
      error = messageOf(err);
    } finally {
      busy = false;
    }
  }

  const sendChannel = () => run(async () => {
    if (!targetGuildId || !channelId) return;
    const response = await sendToDiscord({ kind, guildId, targetGuildId, channelId, message: message.trim() || undefined, confirmPublic: needsPublic ? true : undefined });
    sent = { messageUrl: response.messageUrl };
    toast.success(m.wr_dc_sent());
  });
  const sendDm = () => run(async () => {
    await sendToDiscordDm({ kind, guildId, confirmPublic: needsPublic ? true : undefined });
    sent = { messageUrl: null };
    toast.success(m.wr_dc_sent_dm());
  });
  const goWebhook = () => run(async () => {
    const { url } = await startDiscordWebhook({ kind, guildId, message: message.trim() || undefined, confirmPublic: needsPublic ? true : undefined });
    window.location.assign(url);
  });
</script>

{#snippet consent()}
  {#if blockedServer}
    <p class="text-sm text-on-surface-variant">{m.wr_dc_server_admin_only()}</p>
  {:else if needsPublic}
    <label class="flex items-start gap-2.5 rounded-lg border border-outline-variant p-3 text-sm">
      <input type="checkbox" class="mt-0.5 h-4 w-4" bind:checked={confirmed} />
      <span>{kind === 'member' ? m.wr_dc_confirm_member() : m.wr_dc_confirm_server()}</span>
    </label>
  {/if}
{/snippet}

{#snippet messageField()}
  <div class="grid gap-1.5">
    <label class="text-sm font-semibold" for="wr-dc-message">{m.wr_dc_message()}</label>
    <textarea id="wr-dc-message" class="input" rows="2" maxlength={WRAPPED_DISCORD_MESSAGE_MAX} placeholder={m.wr_dc_message_ph()} bind:value={message} oninput={() => (message = clampMessage(message))}></textarea>
    <span class="text-xs text-on-surface-variant" aria-live="polite">{message.length} / {WRAPPED_DISCORD_MESSAGE_MAX}</span>
  </div>
{/snippet}

<Modal bind:open title={m.wr_dc_title()} subtitle={view === 'choose' ? m.wr_dc_sub() : undefined} size="md" onClose={() => (open = false)}>
  {#if sent}
    <div class="grid gap-3" aria-live="polite">
      <p class="font-semibold">{sent.messageUrl ? m.wr_dc_sent() : m.wr_dc_sent_dm()}</p>
      <div class="flex flex-wrap gap-2">
        {#if sent.messageUrl}<a class="btn btn-primary btn-sm" href={sent.messageUrl} target="_blank" rel="noopener noreferrer">{m.wr_dc_view_message()}</a>{/if}
        <Button size="sm" onclick={() => (open = false)}>{m.wr_dc_close()}</Button>
      </div>
    </div>
  {:else if view === 'choose'}
    <ListGroup>
      <ListRow label={m.wr_dc_channel()} description={m.wr_dc_channel_desc()} onclick={() => pick('channel')} />
      {#if targets?.webhookEnabled !== false}
        <ListRow label={m.wr_dc_any()} description={m.wr_dc_any_desc()} onclick={() => pick('webhook')} />
      {/if}
      <ListRow label={m.wr_dc_dm()} description={m.wr_dc_dm_desc()} onclick={() => pick('dm')} />
    </ListGroup>
  {:else}
    <div class="grid gap-4">
      <div><Button size="sm" variant="ghost" icon="arrow-left" onclick={() => (view = 'choose')}>{m.wr_dc_back()}</Button></div>

      {#if view === 'channel'}
        {#if loadingTargets}
          <p class="text-sm text-on-surface-variant" aria-live="polite">{m.wr_loading()}</p>
        {:else if targetsFailed}
          <p class="text-sm text-error" role="alert">{m.wr_dc_err_unknown()}</p>
          <div><Button size="sm" onclick={() => { targetsFailed = false; void loadTargets(); }}>{m.wr_retry()}</Button></div>
        {:else if !targets?.guilds.length}
          <p class="text-sm text-on-surface-variant">{m.wr_dc_no_target()}</p>
        {:else}
          <div class="grid gap-1.5">
            <label class="text-sm font-semibold" for="wr-dc-guild">{m.wr_dc_server()}</label>
            <div class="flex items-center gap-2">
              {#if target}{@const icon = resolveGuildIconSrc(target.id, target.iconUrl)}{#if icon}<img src={icon} alt="" width="28" height="28" class="rounded-lg" />{/if}{/if}
              <div class="min-w-0 flex-1"><SearchableSelect id="wr-dc-guild" bind:value={targetGuildId} options={guildOptions} clearable={false} className="w-full" /></div>
            </div>
          </div>
          <div class="grid gap-1.5">
            <label class="text-sm font-semibold" for="wr-dc-channel">{m.wr_dc_channel_label()}</label>
            <SearchableSelect id="wr-dc-channel" bind:value={channelId} options={channelOptions} clearable={false} className="w-full" />
          </div>
          {@render messageField()}
          <figure class="rounded-lg border border-outline-variant bg-surface-container p-3 text-sm" aria-label={m.wr_announce_preview()}>
            <figcaption class="mb-1 text-xs font-semibold text-on-surface-variant">{m.wr_announce_preview()}</figcaption>
            {#if message.trim()}<p class="break-words">{message.trim()}</p>{/if}
            <p class="break-all text-primary underline">{link}</p>
          </figure>
          {@render consent()}
          <Button variant="primary" loading={busy} disabled={!ready || !channelId} onclick={sendChannel}>{m.wr_dc_send()}</Button>
        {/if}

      {:else if view === 'webhook'}
        <p class="text-sm text-on-surface-variant">{m.wr_dc_any_explain()}</p>
        {@render messageField()}
        {@render consent()}
        <Button variant="primary" loading={busy} disabled={!ready} onclick={goWebhook}>{m.wr_dc_authorize()}</Button>

      {:else}
        <p class="text-sm text-on-surface-variant">{m.wr_dc_dm_explain()}</p>
        {@render consent()}
        <Button variant="primary" loading={busy} disabled={!ready} onclick={sendDm}>{m.wr_dc_send_dm()}</Button>
      {/if}

      {#if error}<p class="text-sm text-error" role="alert">{error}</p>{/if}
    </div>
  {/if}
</Modal>
