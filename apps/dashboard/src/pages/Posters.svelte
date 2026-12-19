<script lang="ts">
  /** Affiches d'événement : le même outil que dans le Planning, en pleine page. */
  import { m } from '../lib/i18n';
  import { authStore } from '../lib/stores/auth.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import EventPoster from '../lib/components/planning/EventPoster.svelte';
  import { SectionCard } from '../lib/components/ui';
</script>

<ModulePage title={m.event_poster_title()} description={m.event_poster_desc()} icon="camera" featureKey="absences">
  <SectionCard title={m.studio_preview()}>
    <!-- Les réglages sont rangés par serveur : on remonte l'outil quand il change. -->
    {#key authStore.selectedGuildId}<EventPoster initialMonth={new Date()} />{/key}
  </SectionCard>
</ModulePage>
