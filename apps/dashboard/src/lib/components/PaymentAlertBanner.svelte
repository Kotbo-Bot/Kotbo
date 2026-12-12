<script lang="ts">
  // Prélèvement refusé ou carte qui expire : un encadré sur toutes les pages et un
  // liseré autour du dashboard, pour qui gère ou lit la facturation du serveur.
  import { fetchPaymentAlert, openBillingPortal, type PaymentAlert } from '../api/billing';
  import { authStore } from '../stores/auth.svelte';
  import { toast } from '../stores/toast.svelte';
  import { DEMO_MODE } from '../demo/mode';
  import { m, dateLocale } from '../i18n';
  import Callout from './ui/Callout.svelte';
  import Button from './ui/Button.svelte';

  let data = $state<{ alert: PaymentAlert; canManage: boolean } | null>(null);
  let opening = $state(false);

  const allowed = $derived(
    !DEMO_MODE && Boolean(authStore.guilds.find((g) => g.id === authStore.selectedGuildId)?.billingAccess),
  );

  $effect(() => {
    const guildId = authStore.selectedGuildId;
    data = null;
    if (!guildId || !allowed) return;
    fetchPaymentAlert(guildId)
      .then((result) => {
        // Réponse d'un serveur quitté entre-temps : ignorée.
        if (guildId === authStore.selectedGuildId && result?.alert) data = { alert: result.alert, canManage: result.canManage };
      })
      .catch(() => {});
  });

  const alert = $derived(data?.alert ?? null);
  const urgent = $derived(alert !== null && alert.kind !== 'card_expiring');

  const REASONS = {
    insufficient_funds: m.bill_alert_reason_funds,
    expired_card: m.bill_alert_reason_expired,
    authentication: m.bill_alert_reason_auth,
    declined: m.bill_alert_reason_declined,
  };

  const title = $derived(
    alert?.kind === 'payment_failed'
      ? m.bill_alert_failed_title({ reason: REASONS[alert.reason]() })
      : alert?.kind === 'card_expired'
        ? m.bill_alert_card_expired_title()
        : m.bill_alert_card_expiring_title(),
  );

  const text = $derived.by(() => {
    if (!alert) return '';
    if (alert.kind !== 'payment_failed') {
      return m.bill_alert_card_desc({ last4: alert.last4, expiry: `${String(alert.expMonth).padStart(2, '0')}/${alert.expYear}` });
    }
    if (alert.suspended) return m.bill_alert_suspended();
    if (!alert.graceEndsAt) return m.bill_alert_pending();
    const date = new Date(alert.graceEndsAt).toLocaleString(dateLocale(), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    return m.bill_alert_grace({ date });
  });

  const payUrl = $derived(alert?.kind === 'payment_failed' ? alert.payUrl : null);

  async function updateCard() {
    opening = true;
    const url = await openBillingPortal().catch(() => null);
    opening = false;
    if (url) window.location.href = url;
    else toast.error(m.bill_err_portal());
  }
</script>

{#if alert}
  <div class="pointer-events-none fixed inset-0 z-50 border-2 {urgent ? 'border-error' : 'border-warning'}" aria-hidden="true"></div>
  <div class="mb-5" role={urgent ? 'alert' : 'status'}>
    <Callout variant={urgent ? 'danger' : 'warning'} icon="credit-card" {title}>
      {text}
      {#snippet actions()}
        {#if data?.canManage}
          {#if payUrl}
            <Button variant="primary" size="sm" href={payUrl}>{m.bill_alert_pay()}</Button>
          {/if}
          <Button variant={payUrl ? 'secondary' : 'primary'} size="sm" loading={opening} onclick={updateCard}>{m.bill_alert_card()}</Button>
        {/if}
      {/snippet}
    </Callout>
  </div>
{/if}
