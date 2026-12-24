<script lang="ts">
  import ChannelSelect from '../ChannelSelect.svelte';
  /**
   * Réglages du site : adresse, nom, accroche, pouls, redirection des anciens
   * liens, site automatique, rédacteurs du wiki et du blog (sans accès au
   * dashboard), salons d'annonce, récompenses (oui ou non), suppression.
   */
  import { untrack } from 'svelte';
  import { router } from 'tinro';
  import { normalizeSiteRewards, validateSiteSlug } from '@kotbo/shared';
  import { Button, Callout, Field, SectionCard, ToggleSwitch } from '../ui';
  import { toast } from '../../stores/toast.svelte';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { m } from '../../i18n';
  import { deleteSite, updateSite, type CommunitySite, type SiteCatalog, type SiteState } from '../../api/site';
  import { siteErrorMessage } from './siteErrors';
  import SiteAutoSettings from './SiteAutoSettings.svelte';

  let { siteState, catalog, guildId, onChanged }: { siteState: SiteState; catalog: SiteCatalog | null; guildId: string; onChanged: () => void } = $props();

  const site = $derived(siteState.site!);
  // Valeurs de départ du formulaire, modifiées localement jusqu'à l'enregistrement.
  const initial = untrack(() => siteState.site!);
  let slug = $state(initial.slug);
  let name = $state(initial.name ?? '');
  let tagline = $state(initial.tagline ?? '');
  let commentsByDefault = $state(initial.settings?.commentsByDefault !== false);
  let heroPulse = $state(initial.settings?.heroPulse !== false);
  let legacyRedirect = $state(initial.settings?.legacyRedirect !== false);
  let wikiEditors = $state<string[]>([...initial.wikiEditorRoleIds]);
  let blogEditors = $state<string[]>([...initial.blogEditorRoleIds]);
  let wikiChannel = $state(initial.wikiAnnounceChannelId ?? '');
  let blogChannel = $state(initial.blogAnnounceChannelId ?? '');
  let rewardsEnabled = $state(normalizeSiteRewards(initial.rewards).enabled);
  let saving = $state(false);
  let deleteConfirm = $state('');

  const slugChanged = $derived(slug !== site.slug);
  const slugInvalid = $derived(slugChanged && validateSiteSlug(slug) !== null);
  const channels = $derived((catalog?.channels ?? []).filter((c) => c.botCanSend));

  function toggle(list: string[], id: string): string[] {
    return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  }

  async function save() {
    if (slugInvalid) return;
    if (slugChanged) {
      const ok = await confirmDialog.ask({ title: m.ste_slug_change_title(), description: m.ste_slug_change_confirm({ old: site.slug, next: slug }), confirmLabel: m.common_save() });
      if (!ok) return;
    }
    saving = true;
    try {
      const patch: Partial<CommunitySite> = {
        name: name.trim() || null,
        tagline: tagline.trim() || null,
        settings: { ...site.settings, commentsByDefault, heroPulse, legacyRedirect },
        wikiEditorRoleIds: wikiEditors,
        blogEditorRoleIds: blogEditors,
        wikiAnnounceChannelId: wikiChannel || null,
        blogAnnounceChannelId: blogChannel || null,
        rewards: { enabled: rewardsEnabled },
      };
      if (slugChanged) patch.slug = slug;
      await updateSite(patch, guildId);
      toast.success(m.ste_settings_saved());
      onChanged();
    } catch (err) {
      toast.error(siteErrorMessage(err));
    } finally {
      saving = false;
    }
  }

  async function remove() {
    if (deleteConfirm !== site.slug) return;
    // Ce qui part avec le site, en clair : combien de pages, et quelle adresse
    // cesse de repondre (celle que les membres ont peut-etre deja partagee).
    const published = siteState.pages.filter((page) => page.publishedAt).length;
    const impacts = [
      m.ste_delete_site_impact_pages({ n: siteState.pages.length, published }),
      ...(site.published ? [m.ste_delete_site_impact_url({ url: `${siteState.baseUrl}${site.slug}` })] : []),
    ];
    const ok = await confirmDialog.ask({ title: m.ste_delete_site_title(), description: m.ste_delete_site_confirm(), confirmLabel: m.common_delete(), variant: 'danger', impacts });
    if (!ok) return;
    try {
      await deleteSite(guildId);
      toast.success(m.ste_site_deleted());
      router.goto('/site');
      onChanged();
    } catch (err) {
      toast.error(siteErrorMessage(err));
    }
  }
</script>

