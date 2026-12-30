<!--
  Sanctions du membre connecté, serveur par serveur (espace `/me`).
  La section disparaît tant qu'il n'en a aucune.
-->
<script lang="ts">
  import { API_BASE_URL, authorizedFetch } from '../api/client';
  import { m, dateLocale } from '../i18n';
  import { durationLabel, typeLabel } from '../sanctions/formatters';
  import { ListGroup, ListRow } from './ui';

  type Sanction = { id: string; type: string; weight: number; reason: string | null; durationSeconds: number | null; expiresAt: string | null; createdAt: string; active: boolean };
  type Guild = { guildId: string; guildName: string; sanctions: Sanction[] };

  let guilds = $state<Guild[]>([]);

  const dateFormat = $derived(new Intl.DateTimeFormat(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' }));

  $effect(() => {
    void load();
  });

  async function load() {
    try {
      const response = await authorizedFetch(`${API_BASE_URL}/api/user/me/sanctions`);
      if (!response.ok) return;
      guilds = (await response.json()).guilds as Guild[];
    } catch {
      // Section facultative : le reste de l'espace membre reste utilisable.
    }
  }

  function details(sanction: Sanction): string {
    return [
      sanction.reason ?? m.me_sanctions_reason_hidden(),
      dateFormat.format(new Date(sanction.createdAt)),
      sanction.durationSeconds ? durationLabel(sanction.durationSeconds) : '',
      sanction.expiresAt ? m.me_sanctions_expires({ date: dateFormat.format(new Date(sanction.expiresAt)) }) : '',
      sanction.active ? m.me_sanctions_active() : m.me_sanctions_ended(),
    ].filter(Boolean).join(' · ');
  }
</script>

{#each guilds as guild (guild.guildId)}
  <ListGroup title={m.me_sanctions_title({ server: guild.guildName })}>
    {#each guild.sanctions as sanction (sanction.id)}
      <ListRow label={typeLabel(sanction.type, sanction.weight)} description={details(sanction)} />
    {/each}
  </ListGroup>
{/each}
