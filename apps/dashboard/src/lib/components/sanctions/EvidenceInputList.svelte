<script lang="ts">
  import { publicOrigin } from '../../publicPaths';
  import Papicon from '../Papicon.svelte';
  import DiscordEvidencePicker from './DiscordEvidencePicker.svelte';
  import TranscriptAttachPicker from './TranscriptAttachPicker.svelte';
  import { normalizeEvidenceLinks } from '../../sanctions/evidenceLinks';
  import { authStore } from '../../stores/auth.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { uploadEvidenceFile, deleteEvidenceFile } from '../../api';
  import { m } from '../../i18n';

  let {
    links = $bindable([]),
    disabled = false,
    placeholder,
    labelId = '',
    inputIdPrefix = '',
    guildId = authStore.selectedGuildId,
    sanctionId = null
  } = $props<{
    links: string[];
    disabled?: boolean;
    placeholder?: string;
    labelId?: string;
    inputIdPrefix?: string;
    guildId?: string;
    sanctionId?: string | null;
  }>();

  let pickerOpen = $state(false);
  let transcriptPickerOpen = $state(false);
  let fileInput = $state<HTMLInputElement | null>(null);
  let uploadBusy = $state(false);

  const initialLinks = normalizeEvidenceLinks(links, true);
  if (initialLinks.length !== links.length || initialLinks.some((link, index) => link !== links[index])) {
    links = initialLinks;
  }

  let linkOpen = $state(false);
  let draft = $state('');
  const filled = $derived(links.map((link: string, index: number) => ({ link, index })).filter((row: { link: string }) => row.link.trim()));
  const kindOf = (link: string) => (link.includes('/sanction-evidence/') ? m.so_kind_file() : link.includes('/transcripts/') ? m.so_kind_transcript() : m.so_kind_link());

  function addLink() {
    const url = draft.trim();
    if (!/^https?:\/\/\S+$/.test(url)) return;
    links = [...normalizeEvidenceLinks(links, false).filter((l) => l.trim().length > 0), url];
    draft = '';
    linkOpen = false;
  }

  async function removeLink(index: number) {
    const normalized = normalizeEvidenceLinks(links, true);
    const linkToRemove = normalized[index];

    // Si c'est un fichier uploade en base, on le supprime de la base pour liberer de l'espace de stockage
    const prefix = [window.location.origin, publicOrigin()].map((origin) => `${origin}/sanction-evidence/`).find((p) => linkToRemove?.startsWith(p));
    if (linkToRemove && prefix) {
      const fileId = linkToRemove.substring(prefix.length).split('?')[0];
      try {
        await deleteEvidenceFile(fileId, guildId);
      } catch (err) {
        console.error('Failed to delete file from DB:', err);
      }
    }

    if (normalized.length <= 1) {
      links = [''];
      return;
    }
    links = normalized.filter((_, i) => i !== index);
  }

  async function onFileSelected(e: Event) {
    const target = e.target as HTMLInputElement;
    const file = target.files?.[0];
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      toast.error(m.sei_file_too_large());
      return;
    }

    uploadBusy = true;
    try {
      const reader = new FileReader();
      reader.onload = async () => {
        const result = reader.result as string;
        const base64Data = result.split(',')[1];
        if (!base64Data) {
          toast.error(m.sei_read_error());
          uploadBusy = false;
          return;
        }

        const res = await uploadEvidenceFile(file.name, file.type, base64Data, sanctionId, guildId);
        if (res && res.id) {
          const fileUrl = `${publicOrigin()}/sanction-evidence/${res.id}`;
          const currentLinks = normalizeEvidenceLinks(links, false).filter(l => l.trim().length > 0);
          links = [...currentLinks, fileUrl];
        }
        uploadBusy = false;
      };
      reader.onerror = () => {
        toast.error(m.sei_read_error());
        uploadBusy = false;
      };
      reader.readAsDataURL(file);
    } catch (err) {
      console.error(err);
      toast.error(m.sei_upload_error());
      uploadBusy = false;
    } finally {
      target.value = ''; // Reset input
    }
  }

  function attachTranscriptUrl(url: string) {
    const currentLinks = normalizeEvidenceLinks(links, false).filter(l => l.trim().length > 0);
    links = [...currentLinks, url];
  }
