import { router } from 'tinro';
import type { SessionGuild, SessionMember, SessionUser } from '@kotbo/contracts';
import { API_BASE_URL } from '../api';
import { clearNavigationStorage } from './navigationStorage';

class AuthStore {
    // Compatibility marker for components that still gate requests on `token`.
    // It is never persisted and contains no credential.
    token = $state<string | null>(null);
    user = $state<SessionUser | null>(null);
    member = $state<SessionMember | null>(null);
    guilds = $state<SessionGuild[]>([]);
    // Le serveur mémorisé n'est repris que par `fetchGuilds`, une fois l'accès vérifié :
    // l'exposer dès le chargement faisait partir des appels refusés en 403.
    selectedGuildId = $state<string | null>(null);
    loading = $state(true);
    initialized = $state(false);
    private initialization: Promise<void> | null = null;
    private pendingGuildRetries = 0;
    /**
     * Incremente a chaque invalidation de session. Les lectures parallelees par
     * `initialize` comparent la valeur figee au depart : celle qui revient apres
     * une purge sait qu'elle ne doit plus rien ecrire.
     */
    private sessionEpoch = 0;

    constructor() {
        // L'initialisation est declenchee par onMount dans App.svelte, ce qui
        // garantit que les wrappers de transport (comme la demo) sont en place.
    }

    async initialize(): Promise<void> {
        if (this.initialized) return;
        if (this.initialization) return this.initialization;

        this.initialization = (async () => {
            this.loading = true;
            const legacyToken = localStorage.getItem('kotbo_token');
            localStorage.removeItem('kotbo_token');

            if (legacyToken) {
                await fetch(`${API_BASE_URL}/api/auth/migrate`, {
                    method: 'POST',
                    credentials: 'include',
                    headers: { Authorization: `Bearer ${legacyToken}` },
                }).catch(() => undefined);
            }

            try {
                const response = await fetch(`${API_BASE_URL}/api/auth/session`, {
                    credentials: 'include',
                    headers: { Accept: 'application/json' },
                });
                if (response.ok) {
                    const data = await response.json();
                    this.user = data.user;
                    if (this.user) {
                        // Mark authenticated as soon as the session is confirmed valid, so UI
                        // relying on isAuthenticated doesn't wait on the slower user/guilds calls.
                        this.token = 'cookie-session';
                        // Lu par main.ts : évite de revérifier la session avant de charger.
                        localStorage.setItem('kotbo_signed_in', '1');
                    }
                    await Promise.all([this.fetchUser(), this.fetchGuilds()]);
                } else {
                    this.clearLocalSession();
                }
            } catch {
                this.clearLocalSession();
            } finally {
                this.initialized = true;
                this.loading = false;
            }
        })();

        return this.initialization;
    }

    // Kept for removal of legacy callback fragments. New authentication is
    // established exclusively by the HttpOnly session cookie.
    setToken(_token: string | null) {
        localStorage.removeItem('kotbo_token');
    }

    private clearLocalSession() {
        this.sessionEpoch += 1;
        localStorage.removeItem('kotbo_signed_in');
        this.token = null;
        this.user = null;
        this.member = null;
        this.guilds = [];
        this.clearGuildSelection();
        // Meme raisonnement que pour la guilde selectionnee : favoris et pages
        // recentes decrivent la navigation d'un compte, pas celle du navigateur.
        clearNavigationStorage();
    }

    /**
     * La guilde selectionnee est persistee, mais elle n'appartient qu'a la
     * session qui l'a choisie. Sans cette purge, l'identifiant survivait a une
     * deconnexion : le compte suivant sur le meme navigateur repartait sur le
     * serveur du precedent, et `getGuildId` le reemettait tel quel tant que la
     * liste des guildes n'etait pas encore chargee.
     */
    private clearGuildSelection() {
        this.selectedGuildId = null;
        localStorage.removeItem('kotbo_guild_id');
    }

    /**
     * Un refus du serveur invalide la session ; une panne reseau, non - une
     * coupure passagere ne doit pas deconnecter quelqu'un dont le cookie est
     * parfaitement valide. D'ou les deux traitements distincts.
     */
    async fetchUser() {
        const epoch = this.sessionEpoch;
        try {
            const res = await fetch(`${API_BASE_URL}/api/user/me`, {
                credentials: 'include',
                headers: { Accept: 'application/json' },
            });
            if (res.ok) {
                const user = await res.json();
                if (this.sessionEpoch !== epoch) return;
                this.user = user;
            } else {
                this.clearLocalSession();
            }
        } catch (err) {
            console.error('Fetch user error:', err);
        }
    }

