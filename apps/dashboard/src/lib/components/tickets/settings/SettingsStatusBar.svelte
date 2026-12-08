<script lang="ts" module>
  export type Essential = { key: string; label: string; ok: boolean };
</script>

<!--
  Bandeau d'état de la configuration : où en est la mise en route (les trois
  réglages sans lesquels un membre ne peut pas ouvrir de ticket), et les deux
  actions qui s'y rattachent.
-->
<script lang="ts">
  import Papicon from '../../Papicon.svelte';
  import { Button } from '../../ui';
  import { m } from '../../../i18n';

  const {
    essentials,
    setupLoading = false,
    sendLoading = false,
    sendDisabledReason = '',
    onsetup,
    onsend,
    onstep,
  }: {
    essentials: Essential[];
    setupLoading?: boolean;
    sendLoading?: boolean;
    /** Non vide : « Envoyer le panneau » est désactivé et dit pourquoi. */
    sendDisabledReason?: string;
    onsetup: () => void;
    onsend: () => void;
    /** Un réglage manquant mène au champ à remplir. */
    onstep: (key: string) => void;
  } = $props();

  const done = $derived(essentials.filter((item) => item.ok).length);
  const ready = $derived(done === essentials.length);
</script>

<section class="tkc-status" aria-label={m.tkc2_status_label()}>
  <div class="tkc-status__main">
    <div class="tkc-status__head">
      <p class="tkc-status__title">
        {ready ? m.tq_ready() : m.tq_not_ready_title()}
      </p>
      <span class="tkc-status__count" class:is-ready={ready}>
        {m.tkc2_progress({ done, total: essentials.length })}
      </span>
    </div>
    <div
      class="tkc-bar"
      role="progressbar"
      aria-label={m.tkc2_progress_label()}
      aria-valuemin={0}
      aria-valuemax={essentials.length}
      aria-valuenow={done}
    >
      <span class="tkc-bar__fill" class:is-ready={ready} style="width: {(done / essentials.length) * 100}%"></span>
    </div>
    <ul class="tkc-steps">
      {#each essentials as step (step.key)}
        <li>
          {#if step.ok}
            <span class="tkc-step is-done"><Papicon icon="check" size={12} />{step.label}</span>
          {:else}
            <button type="button" class="tkc-step is-todo" onclick={() => onstep(step.key)}>
              <Papicon icon="arrow-right" size={12} />{step.label}
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  </div>
  <div class="tkc-status__actions">
    <Button variant="secondary" size="sm" icon="sparkles" loading={setupLoading} onclick={onsetup}>
      {setupLoading ? m.e1_tickets_setup_running() : m.e1_tickets_setup()}
    </Button>
    <Button
      variant="primary"
      size="sm"
      icon="send"
      loading={sendLoading}
      disabled={!!sendDisabledReason}
      disabledReason={sendDisabledReason}
      onclick={onsend}
    >
      {sendLoading ? m.e1_tickets_sending() : m.e1_tickets_send_embed()}
    </Button>
  </div>
</section>

<style>
  .tkc-status {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 1rem 1.25rem;
    border: 1px solid var(--outline-variant);
    border-radius: 1rem;
    background: var(--surface-container-lowest);
  }

  .tkc-status__main {
    flex: 1 1 22rem;
    min-width: 0;
  }

  .tkc-status__head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .tkc-status__title {
    margin: 0;
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--on-surface);
  }

  .tkc-status__count {
    flex: none;
    font-size: 0.75rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--warning-color);
  }

  .tkc-status__count.is-ready {
    color: var(--success-color);
  }

  .tkc-bar {
    height: 0.375rem;
    margin-top: 0.625rem;
    overflow: hidden;
    border-radius: 9999px;
    background: var(--surface-container-high);
  }

  .tkc-bar__fill {
    display: block;
    height: 100%;
    border-radius: 9999px;
    background: var(--warning-color);
    transition: width 300ms ease;
  }

  .tkc-bar__fill.is-ready {
    background: var(--primary-color);
  }

  .tkc-steps {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
    margin: 0.75rem 0 0;
    padding: 0;
    list-style: none;
  }

  .tkc-step {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.2rem 0.65rem;
    border-radius: 9999px;
    font-size: 0.75rem;
    font-weight: 600;
  }

  .tkc-step.is-done {
    background: color-mix(in srgb, var(--primary-color) 12%, transparent);
    color: var(--primary-color);
  }

  .tkc-step.is-todo {
    border: 1px solid color-mix(in srgb, var(--warning-color) 40%, transparent);
    background: color-mix(in srgb, var(--warning-color) 10%, transparent);
    color: var(--on-warning-container-color, var(--warning-color));
    transition: background-color 150ms ease;
  }

  .tkc-step.is-todo:hover {
    background: color-mix(in srgb, var(--warning-color) 18%, transparent);
  }

  .tkc-status__actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  @media (prefers-reduced-motion: reduce) {
    .tkc-bar__fill,
    .tkc-step.is-todo {
      transition: none;
    }
  }
</style>
