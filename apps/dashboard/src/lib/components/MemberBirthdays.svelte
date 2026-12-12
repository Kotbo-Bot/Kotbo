<!--
  Anniversaire du membre connecté, serveur par serveur (espace `/me`). La section
  disparaît quand aucun de ses serveurs n'utilise le module.
-->
<script lang="ts">
  import { errorMessage } from '@kotbo/shared';
  import { API_BASE_URL, authorizedFetch } from '../api/client';
  import { toast } from '../stores/toast.svelte';
  import { m, dateLocale } from '../i18n';
  import { Button, ListGroup, ToggleSwitch } from './ui';

  type Birthday = { day: number; month: number; showInCalendar: boolean };
  type Entry = { guildId: string; guildName: string; guildIconUrl: string | null; birthday: Birthday | null };
  type Row = Entry & { day: string; month: string; show: boolean; busy: boolean };

  const URL = `${API_BASE_URL}/api/user/me/birthdays`;

  let rows = $state<Row[]>([]);

  const monthFormat = $derived(new Intl.DateTimeFormat(dateLocale(), { month: 'long', timeZone: 'UTC' }));
  const months = $derived(Array.from({ length: 12 }, (_, index) => ({ value: String(index + 1), label: monthFormat.format(new Date(Date.UTC(2000, index, 1))) })));
  /** 2000 est bissextile : le 29 février reste proposé. */
  const daysIn = (month: string) => (month ? new Date(Date.UTC(2000, Number(month), 0)).getUTCDate() : 31);

  function toRow(entry: Entry): Row {
    return {
      ...entry,
      day: entry.birthday ? String(entry.birthday.day) : '',
      month: entry.birthday ? String(entry.birthday.month) : '',
      show: entry.birthday?.showInCalendar ?? false,
      busy: false,
    };
  }

  const changed = (row: Row) =>
    row.day !== String(row.birthday?.day ?? '') || row.month !== String(row.birthday?.month ?? '') || row.show !== (row.birthday?.showInCalendar ?? false);
  const complete = (row: Row) => !!row.day && !!row.month && Number(row.day) <= daysIn(row.month);

  $effect(() => {
    void load();
  });

  async function load() {
    try {
      const response = await authorizedFetch(URL);
      if (!response.ok) return;
      rows = ((await response.json()).guilds as Entry[]).map(toRow);
    } catch {
      // Section facultative : le reste de l'espace membre reste utilisable.
    }
  }

  async function save(row: Row) {
    row.busy = true;
    try {
      const response = await authorizedFetch(`${URL}/${row.guildId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ day: Number(row.day), month: Number(row.month), showInCalendar: row.show }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || m.me_save_error());
      row.birthday = data.birthday;
      toast.success(m.me_saved());
    } catch (err) {
      toast.error(errorMessage(err) || m.me_save_error());
    } finally {
      row.busy = false;
    }
  }

  async function remove(row: Row) {
    row.busy = true;
    try {
      const response = await authorizedFetch(`${URL}/${row.guildId}`, { method: 'DELETE' });
      if (!response.ok) throw new Error();
      Object.assign(row, toRow({ ...row, birthday: null }));
      toast.success(m.me_bday_removed());
    } catch {
      toast.error(m.me_save_error());
    } finally {
      row.busy = false;
    }
  }
</script>

{#if rows.length > 0}
  <ListGroup title={m.me_bday_title()} footer={m.me_bday_footer()}>
    {#each rows as row (row.guildId)}
      <div class="space-y-3 p-4">
        <p class="list-row__label truncate">{row.guildName}</p>
        <div class="flex flex-wrap items-center gap-2">
          <select class="input w-24 text-sm" bind:value={row.day} aria-label={m.me_bday_day({ server: row.guildName })}>
            <option value="">{m.me_bday_day_ph()}</option>
            {#each { length: daysIn(row.month) } as _, index (index)}<option value={String(index + 1)}>{index + 1}</option>{/each}
          </select>
          <select class="input w-40 text-sm" bind:value={row.month} aria-label={m.me_bday_month({ server: row.guildName })}>
            <option value="">{m.me_bday_month_ph()}</option>
            {#each months as month (month.value)}<option value={month.value}>{month.label}</option>{/each}
          </select>
        </div>
        <div class="flex items-center justify-between gap-3">
          <span class="text-sm text-on-surface-variant">{m.me_bday_calendar()}</span>
          <ToggleSwitch checked={row.show} onToggle={(value) => (row.show = value)} ariaLabel={m.me_bday_calendar()} />
        </div>
        {#if row.birthday || changed(row)}
          <div class="flex flex-wrap items-center justify-end gap-2">
            {#if row.birthday}
              <Button variant="ghost" size="sm" disabled={row.busy} onclick={() => remove(row)}>{m.me_bday_remove()}</Button>
            {/if}
            {#if changed(row)}
              <Button variant="primary" size="sm" loading={row.busy} disabled={row.busy || !complete(row)} onclick={() => save(row)}>{m.me_save()}</Button>
            {/if}
          </div>
        {/if}
      </div>
    {/each}
  </ListGroup>
{/if}
