<script lang="ts">
  /**
   * Deux fiches membres cote a cote, ouvertes depuis la selection de la liste.
   * La colonne qui l'emporte sur une ligne est mise en avant ; une valeur
   * inconnue s'affiche « --- » et ne designe personne.
   */
  import Modal from '../Modal.svelte';
  import Papicon from '../Papicon.svelte';
  import { fetchMemberSummary } from '../../api';
  import { memberAvatarSrc } from '../../discordMedia';
  import { m, dateLocale } from '../../i18n';
  import {
    buildMemberComparison,
    type ComparisonRow,
    type CompareMember,
    type ComparisonSection,
    type ComparisonSide,
  } from '../../memberComparison';

  let { open = $bindable(false), members, onClose = () => {} } = $props<{
    open?: boolean;
    members: [CompareMember, CompareMember];
    onClose?: () => void;
  }>();

  let loading = $state(false);
  let sides = $state<[ComparisonSide, ComparisonSide] | null>(null);
  let requestId = 0;

  async function loadSide(member: CompareMember): Promise<ComparisonSide> {
    const res = await fetchMemberSummary(member.id).catch(() => null);
    return {
      joinedAt: member.guildJoinedAt,
      lastSeenAt: member.lastSeenAt,
      messageCount: member.messageCount,
      summary: res?.summary ?? null,
      insights: res?.insights ?? null,
    };
  }

  $effect(() => {
    if (!open) return;
    const [a, b] = members;
    const current = ++requestId;
    loading = true;
    sides = null;
    void Promise.all([loadSide(a), loadSide(b)]).then((loaded) => {
      if (current !== requestId) return;
      sides = loaded;
      loading = false;
    });
  });

  const rows = $derived(sides ? buildMemberComparison(sides[0], sides[1]) : []);

  const SECTIONS: ComparisonSection[] = ['activity', 'progress', 'community', 'moderation'];
  const SIDES = ['a', 'b'] as const;

  function sectionTitle(section: ComparisonSection) {
    switch (section) {
      case 'activity': return m.mb_cmp_section_activity();
      case 'progress': return m.mb_cmp_section_progress();
      case 'community': return m.mb_cmp_section_community();
      case 'moderation': return m.mb_cmp_section_moderation();
    }
  }

  function rowLabel(key: string) {
    switch (key) {
      case 'joined': return m.mb_cmp_joined();
      case 'last_seen': return m.mb_cmp_last_seen();
      case 'messages': return m.mb_cmp_messages();
      case 'messages_90d': return m.mb_cmp_messages_90d();
      case 'voice_90d': return m.mb_cmp_voice_90d();
      case 'active_days_90d': return m.mb_cmp_active_days_90d();
      case 'level': return m.mb_cmp_level();
      case 'reputation': return m.mb_cmp_reputation();
      case 'balance': return m.mb_cmp_balance();
      case 'invites_kept': return m.mb_cmp_invites_kept();
      case 'suggestions': return m.mb_cmp_suggestions();
      case 'tickets': return m.mb_cmp_tickets();
      case 'giveaway_wins': return m.mb_cmp_giveaway_wins();
      case 'active_sanctions': return m.mb_cmp_active_sanctions();
      case 'warns': return m.mb_cmp_warns();
      default: return key;
    }
  }

  function formatValue(row: ComparisonRow, value: number | null) {
    if (value === null) return '---';
    if (row.kind === 'date') {
      return new Date(value).toLocaleDateString(dateLocale(), { day: '2-digit', month: 'short', year: 'numeric' });
    }
    return value.toLocaleString(dateLocale());
  }

  const name = (member: CompareMember) => member.displayName || member.username || member.id;
</script>

<Modal bind:open {onClose} title={m.mb_cmp_title()} size="lg">
  <table class="w-full text-sm">
    <caption class="sr-only">{m.mb_cmp_caption({ a: name(members[0]), b: name(members[1]) })}</caption>
    <thead>
      <tr>
        <td></td>
        {#each members as member (member.id)}
          <th scope="col" class="px-3 pb-4 text-left align-bottom">
            <a href={`/members/${member.id}`} class="group flex items-center gap-2" onclick={() => onClose()}>
              <img
                src={memberAvatarSrc(member.avatarUrl, name(member), member.id)}
                alt=""
                class="h-9 w-9 shrink-0 rounded-full object-cover"
              />
              <span class="min-w-0">
                <span class="block truncate font-semibold text-on-surface group-hover:text-primary">{name(member)}</span>
                <span class="block truncate text-xs font-normal text-on-surface-variant">{m.mb_cmp_open_profile()}</span>
              </span>
            </a>
          </th>
        {/each}
      </tr>
    </thead>
    {#if loading}
      <tbody>
        <tr>
          <td colspan="3" class="py-10 text-center text-on-surface-variant">
            <span class="inline-flex items-center gap-2"><Papicon icon="loader" size={14} class="animate-spin" />{m.mb_cmp_loading()}</span>
          </td>
        </tr>
      </tbody>
    {:else}
      {#each SECTIONS as section (section)}
        <tbody>
          <tr>
            <th scope="rowgroup" colspan="3" class="pb-1 pt-4 text-left text-2xs font-semibold uppercase tracking-wide text-on-surface-variant">
              {sectionTitle(section)}
            </th>
          </tr>
          {#each rows.filter((r) => r.section === section) as row (row.key)}
            <tr class="border-t border-outline-variant/10">
              <th scope="row" class="py-2 pr-3 text-left font-normal text-on-surface-variant">{rowLabel(row.key)}</th>
              {#each SIDES as sideKey (sideKey)}
                <td class={`px-3 py-2 tabular-nums ${row.best === sideKey ? 'font-semibold text-primary' : 'text-on-surface'}`}>
                  {formatValue(row, sideKey === 'a' ? row.a : row.b)}
                  {#if row.best === sideKey}<span class="sr-only"> {m.mb_cmp_best()}</span>{/if}
                </td>
              {/each}
            </tr>
          {/each}
        </tbody>
      {/each}
    {/if}
  </table>
  {#if !loading && sides && (!sides[0].insights || !sides[1].insights)}
    <p class="mt-4 text-xs text-on-surface-variant">{m.mb_cmp_partial()}</p>
  {/if}
</Modal>
