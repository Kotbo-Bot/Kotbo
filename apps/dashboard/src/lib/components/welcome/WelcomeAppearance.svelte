<script lang="ts">
  /**
   * Fenêtre « Apparence » du message de bienvenue : mise en page, fond de la carte,
   * textes tirés au hasard, mention du membre et boutons. Elle édite la config de la
   * page Annonces, qui garde la main sur l'enregistrement.
   */
  import { m } from '../../i18n';
  import { Button, Field, Modal, Segmented, ToggleSwitch } from '../ui';

  type WelcomeButton = { label: string; url: string; emoji: string };
  type Appearance = {
    welcomeLayout: string;
    welcomeCardBackground: string;
    welcomeCardColor: string | null;
    welcomeExtraMessages: string[];
    welcomePingMember: boolean;
    welcomeDeleteOnLeave: boolean;
    welcomeButtons: WelcomeButton[];
  };

  let { open = $bindable(false), config = $bindable(), disabled = false }: {
    open?: boolean;
    config: Appearance;
    disabled?: boolean;
  } = $props();

  // Les listes sont remplacées, jamais modifiées sur place : la page compare la config à son dernier état enregistré.
  const setText = (index: number, value: string) =>
    (config.welcomeExtraMessages = config.welcomeExtraMessages.map((t, i) => (i === index ? value : t)));
  const setButton = (index: number, patch: Partial<WelcomeButton>) =>
    (config.welcomeButtons = config.welcomeButtons.map((b, i) => (i === index ? { ...b, ...patch } : b)));

  const MAX_TEXTS = 9;
  const MAX_BUTTONS = 5;

  const inputClass = 'w-full bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-sm text-on-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';

  const layouts = $derived([
    { value: 'TEXT', label: m.wa_layout_text() },
    { value: 'EMBED', label: m.wa_layout_embed() },
    { value: 'V2', label: m.wa_layout_v2() },
  ]);
  const backgrounds = $derived([
    { value: 'KOTBO', label: m.wa_bg_kotbo() },
    { value: 'LIGHT', label: m.wa_bg_light() },
    { value: 'DARK', label: m.wa_bg_dark() },
    { value: 'CUSTOM', label: m.wa_bg_custom() },
  ]);
</script>

<Modal bind:open title={m.wa_title()} subtitle={m.wa_subtitle()} size="lg">
  <div class="space-y-6">
    <Field label={m.wa_layout_label()} hint={m.wa_layout_hint()}>
      {#snippet children(_id, describedBy)}
        <div role="group" aria-label={m.wa_layout_label()} aria-describedby={describedBy}>
          <Segmented label={m.wa_layout_label()} options={layouts} value={config.welcomeLayout} onchange={(v) => (config.welcomeLayout = v)} />
        </div>
      {/snippet}
    </Field>

    <Field label={m.wa_bg_label()} hint={m.wa_bg_hint()}>
      {#snippet children(_id, describedBy)}
        <div role="group" aria-label={m.wa_bg_label()} aria-describedby={describedBy} class="flex flex-wrap items-center gap-3">
          <Segmented label={m.wa_bg_label()} options={backgrounds} value={config.welcomeCardBackground} onchange={(v) => (config.welcomeCardBackground = v)} />
          {#if config.welcomeCardBackground === 'CUSTOM'}
            <input
              type="color"
              aria-label={m.wa_bg_custom()}
              value={config.welcomeCardColor ?? '#5865f2'}
              oninput={(e) => (config.welcomeCardColor = e.currentTarget.value)}
              class="h-9 w-14 rounded-lg border border-field-border bg-transparent"
              {disabled}
            />
          {/if}
        </div>
      {/snippet}
    </Field>

    <div class="flex items-center justify-between gap-4">
      <div>
        <p class="text-sm font-semibold text-on-surface">{m.wa_ping_label()}</p>
        <p class="text-xs text-on-surface-variant">{m.wa_ping_hint()}</p>
      </div>
      <ToggleSwitch checked={config.welcomePingMember} onToggle={(v: boolean) => (config.welcomePingMember = v)} {disabled} />
    </div>

    <div class="flex items-center justify-between gap-4">
      <div>
        <p class="text-sm font-semibold text-on-surface">{m.wa_delete_on_leave()}</p>
        <p class="text-xs text-on-surface-variant">{m.wa_delete_on_leave_hint()}</p>
      </div>
      <ToggleSwitch checked={config.welcomeDeleteOnLeave} onToggle={(v: boolean) => (config.welcomeDeleteOnLeave = v)} {disabled} />
    </div>

    <Field label={m.wa_texts_label()} hint={m.wa_texts_hint()}>
      {#snippet children(_id, describedBy)}
        <div role="group" aria-label={m.wa_texts_label()} aria-describedby={describedBy} class="space-y-2">
          {#each config.welcomeExtraMessages as _, index (index)}
            <div class="flex gap-2">
              <textarea
                class="{inputClass} h-20 resize-none"
                aria-label={m.wa_text_n({ n: index + 2 })}
                value={config.welcomeExtraMessages[index]}
                oninput={(e) => setText(index, e.currentTarget.value)}
                {disabled}
              ></textarea>
              <Button size="sm" variant="ghost" icon="trash" {disabled}
                onclick={() => (config.welcomeExtraMessages = config.welcomeExtraMessages.filter((_, i) => i !== index))}>
                {m.common_delete()}
              </Button>
            </div>
          {/each}
          {#if config.welcomeExtraMessages.length < MAX_TEXTS}
            <Button size="sm" icon="plus" {disabled} onclick={() => (config.welcomeExtraMessages = [...config.welcomeExtraMessages, ''])}>
              {m.wa_text_add()}
            </Button>
          {/if}
        </div>
      {/snippet}
    </Field>

    <Field label={m.wa_buttons_label()} hint={m.wa_buttons_hint()}>
      {#snippet children(_id, describedBy)}
        <div role="group" aria-label={m.wa_buttons_label()} aria-describedby={describedBy} class="space-y-2">
          {#each config.welcomeButtons as _, index (index)}
            <div class="grid grid-cols-[4.5rem_1fr_1.6fr_auto] gap-2 items-center">
              <input class={inputClass} aria-label={m.wa_button_emoji()} placeholder="🎉" maxlength="64" value={config.welcomeButtons[index].emoji} oninput={(e) => setButton(index, { emoji: e.currentTarget.value })} {disabled} />
              <input class={inputClass} aria-label={m.wa_button_label()} placeholder={m.wa_button_label()} maxlength="80" value={config.welcomeButtons[index].label} oninput={(e) => setButton(index, { label: e.currentTarget.value })} {disabled} />
              <input class={inputClass} aria-label={m.wa_button_url()} placeholder="https://" type="url" value={config.welcomeButtons[index].url} oninput={(e) => setButton(index, { url: e.currentTarget.value })} {disabled} />
              <Button size="sm" variant="ghost" icon="trash" {disabled}
                onclick={() => (config.welcomeButtons = config.welcomeButtons.filter((_, i) => i !== index))}>
                {m.common_delete()}
              </Button>
            </div>
          {/each}
          {#if config.welcomeButtons.length < MAX_BUTTONS}
            <Button size="sm" icon="plus" {disabled} onclick={() => (config.welcomeButtons = [...config.welcomeButtons, { label: '', url: '', emoji: '' }])}>
              {m.wa_button_add()}
            </Button>
          {/if}
        </div>
      {/snippet}
    </Field>
  </div>
</Modal>
