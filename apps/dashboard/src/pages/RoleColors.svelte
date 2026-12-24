<script lang="ts">
  /** Couleur d'un rôle : aperçu du pseudo en sombre et en clair avant de l'appliquer. */
  import { m } from '../lib/i18n';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import FormColorPicker from '../lib/components/FormColorPicker.svelte';
  import { Button, Callout, SectionCard } from '../lib/components/ui';
  import { contrastRatio } from '../lib/studio/contrast';
  import { setRoleColor } from '../lib/api';

  const PALETTE = ['#f87171', '#fb923c', '#fbbf24', '#a3e635', '#34d399', '#22d3ee', '#60a5fa', '#818cf8', '#c084fc', '#f472b6', '#94a3b8', '#e2e8f0'];
  const BACKGROUNDS = [
    { hex: '#313338', label: m.rolecolor_dark },
    { hex: '#ffffff', label: m.rolecolor_light },
  ];

  const roles = $derived((dashboardStore.state.discordRoles || []) as Array<{ id: string; name: string; color?: string | number }>);
  let roleId = $state('');
  let color = $state('#60a5fa');
  let busy = $state(false);
  const role = $derived(roles.find((r) => r.id === roleId));
  const valid = $derived(/^#[0-9a-f]{6}$/i.test(color));
  const unreadable = $derived(valid ? BACKGROUNDS.filter((b) => contrastRatio(color, b.hex) < 3) : []);

  async function apply() {
    busy = true;
    try {
      if (await setRoleColor(roleId, color)) {
        toast.success(m.rolecolor_applied());
        await dashboardStore.refresh();
      }
    } finally {
      busy = false;
    }
  }
</script>

<ModulePage title={m.rolecolor_title()} description={m.rolecolor_desc()} icon="pipette" featureKey="settings">
  <div class="grid gap-4 lg:grid-cols-2">
    <SectionCard title={m.banner_settings()}>
      <div class="grid gap-3">
        <label class="grid gap-1 text-sm">
          {m.rolecolor_role()}
          <select class="input w-full" bind:value={roleId}>
            <option value="">{m.rolecolor_pick()}</option>
            {#each roles as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
          </select>
        </label>
        <div class="flex flex-wrap gap-2" role="group" aria-label={m.rolecolor_palette()}>
          {#each PALETTE as hex (hex)}
            <button type="button" class="size-8 rounded-full border-2 {color === hex ? 'border-on-surface' : 'border-transparent'}" style:background={hex} aria-label={hex} aria-pressed={color === hex} onclick={() => (color = hex)}></button>
          {/each}
        </div>
        <label class="grid gap-1 text-sm">{m.studio_layer_color()}<FormColorPicker bind:value={color} /></label>
      </div>
    </SectionCard>

    <SectionCard title={m.studio_preview()}>
      <div class="grid gap-2">
        {#each BACKGROUNDS as bg (bg.hex)}
          <div class="rounded-md border border-outline-variant p-4" style:background={bg.hex}>
            <span class="font-semibold" style:color={valid ? color : undefined}>{role?.name ?? m.rolecolor_member()}</span>
          </div>
        {/each}
      </div>
      {#each unreadable as bg (bg.hex)}<Callout variant="warning" class="mt-3">{m.rolecolor_low_contrast({ theme: bg.label() })}</Callout>{/each}
      <div class="mt-3">
        <Button variant="primary" loading={busy} disabled={busy || !roleId || !valid} onclick={apply}>{m.rolecolor_apply()}</Button>
      </div>
    </SectionCard>
  </div>
</ModulePage>
