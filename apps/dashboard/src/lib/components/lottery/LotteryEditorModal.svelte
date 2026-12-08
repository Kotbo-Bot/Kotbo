<script lang="ts">
  import {
    DISCORD_BUTTON_EMOJI_MAX,
    DISCORD_BUTTON_LABEL_MAX,
    EMBED_IMAGE_URL_MAX,
    LOTTERY_DESCRIPTION_MAX,
    LOTTERY_ITEM_QUANTITY,
    LOTTERY_MAX_TICKETS_PER_MEMBER,
    LOTTERY_MAX_TICKETS_TOTAL,
    LOTTERY_OFFERS_MAX,
    LOTTERY_OFFER_COINS,
    LOTTERY_OFFER_LABEL_MAX,
    LOTTERY_OFFER_TICKETS,
    LOTTERY_PRIZES_MAX,
    LOTTERY_PRIZE_COINS,
    LOTTERY_PRIZE_LABEL_MAX,
    LOTTERY_TITLE_MAX,
    validateLotteryAppearance,
    validateLotteryDetails,
    validateLotteryEndsAt,
    validateLotteryOffers,
    validateLotteryPrizes,
    validateLotteryText,
    type DiscordButtonLook,
    type DiscordButtonStyle,
    type LotteryDetailsError,
    type LotteryOffer,
    type LotteryPrize,
  } from '@kotbo/shared';
  import type { BotRoleAccess } from '@kotbo/contracts';
  import { fly } from 'svelte/transition';
  import { createLottery, updateLottery, type Lottery, type LotteryItem } from '../../api/lottery';
  import { sortItemsByRarity } from '../../dropItemPicker';
  import { m, dateLocale } from '../../i18n';
  import Modal from '../Modal.svelte';
  import SearchableSelect from '../SearchableSelect.svelte';
  import MultiSelect from '../MultiSelect.svelte';
  import Papicon from '../Papicon.svelte';
  import Button from '../ui/Button.svelte';
  import Callout from '../ui/Callout.svelte';
  import Field from '../ui/Field.svelte';
  import EmojiPicker from '../EmojiPicker.svelte';
  import FormColorPicker from '../FormColorPicker.svelte';
  import ButtonStylePicker from '../ButtonStylePicker.svelte';
  import DiscordButtonMessagePreview from '../DiscordButtonMessagePreview.svelte';
  import { seasonRoleRefusal } from '../seasons/seasonRoleBlockers';
  import { createLotteryLabels } from './lotteryLabels';
  import { LOTTERY_APPEARANCE_MESSAGES, LOTTERY_DETAILS_MESSAGES, LOTTERY_OFFER_MESSAGES, LOTTERY_PRIZE_MESSAGES } from './lotteryMessages';

  let {
    open = $bindable(false),
    lottery = null,
    roles,
    channels,
    items,
    economyEnabled,
    rpgEnabled,
    currency,
    botRoleAccess = null,
    onDone,
  }: {
    open?: boolean;
    /** Loterie à modifier ; `null` pour en créer une. */
    lottery?: Lottery | null;
    roles: Array<{ id: string; name: string; position?: number }>;
    channels: Array<{ id: string; name: string }>;
    items: LotteryItem[];
    /** Sans l'économie, les offres et les lots en monnaie ou en objets ne fonctionnent pas. */
    economyEnabled: boolean;
    /** Sans RPG, les offres et les lots en objets ne fonctionnent pas. */
    rpgEnabled: boolean;
    /** Monnaie de l'économie du serveur, nommée par lui. */
    currency: { name: string; emoji: string };
    /** Ce que le bot peut attribuer : un rôle qu'il ne pourra pas donner est signalé. */
    botRoleAccess?: BotRoleAccess | null;
    onDone?: () => void;
  } = $props();

  /**
   * Lignes du formulaire : toutes les valeurs restent présentes quelle que soit la sorte
   * choisie, pour qu'en changer puis revenir ne perde rien. `key` : repère stable, pour
   * que supprimer une ligne ne décale pas les sélecteurs des suivantes.
   */
  /** Apparence d'un bouton dans le formulaire : texte vide et couleur absente = par défaut. */
  type LookRow = { label: string; emoji: string; style: DiscordButtonStyle | undefined };
  type OfferRow = { key: number; kind: LotteryOffer['kind']; coins: number; itemId: string | null; quantity: number; label: string; tickets: number; button: LookRow };
  type PrizeRow = { key: number; kind: LotteryPrize['kind']; coins: number; itemId: string | null; quantity: number; roleId: string | null; label: string };

  let nextKey = 0;
  const toLookRow = (look: DiscordButtonLook | undefined): LookRow => ({ label: look?.label ?? '', emoji: look?.emoji ?? '', style: look?.style });
  /** Les champs vides sont écartés par la validation partagée : le bouton garde alors sa valeur par défaut. */
  const fromLookRow = (row: LookRow) => ({ label: row.label, emoji: row.emoji, style: row.style });
  const toOfferRow = (offer: LotteryOffer): OfferRow => ({
    key: nextKey++,
    kind: offer.kind,
    coins: offer.kind === 'COINS' ? offer.coins : 100,
    itemId: offer.kind === 'ITEM' ? offer.itemId : null,
    quantity: offer.kind === 'ITEM' ? offer.quantity : 1,
    label: offer.kind === 'CUSTOM' ? offer.label : '',
    tickets: offer.tickets,
    button: toLookRow(offer.button),
  });
  const toPrizeRow = (prize: LotteryPrize): PrizeRow => ({
    key: nextKey++,
    kind: prize.kind,
    coins: prize.kind === 'COINS' ? prize.coins : 1000,
    itemId: prize.kind === 'ITEM' ? prize.itemId : null,
    quantity: prize.kind === 'ITEM' ? prize.quantity : 1,
    roleId: prize.kind === 'ROLE' ? prize.roleId : null,
    label: prize.kind === 'CUSTOM' ? prize.label : '',
  });
  function fromOfferRow(row: OfferRow) {
    const button = fromLookRow(row.button);
    switch (row.kind) {
      case 'COINS': return { kind: row.kind, coins: row.coins, tickets: row.tickets, button };
      case 'ITEM': return { kind: row.kind, itemId: row.itemId ?? '', quantity: row.quantity, tickets: row.tickets, button };
      case 'FREE': return { kind: row.kind, tickets: row.tickets, button };
      case 'CUSTOM': return { kind: row.kind, label: row.label, tickets: row.tickets, button };
    }
  }
  function fromPrizeRow(row: PrizeRow) {
    switch (row.kind) {
      case 'COINS': return { kind: row.kind, coins: row.coins };
      case 'ITEM': return { kind: row.kind, itemId: row.itemId ?? '', quantity: row.quantity };
      case 'ROLE': return { kind: row.kind, roleId: row.roleId ?? '' };
      case 'CUSTOM': return { kind: row.kind, label: row.label };
    }
  }

  let title = $state('');
  let description = $state('');
  let channelId = $state<string | null>(null);
  let endsAtLocal = $state('');
  let maxTicketsPerMember = $state(10);
  /** Vide = sans plafond pour toute la loterie. */
  let maxTickets = $state<number | null>(null);
  let requestChannelId = $state<string | null>(null);
  let wheelAnimation = $state(true);
  let requiredRoleIds = $state<string[]>([]);
  let offers = $state<OfferRow[]>([]);
  let prizes = $state<PrizeRow[]>([]);
  /** Couleur de l'annonce ; vide = celle du bot. */
  let embedColor = $state('');
  let imageUrl = $state('');
  let mineButton = $state<LookRow>(toLookRow(undefined));
  let saving = $state(false);
  /** Volet de l'apparence (boutons et annonce), ouvert sur le côté du formulaire. */
  let showLook = $state(false);

  /** Une loterie ouverte a déjà vendu des tickets sur ces offres et ces lots : ils sont figés. */
  const locked = $derived(lottery?.status === 'OPEN');

  /** `datetime-local` attend l'heure locale, sans fuseau ni secondes. */
  function toLocalInput(iso: string): string {
    const date = new Date(iso);
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  $effect(() => {
    if (!open) return;
    showLook = false;
    title = lottery?.title ?? '';
    description = lottery?.description ?? '';
    channelId = lottery?.channelId ?? null;
    endsAtLocal = toLocalInput(lottery?.endsAt ?? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString());
    maxTicketsPerMember = lottery?.maxTicketsPerMember ?? 10;
    maxTickets = lottery?.maxTickets ?? null;
    requestChannelId = lottery?.requestChannelId ?? null;
    wheelAnimation = lottery?.wheelAnimation ?? true;
    requiredRoleIds = [...(lottery?.requiredRoleIds ?? [])];
    offers = (lottery?.offers ?? [{ kind: 'COINS', coins: 100, tickets: 1 }]).map(toOfferRow);
    prizes = (lottery?.prizes ?? []).map(toPrizeRow);
    // Absente quand le bot n'est pas encore à jour : l'annonce garde son apparence par défaut.
    embedColor = lottery?.appearance?.embedColor ?? '';
    imageUrl = lottery?.appearance?.imageUrl ?? '';
    mineButton = toLookRow(lottery?.appearance?.mineButton);
  });

  const endsAtIso = $derived.by(() => {
    const date = new Date(endsAtLocal);
    return Number.isNaN(date.getTime()) ? '' : date.toISOString();
  });
  /** Une loterie ouverte ne revalide son échéance que si elle change : un tirage imminent n'empêche pas de corriger le titre. */
  const endsAtChanged = $derived(!lottery || toLocalInput(lottery.endsAt) !== endsAtLocal);
  const detailsError = $derived.by((): LotteryDetailsError | null => {
    if (!locked) {
      const check = validateLotteryDetails({ title, description, endsAt: endsAtIso, maxTicketsPerMember, maxTickets, requiredRoleIds }, new Date());
      return 'error' in check ? check.error : null;
    }
    const text = validateLotteryText({ title, description });
    if ('error' in text) return text.error;
    const schedule = endsAtChanged ? validateLotteryEndsAt(endsAtIso, new Date()) : null;
    return schedule && 'error' in schedule ? schedule.error : null;
  });
  const offersCheck = $derived(validateLotteryOffers(offers.map(fromOfferRow)));
  const prizesCheck = $derived(validateLotteryPrizes(prizes.map(fromPrizeRow)));
  const appearanceCheck = $derived(validateLotteryAppearance({ embedColor, imageUrl, mineButton: fromLookRow(mineButton) }));

  const DATE_ERRORS: LotteryDetailsError[] = ['BAD_END_DATE', 'END_TOO_SOON', 'END_TOO_FAR'];
  const fieldError = (errors: LotteryDetailsError[]) => (detailsError && errors.includes(detailsError) ? LOTTERY_DETAILS_MESSAGES[detailsError]() : undefined);
  const titleError = $derived(title.length > 0 ? fieldError(['BAD_TITLE']) : undefined);
  const descriptionError = $derived(fieldError(['BAD_DESCRIPTION']));
  const dateError = $derived(fieldError(DATE_ERRORS));
  const maxError = $derived(fieldError(['BAD_MAX_TICKETS']));
  const rolesError = $derived(fieldError(['BAD_REQUIRED_ROLES']));
  const maxTotalError = $derived(fieldError(['BAD_MAX_TOTAL']));
  const channelOptions = $derived(channels.map((channel) => ({ id: channel.id, name: `#${channel.name}` })));
  /** Le salon des demandes ne sert qu'aux billets libres : il n'apparaît qu'avec eux. */
  const hasCustomOffer = $derived(offers.some((row) => row.kind === 'CUSTOM'));
  // Une loterie ouverte change encore l'apparence de ses boutons : ses offres restent vérifiées.
  const offersError = $derived('error' in offersCheck ? LOTTERY_OFFER_MESSAGES[offersCheck.error]() : null);
  const prizesError = $derived(!locked && 'error' in prizesCheck ? LOTTERY_PRIZE_MESSAGES[prizesCheck.error]() : null);
  const appearanceError = (errors: Array<keyof typeof LOTTERY_APPEARANCE_MESSAGES>) =>
    'error' in appearanceCheck && errors.includes(appearanceCheck.error) ? LOTTERY_APPEARANCE_MESSAGES[appearanceCheck.error]() : undefined;
  const embedColorError = $derived(appearanceError(['BAD_APPEARANCE', 'BAD_EMBED_COLOR']));
  const imageUrlError = $derived(appearanceError(['BAD_IMAGE_URL']));
  const mineButtonError = $derived(appearanceError(['BAD_MINE_BUTTON']));
  const canSubmit = $derived(
    !detailsError && 'offers' in offersCheck && 'appearance' in appearanceCheck && (locked || 'prizes' in prizesCheck) && !saving,
  );
  const usesItems = $derived([...offers, ...prizes].some((row) => row.kind === 'ITEM'));
  const usesEconomy = $derived(usesItems || [...offers, ...prizes].some((row) => row.kind === 'COINS'));
  const currencyLabel = $derived(`${currency.emoji} ${currency.name}`.trim());

  const itemOptions = $derived(sortItemsByRarity(items).map((item) => ({ id: item.id, name: `${item.emoji} ${item.name}`.trim() })));
  const roleOptions = $derived(roles.map((role) => ({ id: role.id, name: `@${role.name}` })));
  const { offerLabel, prizeLabel } = createLotteryLabels(() => ({ items, currencyLabel, roles }));

  const lookIsCustom = (look: LookRow) => !!(look.label.trim() || look.emoji.trim() || look.style);
  /** Une apparence a été changée : l'onglet du volet le signale tant qu'il est fermé. */
  const hasCustomLook = $derived(!!embedColor || !!imageUrl.trim() || lookIsCustom(mineButton) || offers.some((row) => lookIsCustom(row.button)));

  /**
   * Échap ferme d'abord le volet ; la fenêtre ne se ferme qu'à l'appui suivant. Le volet se
   * ferme après coup : la fenêtre lit encore `closeOnEscape` à faux pendant cet appui, quel
   * que soit l'ordre des écouteurs.
   */
  function closeLookOnEscape(event: KeyboardEvent) {
    if (event.key === 'Escape' && open && showLook) setTimeout(() => showLook = false);
  }

  /** Couleur de l'annonce quand le staff n'en choisit pas : celle du bot. */
  const DEFAULT_EMBED_COLOR = '#5865F2';
  /** Texte d'un bouton d'offre laissé vide : celui que le bot tire de l'offre. */
  const offerButtonDefault = (row: OfferRow) => {
    const offer = validateLotteryOffers([{ ...fromOfferRow(row), button: undefined }]);
    return 'offers' in offer ? offerLabel(offer.offers[0]) : m.reaction_roles_preview_button_default();
  };
  const offerPreview = $derived(offers.map((row) => ({
    emoji: row.button.emoji.trim() || undefined,
    text: (row.button.label.trim() || offerButtonDefault(row)).slice(0, DISCORD_BUTTON_LABEL_MAX),
    style: row.button.style ?? (row.kind === 'FREE' ? 'success' as const : 'primary' as const),
  })));
  const minePreview = $derived({
    emoji: mineButton.emoji.trim() || undefined,
    text: mineButton.label.trim() || m.lot_mine_button_default(),
    style: mineButton.style ?? 'secondary' as const,
  });
  const previewFields = $derived([
    ...(prizes.length > 0 && 'prizes' in prizesCheck
      ? [{ name: m.lot_prizes_heading(), value: prizesCheck.prizes.map((prize, index) => `${index + 1}. ${prizeLabel(prize)}`).join('\n') }]
      : []),
    ...('offers' in offersCheck && offersCheck.offers.length > 0
      ? [{ name: m.lot_offers_heading(), value: offersCheck.offers.map(offerLabel).join('\n') }]
      : []),
    ...(endsAtIso
      ? [{ name: m.lot_field_ends_at(), value: new Date(endsAtIso).toLocaleString(dateLocale(), { dateStyle: 'full', timeStyle: 'short' }), inline: true }]
      : []),
  ]);
  const refusal = (roleId: string | null) => seasonRoleRefusal(roleId, roles, botRoleAccess) ?? undefined;

  const OFFER_KINDS: Array<{ id: LotteryOffer['kind']; label: () => string }> = [
    { id: 'COINS', label: () => currencyLabel },
    { id: 'ITEM', label: () => m.lot_kind_item() },
    { id: 'FREE', label: () => m.lot_kind_free() },
    { id: 'CUSTOM', label: () => m.lot_kind_ticket_custom() },
  ];
  const PRIZE_KINDS: Array<{ id: LotteryPrize['kind']; label: () => string }> = [
    { id: 'COINS', label: () => currencyLabel },
    { id: 'ITEM', label: () => m.lot_kind_item() },
    { id: 'ROLE', label: () => m.lot_kind_role() },
    { id: 'CUSTOM', label: () => m.lot_kind_custom() },
  ];

  function addOffer() {
    offers = [...offers, toOfferRow({ kind: 'COINS', coins: 100, tickets: 1 })];
  }

  function addPrize() {
    prizes = [...prizes, toPrizeRow({ kind: 'COINS', coins: 1000 })];
  }

  /** Les lots se gagnent dans l'ordre de la liste : remonter un lot avance son rang. */
  function movePrize(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= prizes.length) return;
    const next = [...prizes];
    [next[index], next[target]] = [next[target], next[index]];
    prizes = next;
  }

  async function submit() {
    if (detailsError) return;
    saving = true;
    try {
      const text = { title: title.trim(), description: description.trim() };
      let ok: boolean;
      if (!('offers' in offersCheck) || !('appearance' in appearanceCheck)) return;
      const appearance = appearanceCheck.appearance;
      if (locked && lottery) {
        // Le salon des demandes, la roue et l'apparence restent modifiables : ils ne changent
        // rien aux tickets. Les offres partent pour l'apparence de leurs boutons ; l'API
        // refuse toute autre différence.
        const open = { ...text, requestChannelId, wheelAnimation, offers: offersCheck.offers, appearance };
        ok = await updateLottery(lottery.id, endsAtChanged ? { ...open, endsAt: endsAtIso } : open);
      } else {
        if (!('prizes' in prizesCheck)) return;
        const payload = { ...text, endsAt: endsAtIso, channelId, requestChannelId, wheelAnimation, maxTicketsPerMember, maxTickets, requiredRoleIds, offers: offersCheck.offers, prizes: prizesCheck.prizes, appearance };
        ok = lottery ? await updateLottery(lottery.id, payload) : await createLottery(payload);
      }
      if (ok) {
        open = false;
        onDone?.();
      }
    } finally {
      saving = false;
    }
  }
