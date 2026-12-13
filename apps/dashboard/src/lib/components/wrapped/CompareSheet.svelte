<script lang="ts">
  /**
   * Comparer avec un ami : seulement s'il a rendu son Wrapped public. On colle le lien public qu'il a donné ;
   * l'API ne rend que ce qu'il a choisi de partager, jamais plus.
   */
  import Emoji from './Emoji.svelte';
  import type { WrappedMemberSlides, WrappedMemberSnapshot, WrappedPublicResponse } from '@kotbo/contracts';
  import { Button, ListGroup, ListRow, Modal } from '../ui';
  import FormInputLike from './CompareInput.svelte';
  import { m } from '../../i18n';
  import { fetchPublicShared } from '../../api/wrapped';
  import { archetypeLabel } from '../../wrapped/labels';
  import { hourLabel } from '../../wrapped/format';

  let { open = $bindable(false), mine, locale }: { open: boolean; mine: WrappedMemberSnapshot; locale: string } = $props();

  let url = $state('');
  let friend = $state<WrappedMemberSnapshot | null>(null);
  let error = $state('');
  let loading = $state(false);

  /** Jeton d'un lien `/w/<jeton>` (ou le jeton seul). */
  const tokenOf = (value: string): string | null => {
    const match = value.trim().match(/(?:\/w\/)?([A-Za-z0-9_-]{8,})\/?$/);
    return match ? match[1] : null;
  };

  async function load() {
    const token = tokenOf(url);
    error = '';
    friend = null;
    if (!token) { error = m.wr_cmp_invalid(); return; }
    loading = true;
    try {
      const response: WrappedPublicResponse = await fetchPublicShared(token);
      friend = response.snapshot;
    } catch (err) {
      error = (err as { status?: number }).status === 404 ? m.wr_cmp_private() : m.wr_cmp_invalid();
    } finally {
      loading = false;
    }
  }

  const get = <K extends keyof WrappedMemberSlides & string>(s: WrappedMemberSnapshot, id: K) => s.slides.find((x) => x.id === id)?.data as WrappedMemberSlides[K] | undefined;
  const fmt = (n: number) => new Intl.NumberFormat(locale).format(n);

  const rows = $derived.by(() => {
    if (!friend) return [];
    const pairs: Array<[string, (s: WrappedMemberSnapshot) => string | null]> = [
      [m.wr_tile_messages(), (s) => { const d = get(s, 'messages'); return d ? fmt(d.total) : null; }],
      [m.wr_tile_voice(), (s) => { const d = get(s, 'voice'); return d ? `${fmt(Math.round(d.hours))} h` : null; }],
      [m.wr_tile_streak(), (s) => { const d = get(s, 'streak'); return d ? `${d.longestDays} j` : null; }],
      [m.wr_tile_peak(), (s) => { const d = get(s, 'peak'); return d ? hourLabel(d.peakHour) : null; }],
      [m.wr_tile_emoji(), (s) => get(s, 'emojis')?.signature?.emoji ?? null],
      [m.wr_tile_archetype(), (s) => archetypeLabel(s.archetype.id)],
    ];
    return pairs.map(([label, read]) => ({ label, a: read(mine) ?? '—', b: read(friend!) ?? '—' }));
  });
</script>

<Modal bind:open title={m.wr_cmp_title()} subtitle={m.wr_cmp_sub()} size="md" onClose={() => (open = false)}>
  <div class="space-y-4">
    <div class="flex gap-2">
      <FormInputLike bind:value={url} label={m.wr_cmp_paste()} placeholder="https://…/w/…" onenter={load} />
      <Button variant="primary" loading={loading} onclick={load}>{m.wr_cmp_load()}</Button>
    </div>
    <p class="text-xs text-on-surface-variant">{m.wr_cmp_paste_hint()}</p>
    {#if error}<p class="text-sm text-error" role="alert">{error}</p>{/if}
    {#if friend}
      <ListGroup>
        <ListRow label="">
          <span class="grid grid-cols-2 gap-3 text-right font-semibold"><span class="text-primary">{m.wr_cmp_you()}</span><span>{friend.subject.displayName ?? '—'}</span></span>
        </ListRow>
        {#each rows as row (row.label)}
          <ListRow label={row.label}><span class="grid grid-cols-2 gap-3 text-right"><span class="text-primary"><Emoji value={String(row.a)} /></span><span><Emoji value={String(row.b)} /></span></span></ListRow>
        {/each}
      </ListGroup>
    {/if}
  </div>
</Modal>