</script>

<div class="space-y-3" role={labelId ? 'group' : undefined} aria-labelledby={labelId || undefined}>
  <!-- Invisible File Input -->
  <input
    type="file"
    bind:this={fileInput}
    onchange={onFileSelected}
    accept="image/*,application/pdf,video/*"
    style="display: none;"
  />

  {#each filled as { link, index } (index)}
    <div class="flex items-center gap-2.5 rounded-xl border border-outline-variant py-1.5 pl-3.5 pr-1.5">
      <span class="shrink-0 rounded-full bg-surface-container px-2 py-0.5 text-2xs font-semibold text-on-surface-variant">{kindOf(link)}</span>
      {#if /^https?:\/\//.test(link)}
        <a href={link} target="_blank" rel="noopener noreferrer" class="min-w-0 flex-1 truncate text-xs text-on-surface hover:underline">{link}</a>
      {:else}
        <span class="min-w-0 flex-1 truncate text-xs text-on-surface">{link}</span>
      {/if}
      {#if !disabled}
        <button type="button" class="flex size-8 shrink-0 items-center justify-center rounded-lg text-on-surface-variant hover:bg-error/10 hover:text-error" aria-label={m.sei_delete_link()} onclick={() => removeLink(index)}>
          <Papicon icon="x" size={14} />
        </button>
      {/if}
    </div>
  {/each}

  {#if !disabled}
    <div class="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-2">
      {#if sanctionId}
        <button type="button" class="flex min-h-11 items-center justify-center rounded-xl border border-dashed border-outline-variant px-3 py-2 text-center text-xs font-semibold text-on-surface transition-colors hover:border-primary hover:bg-primary/5 disabled:opacity-50" onclick={() => (pickerOpen = true)}>{m.sei_import_from_discord()}</button>
      {/if}
      <button type="button" class="flex min-h-11 items-center justify-center rounded-xl border border-dashed border-outline-variant px-3 py-2 text-center text-xs font-semibold text-on-surface transition-colors hover:border-primary hover:bg-primary/5 disabled:opacity-50" onclick={() => (transcriptPickerOpen = true)}>{m.sei_attach_transcript()}</button>
      <button type="button" class="flex min-h-11 items-center justify-center rounded-xl border border-dashed border-outline-variant px-3 py-2 text-center text-xs font-semibold text-on-surface transition-colors hover:border-primary hover:bg-primary/5 disabled:opacity-50" disabled={uploadBusy} onclick={() => fileInput?.click()}>{uploadBusy ? m.sei_uploading() : m.sei_upload_file()}</button>
      <button type="button" class="flex min-h-11 items-center justify-center rounded-xl border border-dashed border-outline-variant px-3 py-2 text-center text-xs font-semibold text-on-surface transition-colors hover:border-primary hover:bg-primary/5 disabled:opacity-50" aria-expanded={linkOpen} onclick={() => (linkOpen = !linkOpen)}>{m.sei_add_link()}</button>
    </div>
    {#if linkOpen}
      <div class="flex flex-wrap gap-2">
        <input
          id={inputIdPrefix ? `${inputIdPrefix}-new` : undefined}
          type="url"
          bind:value={draft}
          aria-label={m.sei_add_link()}
          placeholder={placeholder ?? m.sei_link_placeholder()}
          onkeydown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addLink(); } }}
          class="min-w-56 flex-1 rounded-lg bg-surface-container-high px-4 py-2.5 text-xs text-on-surface border border-field-border focus:border-primary/50 outline-hidden"
        />
        <button type="button" class="btn btn-primary btn-sm" disabled={!/^https?:\/\/\S+$/.test(draft.trim())} onclick={addLink}>{m.so_add()}</button>
      </div>
    {/if}
  {/if}
</div>

{#if sanctionId}
  <DiscordEvidencePicker
    bind:open={pickerOpen}
    {guildId}
    {sanctionId}
    onImport={(urls) => {
      const existing = normalizeEvidenceLinks(links, false).filter((l) => l.trim().length > 0);
      links = [...existing, ...urls];
    }}
  />
{/if}

<TranscriptAttachPicker
  bind:open={transcriptPickerOpen}
  onAttach={attachTranscriptUrl}
/>
