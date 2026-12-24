<script lang="ts">
  import Button from './ui/Button.svelte';
  import { toast } from '../stores/toast.svelte';
  import { downloadFeedbackAttachment, type FeedbackAttachmentEntry } from '../api';
  import { m } from '../i18n';

  const { feedbackId, attachments }: { feedbackId: string; attachments: FeedbackAttachmentEntry[] } = $props();

  async function download(attachment: FeedbackAttachmentEntry) {
    try {
      await downloadFeedbackAttachment(feedbackId, attachment);
    } catch {
      toast.error(m.d1_fb_download_failed());
    }
  }
</script>

{#if attachments.length > 0}
  <div class="flex flex-wrap gap-1.5">
    {#each attachments as attachment (attachment.id)}
      <Button size="sm" icon="download" onclick={() => download(attachment)}>{attachment.fileName}</Button>
    {/each}
  </div>
{/if}