    async fetchGuilds() {
        const epoch = this.sessionEpoch;
        try {
            const res = await fetch(`${API_BASE_URL}/api/user/guilds`, {
                credentials: 'include',
                headers: { Accept: 'application/json' },
            });
            if (res.ok) {
                const data = await res.json();
                // `fetchUser` tourne en parallele et a pu invalider la session
                // entre-temps : sans ce garde on ressuscitait la liste des
                // serveurs, et `setGuild` reecrivait `kotbo_guild_id` juste
                // apres la purge qui venait de l'effacer.
                if (this.sessionEpoch !== epoch) return;
                this.guilds = Array.isArray(data?.guilds)
                    ? (data.guilds as SessionGuild[]).filter((guild) => guild.botPresent)
                    : [];
                const pendingGuildId =
                    typeof sessionStorage !== 'undefined'
                        ? sessionStorage.getItem('kotbo_pending_guild_id')
                        : null;
                if (pendingGuildId && this.guilds.some((guild) => guild.id === pendingGuildId)) {
                    sessionStorage.removeItem('kotbo_pending_guild_id');
                    this.pendingGuildRetries = 0;
                    if (this.selectedGuildId !== pendingGuildId) {
                        this.setGuild(pendingGuildId);
                    }
                } else if (pendingGuildId && this.pendingGuildRetries < 5) {
                    this.pendingGuildRetries += 1;
                    this.selectedGuildId = pendingGuildId;
                    setTimeout(() => void this.fetchGuilds(), 1200);
                } else {
                    if (pendingGuildId && typeof sessionStorage !== 'undefined') {
                        sessionStorage.removeItem('kotbo_pending_guild_id');
                    }
                    if (this.guilds.length === 0) {
                        this.clearGuildSelection();
                    } else {
                        const wanted = this.selectedGuildId ?? localStorage.getItem('kotbo_guild_id');
                        const next = this.guilds.find((guild) => guild.id === wanted) ?? this.guilds[0];
                        if (next.id !== this.selectedGuildId) this.setGuild(next.id);
                    }
                }
            }
        } catch (err) {
            console.error('Fetch guilds error:', err);
        }
    }

    /** Serveur staff quitté le temps d'une page Équipe, qui vit sur le principal. */
    teamReturnGuildId = $state(sessionStorage.getItem('kotbo_team_return') || null);

    /** Bascule vers le principal sur une page Équipe, retour au serveur staff en la quittant. */
    syncTeamGuild(onTeamPage: boolean) {
        const current = this.currentGuild;
        if (onTeamPage) {
            // Pages Équipe séparées : on reste sur le serveur staff.
            const main = current?.isStaffServer && !current.separateStaffPages ? current.pairedGuildId : null;
            if (!main || !this.guilds.some((guild) => guild.id === main)) return;
            const staffGuildId = current!.id;
            this.setGuild(main);
            this.teamReturnGuildId = staffGuildId;
            sessionStorage.setItem('kotbo_team_return', staffGuildId);
        } else if (this.teamReturnGuildId && this.initialized) {
            this.setGuild(this.teamReturnGuildId);
        }
    }

    setGuild(guildId: string) {
        // Un choix de serveur, quel qu'il soit, met fin à l'emprunt.
        this.teamReturnGuildId = null;
        sessionStorage.removeItem('kotbo_team_return');
        this.selectedGuildId = guildId;
        localStorage.setItem('kotbo_guild_id', guildId);

        if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event('kotbo-dashboard-refresh-request'));
        }
    }

    async logout() {
        try {
            await fetch(`${API_BASE_URL}/api/auth/logout`, {
                method: 'POST',
                credentials: 'include',
                headers: { Accept: 'application/json' },
            });
        } finally {
            this.clearLocalSession();
            router.goto('/login');
        }
    }

    get isAuthenticated() {
        return !!this.token;
    }

    get currentGuild() {
        return this.guilds.find((guild) => guild.id === this.selectedGuildId) ?? null;
    }

    /**
     * Une guilde qu'on n'arrive pas a resoudre ne vaut pas autorisation.
     * `find` rend `undefined` aussi bien pour un serveur interdit que pour un
     * compte sans aucun serveur, et comparer ce `undefined` a `'none'` faisait
     * repondre "autorise" a qui n'avait acces a rien.
     *
     * Tant que la session n'est pas chargee la reponse reste permissive :
     * refuser pendant l'amorcage viderait la navigation a chaque
     * rafraichissement, avant meme que la liste des serveurs soit connue.
     */
    get hasGuildAccess() {
        if (!this.initialized) return true;
        // La route ne rend que des serveurs ouvrables : `accessLevel` y vaut
        // toujours 'moderator' ou 'admin'. Le test sur 'none' qui se trouvait
        // ici ne pouvait donc jamais echouer, et laissait croire a un filtrage
        // qui n'avait pas lieu.
        return !!this.currentGuild;
    }

    get isAdmin() {
        return this.currentGuild?.accessLevel === 'admin';
    }

    get isBotAdmin() {
        return !!this.user?.isBotAdmin;
    }
}

export const authStore = new AuthStore();
