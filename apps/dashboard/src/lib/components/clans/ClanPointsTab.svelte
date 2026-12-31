<script lang="ts">
  import { onMount } from 'svelte';
  import {
    computeClanLevelUpPoints,
    normalizeLevelCurve,
    DEFAULT_LEVEL_CURVE,
    MIN_CLAN_REFERENCE_LEVEL,
    type LevelCurve,
  } from '@kotbo/shared';
  import { adjustClanPoints, fetchLevelingData, type ClanEntry } from '../../api';
  import { createAsyncActionState } from '../../asyncAction.svelte';
  import type { ClanSettingsForm } from '../../clanSettingsForm';
  import { m, dateLocale } from '../../i18n';
  import InlineFeedback from '../InlineFeedback.svelte';
  import MemberSearchSelect from '../MemberSearchSelect.svelte';
  import { Button, Field, SectionCard, Segmented } from '../ui';
  import ClanChannelField from './ClanChannelField.svelte';
  import ClanNumberField from './ClanNumberField.svelte';
  import ClanSelectField from './ClanSelectField.svelte';
  import ClanSwitchRow from './ClanSwitchRow.svelte';
  import type { ClanDiscord } from './clanOptions';

  let {
    form = $bindable(),
    clans,
    discord,
    canManageSettings,
    onAdjusted,
  }: {
    form: ClanSettingsForm;
    clans: ClanEntry[];
    discord: ClanDiscord;
    canManageSettings: boolean;
    onAdjusted: () => Promise<void>;
  } = $props();

  // Même borne que l'API : au-delà, c'est une faute de frappe.
  const MAX_MANUAL_POINTS = 1_000_000;

  const action = createAsyncActionState();
  let target = $state<'clan' | 'member'>('clan');
  let clanId = $state<string | null>('');
  let userId = $state('');
  let amount = $state(100);

  const targetChosen = $derived(target === 'clan' ? !!clanId : !!userId);

  // L'aperçu suit le coût réel des niveaux du serveur, réglé dans Niveaux.
  let levelCurve = $state<LevelCurve>(DEFAULT_LEVEL_CURVE);
  onMount(async () => {
    const config = (await fetchLevelingData().catch(() => null))?.config;
    if (!config) return;
    levelCurve = normalizeLevelCurve({
      baseXp: config.curveBaseXp,
      linearXp: config.curveLinearXp,
      exponent: config.curveExponent,
      maxLevel: config.maxLevel,
    });
  });

  const preview = $derived.by(() => {
    const reference = Math.max(MIN_CLAN_REFERENCE_LEVEL, form.clanXpReferenceLevel || MIN_CLAN_REFERENCE_LEVEL);
    return [...new Set([2, 10, reference, 50, 100])]
      .filter((level) => level >= MIN_CLAN_REFERENCE_LEVEL && (levelCurve.maxLevel === 0 || level <= levelCurve.maxLevel))
      .sort((a, b) => a - b)
      .map((level) => ({
        level,
        isReference: level === reference,
        points: computeClanLevelUpPoints(level - 1, level, {
          flatPerLevelUp: form.clanXpPerLevelUp,
          proportional: true,
          referenceLevel: reference,
        }, levelCurve),
      }));
  });

  // Un champ vidé vaut `null` le temps de la saisie.
  const referenceHint = $derived(
    form.clanXpReferenceLevel && form.clanXpPerLevelUp
      ? m.clan_reference_level_hint({ level: form.clanXpReferenceLevel, points: form.clanXpPerLevelUp })
      : '',
  );

  // La saisie reste un montant positif : c'est le bouton choisi qui donne le
  // sens, un champ signé se prête trop facilement à un retrait involontaire.
  async function adjust(direction: 1 | -1) {
    if (!canManageSettings || !targetChosen) return;
    const points = Math.round(amount);
    if (!(points >= 1)) {
      action.setError(m.clan_err_invalid_amount());
      return;
    }
    const forMember = target === 'member';
    let debtRepaid = 0;

    const adjusted = await action.run(async () => {
      const res = await adjustClanPoints({
        clanId: forMember ? null : clanId,
        ...(forMember ? { userId } : {}),
        amount: direction * Math.min(MAX_MANUAL_POINTS, points),
      });
      if (!res) throw new Error(forMember
        ? (direction < 0 ? m.clan_err_remove_member_points() : m.clan_err_add_member_points())
        : (direction < 0 ? m.clan_err_remove_clan_points() : m.clan_err_add_clan_points()));
      debtRepaid = res.debtRepaid ?? 0;
      if (forMember) userId = '';
      amount = 100;
      await onAdjusted();
      return true;
    }, { successMessage: forMember ? m.clan_success_member_points_adjusted() : m.clan_success_points_adjusted() });

    // Un ajout qui rembourse une dette n'arrive pas entier au classement : sans
    // ce message, l'écart passerait pour un bug.
    if (adjusted && debtRepaid > 0) {
      action.setMessage(m.clan_points_debt_repaid({ amount: debtRepaid.toLocaleString(dateLocale()) }));
    }
  }
