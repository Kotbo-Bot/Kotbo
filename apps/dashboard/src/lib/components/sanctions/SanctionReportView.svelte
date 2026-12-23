<!-- Lecture d'un rapport de sanction : faits, règles, raison, preuves en aperçu et auteur. -->
<script lang="ts">
  import { SectionCard } from '../ui';
  import Papicon from '../Papicon.svelte';
  import UserDisplay from '../UserDisplay.svelte';
  import SelectedRuleChips from './SelectedRuleChips.svelte';
  import EvidenceViewer from './EvidenceViewer.svelte';
  import Modal from '../Modal.svelte';
  import { evidenceKind } from '../../sanctions/evidenceKind';
  import type { ReportRuleOption } from '../../sanctions/reportRules';
  import { m, dateLocale } from '../../i18n';

  const {
    report,
    rules,
    onOpenMember,
  }: {
    report: {
      incidentAt: string;
      sanctionDurationLabel?: string | null;
      detailedReason: string;
      evidenceLinks?: string[] | null;
      additionalNotes?: string | null;
      createdByUserId: string;
      createdByTag?: string | null;
    };
    rules: ReportRuleOption[];
    onOpenMember?: (userId: string, name: string) => void;
  } = $props();

  const author = $derived(report.createdByTag || report.createdByUserId);
  const evidence = $derived((report.evidenceLinks ?? []).filter((link) => /^https?:\/\//i.test(link)).map((link) => ({ link, ...evidenceKind(link) })));

  // Un fichier envoyé s'ouvre par-dessus la fiche ; Ctrl ou clic molette gardent le nouvel onglet.
  let openedFile = $state<string | null>(null);

  function openEvidence(e: MouseEvent, item: { kind: string; label: string }) {
    if (item.kind !== 'file' || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    openedFile = item.label;
  }

  const KINDS = {
    image: { icon: 'image', label: () => m.fiche_evidence_image() },
    file: { icon: 'file-text', label: () => m.fiche_evidence_file() },
    transcript: { icon: 'message-square', label: () => m.fiche_evidence_transcript() },
    link: { icon: 'link', label: () => m.fiche_evidence_link() },
  };
</script>

<section class="section-card p-4">
  <dl class="flex flex-wrap gap-x-8 gap-y-3">
    <div>
      <dt class="text-xs text-on-surface-variant">{m.mcm_incident()}</dt>
      <dd class="text-sm font-semibold text-on-surface">{new Date(report.incidentAt).toLocaleString(dateLocale())}</dd>
    </div>
    <div>
      <dt class="text-xs text-on-surface-variant">{m.mcm_duration()}</dt>
      <dd class="text-sm font-semibold text-on-surface">{report.sanctionDurationLabel || '–'}</dd>
    </div>
    <div>
      <dt class="text-xs text-on-surface-variant">{m.mcm_evidence()}</dt>
      <dd class="text-sm font-semibold tabular-nums text-on-surface">{evidence.length}</dd>
    </div>
  </dl>
</section>

<div class="grid items-start gap-4 xl:grid-cols-2">
  <div class="min-w-0 space-y-4">
    <SectionCard title={m.mcm_detailed_reason()}>
      <p class="whitespace-pre-wrap text-sm leading-relaxed text-on-surface">{report.detailedReason}</p>
    </SectionCard>
    <SectionCard title={m.mcm_broken_rules()}>
      {#if rules.length}
        <SelectedRuleChips selectedRules={rules} />
      {:else}
        <p class="text-sm text-on-surface-variant">–</p>
      {/if}
    </SectionCard>
    {#if report.additionalNotes}
      <SectionCard title={m.mcm_extra_notes()}>
        <p class="whitespace-pre-wrap text-sm leading-relaxed text-on-surface">{report.additionalNotes}</p>
      </SectionCard>
    {/if}
  </div>

  <SectionCard title={m.mcm_evidence()}>
    {#if evidence.length}
      <ul class="space-y-2">
        {#each evidence as item, index (index)}
          <li>
            <a class="evidence" href={item.link} target="_blank" rel="noopener noreferrer" onclick={(e) => openEvidence(e, item)}>
              {#if item.kind === 'image'}<img src={item.link} alt="" loading="lazy" />{/if}
              <span class="evidence__row">
                <Papicon icon={KINDS[item.kind].icon} size={16} />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm text-on-surface">{item.label}</span>
                  <span class="block text-xs text-on-surface-variant">{KINDS[item.kind].label()}</span>
                </span>
                <Papicon icon="arrow-up-right" size={14} />
              </span>
            </a>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="text-sm text-on-surface-variant">{m.fiche_evidence_none()}</p>
    {/if}
  </SectionCard>
</div>

<div class="flex flex-wrap items-center gap-2 text-xs text-on-surface-variant">
  <span>{m.sc_report_by()}</span>
  <UserDisplay userId={report.createdByUserId} name={author} size="xs" onClick={onOpenMember ? () => onOpenMember(report.createdByUserId, author) : null} />
</div>

{#if openedFile}
  <Modal open={true} onClose={() => (openedFile = null)} ariaLabel={m.fiche_evidence_file()} size="xl" showCloseButton={false} flush aboveCase>
    <div class="h-[75vh]">
      <EvidenceViewer fileId={openedFile} onClose={() => (openedFile = null)} />
    </div>
  </Modal>
{/if}

<style>
  .evidence {
    display: block;
    overflow: hidden;
    border: 1px solid var(--outline-variant);
    border-radius: 0.875rem;
    background: var(--surface-container-low);
  }
  .evidence:hover {
    background: var(--surface-container);
  }
  .evidence img {
    width: 100%;
    height: 7rem;
    object-fit: cover;
  }
  .evidence__row {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    min-height: 3rem;
    padding: 0.5rem 0.75rem;
  }
</style>
