<!-- Réponses du support : les réponses types du staff, et les articles de la base de connaissances. -->
<script lang="ts">
  import { m } from '../../i18n';
  import { Segmented } from '../ui';
  import TicketMacros from './TicketMacros.svelte';
  import TicketArticles from './TicketArticles.svelte';

  const { refreshToken = 0, ticketTypes = [] }: { refreshToken?: number; ticketTypes?: Array<{ id: string; label: string }> } = $props();

  let section = $state<'macros' | 'articles'>('macros');
</script>

<div class="space-y-4">
  <Segmented
    label={m.kbl_seg_label()}
    value={section}
    onchange={(v) => (section = v)}
    options={[
      { value: 'macros', label: m.kbl_seg_macros(), icon: 'zap' },
      { value: 'articles', label: m.kbl_seg_articles(), icon: 'file-text' },
    ]}
  />
  {#if section === 'macros'}
    <TicketMacros {refreshToken} {ticketTypes} />
  {:else}
    <TicketArticles {refreshToken} {ticketTypes} />
  {/if}
</div>