<div class="space-y-4">
  <SectionCard title={m.ste_identity()} icon="globe">
    <div class="px-5 pb-5 grid gap-4 md:grid-cols-2">
      <Field label={m.ste_slug_site()} hint={`${siteState.baseUrl}${slug}`} error={slugInvalid ? m.ste_err_slug_invalid() : ''}>
        {#snippet children(id, describedBy)}
          <input {id} aria-describedby={describedBy} class="input w-full font-mono" maxlength="40" bind:value={slug} />
        {/snippet}
      </Field>
      <Field label={m.ste_site_name()} hint={m.ste_site_name_hint()}>
        {#snippet children(id, describedBy)}
          <input {id} aria-describedby={describedBy} class="input w-full" maxlength="60" placeholder={siteState.guild?.name ?? ''} bind:value={name} />
        {/snippet}
      </Field>
      <div class="md:col-span-2">
        <Field label={m.ste_tagline()} hint={m.ste_tagline_hint()}>
          {#snippet children(id, describedBy)}
            <input {id} aria-describedby={describedBy} class="input w-full" maxlength="200" bind:value={tagline} />
          {/snippet}
        </Field>
      </div>
      <label class="flex items-start gap-3 text-body-sm text-on-surface md:col-span-2">
        <ToggleSwitch size="sm" checked={heroPulse} ariaLabel={m.ste_hero_pulse()} onToggle={(v) => (heroPulse = v)} />
        <span><span class="block">{m.ste_hero_pulse()}</span><span class="block text-2xs text-on-surface-variant">{m.ste_hero_pulse_hint()}</span></span>
      </label>
      <label class="flex items-start gap-3 text-body-sm text-on-surface md:col-span-2">
        <ToggleSwitch size="sm" checked={legacyRedirect} ariaLabel={m.ste_legacy_redirect()} onToggle={(v) => (legacyRedirect = v)} />
        <span><span class="block">{m.ste_legacy_redirect()}</span><span class="block text-2xs text-on-surface-variant">{m.ste_legacy_redirect_hint()}</span></span>
      </label>
      {#if slugChanged}<div class="md:col-span-2"><Callout variant="info">{m.ste_slug_redirect_note()}</Callout></div>{/if}
    </div>
  </SectionCard>

  <SiteAutoSettings {siteState} {catalog} {guildId} {onChanged} />

  {#if siteState.modules.site_wiki || siteState.modules.site_blog}
    <SectionCard title={m.ste_editors()} description={m.ste_editors_desc()} icon="edit-2">
      <div class="px-5 pb-5 grid gap-6 md:grid-cols-2">
        {#each [['wiki', siteState.modules.site_wiki, wikiEditors, m.ste_editors_wiki()], ['blog', siteState.modules.site_blog, blogEditors, m.ste_editors_blog()]] as [key, enabled, list, label] (key)}
          {#if enabled}
            <fieldset class="space-y-2">
              <legend class="text-body-sm font-medium text-on-surface">{label}</legend>
              <div class="role-list">
                {#each catalog?.roles ?? [] as role (role.id)}
                  <label class="flex items-center gap-2 text-body-sm">
                    <input
                      type="checkbox"
                      checked={(list as string[]).includes(role.id)}
                      onchange={() => {
                        if (key === 'wiki') wikiEditors = toggle(wikiEditors, role.id);
                        else blogEditors = toggle(blogEditors, role.id);
                      }}
                    />
                    <span style="color:{role.color === '#000000' ? 'inherit' : role.color}">@{role.name}</span>
                  </label>
                {/each}
              </div>
            </fieldset>
          {/if}
        {/each}
      </div>
    </SectionCard>

    <SectionCard title={m.ste_announces()} description={m.ste_announces_desc()} icon="bell">
      <div class="px-5 pb-5 grid gap-4 md:grid-cols-2">
        {#if siteState.modules.site_wiki}
          <Field label={m.ste_announce_wiki()}>
            {#snippet children(id)}
              <ChannelSelect
                {id}
                class="w-full"
                {channels}
                bind:value={wikiChannel}
                noneLabel={m.ste_announce_none()}
                placeholder={m.ste_announce_none()}
                label={m.lg_select_channel_ph()}
              />
            {/snippet}
          </Field>
        {/if}
        {#if siteState.modules.site_blog}
          <Field label={m.ste_announce_blog()}>
            {#snippet children(id)}
              <ChannelSelect
                {id}
                class="w-full"
                {channels}
                bind:value={blogChannel}
                noneLabel={m.ste_announce_none()}
                placeholder={m.ste_announce_none()}
                label={m.lg_select_channel_ph()}
              />
            {/snippet}
          </Field>
          <label class="flex items-center gap-3 text-body-sm text-on-surface md:col-span-2">
            <ToggleSwitch size="sm" checked={commentsByDefault} ariaLabel={m.ste_comments_default()} onToggle={(v) => (commentsByDefault = v)} />
            {m.ste_comments_default()}
          </label>
        {/if}
      </div>
    </SectionCard>
  {/if}

  <SectionCard title={m.ste_rewards()} description={m.ste_rewards_desc()} icon="award">
    <div class="px-5 pb-5 space-y-4">
      <label class="flex items-center gap-3 text-body-sm text-on-surface">
        <ToggleSwitch size="sm" checked={rewardsEnabled} ariaLabel={m.ste_rewards_enabled()} onToggle={(v) => (rewardsEnabled = v)} />
        {m.ste_rewards_enabled()}
      </label>
      <p class="text-2xs text-on-surface-variant">{m.ste_rewards_hint()}</p>
    </div>
  </SectionCard>

  <div class="flex justify-end">
    <Button variant="primary" icon="check" loading={saving} disabled={slugInvalid} onclick={save}>{m.common_save()}</Button>
  </div>

  <SectionCard title={m.ste_danger_zone()} icon="alert-triangle">
    <div class="px-5 pb-5 space-y-3">
      <p class="text-body-sm text-on-surface-variant">{m.ste_delete_site_desc()}</p>
      <div class="flex flex-wrap gap-2">
        <input class="input w-64 font-mono" placeholder={site.slug} aria-label={m.ste_delete_site_type({ slug: site.slug })} bind:value={deleteConfirm} />
        <Button variant="danger" icon="trash-2" disabled={deleteConfirm !== site.slug} disabledReason={m.ste_delete_site_type({ slug: site.slug })} onclick={remove}>{m.ste_delete_site()}</Button>
      </div>
      <p class="text-2xs text-on-surface-variant">{m.ste_delete_site_type({ slug: site.slug })}</p>
    </div>
  </SectionCard>
</div>

<style>
  .role-list { display: flex; flex-direction: column; gap: 6px; max-height: 240px; overflow-y: auto; padding-right: 6px; }
</style>