</script>

<div class="space-y-6">
  <SectionCard icon="Award" title={m.clan_points_config_heading()}>
    <div class="space-y-4">
      <ClanSwitchRow label={m.clan_levelup_gain_title()} description={m.clan_levelup_gain_desc()} bind:checked={form.clanXpFromLevelUp} disabled={!canManageSettings} />
      {#if form.clanXpFromLevelUp}
        <ClanNumberField id="clan-xp-levelup-amount" label={m.clan_levelup_points_label()} unit={m.clan_xp_per_level_unit()} bind:value={form.clanXpPerLevelUp} disabled={!canManageSettings} />
        <ClanSwitchRow label={m.clan_proportional_title()} description={m.clan_proportional_desc()} bind:checked={form.clanXpLevelUpProportional} disabled={!canManageSettings} />
        {#if form.clanXpLevelUpProportional}
          <ClanNumberField
            id="clan-xp-reference-level"
            label={m.clan_reference_level_label()}
            hint={referenceHint}
            min={MIN_CLAN_REFERENCE_LEVEL}
            max={1000}
            bind:value={form.clanXpReferenceLevel}
            disabled={!canManageSettings}
          />
          <table aria-label={m.a11y_tbl_level_points()} class="w-full max-w-md text-left text-xs">
            <thead>
              <tr class="border-b border-outline-variant/30 text-on-surface-variant">
                <th scope="col" class="py-2 font-semibold">{m.clan_preview_level()}</th>
                <th scope="col" class="py-2 text-right font-semibold">{m.clan_preview_points()}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-outline-variant/20">
              {#each preview as row (row.level)}
                <tr class:font-bold={row.isReference}>
                  <td class="py-2 text-on-surface-variant">{m.clan_preview_level_n({ level: row.level })}</td>
                  <td class="py-2 text-right tabular-nums text-on-surface">{row.points.toLocaleString(dateLocale())}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        {/if}
      {/if}

      <ClanSwitchRow label={m.clan_boost_gain_title()} description={m.clan_boost_gain_desc()} bind:checked={form.clanXpFromBoost} disabled={!canManageSettings} />
      {#if form.clanXpFromBoost}
        <ClanNumberField id="clan-xp-boost-amount" label={m.clan_boost_points_label()} unit={m.clan_boost_points_unit()} bind:value={form.clanXpPerBoost} disabled={!canManageSettings} />
      {/if}

      <ClanChannelField
        id="clan-points-feed-channel"
        label={m.clan_points_feed_title()}
        hint={m.clan_points_feed_desc()}
        bind:value={form.clanPointsFeedChannelId}
        channels={discord.channels}
        noneLabel={m.clan_points_feed_none()}
        disabled={!canManageSettings}
      />
    </div>
  </SectionCard>

  {#if canManageSettings}
    <SectionCard icon="Pencil" title={m.clan_manual_points_heading()} description={m.clan_manual_points_desc()}>
      <div class="space-y-4">
        <InlineFeedback state={action} />
        <Segmented
          label={m.clan_manual_points_target()}
          options={[
            { value: 'clan', label: m.clan_col_name(), icon: 'Swords' },
            { value: 'member', label: m.clan_member_id_label(), icon: 'user' },
          ]}
          value={target}
          onchange={(value) => (target = value)}
        />
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {#if target === 'clan'}
            <ClanSelectField
              id="manual-points-clan"
              label={m.clan_select_clan_label()}
              bind:value={clanId}
              options={clans.map((clan) => ({ id: clan.id, name: clan.name }))}
              placeholder={m.clan_choose_clan_placeholder()}
            />
          {:else}
            <Field id="manual-points-member" label={m.clan_member_id_label()}>
              {#snippet children(id, describedBy)}
                <MemberSearchSelect {id} {describedBy} bind:value={userId} placeholder={m.clan_id_placeholder()} />
              {/snippet}
            </Field>
          {/if}
          <ClanNumberField id="manual-points-amount" label={m.clan_xp_amount_label()} min={1} max={MAX_MANUAL_POINTS} bind:value={amount} />
        </div>
        <div class="flex flex-wrap gap-2">
          <Button variant="primary" size="sm" icon="Add" loading={action.state.loading} disabled={!targetChosen} disabledReason={m.common_reason_fill_field()} onclick={() => adjust(1)}>
            {m.clan_add_points_btn()}
          </Button>
          <Button variant="danger" size="sm" icon="Minus" loading={action.state.loading} disabled={!targetChosen} disabledReason={m.common_reason_fill_field()} onclick={() => adjust(-1)}>
            {m.clan_remove_points_btn()}
          </Button>
        </div>
      </div>
    </SectionCard>
  {/if}
</div>
