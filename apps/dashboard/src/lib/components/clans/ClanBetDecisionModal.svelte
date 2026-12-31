<script lang="ts">
  import { resolveClanBet, voidClanBet, type ClanBetEntry } from '../../api';
  import { winnableSides } from '../../clanBetDecision';
  import { m } from '../../i18n';
  import { Button, Modal } from '../ui';

  export type BetDecision = { bet: ClanBetEntry; kind: 'resolve' | 'void' };

  interface Props {
    decision: BetDecision;
    points: (amount: number) => string;
    onClose: () => void;
    /** Appelé après chaque tentative : un refus vient souvent d'un pari traité entre-temps. */
    onSettled: () => Promise<void>;
  }

  const { decision, points, onClose, onSettled }: Props = $props();

  const bet = $derived(decision.bet);
  const resolving = $derived(decision.kind === 'resolve');
  let winner = $state<number | null>(null);
  let saving = $state(false);

  async function confirm() {
    if (saving || (resolving && winner === null)) return;
    saving = true;
    // Un refus est annoncé par le socle de l'API ; la liste rechargée montre alors l'état réel.
    if (resolving && winner !== null) await resolveClanBet(bet.id, winner);
    else await voidClanBet(bet.id);
    await onSettled();
    saving = false;
    onClose();
  }
</script>

<Modal open onClose={() => { if (!saving) onClose(); }} title={resolving ? m.clan_bets_resolve_title() : m.clan_bets_void_title()} size="sm">
  <div class="space-y-4">
    <p class="text-sm font-semibold text-on-surface">{bet.subject}</p>
    <p class="text-xs text-on-surface-variant">
      {resolving ? m.clan_bets_resolve_desc({ pot: points(bet.pot) }) : m.clan_bets_void_desc({ pot: points(bet.pot) })}
    </p>
    {#if resolving}
      <fieldset class="space-y-2" disabled={saving}>
        <legend class="mb-2 text-xs font-semibold text-on-surface-variant">{m.clan_bets_resolve_side()}</legend>
        {#each winnableSides(bet.sides) as side (side.id)}
          <label class="flex cursor-pointer items-start gap-3 text-sm text-on-surface">
            <input type="radio" name="clan-bet-winner" value={side.position} bind:group={winner} class="mt-0.5 h-4 w-4 cursor-pointer accent-primary" />
            <span class="min-w-0">
              {side.label}
              <span class="block text-2xs text-on-surface-variant">
                {side.members.filter((member) => member.status === 'JOINED').map((member) => member.displayName ?? member.userId).join(', ')}
              </span>
            </span>
          </label>
        {/each}
      </fieldset>
    {/if}
  </div>
  {#snippet footer()}
    <Button variant="ghost" onclick={onClose} disabled={saving}>{m.common_close()}</Button>
    <Button variant={resolving ? 'primary' : 'danger'} onclick={confirm} disabled={saving || (resolving && winner === null)}>
      {resolving ? m.clan_bets_resolve_confirm() : m.clan_bets_void_confirm()}
    </Button>
  {/snippet}
</Modal>
