<!--
  Création et modification d'une réponse type : formulaire en sections à
  gauche, aperçu Discord en direct à droite. L'enregistrement reste dans
  TicketMacros (qui connaît l'API) : ce composant rend le corps à envoyer.
-->
<script lang="ts" module>
  export type TicketMacro = {
    id: string;
    name: string;
    category: string | null;
    emoji: string | null;
    content: string;
    enabled: boolean;
    position: number;
    ticketTypeIds: string[];
    allowedRoleIds: string[];
    keywords: string[];
    autoSendOnOpen: boolean;
    setTicketTypeId: string | null;
    addRoleId: string | null;
    removeRoleId: string | null;
    requestSatisfaction: boolean;
    closeTicket: boolean;
    usageCount: number;
  };

  /** Limite d'un message Discord : au-delà, l'envoi échouerait au clic du staff. */
  export const MACRO_MAX_LENGTH = 2000;
  export const MACRO_VARIABLES = ['user', 'staff', 'ticket_id', 'ticket_channel', 'ticket_link', 'ticket_type', 'server'] as const;
</script>

<script lang="ts">
  import { Message, type MessageView } from '@arcscord/discord-ui-svelte';
  import { authStore } from '../../stores/auth.svelte';
  import { m } from '../../i18n';
  import Modal from '../Modal.svelte';
  import Papicon from '../Papicon.svelte';
  import FormInput from '../FormInput.svelte';
  import FormTextarea from '../FormTextarea.svelte';
  import FormSelect from '../FormSelect.svelte';
  import MultiSelect from '../MultiSelect.svelte';
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import EmojiPicker from '../EmojiPicker.svelte';
  import EmojiText from '../EmojiText.svelte';
  import DiscordScope from '../discord/DiscordScope.svelte';
  import { Button } from '../ui';

  let {
    open = $bindable(false),
    macro = null,
    ticketTypes = [],
    roles = [],
    signature = '',
    saving = false,
    onsave,
  }: {
    open?: boolean;
    /** `null` : création. */
    macro?: TicketMacro | null;
    ticketTypes?: Array<{ id: string; label: string }>;
    roles?: Array<{ id: string; name: string }>;
    /** Signature du staff, ajoutée sous le texte : l'aperçu la montre. */
    signature?: string;
    saving?: boolean;
    onsave: (body: Record<string, unknown>) => void;
  } = $props();

  const blank = () => ({
    name: '',
    category: '',
    emoji: '',
    content: '',
    enabled: true,
    position: 0,
    ticketTypeIds: [] as string[],
    allowedRoleIds: [] as string[],
    autoSendOnOpen: false,
    setTicketTypeId: '',
    addRoleId: '',
    removeRoleId: '',
    requestSatisfaction: false,
    closeTicket: false,
  });

  let form = $state(blank());
  /** Saisie libre des mots-clés, convertie en tableau à l'enregistrement. */
  let keywords = $state('');
  let error = $state('');
  const CONTENT_ID = 'macro-content';
  /** Cartes « choix » ouvertes à la main : une valeur vide reste visible tant qu'on y travaille. */
  let retypeOpen = $state(false);
  let addOpen = $state(false);
  let removeOpen = $state(false);

  // Le formulaire repart de la macro choisie à chaque ouverture.
  $effect(() => {
    if (!open) return;
    error = '';
    retypeOpen = addOpen = removeOpen = false;
    if (macro) {
      form = {
        name: macro.name,
        category: macro.category || '',
        emoji: macro.emoji || '',
        content: macro.content,
        enabled: macro.enabled,
        position: macro.position,
        ticketTypeIds: [...(macro.ticketTypeIds || [])],
        allowedRoleIds: [...(macro.allowedRoleIds || [])],
        autoSendOnOpen: macro.autoSendOnOpen,
        setTicketTypeId: macro.setTicketTypeId || '',
        addRoleId: macro.addRoleId || '',
        removeRoleId: macro.removeRoleId || '',
        requestSatisfaction: macro.requestSatisfaction,
        closeTicket: macro.closeTicket,
      };
      keywords = (macro.keywords || []).join(', ');
    } else {
      form = blank();
      keywords = '';
    }
  });

  /** Insère `{variable}` au curseur du texte, ou à la fin si le champ est introuvable. */
  function insertVariable(name: string) {
    const token = `{${name}}`;
    const el = document.getElementById(CONTENT_ID) as HTMLTextAreaElement | null;
    if (!el || typeof el.selectionStart !== 'number') {
      form.content += token;
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    form.content = form.content.slice(0, start) + token + form.content.slice(end);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }

  function submit() {
    if (!form.name.trim() || !form.content.trim()) {
      error = m.tmac_err_required();
      return;
    }
    error = '';
    onsave({
      ...form,
      keywords: keywords.split(',').map((k) => k.trim()).filter(Boolean),
      // Chaînes vides = « pas d'action », que l'API attend en `null`.
      setTicketTypeId: form.setTicketTypeId || null,
      addRoleId: form.addRoleId || null,
      removeRoleId: form.removeRoleId || null,
      category: form.category || null,
      emoji: form.emoji || null,
    });
  }

  // ── Aperçu ────────────────────────────────────────────────────────────────
  const guildName = $derived(authStore.guilds.find((g) => g.id === authStore.selectedGuildId)?.name ?? '');

  /** Valeurs d'exemple : le staff voit ce que le membre lira, pas les accolades. */
  const samples = $derived<Record<string, string>>({
    user: '@Membre',
    staff: `@${authStore.user?.username ?? 'staff'}`,
    ticket_id: 'a1b2c3',
    ticket_channel: '#ticket-a1b2c3',
    ticket_link: '#ticket-a1b2c3',
    ticket_type: ticketTypes[0]?.label ?? 'Support',
    server: guildName,
  });

  const rendered = $derived.by(() => {
    const text = form.content.replace(/\{(\w+)\}/g, (whole, key: string) => samples[key] ?? whole);
    return signature.trim() ? `${text}\n\n${signature.replace(/\{(\w+)\}/g, (whole, key: string) => samples[key] ?? whole)}` : text;
  });

  const message = $derived<MessageView>({
    id: 'macro-preview',
    author: { id: 'kotbo', displayName: 'Kotbo', avatarUrl: '/favicon.svg', bot: true },
    timestamp: new Date().toISOString(),
    body: { kind: 'markdown', content: rendered || ' ' },
  });

  // Ordre réel d'exécution : le texte, puis les actions, la fermeture en dernier.
  const steps = $derived(
    [
      m.tkm2_step_message(),
      form.setTicketTypeId && m.tkm2_step_retype(),
      (form.addRoleId || form.removeRoleId) && m.tkm2_step_roles(),
      form.requestSatisfaction && m.tkm2_step_survey(),
      form.closeTicket && m.tkm2_step_close(),
    ].filter((s): s is string => !!s),
  );
</script>

{#snippet toggleCard(checked: boolean, ontoggle: (next: boolean) => void, title: string, desc: string, extra?: import('svelte').Snippet)}
  <div class="macro-card rounded-xl border transition-colors {checked ? 'border-primary/50 bg-primary/8' : 'border-outline-variant bg-surface-container-low hover:border-outline'}">
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      class="flex w-full items-start justify-between gap-3 p-3 text-left"
      onclick={() => ontoggle(!checked)}
    >
      <span class="min-w-0">
        <span class="block text-body-sm font-semibold text-on-surface">{title}</span>
        <span class="mt-0.5 block text-xs font-normal text-on-surface-variant">{desc}</span>
      </span>
      <span class="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border {checked ? 'border-primary bg-primary text-on-primary' : 'border-outline'}">
        {#if checked}<Papicon icon="check" size={12} />{/if}
      </span>
    </button>
    {#if checked && extra}
      <div class="px-3 pb-3">{@render extra()}</div>
    {/if}
  </div>
{/snippet}

<Modal
  bind:open
  title={macro ? m.tmac_edit_title() : m.tmac_new()}
  subtitle={m.tmac_modal_subtitle()}
  size="xl"
  closeOnBackdropClick={!saving}
>
  <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
    <div class="min-w-0 space-y-6">
      <!-- 1. Message -->
      <section class="space-y-3" aria-labelledby="macro-sec-message">
        <h4 id="macro-sec-message" class="text-body-sm font-semibold text-on-surface">{m.tkm2_section_message()}</h4>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-[3rem_minmax(0,1fr)_minmax(0,0.7fr)] sm:items-end">
          <div>
            <span class="mb-1.5 block text-xs font-semibold text-on-surface-variant">{m.tmac_emoji()}</span>
            <EmojiPicker bind:value={form.emoji} />
          </div>
          <label class="block">
            <span class="mb-1.5 block text-xs font-semibold text-on-surface-variant">{m.tmac_name()}</span>
            <FormInput type="text" bind:value={form.name} placeholder={m.tmac_name_ph()} className="w-full" />
          </label>
          <label class="block">
            <span class="mb-1.5 block text-xs font-semibold text-on-surface-variant">{m.tmac_category()}</span>
            <FormInput type="text" bind:value={form.category} placeholder={m.tmac_category_ph()} className="w-full" />
          </label>
        </div>

        <div>
          <div class="mb-1.5 flex items-center justify-between gap-2">
            <label for={CONTENT_ID} class="text-xs font-semibold text-on-surface-variant">{m.tmac_content()}</label>
            <span class="text-2xs tabular-nums {form.content.length > MACRO_MAX_LENGTH ? 'text-error' : 'text-on-surface-variant'}">
              {m.tkm2_count({ count: form.content.length, max: MACRO_MAX_LENGTH })}
            </span>
          </div>
          <FormTextarea id={CONTENT_ID} bind:value={form.content} rows={6} placeholder={m.tmac_content_ph({ user: '{user}' })} className="w-full" />
          <div class="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label={m.tkm2_vars()}>
            <span class="text-2xs text-on-surface-variant">{m.tkm2_vars_hint()}</span>
            {#each MACRO_VARIABLES as name (name)}
              <button
                type="button"
                class="rounded-md border border-outline-variant bg-surface-container px-1.5 py-0.5 font-mono text-2xs text-on-surface-variant transition-colors hover:border-primary hover:text-primary"
                onclick={() => insertVariable(name)}
              >{`{${name}}`}</button>
            {/each}
          </div>
        </div>
      </section>

      <!-- 2. Quand la proposer -->
      <section class="space-y-3" aria-labelledby="macro-sec-when">
        <h4 id="macro-sec-when" class="text-body-sm font-semibold text-on-surface">{m.tkm2_section_when()}</h4>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <span class="mb-1.5 block text-xs font-semibold text-on-surface-variant">{m.tmac_types()}</span>
            <MultiSelect bind:values={form.ticketTypeIds} options={ticketTypes.map((t) => ({ id: t.id, name: t.label }))} placeholder={m.tmac_types_ph()} />
          </div>
          <div>
            <span class="mb-1.5 block text-xs font-semibold text-on-surface-variant">{m.tmac_roles()}</span>
            <MultiSelect bind:values={form.allowedRoleIds} options={roles.map((r) => ({ id: r.id, name: `@${r.name}` }))} placeholder={m.tmac_roles_ph()} />
          </div>
        </div>
        <label class="block">
          <span class="mb-1.5 block text-xs font-semibold text-on-surface-variant">{m.tmac_keywords_label()}</span>
          <FormInput type="text" bind:value={keywords} placeholder={m.tmac_keywords_ph()} className="w-full" />
          <span class="mt-1 block text-2xs text-on-surface-variant">{m.tmac_keywords_hint()}</span>
        </label>
      </section>

      <!-- 3. Actions attachées -->
      <section class="space-y-3" aria-labelledby="macro-sec-actions">
        <div>
          <h4 id="macro-sec-actions" class="text-body-sm font-semibold text-on-surface">{m.tmac_actions()}</h4>
          <p class="mt-0.5 text-xs text-on-surface-variant">{m.tmac_actions_hint()}</p>
        </div>
        <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {#snippet retypeBody()}
            <FormSelect ariaLabel={m.tmac_retype()} bind:value={form.setTicketTypeId} className="w-full">
              <option value="">{m.tmac_no_change()}</option>
              {#each ticketTypes as t (t.id)}<option value={t.id}>{t.label}</option>{/each}
            </FormSelect>
          {/snippet}
          {#snippet addRoleBody()}
            <FormSelect ariaLabel={m.tmac_add_role()} bind:value={form.addRoleId} className="w-full">
              <option value="">{m.common_none()}</option>
              {#each roles as role (role.id)}<option value={role.id}>@{role.name}</option>{/each}
            </FormSelect>
          {/snippet}
          {#snippet removeRoleBody()}
            <FormSelect ariaLabel={m.tmac_remove_role()} bind:value={form.removeRoleId} className="w-full">
              <option value="">{m.common_none()}</option>
              {#each roles as role (role.id)}<option value={role.id}>@{role.name}</option>{/each}
            </FormSelect>
          {/snippet}
          <!-- Le champ d'une carte est visible dès qu'elle est cochée ; décochée, la valeur est vidée. -->
          {@render toggleCard(!!form.setTicketTypeId || retypeOpen, (v) => { retypeOpen = v; if (!v) form.setTicketTypeId = ''; }, m.tmac_retype(), m.tkm2_act_retype_desc(), retypeBody)}
          {@render toggleCard(!!form.addRoleId || addOpen, (v) => { addOpen = v; if (!v) form.addRoleId = ''; }, m.tmac_add_role(), m.tkm2_act_add_role_desc(), addRoleBody)}
          {@render toggleCard(!!form.removeRoleId || removeOpen, (v) => { removeOpen = v; if (!v) form.removeRoleId = ''; }, m.tmac_remove_role(), m.tkm2_act_remove_role_desc(), removeRoleBody)}
          {@render toggleCard(form.requestSatisfaction, (v) => (form.requestSatisfaction = v), m.tmac_survey(), m.tkm2_act_survey_desc())}
          {@render toggleCard(form.closeTicket, (v) => (form.closeTicket = v), m.tmac_close(), m.tkm2_act_close_desc())}
        </div>
        <p class="text-2xs text-on-surface-variant">
          <span class="font-semibold">{m.tkm2_order()}</span>
          {steps.join(' → ')}
        </p>
      </section>

      <!-- 4. Options -->
      <section class="space-y-1" aria-labelledby="macro-sec-options">
        <h4 id="macro-sec-options" class="mb-2 text-body-sm font-semibold text-on-surface">{m.tkm2_section_options()}</h4>
        <div class="flex items-start justify-between gap-4 rounded-xl p-2.5">
          <div class="min-w-0">
            <p class="text-body-sm font-semibold text-on-surface">{m.tmac_auto_send()}</p>
            <p class="mt-0.5 text-xs text-on-surface-variant">{m.tkm2_auto_send_hint()}</p>
          </div>
          <ToggleSwitch checked={form.autoSendOnOpen} onToggle={(v) => (form.autoSendOnOpen = v)} ariaLabel={m.tmac_auto_send()} />
        </div>
        <div class="flex items-center justify-between gap-4 rounded-xl p-2.5">
          <p class="text-body-sm font-semibold text-on-surface">{m.tmac_enabled()}</p>
          <ToggleSwitch checked={form.enabled} onToggle={(v) => (form.enabled = v)} ariaLabel={m.tmac_enabled()} />
        </div>
      </section>
    </div>

    <!-- Aperçu : reste visible pendant qu'on défile le formulaire. -->
    <aside class="min-w-0 lg:sticky lg:top-0 lg:self-start" aria-label={m.tkm2_preview()}>
      <h4 class="mb-2 text-body-sm font-semibold text-on-surface">{m.tkm2_preview()}</h4>
      <div class="overflow-hidden rounded-xl border border-outline-variant">
        <DiscordScope class="macro-preview">
          <Message {message} />
        </DiscordScope>
      </div>
      <div class="mt-3 rounded-xl border border-outline-variant bg-surface-container-low p-3">
        <p class="mb-1.5 text-2xs font-semibold text-on-surface-variant">{m.tkm2_picker_row()}</p>
        <div class="flex items-center gap-2 text-body-sm text-on-surface">
          {#if form.emoji}<EmojiText value={form.emoji} />{/if}
          <span class="truncate font-semibold">{form.name || m.tmac_name_ph()}</span>
          {#if form.category}<span class="truncate text-xs text-on-surface-variant">· {form.category}</span>{/if}
        </div>
      </div>
    </aside>
  </div>

  {#if error}
    <p class="mt-4 text-xs text-error" role="alert">{error}</p>
  {/if}

  {#snippet footer()}
    <Button variant="ghost" disabled={saving} onclick={() => (open = false)}>{m.common_cancel()}</Button>
    <Button variant="primary" loading={saving} onclick={submit}>{saving ? m.tmac_saving() : m.common_save()}</Button>
  {/snippet}
</Modal>

<style>
  .macro-card {
    transition: border-color 150ms ease, background-color 150ms ease;
  }
  @media (prefers-reduced-motion: reduce) {
    .macro-card {
      transition: none;
    }
  }
</style>
