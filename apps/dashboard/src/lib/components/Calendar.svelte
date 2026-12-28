<script lang="ts" module>
  import { EVENT_TYPE_COLOR as UI_EVENT_TYPE_COLOR } from '@kotbo/ui';
  // shortcut: couleur des rappels perso posée ici tant que @kotbo/ui publié ne l'a pas ; à retirer après le bump.
  UI_EVENT_TYPE_COLOR.reminder ??= '#7c3aed';
  // shortcut: idem pour les tournois et les tirages de loteries.
  UI_EVENT_TYPE_COLOR.tournament ??= '#d97706';
  UI_EVENT_TYPE_COLOR.lottery ??= '#db2777';
  // shortcut: idem pour les boosts d'XP.
  UI_EVENT_TYPE_COLOR.xp_boost ??= '#16a34a';
  export const EVENT_TYPE_COLOR = UI_EVENT_TYPE_COLOR;
  export { CALENDAR_VIEWS, PHONE_VIEWS } from '@kotbo/ui';
  export type CalendarView = import('@kotbo/ui').CalendarView;
  export type PlanningPerson = {
    displayName?: string | null;
    username?: string | null;
    avatarUrl?: string | null;
  };
  type PlanningPresence = {
    id?: string;
    staffUserId: string;
    status: string;
    note?: string | null;
    staffMember?: PlanningPerson | null;
  };
  // Sac commun aux objets API du planning : les champs non optionnels n'existent que sur leur genre d'élément.
  export type PlanningItem = {
    id: string;
    title: string;
    reason: string;
    status: string;
    priority: string;
    startDate: string;
    scheduledAt: string;
    joinedAt: string;
    href: string;
    externalUrl: string | null;
    meta: Record<string, string | number | boolean | null>;
    names: string[];
    type?: string;
    description?: string | null;
    endDate?: string | null;
    endedAt?: string | null;
    dueDate?: string | null;
    durationMinutes?: number | null;
    leftAt?: string | null;
    timezone?: string | null;
    isIndefinite?: boolean;
    staffUserId?: string;
    /** Absence : supérieur choisi, qui peut la valider quand elle attend. */
    superiorUserId?: string | null;
    assigneeId?: string;
    creatorId?: string;
    staffMember?: PlanningPerson | null;
    assignee?: PlanningPerson | null;
    channelName?: string | null;
    channelMode?: string;
    discordChannelId?: string | null;
    presences?: PlanningPresence[];
    invitees?: Array<{ id?: string; staffUserId: string; staffMember?: PlanningPerson | null }>;
    reminders?: Array<{ id: string; message: string; targetTime: string; fired?: boolean }>;
  };
  // `raw` porte l'objet API brut, différent selon le type d'élément : @kotbo/ui le laisse `unknown`.
  export type CalendarEvent = Omit<import('@kotbo/ui').CalendarEvent, 'raw'> & { raw?: PlanningItem };
</script>

<script lang="ts">
  import { Calendar as KotboCalendar } from '@kotbo/ui';

  let {
    view = $bindable<CalendarView>('week'),
    currentDate = $bindable(new Date()),
    events = [] as CalendarEvent[],
    selectedKey = null as string | null,
    showWeekend = 'auto' as 'auto' | 'always',
    onRangeChange,
    onEventClick,
    onSlotSelect,
    onEventMove = undefined,
    canMove = () => false,
    canResize = () => false,
  }: {
    view?: CalendarView;
    currentDate?: Date;
    events?: CalendarEvent[];
    selectedKey?: string | null;
    showWeekend?: 'auto' | 'always';
    onRangeChange: (start: Date, end: Date) => void;
    onEventClick: (event: CalendarEvent, anchor: DOMRect) => void;
    onSlotSelect: (start: Date, end: Date, anchor: DOMRect) => void;
    onEventMove?: (event: CalendarEvent, start: Date, end: Date) => void;
    canMove?: (event: CalendarEvent) => boolean;
    canResize?: (event: CalendarEvent) => boolean;
  } = $props();
</script>

<KotboCalendar
  bind:view
  bind:currentDate
  {events}
  {selectedKey}
  {showWeekend}
  {onRangeChange}
  {onEventClick}
  {onSlotSelect}
  {onEventMove}
  {canMove}
  {canResize}
/>
