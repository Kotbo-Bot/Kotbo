<script lang="ts">
  import { onMount } from 'svelte';
  import { errorMessage } from '@kotbo/shared';
  import { toast } from '../../lib/stores/toast.svelte';
  import { confirmDialog } from '../../lib/stores/confirmDialog.svelte';
  import {
    API_BASE_URL,
    createAdminWidgetKey,
    fetchAdminWidgetKeys,
    revokeAdminWidgetKey,
    type AdminWidgetKey,
  } from '../../lib/api';
  import AdminShell from '../../lib/components/admin/AdminShell.svelte';
  import AdminCard from '../../lib/components/admin/AdminCard.svelte';
  import { Button, Callout, Field } from '../../lib/components/ui';
  import { formatDate, relativeTime } from '../../lib/components/admin/format';

  let keys = $state<AdminWidgetKey[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let name = $state('Téléphone');
  let creating = $state(false);
  /** Clé en clair, gardée en mémoire seulement le temps de la copier. */
  let fresh = $state<string | null>(null);

  const endpoint = `${API_BASE_URL || window.location.origin}/api/public/admin-widget`;

  const prompt = $derived(`Crée-moi un widget pour mon téléphone (taille moyenne, thème sombre, style Kotbo : cartes en verre dépoli, accents néon, grille bento, chiffres en grand).

Il lit cette API :
GET ${endpoint}
En-tête : Authorization: Bearer ${fresh ?? '<MA_CLÉ_API>'}

Réponse JSON :
- covered.servers / covered.members : serveurs et membres couverts par le bot
- network.servers / network.members : mêmes totaux avec les instances auto-hébergées
- paid.servers / paid.members : serveurs payants (Plus) et leurs membres
- paid.top[] : { name, memberCount, plan }, du plus gros au plus petit
- generatedAt : date ISO du calcul (mise en cache 60 s côté serveur)

Affiche les trois gros chiffres en haut, puis les plus gros serveurs payants, et l'heure de la dernière mise à jour.`);

  async function copy(text: string, message: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(message);
    } catch {
      // Presse-papiers refusé (contexte non sécurisé) : le texte reste sélectionnable à la main.
    }
  }

  async function load() {
    try {
      keys = await fetchAdminWidgetKeys();
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }

  async function create() {
    creating = true;
    try {
      const { fullKey } = await createAdminWidgetKey(name.trim());
      fresh = fullKey;
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      creating = false;
    }
  }

  async function revoke(key: AdminWidgetKey) {
    if (!(await confirmDialog.danger('Révoquer cette clé ?', `Le widget « ${key.name} » cessera de se mettre à jour.`, 'Révoquer'))) return;
    try {
      await revokeAdminWidgetKey(key.id);
      keys = keys.filter((k) => k.id !== key.id);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  onMount(load);
</script>

<AdminShell title="Widget mobile" description="Clé de lecture pour afficher serveurs, membres et serveurs payants sur ton téléphone.">
  {#if error}
    <Callout variant="danger" title="Erreur de chargement">{error}</Callout>
  {/if}

  <AdminCard title="Créer une clé" icon="Key" tone="primary">
    <div class="flex flex-wrap items-end gap-4">
      <Field label="Nom de la clé" class="flex-1 min-w-[220px]">
        {#snippet children(id)}
          <input {id} type="text" maxlength="60" bind:value={name} class="input" />
        {/snippet}
      </Field>
      <Button variant="primary" icon="Key" loading={creating} disabled={!name.trim()} onclick={create}>Créer</Button>
    </div>
    <p class="text-xs text-on-surface-variant leading-relaxed border-t border-outline-variant/20 pt-4 mt-4">
      La clé ne donne qu'un accès en lecture à ces chiffres. Elle n'ouvre ni la console admin ni aucun serveur.
    </p>
  </AdminCard>

  {#if fresh}
    <AdminCard title="À donner à Claude" icon="Copy" tone="warning">
      <p class="text-xs text-on-surface-variant mb-3">La clé n'est affichée qu'une fois : copie le texte ci-dessous avant de quitter la page.</p>
      <textarea readonly rows="14" aria-label="Texte à donner à Claude" class="input w-full font-mono text-xs" value={prompt}></textarea>
      <div class="flex gap-2 mt-3">
        <Button variant="primary" icon="Copy" onclick={() => copy(prompt, 'Texte copié')}>Copier le texte</Button>
        <Button variant="secondary" onclick={() => (fresh = null)}>J'ai copié, masquer</Button>
      </div>
    </AdminCard>
  {/if}

  <AdminCard title="Clés actives" icon="Key" padded={false}>
    {#if loading}
      <p class="p-4 text-sm text-on-surface-variant">Chargement…</p>
    {:else if keys.length === 0}
      <p class="p-4 text-sm text-on-surface-variant">Aucune clé pour le moment.</p>
    {:else}
      <ul class="divide-y divide-outline-variant/12">
        {#each keys as key (key.id)}
          <li class="flex items-center justify-between gap-4 px-4 py-3">
            <div class="min-w-0">
              <p class="text-sm font-semibold text-on-surface truncate">{key.name}</p>
              <p class="text-2xs text-on-surface-variant font-mono">
                {key.displayKey} · créée le {formatDate(key.createdAt)} · utilisée {relativeTime(key.lastUsedAt)}
              </p>
            </div>
            <Button size="sm" variant="danger" onclick={() => revoke(key)}>Révoquer</Button>
          </li>
        {/each}
      </ul>
    {/if}
  </AdminCard>
</AdminShell>
