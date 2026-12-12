<!--
  Réglages des sanctions sur les comptes liés : quels types se propagent, mode
  Piège, arrivée d'un compte absent, « un seul compte par personne » et lien
  automatique sur signal fort. Les valeurs vivent dans la métadonnée du module
  « Comptes suspects » ; la page parente les enregistre avec le reste.
-->
<script lang="ts" module>
  export const PROPAGATION_KEYS = ['BAN', 'KICK', 'TIMEOUT', 'JAIL', 'SOFTBAN', 'WARN'] as const;
  export type PropagationKey = (typeof PROPAGATION_KEYS)[number];
  export type LinkedSanctionsDraft = {
    propagate: Record<PropagationKey, boolean>;
    trapMode: boolean;
    sanctionOnJoin: boolean;
    oneAccountPerPerson: boolean;
    autoLinkStrongSignals: boolean;
  };

  // Mêmes valeurs par défaut que le bot : avant ces réglages, tout était recopié.
  export function defaultLinkedSanctions(): LinkedSanctionsDraft {
    return {
      propagate: { BAN: true, KICK: true, TIMEOUT: true, JAIL: true, SOFTBAN: true, WARN: true },
      trapMode: false,
      sanctionOnJoin: true,
      oneAccountPerPerson: false,
      autoLinkStrongSignals: true,
    };
  }

  export function readLinkedSanctions(metadata: unknown): LinkedSanctionsDraft {
    const d = defaultLinkedSanctions();
    const raw = (metadata as { linkedSanctions?: Record<string, unknown> } | null)?.linkedSanctions;
    if (!raw || typeof raw !== 'object') return d;
    const rawPropagate = (raw.propagate && typeof raw.propagate === 'object' ? raw.propagate : {}) as Record<string, unknown>;
    for (const key of PROPAGATION_KEYS) if (typeof rawPropagate[key] === 'boolean') d.propagate[key] = rawPropagate[key] as boolean;
    for (const key of ['trapMode', 'sanctionOnJoin', 'oneAccountPerPerson', 'autoLinkStrongSignals'] as const) {
      if (typeof raw[key] === 'boolean') d[key] = raw[key] as boolean;
    }
    return d;
  }
</script>

<script lang="ts">
  import { ListGroup, ListRow } from '../ui';
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import { m } from '../../i18n';

  let { settings = $bindable() }: { settings: LinkedSanctionsDraft } = $props();

  const typeLabels: Record<PropagationKey, () => string> = {
    BAN: () => m.da_ls_type_ban(),
    KICK: () => m.da_ls_type_kick(),
    TIMEOUT: () => m.da_ls_type_timeout(),
    JAIL: () => m.da_ls_type_jail(),
    SOFTBAN: () => m.da_ls_type_softban(),
    WARN: () => m.da_ls_type_warn(),
  };
</script>

<div class="space-y-6">
  <ListGroup title={m.da_ls_propagate_title()} footer={m.da_ls_propagate_footer()}>
    {#each PROPAGATION_KEYS as key (key)}
      <ListRow label={typeLabels[key]()}>
        <ToggleSwitch checked={settings.propagate[key]} ariaLabel={typeLabels[key]()} onToggle={(v) => (settings.propagate[key] = v)} />
      </ListRow>
    {/each}
  </ListGroup>

  <ListGroup title={m.da_ls_behaviour_title()}>
    <ListRow label={m.da_ls_trap()} description={m.da_ls_trap_desc()}>
      <ToggleSwitch checked={settings.trapMode} ariaLabel={m.da_ls_trap()} onToggle={(v) => (settings.trapMode = v)} />
    </ListRow>
    <ListRow label={m.da_ls_join()} description={m.da_ls_join_desc()}>
      <ToggleSwitch checked={settings.sanctionOnJoin} ariaLabel={m.da_ls_join()} onToggle={(v) => (settings.sanctionOnJoin = v)} />
    </ListRow>
    <ListRow label={m.da_ls_one_account()} description={m.da_ls_one_account_desc()}>
      <ToggleSwitch checked={settings.oneAccountPerPerson} ariaLabel={m.da_ls_one_account()} onToggle={(v) => (settings.oneAccountPerPerson = v)} />
    </ListRow>
    <ListRow label={m.da_ls_autolink()} description={m.da_ls_autolink_desc()}>
      <ToggleSwitch checked={settings.autoLinkStrongSignals} ariaLabel={m.da_ls_autolink()} onToggle={(v) => (settings.autoLinkStrongSignals = v)} />
    </ListRow>
  </ListGroup>
</div>
