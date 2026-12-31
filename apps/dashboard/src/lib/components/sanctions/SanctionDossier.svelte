<!--
  Dossier d'une sanction : panneau à droite. En-tête (membre, action, staff), le rapport à
  gauche, le contexte à droite, les boutons d'enregistrement fixés en bas.
  Partagé par la page Sanctions et la fiche membre.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Timeline } from '@kotbo/ui';
  import { dialogFocus } from '../../actions/dialogFocus';
  import { portal } from '../../actions/portal';
  import { scrollLock } from '../../scrollLock';
  import { memberAvatarSrc } from '../../discordMedia';
  import { memberIdentities } from '../../stores/memberIdentities.svelte';
  import { durationLabel, statusLabel, typeLabel } from '../../sanctions/formatters';
  import { m, dateLocale } from '../../i18n';
  import { windowAround } from '../../transcripts/entries';
  import LogsTranscriptButton from '../transcripts/LogsTranscriptButton.svelte';
  import { formatRelative } from '../staff/format';
  import { Button } from '../ui';

  type Entry = {
    id?: string;
    type: string;
    weight?: number;
    status: string;
    createdAt: string;
    reason?: string | null;
    durationSeconds?: number | null;
    targetUserId?: string | null;
    targetTag?: string | null;
    moderatorUserId: string;
    moderatorTag: string;
  };

  const {
    open,
    onClose,
    sanction,
    onOpenMember,
    actions,
    footer,
    side,
    history,
    onOpenHistory,
    onPrev,
    onNext,
    children: report,
    aboveCase = false,
  }: {
    open: boolean;
    onClose: () => void;
    sanction: Entry;
    onOpenMember?: (userId: string, name: string) => void;
    /** Boutons du rapport, fixés en bas du panneau. */
    actions?: Snippet;
    footer?: Snippet;
    /** Lignes d'action de la colonne de droite (sanctionner à nouveau, lever, supprimer). */
    side?: Snippet;
    /** Autres sanctions du même membre ; absent quand on vient de sa fiche. */
    history?: Entry[];
    onOpenHistory?: (entry: Entry) => void;
    onPrev?: () => void;
    onNext?: () => void;
    children: Snippet;
    aboveCase?: boolean;
  } = $props();

  const name = $derived(sanction.targetTag ?? sanction.targetUserId ?? '');
  const avatar = $derived(memberAvatarSrc(memberIdentities.get(sanction.targetUserId ?? '')?.avatarUrl, name, sanction.targetUserId ?? ''));
  const title = $derived([typeLabel(sanction.type, sanction.weight), sanction.targetTag].filter(Boolean).join(' · '));
  const subtitle = $derived(
    [
      `${m.fiche_applied_by()} ${sanction.moderatorTag}`,
      formatRelative(sanction.createdAt),
      sanction.durationSeconds ? durationLabel(sanction.durationSeconds) : '',
      statusLabel(sanction.status),
    ].filter(Boolean).join(' · '),
  );

  const items = $derived(
    (history ?? []).map((entry, index) => ({
      id: entry.id ?? String(index),
      title: typeLabel(entry.type, entry.weight),
      meta: formatRelative(entry.createdAt),
      datetime: entry.createdAt,
      text: entry.reason ?? undefined,
      tone: entry.status === 'ACTIVE' ? ('warning' as const) : ('neutral' as const),
    })),
  );
</script>

