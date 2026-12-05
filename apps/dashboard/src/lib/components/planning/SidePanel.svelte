<!-- Volet de droite : les tâches à poser sur la grille et les absences à valider. -->
<script lang="ts">
  import { m } from '../../i18n';
  import { memberAvatarSrc } from '../../discordMedia';
  import { planningDrag } from '../../planning/drag.svelte';
  import type { PendingAbsence } from '../../planning/types';
  import { EVENT_TYPE_COLOR } from '../Calendar.svelte';
  import Papicon from '../Papicon.svelte';
  import { Button } from '../ui';

  const {
    todos,
    canAdd,
    onAdd,
    onOpenTodo,
    requests,
    highlight,
    pinned,
    onHover,
    onPin,
    onApprove,
    onRefuse,
    zone,
    arrivedId,
  }: {
    todos: { id: string; title: string; sub: string }[];
    canAdd: boolean;
    onAdd: (title: string) => void;
    onOpenTodo: (id: string) => void;
    requests: PendingAbsence[];
    highlight: string | null;
    pinned: string | null;
    onHover: (id: string | null) => void;
    onPin: (id: string) => void;
    onApprove: (id: string) => void;
    onRefuse: (id: string) => void;
    /** Ce que ferait le lâcher du bloc traîné ; null hors glisser. */
    zone: { title: string; help: string; tone: 'back' | 'delete' | 'no' } | null;
    /** Tâche qui vient de revenir dans le volet. */
    arrivedId: string | null;
  } = $props();

  const ZONE_ICON = { back: 'undo', delete: 'trash', no: 'x' } as const;

  let draft = $state('');

  function add(event: SubmitEvent) {
    event.preventDefault();
    const title = draft.trim();
    if (!title) return;
    onAdd(title);
    draft = '';
  }

  function grab(event: PointerEvent, todo: { id: string; title: string }) {
    planningDrag.start({ kind: 'todo', id: todo.id, title: todo.title, color: EVENT_TYPE_COLOR.task, minutes: 60 }, event);
  }
</script>

