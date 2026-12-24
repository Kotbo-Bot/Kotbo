<!--
  Menu « Vues » : les vues enregistrées par moi et partagées avec l'équipe,
  enregistrer ou mettre à jour la vue courante, copier son lien.
-->
<script lang="ts">
  import { m } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import LogPopover from './LogPopover.svelte';
  import type { LogSavedView } from '../../logs/types';

  let {
    views,
    current,
    dirty,
    unsaved,
    onpick,
    oncopy,
    onsave,
    onupdate,
    oncopycurrent,
    onreset,
  }: {
    views: LogSavedView[];
    current: LogSavedView | null;
    dirty: boolean;
    /** La page porte des filtres qui ne sont dans aucune vue. */
    unsaved: boolean;
    onpick: (view: LogSavedView) => void;
    oncopy: (view: LogSavedView) => void;
    onsave: () => void;
    onupdate: () => void;
    oncopycurrent: () => void;
    onreset: () => void;
  } = $props();

  let open = $state(false);
  const mine = $derived(views.filter((v) => v.mine));
  const shared = $derived(views.filter((v) => !v.mine));
  const groups = $derived([
    { title: m.lgj_views_mine(), items: mine },
    { title: m.lgj_views_shared(), items: shared },
  ].filter((g) => g.items.length));
  const label = $derived(current ? current.name : unsaved ? m.lgj_view_unsaved() : m.lgj_view_all());
</script>

<LogPopover bind:open label={m.lgj_views_menu()} align="start">
  {#snippet trigger({ toggle, open })}
    <button type="button" class="inline-flex h-10 items-center gap-2 rounded-full border border-outline-variant bg-surface-container-lowest px-4 text-sm font-semibold text-on-surface" aria-haspopup="menu" aria-expanded={open} data-tip={m.lgj_views_tip()} data-tip-pos="b" onclick={toggle}>
      <Papicon icon="bookmark" size={16} />
      <span class="max-w-48 truncate">{label}</span>
      {#if dirty}<span class="lgj-tag lgj-tag--warn">{m.lgj_view_modified()}</span>{/if}
      <Papicon icon="chevron-down" size={16} />
    </button>
  {/snippet}
  {#snippet children({ close })}
    <div class="min-w-80">
      {#each groups as g (g.title)}
        <div class="lgj-menu-title">{g.title}</div>
        {#each g.items as v (v.id)}
          <div class="flex items-center gap-0.5">
            <button type="button" role="menuitemradio" aria-checked={current?.id === v.id} class="lgj-item min-w-0 flex-1" onclick={() => { onpick(v); close(); }}>
              <span class="w-3.5 font-extrabold text-primary" aria-hidden="true">{current?.id === v.id ? '✓' : ''}</span>
              <span class="min-w-0 flex-1 truncate">{v.name}</span>
              {#if v.visibility === 'link'}<span class="lgj-tag">{m.lgj_vis_link()}</span>{/if}
              {#if !v.mine && v.owner}<span class="text-xs text-on-surface-variant">{v.owner}</span>{/if}
            </button>
            <button type="button" role="menuitem" class="flex h-9 w-9 flex-none items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container" aria-label={m.lgj_copy_view_link_named({ name: v.name })} data-tip={m.lgj_copy_link()} data-tip-pos="r" onclick={() => { oncopy(v); close(); }}>
              <Papicon icon="link" size={15} />
            </button>
          </div>
        {/each}
      {/each}
      <div class="mt-1.5 border-t border-outline-variant pt-1.5">
        <button type="button" role="menuitem" class="lgj-item" onclick={() => { close(); onsave(); }}><Papicon icon="plus" size={16} />{m.lgj_view_save()}</button>
        {#if current && dirty && current.mine}
          <button type="button" role="menuitem" class="lgj-item" onclick={() => { close(); onupdate(); }}><Papicon icon="refresh-cw" size={16} />{m.lgj_view_update({ name: current.name })}</button>
        {/if}
        <button type="button" role="menuitem" class="lgj-item" onclick={() => { close(); oncopycurrent(); }}><Papicon icon="link" size={16} />{m.lgj_view_copy_link()}</button>
        <button type="button" role="menuitem" class="lgj-item" onclick={() => { close(); onreset(); }}><Papicon icon="x" size={16} />{m.lgj_view_reset()}</button>
      </div>
    </div>
  {/snippet}
</LogPopover>
