<!-- Les tournois sont un type d'événement : les deux pages partagent ces onglets. -->
<script lang="ts">
  import { router } from 'tinro';
  import Tabs from '../ui/Tabs.svelte';
  import { m } from '../../i18n';

  const { active }: { active: 'events' | 'tournaments' } = $props();
</script>

<Tabs
  label={m.nav_events()}
  {active}
  onchange={(id) => router.goto(`/${id}`)}
  tabs={[
    { id: 'events', label: m.nav_events(), icon: 'Zap' },
    { id: 'tournaments', label: m.nav_tournaments(), icon: 'Trophy' },
  ]}
/>
