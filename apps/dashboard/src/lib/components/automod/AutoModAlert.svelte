<!--
  shortcut: copie locale de l'alerte AutoMod (arcscord/discord-ui#23) ; a
  remplacer par `AutoModAlert` de la lib des que la version est publiee.
-->
<script lang="ts">
  import { Author, Avatar, Markdown, MessageFrame, MessageTimestamp } from '@arcscord/discord-ui-svelte';
  import { splitAutomodMatch, type AutomodAlertView } from '../../automodMessageView';

  const { alert, onActionClick }: { alert: AutomodAlertView; onActionClick?: (alertId: string, actionId: string) => void } = $props();
  const parts = $derived(splitAutomodMatch(alert.content, alert.matched));
</script>

<MessageFrame>
  {#snippet avatar()}<Avatar tabIndex={-1} author={alert.author} />{/snippet}
  {#snippet header()}
    <header class="dui-message-header dui-automod-header">
      <Author author={alert.author} />
      {#if alert.badge}<span class="dui-bot-badge">✓ {alert.badge}</span>{/if}
      <span class="dui-automod-summary"><Markdown inline content={alert.summary} referenceTime={alert.timestamp} /></span>
      <MessageTimestamp timestamp={alert.timestamp} />
    </header>
  {/snippet}
  <div class="dui-automod-card">
    <div class="dui-automod-flagged">
      <Avatar author={alert.member} />
      <div class="dui-automod-message">
        <Author author={alert.member} />
        <div class="dui-automod-text">{#each parts as part, index (index)}{#if part.matched}<mark class="dui-automod-match">{part.text}</mark>{:else}{part.text}{/if}{/each}</div>
        {#if alert.details?.length}
          <ul class="dui-automod-details">
            {#each alert.details as detail, index (index)}<li>{detail}</li>{/each}
          </ul>
        {/if}
      </div>
    </div>
    {#if alert.actions?.length}
      <div class="dui-automod-actions">
        {#each alert.actions as action (action.id)}
          <button type="button" class="dui-automod-action" onclick={() => onActionClick?.(alert.id, action.id)}>{action.label}</button>
        {/each}
      </div>
    {/if}
  </div>
</MessageFrame>

<style>
  /* AutoMod alert: system header, flagged message card and its actions. */
  :global(.dui-automod-header) { flex-wrap: wrap; align-items: center; }
  :global(.dui-automod-summary) { color: var(--discord-ui-text); }
  :global(.dui-automod-card) { box-sizing: border-box; max-width: 600px; margin-top: 4px; border: 1px solid var(--discord-ui-border); border-radius: 12px; background: var(--discord-ui-surface); }
  :global(.dui-automod-flagged) { display: flex; gap: 12px; padding: 14px 16px 12px; }
  :global(.dui-automod-flagged > .dui-avatar) { flex: 0 0 40px; }
  :global(.dui-automod-message) { min-width: 0; }
  :global(.dui-automod-text) { white-space: pre-wrap; overflow-wrap: anywhere; }
  :global(.dui-automod-match) { border-radius: 3px; background: color-mix(in srgb, var(--discord-ui-warning) 28%, transparent); color: inherit; }
  :global(.arcscord-discord-ui .dui-automod-details), :global(.arcscord-discord-ui .dui-automod-actions) { display: flex; flex-wrap: wrap; gap: 4px 0; margin: 0; padding: 0; list-style: none; }
  :global(.dui-automod-details) { color: var(--discord-ui-muted); font-size: 0.8rem; font-weight: 500; }
  :global(.dui-automod-details li + li::before), :global(.dui-automod-action + .dui-automod-action::before) { content: "•"; display: inline-block; margin: 0 8px; color: var(--discord-ui-muted); }
  :global(.arcscord-discord-ui .dui-automod-actions) { padding: 10px 16px; border-top: 1px solid var(--discord-ui-divider); }
  :global(.arcscord-discord-ui .dui-automod-action) { padding: 0; border: 0; background: transparent; color: var(--discord-ui-link); font: inherit; font-size: 0.85rem; font-weight: 500; cursor: pointer; }
  :global(.arcscord-discord-ui .dui-automod-action:focus-visible) { outline: 2px solid var(--discord-ui-accent); outline-offset: 2px; }
</style>
