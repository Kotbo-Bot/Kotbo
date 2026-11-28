<script lang="ts">
  /**
   * Ce qu'on peut acheter avec.
   *
   * Une monnaie qui ne s'echange contre rien n'est qu'un compteur, et un
   * compteur ne fait revenir personne. Trois objets suffisent a la rendre
   * credible : quelque chose qui se consomme, quelque chose qui aide, quelque
   * chose qui se montre. Le catalogue s'etoffe depuis la page Economie, quand
   * on a vu ce que les membres achetent reellement.
   *
   * Les prix sont editables sur place. C'est le meme principe que le reglement :
   * ce n'est pas d'avoir coche trois cases qui fait qu'on considere la boutique
   * comme sienne, c'est d'avoir change un prix.
   */
  import { m, dateLocale } from '../../../i18n';
  import { toast } from '../../../stores/toast.svelte';
  import { bot } from '../../../stores/botLocale.svelte';
  import { wizard } from '../../../stores/onboardingWizard.svelte';
  import { onboardingData } from '../../../stores/onboardingData.svelte';
  import { SHOP_PRESETS, celebrateStep, type ShopPreset } from '../../../onboarding';
  import { saveRpgItem } from '../../../api';
  import ToggleCard from '../ToggleCard.svelte';
  import Papicon from '../../Papicon.svelte';
  import DiscordPreview from '../DiscordPreview.svelte';
  import DiscordEmbed from '../DiscordEmbed.svelte';
  import EmojiText from '../../EmojiText.svelte';
  import WizardShell from '../WizardShell.svelte';

  import { errorMessage } from '@kotbo/shared';
  const { onEditTracks, skip }: { onEditTracks: () => void; skip: () => void } = $props();

  const currency = $derived(wizard.currencyName ?? m.bot_currency_coins({}, bot()));
  const emoji = $derived(wizard.currencyEmoji ?? '🪙');

  const selection = $derived(
    wizard.shopKeys ?? SHOP_PRESETS.filter((item) => item.byDefault).map((item) => item.key)
  );

  /** Les prix ajustes a l'ecran. Le preset fait foi tant qu'on n'y a pas touche. */
  let prices = $state<Record<string, number>>({});
  const priceOf = (item: ShopPreset) => prices[item.key] ?? item.price;

  const chosen = $derived(SHOP_PRESETS.filter((item) => selection.includes(item.key)));

  function toggle(key: string) {
    wizard.answer({
      shopKeys: selection.includes(key)
        ? selection.filter((entry) => entry !== key)
        : [...selection, key],
    });
  }

  function effectOf(item: ShopPreset): string {
    if (item.effect.hpRestore) return m.onb_economy_shop_effect_hp({ value: item.effect.hpRestore });
    if (item.effect.energyRestore) return m.onb_economy_shop_effect_energy({ value: item.effect.energyRestore });
    if (item.effect.levelXpReward) return m.onb_economy_shop_effect_xp({ value: item.effect.levelXpReward });
    return m.onb_economy_shop_effect_none();
  }

  async function apply() {
    if (onboardingData.busy) return;
    if (chosen.length === 0) {
      wizard.complete('economy-shop');
      return;
    }

    onboardingData.busy = true;
    try {
      // En serie : la route de creation renumerote et relit le catalogue a
      // chaque appel, et la contrainte d'unicite porte sur le couple
      // (serveur, nom) - deux ecritures concurrentes se marcheraient dessus.
      for (const item of chosen) {
        await saveRpgItem({
          name: item.name,
          description: item.description,
          emoji: item.emoji,
          type: item.type,
          rarity: item.rarity,
          price: priceOf(item),
          purchasable: true,
          hpRestore: item.effect.hpRestore ?? 0,
          energyRestore: item.effect.energyRestore ?? 0,
          levelXpReward: item.effect.levelXpReward ?? 0,
        });
      }
      wizard.answer({ shopKeys: selection });
      celebrateStep();
      wizard.complete('economy-shop');
    } catch (err) {
      // Un objet deja present - parcours rejoue, catalogue importe - fait
      // echouer sa seule creation. On le dit sans defaire ce qui est passe.
      toast.info(errorMessage(err) || m.onb_shop_items_kept());
      wizard.complete('economy-shop');
    } finally {
      onboardingData.busy = false;
    }
  }
</script>

<WizardShell
  title={m.onb_economy_shop_title()}
  lead={m.onb_economy_shop_lead()}
  {onEditTracks}
>
  <div class="space-y-2.5">
    {#each SHOP_PRESETS as item (item.key)}
      {@const picked = selection.includes(item.key)}
      <div>
        <ToggleCard
          label={item.name}
          pitch={item.description}
          emoji={item.emoji}
          selected={picked}
          onclick={() => toggle(item.key)}
        />

        {#if picked}
          <!-- Le prix vit sous la carte, pas dedans : un champ de saisie a
               l'interieur d'un bouton n'est ni valide ni utilisable au clavier.
               Il n'apparait qu'une fois l'objet retenu - regler le prix de ce
               qu'on ne vend pas n'aurait pas de sens. -->
          <div class="editor mt-1.5 ml-9 flex items-center gap-2 rounded-xl border border-outline-variant/25 bg-surface-container-lowest/40 px-3 py-2">
            <label for="price-{item.key}" class="text-xs text-on-surface-variant/55">
              {m.onb_economy_shop_price()}
            </label>
            <input
              id="price-{item.key}"
              type="number"
              min="0"
              step="10"
              value={priceOf(item)}
              oninput={(event) => { prices = { ...prices, [item.key]: Number(event.currentTarget.value) || 0 }; }}
              class="w-24 rounded-lg border border-field-border bg-surface-container-lowest/60 px-2 py-1
                     text-xs tabular-nums text-on-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            />
            <span class="text-xs text-on-surface-variant truncate"><EmojiText value={emoji} /> {currency}</span>
            <span class="ml-auto shrink-0 text-2xs text-on-surface-variant/40">{effectOf(item)}</span>
          </div>
        {/if}
      </div>
    {/each}
  </div>

  <p class="mt-3 text-xs text-on-surface-variant/45 tabular-nums">
    {chosen.length > 0
      ? m.onb_economy_shop_selected({ count: chosen.length })
      : m.onb_economy_shop_empty()}
  </p>

  {#snippet preview()}
    <DiscordPreview channel={m.bot_ch_economy({}, bot())}>
      <DiscordEmbed
        color="#f0b232"
        title={m.onb_economy_shop_preview_title()}
        description={chosen.length > 0 ? undefined : m.onb_economy_shop_empty()}
        fields={chosen.map((item) => ({
          emoji: item.emoji,
          name: item.name,
          value: `${effectOf(item)} · ${priceOf(item).toLocaleString(dateLocale())} ${emoji} ${currency}`,
        }))}
      />
    </DiscordPreview>
  {/snippet}

  {#snippet footer()}
    <button
      type="button"
      onclick={skip}
      class="btn btn-ghost"
    >
      {m.obx_skip()}
    </button>
    <button
      type="button"
      onclick={apply}
      disabled={onboardingData.busy}
      class="btn btn-primary"
    >
      {onboardingData.busy ? m.obx_creating() : m.obx_continue()}
      <Papicon icon="ChevronRight" size={15} />
    </button>
  {/snippet}
</WizardShell>

<style>
  .editor {
    animation: unfold 200ms ease-out both;
  }

  @keyframes unfold {
    from { opacity: 0; transform: translateY(-4px); }
    to { opacity: 1; transform: none; }
  }

  @media (prefers-reduced-motion: reduce) {
    .editor { animation: none; }
  }
</style>