<aside class="flex flex-col gap-5 pt-1 text-on-surface">
  <div role="status" class={zone ? undefined : '-mb-5'}>
    {#if zone}
      <div
        data-planning-remove={zone.tone === 'no' ? undefined : ''}
        class="drop-zone drop-zone--{zone.tone}"
        class:drop-zone--over={zone.tone !== 'no' && planningDrag.overRemoveZone}
      >
        <Papicon icon={ZONE_ICON[zone.tone]} size={22} />
        <b class="text-sm">{zone.title}</b>
        <span class="text-xs">{zone.help}</span>
      </div>
    {/if}
  </div>

  <section>
    <div class="mb-2 flex items-baseline gap-2">
      <h2 class="flex-1 text-[15px] font-bold">{m.pln_c_todo_title()}</h2>
      <span class="text-xs text-on-surface-variant">{m.pln_c_todo_hint()}</span>
    </div>
    <ul class="flex flex-col gap-1.5">
      {#each todos as todo (todo.id)}
        <li>
          <button
            type="button"
            class="todo bg-surface-container-lowest"
            class:todo--arrived={arrivedId === todo.id}
            onpointerdown={(event) => grab(event, todo)}
            onclick={() => onOpenTodo(todo.id)}
          >
            <span class="grip" aria-hidden="true"></span>
            <span class="min-w-0">
              <span class="block truncate text-body-sm font-bold">{todo.title}</span>
              <span class="block truncate text-xs text-on-surface-variant">{todo.sub}</span>
            </span>
          </button>
        </li>
      {:else}
        <li class="text-xs text-on-surface-variant">{m.pln_c_todo_empty()}</li>
      {/each}
    </ul>
    {#if canAdd}
      <form class="mt-1.5" onsubmit={add}>
        <input class="input w-full" bind:value={draft} placeholder={m.pln_c_todo_add_ph()} aria-label={m.pln_c_todo_add_label()} />
      </form>
    {/if}
  </section>

  <section>
    <h2 class="mb-1 text-[15px] font-bold">
      {m.pln_c_requests_title()} <span class="text-xs font-normal text-on-surface-variant">{requests.length}</span>
    </h2>
    <ul class="flex flex-col">
      {#each requests as request (request.id)}
        <li
          class="request"
          class:request--lit={highlight === request.id || pinned === request.id}
          onmouseenter={() => onHover(request.id)}
          onmouseleave={() => onHover(null)}
          onfocusin={() => onHover(request.id)}
          onfocusout={() => onHover(null)}
        >
          <button
            type="button"
            class="flex min-w-0 flex-1 items-center gap-2 text-left"
            aria-pressed={pinned === request.id}
            aria-label={m.pln_c_see_request({ name: request.name, when: request.when })}
            title={m.pln_c_see_request_hint()}
            onclick={() => onPin(request.id)}
          >
            <img src={memberAvatarSrc(request.avatarUrl, request.name, request.staffId)} alt="" class="h-7 w-7 shrink-0 rounded-full object-cover" />
            <span class="min-w-0">
              <span class="block truncate text-body-sm font-bold">{request.name}</span>
              <span class="block truncate text-xs text-on-surface-variant">{request.when}</span>
            </span>
          </button>
          <Button size="sm" class="!rounded-full" icon="x" aria-label={m.pln_c_refuse({ name: request.name })} onclick={() => onRefuse(request.id)} />
          <Button size="sm" variant="primary" class="!rounded-full" icon="check" aria-label={m.pln_c_approve({ name: request.name })} onclick={() => onApprove(request.id)} />
        </li>
      {:else}
        <li class="text-xs text-on-surface-variant">{m.pln_c_requests_empty()}</li>
      {/each}
    </ul>
  </section>
</aside>

<style>
  .drop-zone {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.375rem;
    padding: 1.25rem 0.75rem;
    text-align: center;
    border: 2px dashed var(--outline-variant);
    border-radius: 1.125rem;
    color: var(--on-surface-variant);
    animation: zone-in 0.22s cubic-bezier(0.3, 1.4, 0.5, 1);
  }

  .drop-zone--back {
    border-color: var(--primary-color);
    color: var(--primary-color);
  }

  .drop-zone--delete {
    border-color: var(--error-color);
    color: var(--error-color);
  }

  .drop-zone--over {
    background: color-mix(in srgb, currentColor 10%, transparent);
  }

  .todo {
    display: flex;
    width: 100%;
    align-items: center;
    gap: 0.625rem;
    padding: 0.625rem 0.75rem;
    text-align: left;
    border: 1px solid var(--outline-variant);
    border-radius: 0.875rem;
    cursor: grab;
    user-select: none;
  }

  .todo--arrived {
    animation: arrive 0.8s cubic-bezier(0.2, 0.9, 0.3, 1);
  }

  .grip {
    flex: none;
    width: 8px;
    height: 14px;
    opacity: 0.45;
    background: radial-gradient(circle, currentColor 1.2px, transparent 1.6px) 0 0 / 4px 5px;
  }

  .request {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0 -0.5rem;
    padding: 0.5rem;
    border-radius: 0.875rem;
  }

  .request--lit {
    background: color-mix(in srgb, var(--warning-color) 12%, transparent);
  }

  @keyframes zone-in {
    from {
      opacity: 0;
      transform: scale(0.96) translateY(-4px);
    }
  }

  @keyframes arrive {
    0% {
      opacity: 0;
      transform: translateX(-120px) scale(0.85) rotate(-3deg);
    }
    55% {
      opacity: 1;
      transform: translateX(6px) scale(1.03);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--primary-color) 55%, transparent);
    }
    75% {
      transform: none;
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--primary-color) 35%, transparent);
    }
    100% {
      transform: none;
      box-shadow: 0 0 0 0 transparent;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .drop-zone,
    .todo--arrived {
      animation: none;
    }
  }
</style>
