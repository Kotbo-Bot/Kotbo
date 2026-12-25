<!-- Grille de disponibilités hebdomadaires : chacun peint les siennes, puis on voit quand les organisateurs choisis sont tous libres. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { m, dateLocale } from '../../i18n';
  import { Button } from '../ui';
  import { toast } from '../../stores/toast.svelte';
  import { errorMessage } from '@kotbo/shared';
  import { fetchStaffAvailability, saveStaffAvailability } from '../../api/staff';

  const { staff, myId }: { staff: { id: string; userId: string; displayName?: string | null; username?: string | null }[]; myId: string | undefined } = $props();

  // Index local (jour*24+heure, lundi = 0) <-> UTC, calculés sur la semaine en cours.
  // shortcut: le décalage d'heure d'été de la semaine courante vaut pour toute l'année, à affiner si des équipes en pâtissent.
  const monday = new Date();
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const toUtc: number[] = [];
  const toLocal = new Map<number, number>();
  for (let i = 0; i < 168; i++) {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + Math.floor(i / 24), i % 24);
    const u = ((d.getUTCDay() + 6) % 7) * 24 + d.getUTCHours();
    toUtc.push(u);
    toLocal.set(u, i);
  }

  const days = Array.from({ length: 7 }, (_, d) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + d).toLocaleDateString(dateLocale(), { weekday: 'short' }));
  const hours = Array.from({ length: 24 }, (_, h) => h);
  const nameOf = (s: { displayName?: string | null; username?: string | null; userId: string }) => s.displayName || s.username || s.userId;

  let mine = $state(new Set<number>());
  let others = $state(new Map<string, Set<number>>());
  let picked = $state<string[]>([]);
  let dirty = $state(false);
  let saving = $state(false);
  let paint: boolean | null = null;

  onMount(async () => {
    const { availabilities } = await fetchStaffAvailability().catch(() => ({ availabilities: [] }));
    for (const a of availabilities) {
      const local = new Set<number>(a.cells.map((u) => toLocal.get(u)).filter((i): i is number => i !== undefined));
      if (a.userId === myId) mine = local;
      else others.set(a.userId, local);
    }
    others = new Map(others);
  });

  const set = (i: number) => {
    if (paint === null) return;
    const next = new Set(mine);
    if (paint) next.add(i);
    else next.delete(i);
    mine = next;
    dirty = true;
  };
  const down = (i: number) => {
    paint = !mine.has(i);
    set(i);
  };
  // Clic sans pointeur (Entrée, Espace, lecteur d'écran) : `down` et `set` ne l'ont pas vu.
  const keyToggle = (i: number) => {
    down(i);
    paint = null;
  };

  async function save() {
    saving = true;
    try {
      await saveStaffAvailability([...mine].map((i) => toUtc[i]));
      dirty = false;
      toast.success(m.avail_saved());
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      saving = false;
    }
  }

  const toggle = (userId: string) => (picked = picked.includes(userId) ? picked.filter((p) => p !== userId) : [...picked, userId]);
  const free = (userId: string, i: number) => (userId === myId ? mine : others.get(userId))?.has(i) ?? false;
  const count = (i: number) => picked.filter((p) => free(p, i)).length;

  // Créneaux où tous les organisateurs choisis sont libres, fusionnés par plages d'heures consécutives.
  const common = $derived.by(() => {
    if (!picked.length) return [];
    const out: { d: number; from: number; to: number }[] = [];
    for (let d = 0; d < 7; d++)
      for (let h = 0; h < 24; h++) {
        if (count(d * 24 + h) !== picked.length) continue;
        const last = out[out.length - 1];
        if (last && last.d === d && last.to === h) last.to = h + 1;
        else out.push({ d, from: h, to: h + 1 });
      }
    return out;
  });
  const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;
</script>

<svelte:window onpointerup={() => (paint = null)} />

<div class="flex flex-col gap-5">
  <section class="flex flex-col gap-2">
    <div class="flex items-center justify-between gap-2">
      <h3 class="text-sm font-semibold">{m.avail_mine()}</h3>
      <Button size="sm" disabled={!dirty || saving} onclick={save}>{m.avail_save()}</Button>
    </div>
    <div class="overflow-auto max-h-72 rounded-lg border border-outline-variant select-none touch-none">
      <div class="grid text-xs" style="grid-template-columns: 3rem repeat(7, minmax(2.5rem, 1fr));">
        <div></div>
        {#each days as day}<div class="sticky top-0 bg-surface py-1 text-center text-on-surface-variant">{day}</div>{/each}
        {#each hours as h}
          <div class="pr-1 text-right text-on-surface-variant">{hh(h)}</div>
          {#each days as _, d}
            {@const i = d * 24 + h}
            <button
              type="button"
              aria-label={`${days[d]} ${hh(h)}`}
              aria-pressed={mine.has(i)}
              class="h-5 border border-outline-variant/40 {mine.has(i) ? 'bg-primary' : ''}"
              onpointerdown={() => down(i)}
              onpointerenter={() => set(i)}
              onclick={(event) => { if (event.detail === 0) keyToggle(i); }}
            ></button>
          {/each}
        {/each}
      </div>
    </div>
  </section>

  <section class="flex flex-col gap-2">
    <h3 class="text-sm font-semibold">{m.avail_team()}</h3>
    <div class="flex flex-wrap gap-1.5">
      {#each staff as s (s.userId)}
        <button type="button" aria-pressed={picked.includes(s.userId)} class="rounded-full border px-2.5 py-1 text-xs {picked.includes(s.userId) ? 'border-primary bg-primary/15' : 'border-outline-variant'}" onclick={() => toggle(s.userId)}>{nameOf(s)}</button>
      {/each}
    </div>
    {#if picked.length}
      {#if common.length}
        <ul class="flex flex-wrap gap-1.5 text-xs">
          {#each common as c}<li class="rounded-md bg-primary/15 px-2 py-1">{days[c.d]} {hh(c.from)}–{hh(c.to)}</li>{/each}
        </ul>
      {:else}
        <p class="text-sm text-on-surface-variant">{m.avail_none()}</p>
      {/if}
    {:else}
      <p class="text-sm text-on-surface-variant">{m.avail_pick()}</p>
    {/if}
  </section>
</div>
