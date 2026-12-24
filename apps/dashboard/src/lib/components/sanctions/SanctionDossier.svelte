<!--
  Dossier d'une sanction : le membre, le modérateur et les faits dans la colonne,
  le rapport (lu ou rédigé) à droite. Partagé par la page Sanctions et la fiche membre.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import FicheShell from '../fiche/FicheShell.svelte';
  import FicheCard, { type FicheFact, type FichePicture } from '../fiche/FicheCard.svelte';
  import { memberAvatarSrc } from '../../discordMedia';
  import { memberIdentities } from '../../stores/memberIdentities.svelte';
  import { durationLabel, statusLabel, typeLabel } from '../../sanctions/formatters';
  import { m, dateLocale } from '../../i18n';
  import { windowAround } from '../../transcripts/entries';
  import LogsTranscriptButton from '../transcripts/LogsTranscriptButton.svelte';

  const {
    open,
    onClose,
    sanction,
    onOpenMember,
    actions,
    footer,
    children: report,
    aboveCase = false,
  }: {
    open: boolean;
    onClose: () => void;
    sanction: {
      type: string;
      weight?: number;
      status: string;
      createdAt: string;
      reason?: string | null;
      durationSeconds?: number | null;
      targetUserId?: string | null;
      targetTag?: string | null;
      moderatorUserId: string;
      moderatorTag: string;
    };
    onOpenMember?: (userId: string, name: string) => void;
    /** Boutons du dossier : colonne sur ordinateur, vue « Informations » sur téléphone. */
    actions?: Snippet;
    /** Les mêmes, en bas d'écran sur téléphone. */
    footer?: Snippet;
    children: Snippet;
    aboveCase?: boolean;
  } = $props();

  const face = (userId: string, name: string): FichePicture => ({
    src: memberAvatarSrc(memberIdentities.get(userId)?.avatarUrl, name, userId),
    alt: name,
    onclick: onOpenMember ? () => onOpenMember(userId, name) : undefined,
  });

  const pictures = $derived([
    ...(sanction.targetUserId ? [face(sanction.targetUserId, sanction.targetTag ?? sanction.targetUserId)] : []),
    face(sanction.moderatorUserId, sanction.moderatorTag),
  ]);

  const title = $derived(typeLabel(sanction.type, sanction.weight));
  const subtitle = $derived(sanction.targetTag ? `@${sanction.targetTag}` : m.sc_sanction_file());

  const person = (label: string, userId: string, name: string): FicheFact => ({
    label,
    value: name,
    image: memberAvatarSrc(memberIdentities.get(userId)?.avatarUrl, name, userId),
    onclick: onOpenMember ? () => onOpenMember(userId, name) : undefined,
  });

  const facts: FicheFact[] = $derived([
    ...(sanction.targetUserId ? [person(m.sc_applied_to(), sanction.targetUserId, sanction.targetTag ?? sanction.targetUserId)] : []),
    person(m.fiche_applied_by(), sanction.moderatorUserId, sanction.moderatorTag),
    { label: m.mcm_col_date(), value: new Date(sanction.createdAt).toLocaleString(dateLocale()) },
    { label: m.mcm_col_status(), value: statusLabel(sanction.status), tone: sanction.status === 'ACTIVE' ? 'text-warning' : '' },
    ...(sanction.durationSeconds ? [{ label: m.mcm_duration(), value: durationLabel(sanction.durationSeconds) }] : []),
    ...(sanction.reason ? [{ label: m.mcm_col_reason(), value: sanction.reason }] : []),
  ]);
</script>

<FicheShell {open} {onClose} {title} {subtitle} {aboveCase} {footer}>
  {#snippet avatar()}
    {#if pictures[0]}<img src={pictures[0].src} alt="" class="h-11 w-11 shrink-0 rounded-full object-cover" />{/if}
  {/snippet}
  {#snippet rail()}
    <FicheCard {title} {subtitle} {pictures} {facts} />
    {#if actions}<div class="grid gap-2">{@render actions()}</div>{/if}
    <!-- Les événements du serveur autour de la sanction, avec le membre visé en filtre. -->
    <LogsTranscriptButton
      fullWidth
      label={m.tl_fiche_btn()}
      initial={{
        ...windowAround(sanction.createdAt, 3),
        ...(sanction.targetUserId ? { memberId: sanction.targetUserId, memberName: sanction.targetTag ?? undefined } : {}),
      }}
    />
  {/snippet}
  {#snippet nav()}
    <p class="hidden text-sm font-semibold text-on-surface md:block">{m.sc_sanction_file()}</p>
  {/snippet}
  <div class="space-y-4">{@render report()}</div>
</FicheShell>
