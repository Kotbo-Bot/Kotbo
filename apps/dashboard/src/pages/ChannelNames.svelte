<script lang="ts">
  /** Noms de salons : un même style, aperçu salon par salon, renommage des salons cochés. */
  import { m } from '../lib/i18n';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import { Button, Callout, SectionCard, Segmented } from '../lib/components/ui';
  import { styleChannelName, type ChannelNameStyle } from '../lib/studio/channelName';
  import { renameChannels } from '../lib/api';

  const MAX = 50;
  const SEPARATORS = ['・', '┃', '︱', '｜', '-'];

  let style = $state<ChannelNameStyle>({ emoji: '', separator: '・', font: 'normal' });
  let picked = $state<string[]>([]);
  let previous = $state<Array<{ id: string; name: string }>>([]);
  let busy = $state(false);

  const channels = $derived(
    ((dashboardStore.state.discordChannels || []) as Array<{ id: string; name: string; type?: string }>)
      .filter((c) => !c.type?.includes('thread'))
      .map((c) => ({ id: c.id, name: c.name, next: styleChannelName(c.name, style) })),
  );
  const changes = $derived(channels.filter((c) => picked.includes(c.id) && c.next !== c.name));

  async function rename(list: Array<{ id: string; name: string }>) {
    busy = true;
    try {
      const failed = await renameChannels(list);
      if (failed === null) return false;
      await dashboardStore.refresh();
      if (failed.length > 0) toast.error(m.channames_partial({ count: failed.length }));
      else toast.success(m.channames_done({ count: list.length }));
      return true;
    } finally {
      busy = false;
    }
  }

  async function apply() {
    const list = changes.map((c) => ({ id: c.id, name: c.next }));
    const before = changes.map((c) => ({ id: c.id, name: c.name }));
    if (!(await confirmDialog.ask({ title: m.channames_confirm_title(), description: m.channames_confirm({ count: list.length }) }))) return;
    if (await rename(list)) previous = before;
  }

  async function undo() {
    if (await rename(previous)) previous = [];
  }
</script>

<ModulePage title={m.channames_title()} description={m.channames_desc()} icon="type" featureKey="settings">
  <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
    <SectionCard title={m.banner_settings()}>
      <div class="grid gap-3">
        <label class="grid gap-1 text-sm">
          {m.channames_emoji()}
          <input class="input w-full" maxlength="8" bind:value={style.emoji} />
          <span class="text-xs text-on-surface-variant">{m.channames_emoji_hint()}</span>
        </label>
        <label class="grid gap-1 text-sm">
          {m.channames_separator()}
          <select class="input w-full" bind:value={style.separator}>
            {#each SEPARATORS as sep (sep)}<option value={sep}>{sep}</option>{/each}
          </select>
        </label>
        <Segmented
          stretch
          label={m.studio_label_font()}
          value={style.font}
          onchange={(v: ChannelNameStyle['font']) => (style.font = v)}
          options={[
            { value: 'normal', label: m.studio_weight_regular() },
            { value: 'bold', label: m.studio_weight_bold() },
            { value: 'mono', label: 'Mono' },
          ]}
        />
        {#if style.font !== 'normal'}<Callout variant="warning">{m.channames_a11y()}</Callout>{/if}
      </div>
    </SectionCard>

    <SectionCard title={m.studio_preview()}>
      <div class="mb-2 flex flex-wrap gap-2">
        <Button size="sm" onclick={() => (picked = channels.slice(0, MAX).map((c) => c.id))}>{m.channames_select_all()}</Button>
        <Button size="sm" variant="ghost" onclick={() => (picked = [])}>{m.channames_select_none()}</Button>
      </div>
      <ul class="max-h-96 overflow-y-auto text-sm">
        {#each channels as c (c.id)}
          <li>
            <label class="flex items-center gap-2 py-1">
              <input type="checkbox" value={c.id} bind:group={picked} disabled={picked.length >= MAX && !picked.includes(c.id)} />
              <span class="min-w-0 flex-1 truncate text-on-surface-variant">{c.name}</span>
              <span class="min-w-0 flex-1 truncate font-medium text-on-surface">{c.next === c.name ? '' : c.next}</span>
            </label>
          </li>
        {/each}
      </ul>
      <div class="mt-3 flex flex-wrap gap-2">
        <Button variant="primary" loading={busy} disabled={busy || changes.length === 0} onclick={apply}>{m.channames_apply({ count: changes.length })}</Button>
        {#if previous.length > 0}<Button disabled={busy} onclick={undo}>{m.channames_undo()}</Button>{/if}
      </div>
    </SectionCard>
  </div>
</ModulePage>
