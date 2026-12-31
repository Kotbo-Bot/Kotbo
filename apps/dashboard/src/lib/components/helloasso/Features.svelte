<script lang="ts">
  /** Les six fonctionnalités : la liste à gauche, les règles de celle choisie à droite. */
  import { Button, Field, ToggleSwitch } from '../ui';
  import ChannelSelect from '../ChannelSelect.svelte';
  import MessageEditor from './MessageEditor.svelte';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { authStore } from '../../stores/auth.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { m, dateLocale } from '../../i18n';
  import { saveHelloAssoFeatures, type HelloAssoFeatures, type HelloAssoPayment, type HelloAssoState } from '../../api';
  import { money } from './format';

  type Key = keyof HelloAssoFeatures;
  /** Tous les champs de toutes les règles : chaque fonctionnalité n'en lit que les siens. */
  interface Draft {
    formSlug: string;
    roleId: string;
    channelId: string;
    message: string;
    what: 'all' | 'membership' | 'donation';
    min: number | null;
    target: number | null;
    days: number | null;
    months: number | null;
    expires: boolean;
    messageId: string | null;
  }

  let {
    current = $bindable(),
    features,
    payments,
    onsaved,
  }: {
    current: keyof HelloAssoFeatures;
    features: HelloAssoFeatures;
    payments: HelloAssoPayment[];
    onsaved: (next: HelloAssoState) => void;
  } = $props();

  const MAX_RULES = 10;
  const roles = $derived(
    ((dashboardStore.state.discordRoles || []) as { id: string; name: string }[]).filter((role) => role.id !== authStore.selectedGuildId),
  );
  const channels = $derived(dashboardStore.state.discordChannels || []);
  const roleName = (id: string) => `@${roles.find((role) => role.id === id)?.name ?? id}`;
  const channelName = (id: string) => `#${(channels as { id: string; name: string }[]).find((channel) => channel.id === id)?.name ?? id}`;

  const SECTIONS: Array<{ key: Key; title: () => string; desc: () => string; add: () => string; variables: string[]; message: () => string }> = [
    { key: 'member', title: () => m.ha_member_role(), desc: () => m.ha_member_desc(), add: () => m.ha_member_add(), variables: [], message: () => '' },
    { key: 'donor', title: () => m.ha_tiers(), desc: () => m.ha_tiers_desc(), add: () => m.ha_tier_add(), variables: [], message: () => '' },
    { key: 'announce', title: () => m.ha_announce(), desc: () => m.ha_announce_desc(), add: () => m.ha_announce_add(), variables: ['membre', 'montant', 'campagne'], message: () => m.ha_announce_message() },
    { key: 'goals', title: () => m.ha_goals(), desc: () => m.ha_goals_desc(), add: () => m.ha_goal_add(), variables: ['campagne', 'collecte', 'objectif'], message: () => m.ha_goal_message() },
    { key: 'tickets', title: () => m.ha_tickets(), desc: () => m.ha_tickets_desc(), add: () => m.ha_ticket_add(), variables: [], message: () => '' },
    { key: 'reminders', title: () => m.ha_reminders(), desc: () => m.ha_reminders_desc(), add: () => m.ha_reminder_add(), variables: ['membre', 'date', 'campagne', 'montant'], message: () => m.ha_reminder_message() },
  ];

  const VARIABLES: Record<string, { label: () => string; sample: () => string }> = {
    membre: { label: () => m.ha_var_member(), sample: () => '@camille' },
    montant: { label: () => m.ha_var_amount(), sample: () => money(15) },
    date: { label: () => m.ha_var_date(), sample: () => new Date(Date.now() + 30 * 86_400_000).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long' }) },
    campagne: { label: () => m.ha_campaign(), sample: () => payments[0]?.campaign ?? m.ha_campaign() },
    collecte: { label: () => m.ha_collected(), sample: () => money(340) },
    objectif: { label: () => m.ha_var_target(), sample: () => money(draft?.target || 1000) },
  };

  let editing = $state<number | null>(null);
  let draft = $state<Draft | null>(null);
  let saving = $state(false);

  const section = $derived(SECTIONS.find((entry) => entry.key === current)!);
  const rulesOf = (key: Key): Partial<Draft>[] => (key === 'donor' ? features.donor.tiers : features[key].rules);
  const rules = $derived(rulesOf(current));

  /** Campagnes déjà vues dans les paiements : proposées à la saisie, sans l'imposer. */
  const campaigns = $derived.by(() => {
    const wanted = current === 'member' ? 'membership' : current === 'tickets' ? 'ticket' : null;
    return [...new Map(payments.filter((p) => !wanted || p.type === wanted).map((p) => [p.formSlug, p.campaign]))];
  });
  const campaignName = (slug: string) => payments.find((p) => p.formSlug === slug)?.campaign ?? slug;

  const whatLabel = (what: Draft['what']) => (what === 'membership' ? m.ha_memberships_count() : what === 'donation' ? m.ha_donations() : m.ha_what_all());

  function summary(rule: Partial<Draft>): [string, string] {
    switch (current) {
      case 'member':
        return [roleName(rule.roleId!), `${rule.formSlug ? campaignName(rule.formSlug) : m.ha_all_memberships()} · ${rule.months ? m.ha_months({ count: rule.months }) : m.ha_lifetime()}`];
      case 'donor':
        return [m.ha_from_amount({ amount: money(rule.min!) }), roleName(rule.roleId!)];
      case 'announce':
        return [channelName(rule.channelId!), whatLabel(rule.what!)];
      case 'goals':
        return [campaignName(rule.formSlug!), `${money(rule.target!)} · ${channelName(rule.channelId!)}`];
      case 'tickets':
        return [campaignName(rule.formSlug!), roleName(rule.roleId!)];
      case 'reminders':
        return [m.ha_days_before({ count: rule.days! }), rule.message!];
    }
  }

  function open(index: number | null) {
    const rule: Partial<Draft> = index === null ? {} : rules[index]!;
    editing = index ?? rules.length;
    draft = {
      formSlug: '',
      roleId: '',
      channelId: '',
      message: section.message(),
      what: 'all',
      min: null,
      target: null,
      days: null,
      messageId: null,
      ...rule,
      months: rule.months ?? 12,
      expires: index === null ? true : rule.months !== null,
    };
  }

  function close() {
    editing = null;
    draft = null;
  }

  function select(key: Key) {
    if (key !== current) close();
    current = key;
  }

  /** La forme attendue par le serveur pour la fonctionnalité affichée. */
  function toRule(d: Draft) {
    const formSlug = d.formSlug.trim();
    switch (current) {
      case 'member':
        return { formSlug, roleId: d.roleId, months: d.expires ? (d.months ?? 12) : null };
      case 'donor':
        return { min: d.min, roleId: d.roleId };
      case 'announce':
        return { what: d.what, channelId: d.channelId, message: d.message };
      case 'goals':
        return { formSlug, target: d.target, channelId: d.channelId, message: d.message, messageId: d.messageId };
      case 'tickets':
        return { formSlug, roleId: d.roleId };
      case 'reminders':
        return { days: d.days, message: d.message };
    }
  }

  async function persist(key: Key, on: boolean, list: unknown[]) {
    saving = true;
    try {
      const value = key === 'donor' ? { on, tiers: list } : { on, rules: list };
      const next = await saveHelloAssoFeatures({ ...features, [key]: value } as HelloAssoFeatures);
      if (next) onsaved(next);
      toast.success(m.ha_saved());
      return true;
    } catch (err) {
      const code = (err as { code?: string }).code;
      toast.error(
        code === 'bad-role' ? m.ha_bad_role() : code === 'bad-channel' ? m.ha_bad_channel() : code === 'bad-fields' ? m.ha_rule_incomplete() : m.ha_save_error(),
      );
      return false;
    } finally {
      saving = false;
    }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!draft || editing === null) return;
    // Les sélecteurs de salon et l'éditeur de message ignorent `required`.
    const needsChannel = current === 'announce' || current === 'goals';
    const needsMessage = needsChannel || current === 'reminders';
    if ((needsChannel && !draft.channelId) || (needsMessage && !draft.message.trim())) {
      toast.error(m.ha_rule_incomplete());
      return;
    }
    const list: unknown[] = [...rules];
    list[editing] = toRule(draft);
    // Une règle ajoutée dans une fonctionnalité vide l'allume.
    if (await persist(current, features[current].on || rules.length === 0, list)) close();
  }
