<!--
  Zone d'écriture d'un ticket : une seule ligne. `plain` (contestation de ban) : champ et envoi seuls.
  À gauche l'identité de la
  réponse (toi, ou un profil d'équipe), au milieu le champ, à droite les macros
  et l'envoi. Dès que l'on tape, l'identité se réduit à son rond (et sa flèche,
  toujours cliquable) et les macros s'effacent : tout l'espace va au texte.
-->
<script lang="ts">
  import { menuKeys } from '../../actions/menuKeys';
  import Papicon from '../Papicon.svelte';
  import { Button } from '../ui';
  import { m } from '../../i18n';
  import { authStore } from '../../stores/auth.svelte';
  import { resolveUserAvatarSrc } from '../../discordMedia';
  import { dashboardFetch } from '../../api';

  type Profile = { id: string; name: string; avatarUrl: string | null };
  type Macro = { id: string; name: string; content: string; active?: boolean };

  let {
    value = $bindable(''),
    profileId = $bindable(''),
    profiles = [],
    variables = {},
    plain = false,
    placeholder,
    onsend,
  }: {
    value: string;
    /** Profil d'équipe choisi pour répondre ; vide = à mon nom. */
    profileId?: string;
    profiles?: Profile[];
    plain?: boolean;
    placeholder?: string;
    /** Valeurs des variables de macro résolubles côté tableau de bord. */
    variables?: Record<string, string>;
    onsend: () => void;
  } = $props();

  const typing = $derived(value.trim().length > 0);
  const myAvatar = $derived(resolveUserAvatarSrc(authStore.user?.id, authStore.user?.avatar));
  const myName = $derived(authStore.user?.username ?? m.tickets_reply_as_me());
  const profile = $derived(profiles.find((p) => p.id === profileId) ?? null);
  const asName = $derived(profile?.name ?? m.tickets_reply_as_me());
  const asAvatar = $derived(profile?.avatarUrl ?? (profile ? null : myAvatar));

  let identityOpen = $state(false);
  let macroOpen = $state(false);
  let root = $state<HTMLDivElement | null>(null);
  let field = $state<HTMLTextAreaElement | null>(null);

  function onWindowPointer(event: PointerEvent) {
    if (root && !root.contains(event.target as Node)) {
      identityOpen = false;
      macroOpen = false;
    }
  }

  // Le champ grandit avec le texte, jusqu'à six lignes.
  $effect(() => {
    void value;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${Math.min(field.scrollHeight, 132)}px`;
  });

  function onKey(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (typing) onsend();
    }
  }

  // ── Macros ─────────────────────────────────────────────
  let macros = $state<Macro[]>([]);
  let macrosLoaded = $state(false);
  let macrosLoading = $state(false);

  async function loadMacros() {
    if (macrosLoaded || macrosLoading) return;
    macrosLoading = true;
    try {
      const res = await dashboardFetch('/tickets/macros');
      if (res.ok) macros = ((await res.json()).macros ?? []).filter((macro: Macro) => macro.active !== false);
      macrosLoaded = true;
    } catch {
      // Le menu reste vide : les macros ne bloquent jamais une réponse.
    } finally {
      macrosLoading = false;
    }
  }

  function toggleMacros() {
    identityOpen = false;
    macroOpen = !macroOpen;
    if (macroOpen) void loadMacros();
  }

  /** `{user}`, `{staff}`… : seules les variables connues ici sont remplacées. */
  function fill(content: string): string {
    return content.replace(/\{(\w+)\}/g, (whole, key: string) => variables[key] ?? whole);
  }

  function insertMacro(macro: Macro) {
    value = value.trim() ? `${value.trimEnd()}\n${fill(macro.content)}` : fill(macro.content);
    macroOpen = false;
    field?.focus();
  }
</script>

<svelte:window onpointerdown={onWindowPointer} />

<div bind:this={root} class="composer" class:composer--typing={typing}>
  {#if !plain}
  <div class="relative shrink-0">
    <button
      type="button"
      class="composer__who"
      aria-haspopup={profiles.length > 0 ? 'menu' : undefined}
      aria-expanded={profiles.length > 0 ? identityOpen : undefined}
      aria-label={m.tkt2_reply_as({ name: asName })}
      disabled={profiles.length === 0}
      onclick={() => { macroOpen = false; identityOpen = !identityOpen; }}
    >
      {#if asAvatar}
        <img src={asAvatar} alt="" class="w-7 h-7 rounded-full object-cover shrink-0" />
      {:else}
        <span class="w-7 h-7 rounded-full bg-primary/15 text-primary grid place-items-center text-xs font-semibold shrink-0">{asName.charAt(0).toUpperCase()}</span>
      {/if}
      <span class="composer__collapse composer__name text-body-sm font-semibold truncate {profile ? 'text-primary' : 'text-on-surface'}">{profile ? asName : myName}</span>
      {#if profiles.length > 0}<span class="composer__collapse composer__chev"><Papicon icon="chevron-down" size={11} class="text-on-surface-variant" /></span>{/if}
    </button>

    {#if identityOpen}
      <div use:menuKeys={() => (identityOpen = false)} class="composer__menu" role="menu" aria-label={m.tickets_reply_as()}>
        <p class="px-3.5 pt-2.5 pb-1 text-2xs font-semibold text-on-surface-variant">{m.tickets_reply_as()}</p>
        <button type="button" role="menuitemradio" aria-checked={!profileId} class="composer__item" onclick={() => { profileId = ''; identityOpen = false; }}>
          <img src={myAvatar} alt="" class="w-8 h-8 rounded-full object-cover shrink-0" />
          <span class="min-w-0 flex-1"><span class="block text-body-sm font-semibold truncate">{m.tickets_reply_as_me()}</span><span class="block text-2xs text-on-surface-variant truncate">{m.tkt2_reply_me_desc()}</span></span>
          {#if !profileId}<Papicon icon="check" size={14} class="text-primary shrink-0" />{/if}
        </button>
        {#each profiles as option (option.id)}
          <button type="button" role="menuitemradio" aria-checked={profileId === option.id} class="composer__item" onclick={() => { profileId = option.id; identityOpen = false; }}>
            {#if option.avatarUrl}
              <img src={option.avatarUrl} alt="" class="w-8 h-8 rounded-full object-cover shrink-0" />
            {:else}
              <span class="w-8 h-8 rounded-full bg-surface-container grid place-items-center text-xs font-semibold shrink-0">{option.name.charAt(0).toUpperCase()}</span>
            {/if}
            <span class="min-w-0 flex-1"><span class="block text-body-sm font-semibold truncate">{option.name}</span><span class="block text-2xs text-on-surface-variant truncate">{m.tkt2_reply_team_desc()}</span></span>
            {#if profileId === option.id}<Papicon icon="check" size={14} class="text-primary shrink-0" />{/if}
          </button>
        {/each}
      </div>
    {/if}
  </div>
  {/if}

  <textarea
    bind:this={field}
    bind:value
    rows="1"
    class="composer__field"
    aria-label={placeholder ?? m.e1_tickets_message_ph()}
    placeholder={placeholder ?? m.e1_tickets_message_ph()}
    onkeydown={onKey}
  ></textarea>

  {#if !plain}
  <div class="relative composer__collapse composer__macros shrink-0">
    <Button variant="ghost" size="sm" aria-haspopup="menu" aria-expanded={macroOpen} onclick={toggleMacros}>{m.tkt2_macros()}</Button>
    {#if macroOpen}
      <div class="composer__menu composer__menu--end" role="menu" aria-label={m.tkt2_macros()}>
        <p class="px-3.5 pt-2.5 pb-1 text-2xs font-semibold text-on-surface-variant">{m.tkt2_macros_title()}</p>
        {#if macrosLoading}
          <p class="px-3.5 py-3 text-body-sm text-on-surface-variant">{m.tkt2_macros_loading()}</p>
        {:else if macros.length === 0}
          <p class="px-3.5 py-3 text-body-sm text-on-surface-variant">{m.tkt2_macros_empty()}</p>
        {:else}
          {#each macros as macro (macro.id)}
            <button type="button" role="menuitem" class="composer__item flex-col items-start gap-0.5" onclick={() => insertMacro(macro)}>
              <span class="text-body-sm font-semibold">{macro.name}</span>
              <span class="text-2xs text-on-surface-variant line-clamp-1 max-w-64">{macro.content}</span>
            </button>
          {/each}
        {/if}
      </div>
    {/if}
  </div>
  {/if}

  <Button variant="primary" size="sm" icon="send" disabled={!typing} disabledReason={m.common_reason_fill_field()} aria-label={m.tkt2_send()} onclick={onsend} class="shrink-0 !px-0 w-9 h-9" />
</div>

<style>
  .composer {
    position: relative;
    display: flex;
    align-items: center;
    gap: 0.375rem;
    margin: 0.625rem 0.75rem;
    padding: 0.3125rem 0.375rem 0.3125rem 0.3125rem;
    border: 1px solid var(--outline-variant);
    border-radius: 1.5rem;
    background: var(--surface-container-low);
    transition: border-color 160ms ease, box-shadow 160ms ease;
  }
  .composer:focus-within {
    border-color: var(--color-primary);
    box-shadow: 0 0 0 1px var(--color-primary);
  }
  .composer__who {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    height: 2.125rem;
    padding: 0 0.5rem 0 0.1875rem;
    border-radius: 999px;
    border: 1px solid var(--outline-variant);
    background: var(--surface-container);
    transition: padding 200ms ease, gap 200ms ease;
  }
  .composer__who:enabled:hover {
    background: var(--surface-container-high);
  }
  .composer__who:disabled {
    cursor: default;
  }
  .composer__name {
    max-width: 9rem;
  }
  .composer__collapse {
    overflow: hidden;
    opacity: 1;
    transition: max-width 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease;
  }
  .composer__chev {
    display: inline-flex;
    max-width: 1rem;
  }
  .composer__macros {
    max-width: 6rem;
    overflow: visible;
  }
  /* Dès que l'on tape : le rond seul, sans nom ni flèche ni macros. */
  .composer--typing .composer__who {
    gap: 0.125rem;
    padding: 0 0.375rem 0 0.1875rem;
  }
  /* La flèche reste visible : on peut changer d'identité en cours de frappe. */
  .composer--typing .composer__name,
  .composer--typing .composer__macros {
    max-width: 0;
    opacity: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .composer__field:first-child {
    padding-left: 0.875rem;
  }
  .composer__field {
    flex: 1;
    min-width: 0;
    height: 2.25rem;
    padding: 0.5rem 0.375rem;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--on-surface);
    font-size: 0.875rem;
    line-height: 1.25rem;
    resize: none;
  }
  .composer__field::placeholder {
    color: var(--on-surface-variant);
  }
  .composer__menu {
    position: absolute;
    z-index: 30;
    bottom: calc(100% + 0.875rem);
    left: 0;
    width: 18rem;
    padding: 0.25rem 0 0.375rem;
    border: 1px solid var(--outline-variant);
    border-radius: 1rem;
    background: var(--surface-container-lowest);
    box-shadow: var(--glass-quiet-shadow);
    animation: composer-pop 140ms ease-out;
  }
  .composer__menu--end {
    left: auto;
    right: 0;
  }
  .composer__item {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    width: 100%;
    min-height: 3rem;
    padding: 0.375rem 0.875rem;
    text-align: left;
    color: var(--on-surface);
    transition: background-color 120ms ease;
  }
  .composer__item:hover {
    background: var(--surface-container);
  }
  @keyframes composer-pop {
    from { opacity: 0; transform: translateY(4px) scale(0.98); }
  }
  @media (max-width: 640px) {
    .composer__name {
      display: none;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .composer__collapse,
    .composer__who,
    .composer__menu {
      transition: none;
      animation: none;
    }
  }
</style>
