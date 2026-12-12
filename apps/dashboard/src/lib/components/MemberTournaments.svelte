<!--
  Parcours du membre connecté dans les tournois, serveur par serveur (espace `/me`) :
  son bilan, puis ses derniers tournois avec sa place, chacun ouvrant son tableau public.
  La section disparaît tant qu'il n'a joué à aucun tournoi.
-->
<script lang="ts">
  import { API_BASE_URL, authorizedFetch } from '../api/client';
  import { m, dateLocale } from '../i18n';
  import { ListGroup, ListRow } from './ui';

  type Totals = { played: number; titles: number; podiums: number; wins: number; losses: number };
  type Entry = { tournamentId: string; title: string; status: string; placement: number | null; wins: number; losses: number; date: string | null; path: string };
  type Guild = { guildId: string; guildName: string; totals: Totals; tournaments: Entry[] };

  let guilds = $state<Guild[]>([]);

  const dateFormat = $derived(new Intl.DateTimeFormat(dateLocale(), { dateStyle: 'medium' }));

  $effect(() => {
    void load();
  });

  async function load() {
    try {
      const response = await authorizedFetch(`${API_BASE_URL}/api/user/me/tournaments`);
      if (!response.ok) return;
      guilds = (await response.json()).guilds as Guild[];
    } catch {
      // Section facultative : le reste de l'espace membre reste utilisable.
    }
  }

  function standing(entry: Entry): string {
    if (entry.status === 'REGISTRATION') return m.me_trn_registered();
    if (entry.placement === null) return m.me_trn_in_play();
    return m.me_trn_placement({ place: entry.placement });
  }

  function details(entry: Entry): string {
    const record = entry.status === 'REGISTRATION' ? '' : m.me_trn_record({ wins: entry.wins, losses: entry.losses });
    const date = entry.date ? dateFormat.format(new Date(entry.date)) : '';
    return [standing(entry), record, date].filter(Boolean).join(' · ');
  }

  const iconFor = (entry: Entry) => (entry.placement === 1 ? 'trophy' : 'flag');
</script>

{#each guilds as guild (guild.guildId)}
  <ListGroup
    title={m.me_trn_title({ server: guild.guildName })}
    footer={m.me_trn_totals({ played: guild.totals.played, titles: guild.totals.titles, podiums: guild.totals.podiums, wins: guild.totals.wins, losses: guild.totals.losses })}
  >
    {#each guild.tournaments as entry (entry.tournamentId)}
      <ListRow icon={iconFor(entry)} label={entry.title} description={details(entry)} href={entry.path} external />
    {/each}
  </ListGroup>
{/each}
