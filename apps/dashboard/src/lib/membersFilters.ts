/**
 * Filtres de la liste des membres, gardés dans l'adresse de la page : une vue
 * filtrée survit au rechargement et se partage par un lien. Seuls les écarts
 * aux réglages par défaut y figurent, et une valeur inconnue y revient.
 */

export const MEMBERS_SORT_FIELDS = ['lastSeenAt', 'messageCount', 'guildJoinedAt'] as const;
export const MEMBERS_JOINED_PRESETS = ['7', '30', '90'] as const;
export const MEMBERS_INACTIVE_PRESETS = ['30', '90', '180'] as const;
export const MEMBERS_PAGE_SIZES = [12, 24, 48] as const;

export interface MembersListFilters {
  q: string;
  sortBy: (typeof MEMBERS_SORT_FIELDS)[number];
  sortOrder: 'asc' | 'desc';
  botFilter: 'human' | 'bot' | 'all';
  serverStatus: 'on_server' | 'left' | 'all';
  /** Identifiant de rôle, `none`, ou vide : pas de filtre. */
  role: string;
  /** Vide : pas de filtre. */
  joinedWithinDays: '' | (typeof MEMBERS_JOINED_PRESETS)[number];
  inactiveDays: '' | (typeof MEMBERS_INACTIVE_PRESETS)[number];
  limit: (typeof MEMBERS_PAGE_SIZES)[number];
  page: number;
}

export const DEFAULT_MEMBERS_FILTERS: Readonly<MembersListFilters> = {
  q: '',
  sortBy: 'lastSeenAt',
  sortOrder: 'desc',
  botFilter: 'human',
  serverStatus: 'on_server',
  role: '',
  joinedWithinDays: '',
  inactiveDays: '',
  limit: 24,
  page: 1,
};

const ROLE = /^(?:none|\d{17,20})$/;

/** Nom de chaque filtre dans l'adresse, court et lisible. */
const KEYS: Record<keyof MembersListFilters, string> = {
  q: 'q',
  sortBy: 'sort',
  sortOrder: 'order',
  botFilter: 'type',
  serverStatus: 'status',
  role: 'role',
  joinedWithinDays: 'joined',
  inactiveDays: 'inactive',
  limit: 'limit',
  page: 'page',
};

function oneOf<T extends string | number>(allowed: readonly T[], raw: string | null, fallback: T): T {
  return allowed.find((value) => String(value) === raw) ?? fallback;
}

export function membersFiltersFromQuery(query: URLSearchParams): MembersListFilters {
  const d = DEFAULT_MEMBERS_FILTERS;
  const read = (key: keyof MembersListFilters) => query.get(KEYS[key]);
  const role = read('role') ?? '';
  const page = Number(read('page'));
  return {
    q: (read('q') ?? '').trim(),
    sortBy: oneOf(MEMBERS_SORT_FIELDS, read('sortBy'), d.sortBy),
    sortOrder: oneOf(['asc', 'desc'] as const, read('sortOrder'), d.sortOrder),
    botFilter: oneOf(['human', 'bot', 'all'] as const, read('botFilter'), d.botFilter),
    serverStatus: oneOf(['on_server', 'left', 'all'] as const, read('serverStatus'), d.serverStatus),
    role: ROLE.test(role) ? role : d.role,
    joinedWithinDays: oneOf(['', ...MEMBERS_JOINED_PRESETS], read('joinedWithinDays'), d.joinedWithinDays),
    inactiveDays: oneOf(['', ...MEMBERS_INACTIVE_PRESETS], read('inactiveDays'), d.inactiveDays),
    limit: oneOf(MEMBERS_PAGE_SIZES, read('limit'), d.limit),
    page: Number.isInteger(page) && page > 1 ? page : d.page,
  };
}

/** Recopie les filtres dans `current`, sans toucher à ses autres paramètres. */
export function membersFiltersToQuery(current: URLSearchParams, filters: MembersListFilters): URLSearchParams {
  const query = new URLSearchParams(current);
  for (const key of Object.keys(KEYS) as Array<keyof MembersListFilters>) {
    const value = String(filters[key]);
    if (value === String(DEFAULT_MEMBERS_FILTERS[key])) query.delete(KEYS[key]);
    else query.set(KEYS[key], value);
  }
  return query;
}
