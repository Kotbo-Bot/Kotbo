import type { MarketMembers, MarketPageData, MarketPageQuery } from '../api';

const SEARCH_DELAY_MS = 300;

/** Liste paginée du marché : recherche, page en cours et dernière réponse demandée. */
export class MarketPage<Row> {
  rows = $state<Row[]>([]);
  members = $state<MarketMembers>({});
  total = $state(0);
  pageSize = $state(1);
  page = $state(0);
  search = $state('');
  loading = $state(true);
  failed = $state(false);
  readonly pageCount = $derived(Math.max(1, Math.ceil(this.total / this.pageSize)));

  private request = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly fetchPage: (query: MarketPageQuery) => Promise<MarketPageData<Row> | null>) {}

  async load(page = 0): Promise<void> {
    clearTimeout(this.timer);
    const request = ++this.request;
    this.loading = true;
    // Le client de l'API affiche déjà l'erreur.
    const data = await this.fetchPage({ page, search: this.search.trim() }).catch(() => null);
    // Une réponse lente ne remplace pas celle d'une recherche plus récente.
    if (request !== this.request) return;
    if (data && data.rows.length === 0 && data.total > 0 && page > 0) {
      return this.load(Math.ceil(data.total / data.pageSize) - 1);
    }
    this.failed = !data;
    this.loading = false;
    if (!data) return;
    ({ rows: this.rows, members: this.members, total: this.total, pageSize: this.pageSize } = data);
    this.page = page;
  }

  searchSoon(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.load(), SEARCH_DELAY_MS);
  }

  stop(): void {
    clearTimeout(this.timer);
    this.request++;
  }
}