</script>

<div class="grid items-start gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
  <ul class="section-card-flush divide-y divide-outline-variant">
    {#each SECTIONS as entry (entry.key)}
      {@const count = rulesOf(entry.key).length}
      <li class="flex items-center gap-3 pr-3.5 {entry.key === current ? 'bg-surface-selection' : 'hover:bg-surface-container'}">
        <button type="button" class="min-w-0 flex-1 cursor-pointer px-4 py-3 text-left" aria-current={entry.key === current ? 'true' : undefined} onclick={() => select(entry.key)}>
          <span class="block truncate text-sm font-medium text-on-surface">{entry.title()}</span>
          <span class="block text-2xs text-on-surface-variant">
            {!features[entry.key].on ? m.ha_feature_off() : count ? m.ha_rules_count({ count }) : m.ha_feature_todo()}
          </span>
        </button>
        <ToggleSwitch
          size="sm"
          checked={features[entry.key].on}
          disabled={saving}
          ariaLabel={entry.title()}
          onToggle={(on) => {
            select(entry.key);
            persist(entry.key, on, rulesOf(entry.key));
            if (on && !rulesOf(entry.key).length) open(null);
          }}
        />
      </li>
    {/each}
  </ul>

  <section class="section-card space-y-3.5 p-4" aria-label={section.title()}>
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 class="text-body-md font-semibold text-on-surface">{section.title()}</h2>
        <p class="text-body-sm text-on-surface-variant">{section.desc()}</p>
      </div>
      {#if !draft && rules.length < MAX_RULES}
        <Button size="sm" variant="primary" onclick={() => open(null)}>{section.add()}</Button>
      {/if}
    </div>

    {#if !features[current].on && rules.length}
      <p class="text-body-sm text-warning">{m.ha_feature_off_note()}</p>
    {/if}

    <div class="divide-y divide-outline-variant rounded-xl bg-surface-container-low">
      {#each rules as rule, i (i)}
        {#if editing !== i}
          {@const [name, detail] = summary(rule)}
          <div class="flex min-h-12 items-center gap-3 px-3.5 py-2">
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-medium text-on-surface">{name}</p>
              <p class="truncate text-2xs text-on-surface-variant">{detail}</p>
            </div>
            <Button size="sm" variant="ghost" onclick={() => open(i)}>{m.ha_edit()}</Button>
            <Button size="sm" variant="ghost" disabled={saving} onclick={() => { close(); persist(current, features[current].on, rules.filter((_, j) => j !== i)); }}>
              {m.ha_tier_remove()}
            </Button>
          </div>
        {/if}
      {:else}
        {#if !draft}
          <p class="p-3.5 text-body-sm text-on-surface-variant">{m.ha_no_rule()}</p>
        {/if}
      {/each}

      {#if draft}
      <form class="space-y-3 p-3.5" onsubmit={submit}>
        {#if current === 'member' || current === 'goals' || current === 'tickets'}
          <Field label={m.ha_campaign_slug()} hint={current === 'member' ? m.ha_campaign_all_hint() : ''} required={current !== 'member'}>
            {#snippet children(id, describedBy)}
              <input {id} aria-describedby={describedBy} class="input w-full" list="ha-campaigns" maxlength="100" required={current !== 'member'} bind:value={draft!.formSlug} />
              <datalist id="ha-campaigns">
                {#each campaigns as [slug, name] (slug)}<option value={slug}>{name}</option>{/each}
              </datalist>
            {/snippet}
          </Field>
        {/if}

        {#if current === 'announce'}
          <Field label={m.ha_what()}>
            {#snippet children(id)}
              <select {id} class="input w-full" bind:value={draft!.what}>
                {#each ['all', 'membership', 'donation'] as const as what (what)}<option value={what}>{whatLabel(what)}</option>{/each}
              </select>
            {/snippet}
          </Field>
        {/if}

        {#if current === 'donor' || current === 'goals' || current === 'reminders'}
          <Field label={current === 'donor' ? m.ha_tier_from() : current === 'goals' ? m.ha_target() : m.ha_days_field()} required>
            {#snippet children(id)}
              {#if current === 'donor'}
                <input {id} class="input w-40" type="number" min="1" max="100000" step="0.01" required bind:value={draft!.min} />
              {:else if current === 'goals'}
                <input {id} class="input w-40" type="number" min="1" max="10000000" step="0.01" required bind:value={draft!.target} />
              {:else}
                <input {id} class="input w-40" type="number" min="1" max="365" step="1" required bind:value={draft!.days} />
              {/if}
            {/snippet}
          </Field>
        {/if}

        {#if current === 'member' || current === 'donor' || current === 'tickets'}
          <Field label={m.ha_role()} required>
            {#snippet children(id)}
              <select {id} class="input w-full" required bind:value={draft!.roleId}>
                <option value="">{m.ha_choose_role()}</option>
                {#each roles as role (role.id)}<option value={role.id}>@{role.name}</option>{/each}
              </select>
            {/snippet}
          </Field>
        {/if}

        {#if current === 'member'}
          <div class="flex flex-wrap items-center gap-3 text-body-sm text-on-surface">
            <label class="flex items-center gap-2">
              <ToggleSwitch size="sm" checked={draft.expires} ariaLabel={m.ha_expires()} onToggle={(value) => (draft!.expires = value)} />
              {m.ha_expires()}
            </label>
            {#if draft.expires}
              <input class="input w-24" type="number" min="1" max="120" step="1" required aria-label={m.ha_duration()} bind:value={draft.months} />
              <span>{m.ha_duration_unit()}</span>
            {/if}
          </div>
        {/if}

        {#if current === 'announce' || current === 'goals'}
          <div class="space-y-1">
            <span class="block text-body-sm font-medium text-on-surface">{m.ha_channel()}</span>
            <ChannelSelect {channels} bind:value={draft.channelId} label={m.ha_channel()} />
          </div>
        {/if}

        {#if section.variables.length}
          <div class="space-y-1">
            <span class="text-body-sm font-medium text-on-surface">{m.ha_message()}</span>
            <MessageEditor
              bind:value={draft.message}
              label={m.ha_message()}
              variables={section.variables.map((name) => ({ name, label: VARIABLES[name]!.label(), sample: VARIABLES[name]!.sample() }))}
            />
          </div>
        {/if}

        <div class="flex gap-2">
          <Button type="submit" variant="primary" size="sm" loading={saving}>{m.ha_save()}</Button>
          <Button size="sm" variant="ghost" onclick={close}>{m.ha_cancel()}</Button>
        </div>
      </form>
      {/if}
    </div>
  </section>
</div>