</script>

{#snippet kindSelect(id: string, value: string, options: Array<{ id: string; label: () => string }>, onChange: (value: string) => void)}
  <select {id} class="input" {value} disabled={locked} onchange={(event) => onChange(event.currentTarget.value)}>
    {#each options as option (option.id)}<option value={option.id}>{option.label()}</option>{/each}
  </select>
{/snippet}

{#snippet itemFields(prefix: string, row: OfferRow | PrizeRow)}
  <Field id="{prefix}-item" label={m.lot_field_item()}>
    {#snippet children(id, describedBy)}
      <SearchableSelect {describedBy} {id} bind:value={row.itemId} options={itemOptions} placeholder={m.lot_item_pick()} disabled={locked} />
    {/snippet}
  </Field>
  <Field id="{prefix}-quantity" label={m.lot_field_quantity()}>
    {#snippet children(id)}
      <input {id} type="number" class="input" min={LOTTERY_ITEM_QUANTITY.min} max={LOTTERY_ITEM_QUANTITY.max} bind:value={row.quantity} disabled={locked} />
    {/snippet}
  </Field>
{/snippet}

{#snippet lookFields(prefix: string, look: LookRow, placeholder: string, error: string | undefined)}
  <div class="space-y-3">
    <Field id="{prefix}-emoji" label={m.lot_field_button_emoji()}>
      {#snippet children(id)}
        <div class="flex gap-1.5 items-center">
          <input {id} type="text" class="input min-w-0" maxlength={DISCORD_BUTTON_EMOJI_MAX} bind:value={look.emoji} />
          <EmojiPicker bind:value={look.emoji} />
        </div>
      {/snippet}
    </Field>
    <Field id="{prefix}-label" label={m.lot_field_button_label()} {error}>
      {#snippet children(id, describedBy)}
        <input {id} type="text" class="input" maxlength={DISCORD_BUTTON_LABEL_MAX} {placeholder} bind:value={look.label} aria-describedby={describedBy} />
      {/snippet}
    </Field>
    <ButtonStylePicker
      label={m.lot_field_button_style()}
      selected={look.style}
      onSelect={(style) => look.style = style}
      onReset={() => look.style = undefined}
    />
  </div>
{/snippet}

{#snippet lookToggle()}
  <button
    type="button"
    onclick={() => showLook = !showLook}
    aria-expanded={showLook}
    aria-controls="lottery-look"
    class="relative inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline cursor-pointer"
  >
    <Papicon icon="Palette" size={14} /> {m.lot_look_open()}
    {#if hasCustomLook && !showLook}
      <span class="w-2 h-2 rounded-full bg-primary" aria-hidden="true"></span>
    {/if}
  </button>
{/snippet}

<svelte:window onkeydown={closeLookOnEscape} />

<Modal
  bind:open
  onClose={() => open = false}
  title={lottery ? m.lot_edit_title() : m.lot_create_title()}
  subtitle={lottery ? lottery.title : m.lot_create_subtitle()}
  size="lg"
  closeOnEscape={!showLook}
>
  <!-- Le volet d'apparence se pose par-dessus le bord droit du formulaire, sans en changer la largeur. -->
  <div class="relative">
  <div class="space-y-5">
    {#if locked}
      <Callout variant="info"><p>{m.lot_editor_locked()}</p></Callout>
    {/if}

    <Field id="lottery-title" label={m.lot_field_title()} error={titleError}>
      {#snippet children(id, describedBy)}
        <input {id} type="text" class="input" maxlength={LOTTERY_TITLE_MAX} placeholder={m.lot_title_ph()} bind:value={title} aria-describedby={describedBy} />
      {/snippet}
    </Field>

    <Field id="lottery-description" label={m.lot_field_description()} hint={m.lot_description_hint()} error={descriptionError}>
      {#snippet children(id, describedBy)}
        <textarea {id} class="input min-h-20" maxlength={LOTTERY_DESCRIPTION_MAX} bind:value={description} aria-describedby={describedBy}></textarea>
      {/snippet}
    </Field>

    <Field id="lottery-ends" label={m.lot_field_ends_at()} hint={m.lot_ends_at_hint()} error={dateError}>
      {#snippet children(id, describedBy)}
        <input {id} type="datetime-local" class="input" bind:value={endsAtLocal} aria-describedby={describedBy} />
      {/snippet}
    </Field>

    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <Field id="lottery-max-total" label={m.lot_field_max_total()} hint={m.lot_max_total_hint()} error={maxTotalError}>
        {#snippet children(id, describedBy)}
          <input {id} type="number" class="input" min={LOTTERY_MAX_TICKETS_TOTAL.min} max={LOTTERY_MAX_TICKETS_TOTAL.max} placeholder={m.lot_max_total_ph()} bind:value={maxTickets} disabled={locked} aria-describedby={describedBy} />
        {/snippet}
      </Field>
      <Field id="lottery-max" label={m.lot_field_max_tickets()} hint={m.lot_max_tickets_hint()} error={maxError}>
        {#snippet children(id, describedBy)}
          <input {id} type="number" class="input" min={LOTTERY_MAX_TICKETS_PER_MEMBER.min} max={LOTTERY_MAX_TICKETS_PER_MEMBER.max} bind:value={maxTicketsPerMember} disabled={locked} aria-describedby={describedBy} />
        {/snippet}
      </Field>
    </div>

    <Field id="lottery-channel" label={m.lot_field_channel()} hint={m.lot_channel_hint()}>
      {#snippet children(id, describedBy)}
        <SearchableSelect {describedBy} {id} bind:value={channelId} options={channelOptions} placeholder={m.lot_channel_pick()} disabled={locked} />
      {/snippet}
    </Field>

    {#if hasCustomOffer || requestChannelId}
      <Field id="lottery-request-channel" label={m.lot_field_request_channel()} hint={m.lot_request_channel_hint()}>
        {#snippet children(id, describedBy)}
          <SearchableSelect {describedBy} {id} bind:value={requestChannelId} options={channelOptions} placeholder={m.lot_request_channel_none()} />
        {/snippet}
      </Field>
    {/if}

    <label class="flex items-start gap-3 cursor-pointer">
      <input type="checkbox" bind:checked={wheelAnimation} class="mt-0.5 w-4 h-4 accent-primary cursor-pointer" />
      <span>
        <span class="block text-sm text-on-surface">{m.lot_field_wheel()}</span>
        <span class="block field-hint">{m.lot_wheel_hint()}</span>
      </span>
    </label>

    <Field id="lottery-roles" label={m.lot_field_required_roles()} hint={m.lot_required_roles_hint()} error={rolesError}>
      {#snippet children(id, describedBy)}
        <MultiSelect {id} {describedBy} bind:values={requiredRoleIds} options={roleOptions} placeholder={m.lot_required_roles_ph()} disabled={locked} />
      {/snippet}
    </Field>

    <section class="space-y-3">
      <div>
        <div class="flex items-center justify-between gap-3 flex-wrap">
          <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="Ticket" size={15} /> {m.lot_offers_heading()}</h3>
          {@render lookToggle()}
        </div>
        <p class="text-xs text-on-surface-variant mt-1">{m.lot_offers_desc()}</p>
      </div>
      <ul class="space-y-3">
        {#each offers as row, index (row.key)}
          <li class="grid grid-cols-2 sm:grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] items-end gap-3 rounded-xl border border-outline-variant/20 bg-surface-container-high/10 p-3">
            <Field id="offer-{index}-kind" label={m.lot_field_payment()}>
              {#snippet children(id)}
                {@render kindSelect(id, row.kind, OFFER_KINDS, (value) => row.kind = value as OfferRow['kind'])}
              {/snippet}
            </Field>
            {#if row.kind === 'COINS'}
              <Field id="offer-{index}-coins" label={m.lot_field_coins()}>
                {#snippet children(id)}
                  <input {id} type="number" class="input" min={LOTTERY_OFFER_COINS.min} max={LOTTERY_OFFER_COINS.max} bind:value={row.coins} disabled={locked} />
                {/snippet}
              </Field>
            {:else if row.kind === 'ITEM'}
              {@render itemFields(`offer-${index}`, row)}
            {:else if row.kind === 'CUSTOM'}
              <Field id="offer-{index}-label" label={m.lot_field_ticket_label()}>
                {#snippet children(id)}
                  <input {id} type="text" class="input" maxlength={LOTTERY_OFFER_LABEL_MAX} placeholder={m.lot_ticket_label_ph()} bind:value={row.label} disabled={locked} />
                {/snippet}
              </Field>
            {/if}
            <Field id="offer-{index}-tickets" label={m.lot_field_tickets()}>
              {#snippet children(id)}
                <input {id} type="number" class="input" min={LOTTERY_OFFER_TICKETS.min} max={LOTTERY_OFFER_TICKETS.max} bind:value={row.tickets} disabled={locked} />
              {/snippet}
            </Field>
            {#if !locked}
              <Button variant="ghost" icon="Trash" aria-label={m.lot_offer_remove({ index: index + 1 })} onclick={() => offers = offers.filter((other) => other.key !== row.key)} />
            {/if}
            {#if row.kind === 'FREE' || row.kind === 'CUSTOM'}
              <p class="col-span-full text-xs text-on-surface-variant">{row.kind === 'FREE' ? m.lot_free_hint() : m.lot_ticket_custom_hint()}</p>
            {/if}
          </li>
        {/each}
      </ul>
      {#if offersError}<p class="text-xs text-error" role="alert">{offersError}</p>{/if}
      {#if !locked}
        <Button size="sm" icon="Plus" disabled={offers.length >= LOTTERY_OFFERS_MAX} disabledReason={m.lot_error_offers_too_many({ max: LOTTERY_OFFERS_MAX })} onclick={addOffer}>{m.lot_offer_add()}</Button>
      {/if}
    </section>

    <section class="space-y-3">
      <div>
        <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="Award" size={15} /> {m.lot_prizes_heading()}</h3>
        <p class="text-xs text-on-surface-variant mt-1">{m.lot_prizes_desc()}</p>
      </div>
      <ul class="space-y-3">
        {#each prizes as row, index (row.key)}
          <li class="grid grid-cols-2 sm:grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] items-end gap-3 rounded-xl border border-outline-variant/20 bg-surface-container-high/10 p-3">
            <Field id="prize-{index}-kind" label={m.lot_prize_rank({ rank: index + 1 })}>
              {#snippet children(id)}
                {@render kindSelect(id, row.kind, PRIZE_KINDS, (value) => row.kind = value as PrizeRow['kind'])}
              {/snippet}
            </Field>
            {#if row.kind === 'COINS'}
              <Field id="prize-{index}-coins" label={m.lot_field_coins()}>
                {#snippet children(id)}
                  <input {id} type="number" class="input" min={LOTTERY_PRIZE_COINS.min} max={LOTTERY_PRIZE_COINS.max} bind:value={row.coins} disabled={locked} />
                {/snippet}
              </Field>
            {:else if row.kind === 'ITEM'}
              {@render itemFields(`prize-${index}`, row)}
            {:else if row.kind === 'ROLE'}
              <Field id="prize-{index}-role" label={m.lot_field_role()} error={refusal(row.roleId)}>
                {#snippet children(id, describedBy)}
                  <SearchableSelect {describedBy} {id} bind:value={row.roleId} options={roleOptions} placeholder={m.lot_role_pick()} disabled={locked} />
                {/snippet}
              </Field>
            {:else}
              <Field id="prize-{index}-label" label={m.lot_field_custom_label()}>
                {#snippet children(id)}
                  <input {id} type="text" class="input" maxlength={LOTTERY_PRIZE_LABEL_MAX} placeholder={m.lot_custom_ph()} bind:value={row.label} disabled={locked} />
                {/snippet}
              </Field>
            {/if}
            {#if !locked}
              <div class="flex gap-1">
                <Button variant="ghost" icon="ArrowUp" aria-label={m.lot_prize_up({ rank: index + 1 })} disabled={index === 0} onclick={() => movePrize(index, -1)} />
                <Button variant="ghost" icon="ArrowDown" aria-label={m.lot_prize_down({ rank: index + 1 })} disabled={index === prizes.length - 1} onclick={() => movePrize(index, 1)} />
                <Button variant="ghost" icon="Trash" aria-label={m.lot_prize_remove({ rank: index + 1 })} onclick={() => prizes = prizes.filter((other) => other.key !== row.key)} />
              </div>
            {/if}
            {#if row.kind === 'CUSTOM'}
              <!-- Sous la rangée, pas dans le champ : une aide sous une seule case décalait les autres. -->
              <p class="col-span-full text-xs text-on-surface-variant">{m.lot_custom_hint()}</p>
            {/if}
          </li>
        {/each}
      </ul>
      {#if prizesError}<p class="text-xs text-error" role="alert">{prizesError}</p>{/if}
      {#if !locked}
        <Button size="sm" icon="Plus" disabled={prizes.length >= LOTTERY_PRIZES_MAX} disabledReason={m.lot_error_prizes_too_many({ max: LOTTERY_PRIZES_MAX })} onclick={addPrize}>{m.lot_prize_add()}</Button>
      {/if}
    </section>

    <section class="space-y-2" aria-label={m.lot_preview_heading()}>
      <div class="flex items-center justify-between gap-3 flex-wrap">
        <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="Eye" size={15} /> {m.lot_preview_heading()}</h3>
        {@render lookToggle()}
      </div>
      <!-- Volet fermé : l'erreur reste visible, sinon l'enregistrement bloqué ne s'expliquerait pas. -->
      {#if !showLook && 'error' in appearanceCheck}
        <p class="text-xs text-error" role="alert">{LOTTERY_APPEARANCE_MESSAGES[appearanceCheck.error]()}</p>
      {/if}
      <DiscordButtonMessagePreview
        title={title.trim() || m.lot_title_ph()}
        description={description.trim()}
        fields={previewFields}
        imageUrl={'appearance' in appearanceCheck ? appearanceCheck.appearance.imageUrl : undefined}
        color={('appearance' in appearanceCheck ? appearanceCheck.appearance.embedColor : undefined) ?? DEFAULT_EMBED_COLOR}
        buttonRows={[offerPreview, [minePreview]]}
      />
    </section>

    {#if usesEconomy && !economyEnabled}
      <p class="text-xs text-warning">{m.lot_advice_economy_off_desc()}</p>
    {:else if usesItems && !rpgEnabled}
      <p class="text-xs text-warning">{m.lot_advice_rpg_off_desc()}</p>
    {/if}
    <Callout variant="info"><p>{m.lot_editor_explainer()}</p></Callout>
  </div>

  {#if showLook}
    <aside id="lottery-look" class="absolute inset-y-0 right-0 z-20 w-[min(20rem,100%)]" aria-label={m.lot_look_title()} transition:fly={{ x: 12, duration: 160 }}>
      <!-- Collé en haut de la zone qui défile : le volet reste visible quand on descend dans le formulaire. -->
      <div class="sticky top-0 max-h-[70vh] overflow-y-auto rounded-xl bg-surface-container-low border border-outline-variant/20 p-5 space-y-4 shadow-sm">
        <div class="flex items-start justify-between gap-3">
          <div>
            <p class="text-sm font-semibold text-on-surface">{m.lot_look_title()}</p>
            <p class="text-2xs text-on-surface-variant mt-0.5">{m.lot_appearance_desc()}</p>
          </div>
          <button
            type="button"
            onclick={() => showLook = false}
            class="p-1.5 rounded-full text-on-surface-variant hover:bg-surface-container-high/50 transition-colors cursor-pointer"
            aria-label={m.common_close()}
          >
            <Papicon icon="Cross" size={14} />
          </button>
        </div>

        <div class="rounded-lg border border-outline-variant/15 bg-surface-container/60 p-3 space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <p class="text-xs font-semibold text-on-surface">{m.lot_field_embed_color()}</p>
            {#if embedColor}
              <button type="button" onclick={() => embedColor = ''} class="text-2xs font-semibold text-primary hover:underline cursor-pointer">
                {m.reaction_roles_embed_color_reset()}
              </button>
            {/if}
          </div>
          <FormColorPicker bind:value={embedColor} />
          {#if embedColorError}<p class="text-xs text-error" role="alert">{embedColorError}</p>{/if}
        </div>

        <div class="rounded-lg border border-outline-variant/15 bg-surface-container/60 p-3">
          <Field id="lottery-image" label={m.lot_field_image_url()} hint={m.lot_image_url_hint()} error={imageUrlError}>
            {#snippet children(id, describedBy)}
              <input {id} type="url" class="input" maxlength={EMBED_IMAGE_URL_MAX} placeholder="https://" bind:value={imageUrl} aria-describedby={describedBy} />
            {/snippet}
          </Field>
        </div>

        <div class="rounded-lg border border-outline-variant/15 bg-surface-container/60 p-3 space-y-3">
          <p class="text-xs font-semibold text-on-surface">{m.lot_mine_button_heading()}</p>
          {@render lookFields('lottery-mine', mineButton, m.lot_mine_button_default(), mineButtonError)}
        </div>

        {#each offers as row, index (row.key)}
          <div class="rounded-lg border border-outline-variant/15 bg-surface-container/60 p-3 space-y-3">
            <p class="flex items-center gap-2 text-xs font-semibold text-on-surface min-w-0">
              <span class="text-2xs text-on-surface-variant shrink-0">{index + 1}</span>
              <span class="truncate">{offerButtonDefault(row)}</span>
            </p>
            {@render lookFields(`offer-${index}-button`, row.button, offerButtonDefault(row), undefined)}
          </div>
        {/each}
        {#if offersError}<p class="text-xs text-error" role="alert">{offersError}</p>{/if}
      </div>
    </aside>
  {/if}
  </div>

  {#snippet footer()}
    <div class="flex justify-end gap-2">
      <Button variant="ghost" onclick={() => open = false}>{m.common_cancel()}</Button>
      <Button variant="primary" icon={lottery ? 'Check' : 'Plus'} loading={saving} disabled={!canSubmit} onclick={submit}>
        {lottery ? m.lot_btn_save() : m.lot_btn_create_draft()}
      </Button>
    </div>
  {/snippet}
</Modal>
