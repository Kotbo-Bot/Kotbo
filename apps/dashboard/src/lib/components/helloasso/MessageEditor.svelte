<script lang="ts">
  /** Le message tel que les membres le verront, écrit directement dedans. */
  import { m } from '../../i18n';
  import { toHtml, toMarkdown, variableChip } from './messageFormat';

  let {
    value = $bindable(),
    variables,
    label,
  }: { value: string; variables: Array<{ name: string; label: string; sample: string }>; label: string } = $props();

  const samples = $derived(Object.fromEntries(variables.map((variable) => [variable.name, variable.sample])));
  let box = $state<HTMLDivElement>();

  // Le contenu n'est réécrit que si la valeur vient d'ailleurs : sinon le curseur saute.
  $effect(() => {
    if (box && toMarkdown(box) !== value) box.innerHTML = toHtml(value, samples);
  });

  const sync = () => (value = toMarkdown(box!).slice(0, 2000));

  // shortcut: execCommand est déprécié mais reste la seule édition simple sur contenteditable ; passer à un éditeur dédié s'il disparaît.
  function run(command: string, html?: string) {
    if (!box) return;
    const selection = getSelection();
    if (!box.contains(selection?.anchorNode ?? null)) {
      box.focus();
      selection?.selectAllChildren(box);
      selection?.collapseToEnd();
    }
    document.execCommand(command, false, html);
    sync();
  }

  function paste(event: ClipboardEvent) {
    event.preventDefault();
    document.execCommand('insertText', false, event.clipboardData?.getData('text/plain') ?? '');
    sync();
  }

  const tool = 'h-7 min-w-7 rounded-lg px-2 text-xs font-semibold text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface';
  const formats = [
    { command: 'bold', sign: 'G', style: 'font-bold', label: () => m.d1_dme_bold() },
    { command: 'italic', sign: 'I', style: 'italic', label: () => m.d1_dme_italic() },
    { command: 'strikeThrough', sign: 'S', style: 'line-through', label: () => m.d1_dme_strike() },
  ];
</script>

<div class="overflow-hidden rounded-xl border border-outline-variant bg-surface-container focus-within:border-primary">
  <div class="flex flex-wrap items-center gap-0.5 border-b border-outline-variant px-1.5 py-1" role="toolbar" aria-label={label}>
    {#each formats as format (format.command)}
      <button type="button" class="{tool} {format.style}" aria-label={format.label()} title={format.label()} onmousedown={(e) => e.preventDefault()} onclick={() => run(format.command)}>{format.sign}</button>
    {/each}
    <span class="mx-1.5 h-4 w-px bg-outline-variant"></span>
    {#each variables as variable (variable.name)}
      <button type="button" class={tool} onmousedown={(e) => e.preventDefault()} onclick={() => run('insertHTML', `${variableChip(variable.name, variable.sample)}&nbsp;`)}>+ {variable.label}</button>
    {/each}
  </div>
  <div class="flex gap-3 p-3">
    <span class="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary font-bold text-on-primary" aria-hidden="true">K</span>
    <div class="min-w-0 flex-1">
      <p class="flex items-center gap-1.5 text-sm font-semibold text-on-surface">Kotbo<span class="rounded bg-[#5865f2] px-1 text-[10px] font-bold text-white">APP</span></p>
      <div
        bind:this={box}
        class="min-h-6 whitespace-pre-wrap break-words text-body-sm text-on-surface outline-none [&_.ha-var]:rounded [&_.ha-var]:bg-[#5865f2]/20 [&_.ha-var]:px-1 [&_.ha-var]:font-medium"
        contenteditable="true"
        role="textbox"
        tabindex="0"
        aria-multiline="true"
        aria-label={label}
        oninput={sync}
        onpaste={paste}
      ></div>
    </div>
  </div>
</div>
