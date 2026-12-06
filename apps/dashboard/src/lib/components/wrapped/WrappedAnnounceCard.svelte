<script lang="ts">
  /**
   * Réglage de l'annonce du Wrapped par le bot : interrupteur, salon (par défaut : celui que choisit le bot),
   * aperçu du message et date d'envoi. Réservé aux administrateurs du serveur (`canManageSettings`) : sans ce droit,
   * la route répond 403 et la carte disparaît.
   */
  import { onMount } from 'svelte';
  import { ListGroup, ListRow, SectionCard, ToggleSwitch } from '../ui';
  import SearchableSelect from '../SearchableSelect.svelte';
  import { m } from '../../i18n';
  import { channelDisplayName } from '../../channelUtils';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { fetchAnnounceSettings, saveAnnounceSettings, type WrappedAnnounceSettings } from '../../api/wrapped';

  const { guildId, guildName }: { guildId: string; guildName: string } = $props();

  let settings = $state<WrappedAnnounceSettings | null>(null);
  let announced = $state(false);
  let hidden = $state(false);
  let saving = $state(false);

  // Salons où le bot peut écrire : texte et annonces seulement (le serveur refuse les autres).
  const channels = $derived(
    (dashboardStore.state.discordChannels ?? [])
      .filter((c) => !c.type || c.type === 'text' || c.type === 'announcement')
      .map((c) => ({ id: c.id, name: channelDisplayName(c) })),
  );

  onMount(async () => {
    try {
      const read = await fetchAnnounceSettings(guildId);
      settings = read.settings;
      announced = read.announced;
    } catch {
      // 403 (pas administrateur) ou erreur : on masque la carte plutôt que de montrer un réglage qui ne répond pas.
      hidden = true;
    }
  });

  async function save(patch: Partial<WrappedAnnounceSettings>) {
    if (!settings || saving) return;
    const before = settings;
    settings = { ...settings, ...patch };
    saving = true;
    try {
      settings = (await saveAnnounceSettings(guildId, patch)).settings;
    } catch {
      settings = before;
      toast.error(m.wr_announce_save_error());
    } finally {
      saving = false;
    }
  }
</script>

{#if !hidden}
  <SectionCard title={m.wr_announce_title()} description={m.wr_announce_desc()} icon="sparkles">
    {#if settings}
      <ListGroup>
        <ListRow label={m.wr_announce_toggle()} description={announced ? m.wr_announce_done() : m.wr_announce_when()}>
          <ToggleSwitch checked={settings.enabled} disabled={saving} ariaLabel={m.wr_announce_toggle()} onToggle={(next) => save({ enabled: next })} />
        </ListRow>
        {#if settings.enabled}
          <ListRow label={m.wr_announce_channel()} description={m.wr_announce_channel_desc()} stacked>
            <SearchableSelect
              id="wrapped-announce-channel"
              value={settings.channelId}
              options={channels}
              placeholder={m.wr_announce_channel_auto()}
              className="w-full"
              disabled={saving}
              onchange={(next) => save({ channelId: next })}
            />
          </ListRow>
        {/if}
      </ListGroup>

      {#if settings.enabled}
        <figure class="mt-4 rounded-lg border border-outline-variant bg-surface-container p-3.5 text-sm" aria-label={m.wr_announce_preview()}>
          <figcaption class="mb-2 text-xs font-semibold text-on-surface-variant">{m.wr_announce_preview()}</figcaption>
          <p class="font-semibold text-on-surface">{m.wr_announce_msg_title({ guild: guildName })}</p>
          <p class="mt-1 text-on-surface-variant">{m.wr_announce_msg_body()}</p>
          <span class="mt-2.5 inline-block rounded-md bg-surface-container-high px-2.5 py-1 text-xs font-semibold">{m.wr_announce_msg_button()}</span>
        </figure>
      {/if}
    {:else}
      <p class="text-sm text-on-surface-variant">{m.wr_loading()}</p>
    {/if}
  </SectionCard>
{/if}
