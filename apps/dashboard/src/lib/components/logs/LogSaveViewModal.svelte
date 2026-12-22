<!-- Fenêtre « Enregistrer la vue » : un nom, qui la voit, et le jour choisi ou non. -->
<script lang="ts">
  import { m } from '../../i18n';
  import Modal from '../Modal.svelte';
  import LogSwitchRow from './LogSwitchRow.svelte';
  import { Button, Field } from '../ui';
  import LogSegmented from './LogSegmented.svelte';
  import type { LogViewVisibility } from '../../logs/types';

  let {
    open = $bindable(false),
    context,
    dayLabel,
    sharing,
    busy = false,
    onsave,
  }: {
    open?: boolean;
    /** Résumé des filtres de la vue, affiché sous le titre. */
    context: string;
    /** Jour choisi dans la bande : propose de le garder dans la vue. `null` sinon. */
    dayLabel: string | null;
    /** Faux tant que le serveur ne sait pas partager les vues : seule « Privée » existe alors. */
    sharing: boolean;
    busy?: boolean;
    onsave: (v: { name: string; visibility: LogViewVisibility; keepDay: boolean }) => void;
  } = $props();

  let name = $state('');
  let visibility = $state<LogViewVisibility>('me');
  let keepDay = $state(false);
  let was = false;
  $effect(() => {
    if (open && !was) {
      name = '';
      visibility = 'me';
      keepDay = false;
    }
    was = open;
  });
  const valid = $derived(name.trim().length > 0);
</script>

<Modal bind:open title={m.lgj_view_modal_title()} subtitle={context} size="sm">
  <div class="flex flex-col gap-4">
    <Field label={m.lgj_view_name()}>
      {#snippet children(id)}
        <input {id} class="input" maxlength="60" placeholder={m.lgj_view_name_ph()} bind:value={name} onkeydown={(e) => e.key === 'Enter' && valid && onsave({ name: name.trim(), visibility, keepDay })} />
      {/snippet}
    </Field>
    {#if sharing}
      <div class="flex flex-col gap-2">
        <span class="text-xs font-bold text-on-surface-variant">{m.lgj_view_visibility()}</span>
        <LogSegmented
          label={m.lgj_view_visibility()}
          value={visibility}
          onchange={(v) => (visibility = v)}
          options={[
            { value: 'me', label: m.lgj_vis_private() },
            { value: 'team', label: m.lgj_vis_team() },
            { value: 'link', label: m.lgj_vis_link() },
          ]}
        />
      </div>
    {/if}
    {#if dayLabel}
      <LogSwitchRow checked={keepDay} onchange={(v) => (keepDay = v)} label={m.lgj_view_keep_day({ day: dayLabel })} />
    {/if}
  </div>
  {#snippet footer()}
    <Button onclick={() => (open = false)}>{m.common_cancel()}</Button>
    <Button variant="primary" disabled={!valid} loading={busy} onclick={() => onsave({ name: name.trim(), visibility, keepDay })}>{m.common_save()}</Button>
  {/snippet}
</Modal>
