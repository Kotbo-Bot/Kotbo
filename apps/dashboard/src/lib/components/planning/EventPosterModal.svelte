<!--
  Export du calendrier des évènements en image, depuis le Planning.
-->
<script lang="ts">
  import { m } from '../../i18n';
  import { Button, Modal } from '../ui';
  import EventPoster from './EventPoster.svelte';

  let { open = $bindable(false), initialMonth }: { open?: boolean; initialMonth: Date } = $props();
</script>

<Modal bind:open title={m.event_poster_title()} subtitle={m.event_poster_desc()} size="xl">
  {#if open}<EventPoster {initialMonth} />{/if}

  {#snippet footer()}
    <Button variant="ghost" onclick={() => (open = false)}>{m.event_poster_close()}</Button>
  {/snippet}
</Modal>
