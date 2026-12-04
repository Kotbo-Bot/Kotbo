<!--
  Export du calendrier des évènements en image : mois, titre, bannière,
  image d'arrière-plan et CSS libre, avec un aperçu identique au PNG.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { m, dateLocale } from '../../i18n';
  import { fetchPlanningExtras, type PlanningExtra } from '../../api';
  import { authStore } from '../../stores/auth.svelte';
  import { canViewFeature } from '../../permissions.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { downloadSvgAsPng } from '../../svgExport';
  import { buildPosterSvg, posterDays } from '../../eventPoster';
  import ImagePicker from '../ImagePicker.svelte';
  import { Button, Callout, Field, Modal } from '../ui';

  let { open = $bindable(false), initialMonth }: { open?: boolean; initialMonth: Date } = $props();

  // shortcut: réglages gardés dans ce navigateur ; les ranger côté serveur si une équipe veut partager un modèle.
  const key = `kotbo.eventPoster.${authStore.selectedGuildId}`;
  function restore(): Partial<Record<'title' | 'css' | 'banner' | 'background', string>> & { giveaways?: boolean } {
    try {
      return JSON.parse(localStorage.getItem(key) ?? '{}');
    } catch {
      return {};
    }
  }
  const saved = restore();

  let title = $state(saved.title ?? '');
  let css = $state(saved.css ?? '');
  let banner = $state(saved.banner ?? '');
  let background = $state(saved.background ?? '');
  let giveaways = $state(saved.giveaways ?? false);
  // Le mois ne part de celui du calendrier qu'à l'ouverture : ensuite il se feuillette ici.
  let month = $state(untrack(() => new Date(initialMonth.getFullYear(), initialMonth.getMonth(), 1)));
  let items = $state<PlanningExtra[]>([]);
  let loading = $state(false);
  let failed = $state(false);
  let notRemembered = $state(false);
  let exporting = $state(false);

  const canSeeGiveaways = $derived(canViewFeature('giveaways'));
  const monthLabel = $derived(month.toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric' }));

  $effect(() => {
    const days = posterDays(month);
    const end = new Date(days[days.length - 1]);
    end.setHours(23, 59, 59, 999);
    let stale = false;
    loading = true;
    failed = false;
    fetchPlanningExtras(days[0], end)
      .then((res) => { if (!stale) items = res?.items ?? []; })
      .catch(() => { if (!stale) { items = []; failed = true; } })
      .finally(() => { if (!stale) loading = false; });
    return () => { stale = true; };
  });

  $effect(() => {
    const settings = { title, css, giveaways };
    try {
      localStorage.setItem(key, JSON.stringify({ ...settings, banner, background }));
      notRemembered = false;
    } catch {
      // Quota dépassé par les images : le reste est gardé.
      notRemembered = true;
      try { localStorage.setItem(key, JSON.stringify(settings)); } catch { /* navigation privée */ }
    }
  });

  const poster = $derived(buildPosterSvg({
    month,
    locale: dateLocale(),
    title: title.trim() || m.event_poster_default_title({ month: monthLabel }),
    banner,
    background,
    css,
    events: items
      // Une affiche se partage : les brouillons et les calques internes au staff n'y vont jamais.
      .filter((x) => (x.kind === 'server_event' && x.meta?.status !== 'DRAFT') || (x.kind === 'giveaway' && giveaways && canSeeGiveaways))
      .map((x) => ({ title: x.title, kind: x.kind, start: new Date(x.start), end: x.end ? new Date(x.end) : null })),
  }));
  const preview = $derived(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(poster.svg)}`);

  const shift = (step: number) => (month = new Date(month.getFullYear(), month.getMonth() + step, 1));

  async function download() {
    exporting = true;
    try {
      await downloadSvgAsPng(poster.svg, poster.width, poster.height, `${m.event_poster_file()} ${monthLabel}`, 'events');
    } catch {
      toast.error(m.event_poster_error());
    } finally {
      exporting = false;
    }
  }
</script>

<Modal bind:open title={m.event_poster_title()} subtitle={m.event_poster_desc()} size="xl">
  <div class="space-y-4">
    <div class="flex items-center justify-center gap-3">
      <Button size="sm" variant="ghost" icon="chevron-left" aria-label={m.event_poster_prev()} onclick={() => shift(-1)} />
      <span class="min-w-40 text-center font-semibold text-on-surface capitalize" aria-live="polite">{monthLabel}</span>
      <Button size="sm" variant="ghost" icon="chevron-right" aria-label={m.event_poster_next()} onclick={() => shift(1)} />
    </div>

    {#if failed}
      <Callout variant="danger" title={m.planning_load_error()} />
    {/if}
    <img src={preview} alt={m.event_poster_preview()} class="w-full rounded-lg border border-outline-variant {loading ? 'opacity-50' : ''}" />

    <Field label={m.event_poster_field_title()}>
      {#snippet children(id)}
        <input {id} class="input" maxlength="80" bind:value={title} placeholder={m.event_poster_default_title({ month: monthLabel })} />
      {/snippet}
    </Field>

    {#if canSeeGiveaways}
      <label class="flex items-center gap-2 text-body-sm text-on-surface">
        <input type="checkbox" bind:checked={giveaways} />
        {m.event_poster_giveaways()}
      </label>
    {/if}

    <div class="grid gap-3 sm:grid-cols-2">
      <ImagePicker label={m.event_poster_banner()} shape="banner" allowLink={false} bind:value={banner} />
      <ImagePicker label={m.event_poster_background()} shape="banner" allowLink={false} bind:value={background} />
    </div>
    {#if notRemembered}
      <p class="text-2xs text-on-surface-variant">{m.event_poster_not_remembered()}</p>
    {/if}

    <Field label={m.event_poster_css()} hint={m.event_poster_css_hint()}>
      {#snippet children(id, describedBy)}
        <textarea {id} aria-describedby={describedBy} class="input font-mono text-body-sm" rows="6" spellcheck="false" bind:value={css} placeholder={'.poster { color: #fff; }\n.event.server_event { background: #e11d48; }'}></textarea>
      {/snippet}
    </Field>
  </div>

  {#snippet footer()}
    <Button variant="ghost" onclick={() => (open = false)}>{m.event_poster_close()}</Button>
    <Button variant="primary" icon="download" loading={exporting} disabled={loading || failed} onclick={download}>{m.event_poster_download()}</Button>
  {/snippet}
</Modal>
