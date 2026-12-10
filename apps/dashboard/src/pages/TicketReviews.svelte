<script lang="ts">
  import ModulePage from '../lib/components/ModulePage.svelte';
  import TicketSatisfactionTab from '../lib/components/tickets/TicketSatisfactionTab.svelte';
  import { m } from '../lib/i18n';
</script>

<!-- Avis de satisfaction pour qui voit le salon où ils sont republiés, sans la section Tickets. -->
<ModulePage title={m.nav_ticket_reviews()} icon="star" featureKey="ticket_reviews">
  <TicketSatisfactionTab />
</ModulePage>