{#if open}
  <div use:portal use:scrollLock class="dossier" class:dossier--above={aboveCase} role="presentation">
    <button type="button" class="dossier__scrim" aria-label={m.common_close()} onclick={onClose}></button>
    <div use:dialogFocus={{ onEscape: onClose }} class="dossier__panel" role="dialog" aria-modal="true" aria-label={title} tabindex="-1">
      <header class="dossier__head">
        <button type="button" class="shrink-0 rounded-full" disabled={!onOpenMember || !sanction.targetUserId} onclick={() => onOpenMember?.(sanction.targetUserId!, name)} aria-label={name}>
          <img src={avatar} alt="" class="h-11 w-11 rounded-full object-cover" />
        </button>
        <div class="min-w-0 flex-1">
          <h2 class="truncate text-xl font-semibold text-on-surface">{title}</h2>
          <p class="text-xs text-on-surface-variant" title={new Date(sanction.createdAt).toLocaleString(dateLocale(), { dateStyle: 'full', timeStyle: 'medium' })}>{subtitle}</p>
        </div>
        {#if onPrev}<Button size="sm" icon="chevron-up" aria-label={m.so_prev()} onclick={onPrev} />{/if}
        {#if onNext}<Button size="sm" icon="chevron-down" aria-label={m.so_next()} onclick={onNext} />{/if}
        <Button size="sm" icon="x" aria-label={m.common_close()} onclick={onClose} />
      </header>

      <div class="dossier__body">
        <div class="dossier__grid">
          <div class="dossier__main">{@render report()}</div>
          <aside class="dossier__side">
            {#if sanction.reason}
              <div>
                <p class="text-xs font-semibold text-on-surface-variant">{m.so_reason_given()}</p>
                <p class="mt-1 break-words text-sm text-on-surface">{sanction.reason}</p>
              </div>
            {/if}
            {#if history}
              <div>
                <p class="mb-2 text-xs font-semibold text-on-surface">{m.so_history_of({ name })}</p>
                {#if items.length === 0}
                  <p class="text-sm text-on-surface-variant">{m.so_first_sanction()}</p>
                {:else}
                  <Timeline {items}>
                    {#snippet children(_item: unknown, index: number)}
                      {#if onOpenHistory}
                        <button type="button" class="text-xs font-semibold text-primary hover:underline" onclick={() => onOpenHistory(history[index])}>{m.so_open()}</button>
                      {/if}
                    {/snippet}
                  </Timeline>
                {/if}
              </div>
            {/if}
            <div class="grid gap-2 border-t border-outline-variant/40 pt-3">
              {@render side?.()}
              <!-- Les événements du serveur autour de la sanction, avec le membre visé en filtre. -->
              <LogsTranscriptButton
                fullWidth
                label={m.tl_fiche_btn()}
                initial={{
                  ...windowAround(sanction.createdAt, 3),
                  ...(sanction.targetUserId ? { memberId: sanction.targetUserId, memberName: sanction.targetTag ?? undefined } : {}),
                }}
              />
            </div>
          </aside>
        </div>
      </div>

      {#if actions || footer}
        <footer class="dossier__foot">{@render (actions ?? footer)!()}</footer>
      {/if}
    </div>
  </div>
{/if}

<style>
  .dossier {
    position: fixed;
    inset: 0;
    z-index: var(--layer-modal);
    display: flex;
    justify-content: flex-end;
  }
  .dossier--above {
    z-index: var(--layer-popover);
  }
  .dossier__scrim {
    position: absolute;
    inset: 0;
    border: 0;
    background: rgb(0 0 0 / 0.55);
  }
  .dossier__panel {
    position: relative;
    display: flex;
    flex-direction: column;
    width: min(65rem, 100%);
    height: 100%;
    min-height: 0;
    border-left: 1px solid var(--outline-variant);
    background: var(--surface-container-lowest);
    animation: dossier-in 320ms cubic-bezier(0.22, 1, 0.36, 1) both;
  }
  .dossier__head {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 1rem 1.5rem;
    border-bottom: 1px solid var(--outline-variant);
  }
  .dossier__body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    container-type: inline-size;
  }
  .dossier__grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    min-height: 100%;
  }
  .dossier__main,
  .dossier__side {
    display: flex;
    flex-direction: column;
    gap: 1.125rem;
    min-width: 0;
    padding: 1.25rem 1.5rem;
  }
  .dossier__side {
    border-top: 1px solid var(--outline-variant);
  }
  @container (min-width: 50rem) {
    .dossier__grid {
      grid-template-columns: minmax(0, 1fr) 19rem;
    }
    .dossier__side {
      border-top: 0;
      border-left: 1px solid var(--outline-variant);
    }
  }
  .dossier__foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 0.5rem;
    padding: 0.875rem 1.5rem;
    border-top: 1px solid var(--outline-variant);
  }
  .dossier__foot:empty {
    display: none;
  }
  @keyframes dossier-in {
    from { transform: translateX(100%); }
  }
  @media (prefers-reduced-motion: reduce) {
    .dossier__panel {
      animation: none;
    }
  }
</style>
