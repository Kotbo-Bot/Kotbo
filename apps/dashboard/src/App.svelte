<script lang="ts">
  import { onMount, untrack, type Snippet, type SvelteComponent } from "svelte";
  import WrappedPortal from "./lib/components/wrapped/WrappedPortal.svelte";
  import { Route as RouteLegacy, router, type meta } from "tinro";
  // tinro ne déclare pas `Route` comme composant Svelte : on lui donne ses props et son slot.
  const Route = RouteLegacy as unknown as typeof SvelteComponent<
    { path?: string; fallback?: boolean; redirect?: string; firstmatch?: boolean; breadcrumb?: string; children?: Snippet },
    Record<string, never>,
    { default: { meta: ReturnType<typeof meta> } }
  >;
  import MainLayout from "./lib/components/MainLayout.svelte";
  import AdminShellHost from "./lib/components/admin/AdminShellHost.svelte";
  import { authStore } from "./lib/stores/auth.svelte";
  import { rememberLoginReturn } from "./lib/loginReturn";
  import { dashboardStore } from "./lib/stores/dashboard.svelte";
  import { brandingStore } from "./lib/stores/branding.svelte";
  import { userPrefs } from "./lib/stores/userPreferences.svelte";
  import { toast } from "./lib/stores/toast.svelte";
  import { feedbackModal } from "./lib/stores/feedbackModal.svelte";
  import { inviteDetailsModal } from "./lib/stores/inviteDetailsModal.svelte";
  import { channelDetailsModal } from "./lib/stores/channelDetailsModal.svelte";
  import { roleCardModal } from "./lib/stores/roleCardModal.svelte";
  import { serverDetailsModal } from "./lib/stores/serverDetailsModal.svelte";
  import { memberCaseModal } from "./lib/stores/memberCaseModal.svelte";
  import { staff } from "./lib/components/staff/staffStore.svelte";
  import ToastContainer from "./lib/components/ToastContainer.svelte";
  import BackendDownBanner from "./lib/components/BackendDownBanner.svelte";
  import InstanceBlockedBanner from "./lib/components/InstanceBlockedBanner.svelte";
  import GlobalConfirmDialog from "./lib/components/GlobalConfirmDialog.svelte";
  import GlobalNoticeModal from "./lib/components/GlobalNoticeModal.svelte";
  import CommandPalette from "./lib/components/CommandPalette.svelte";
  import NotFound from "./pages/NotFound.svelte";
  import GlobalErrorOverlay from "./lib/components/GlobalErrorOverlay.svelte";
  import LazyRoute from "./lib/components/LazyRoute.svelte";
  import LegacySiteGate from "./lib/components/site/LegacySiteGate.svelte";
  import ModuleDisabledNotice from "./lib/components/ModuleDisabledNotice.svelte";
  import NoAccessNotice from "./lib/components/NoAccessNotice.svelte";
  import { navigationStore } from "./lib/stores/navigation.svelte";
  import { getModuleForPath } from "@kotbo/contracts";
  import {
    SECURITY_LEGACY_REDIRECTS,
    resolvePageFeatureKey,
    resolveSecurityRedirect,
    staffItems,
  } from "./lib/config/pages";
  import { m, getLocale } from "./lib/i18n";
  import { handleSubmitShortcut } from "./lib/submitShortcut";
  import { unsavedChanges } from "./lib/stores/unsavedChanges.svelte";
  import { isDashboardApiError, isExpectedRefusal } from "./lib/api";
  import { startTelemetry, trackRoute } from "./lib/telemetry/telemetry";
  import { resolveDashboardTelemetryPage } from "./lib/telemetry/registry";
  import { themeStore } from "./lib/stores/theme.svelte";
  import SeasonalSkin from "./lib/components/SeasonalSkin.svelte";

  const LEGACY_SECURITY_PATHS = Object.keys(SECURITY_LEGACY_REDIRECTS);

  let globalError = $state<{ message: string; stack?: string } | null>(null);
  let showKeyboardShortcuts = $state(false);

  import { wizard } from "./lib/stores/onboardingWizard.svelte";

  $effect(() => {
    if (authStore.selectedGuildId && authStore.isAuthenticated) {
      userPrefs.syncFromDatabase();
    }
  });

  $effect(() => {
    if (authStore.selectedGuildId) {
      wizard.initialize(authStore.selectedGuildId);
    }
  });

  $effect(() => {
    if (!authStore.initialized) return;
    const path = $router.path;
    const onTeamPage = staffItems.some(({ href }) => {
      const root = `/${href.split("/")[1]}`;
      // Les tickets restent ceux du serveur affiché : chaque serveur a les siens.
      return root !== "/tickets" && (path === root || path.startsWith(`${root}/`));
    });
    untrack(() => authStore.syncTeamGuild(onTeamPage));
  });

  // Télémétrie produit : pages, onglets et modules consultés, temps passé
  // (voir lib/telemetry). Relancé à chaque route et à chaque changement de
  // serveur ; `startTelemetry` ne démarre qu'une fois.
  $effect(() => {
    if (!authStore.initialized || !authStore.isAuthenticated) return;
    void authStore.selectedGuildId;
    const path = $router.path;
    untrack(() => {
      startTelemetry({ theme: themeStore.mode, locale: getLocale() });
      trackRoute(resolveDashboardTelemetryPage(path));
    });
  });

  // Seules les pages du chemin critique restent en import statique : elles font
  // partie du premier rendu (ecran de connexion, accueil, 404). Toutes les
  // autres passent par <LazyRoute> et sont chargees a la demande - voir
  // src/lib/lazyRoutes.ts.
  import Login from "./pages/Login.svelte";
  // Le parcours de configuration est le premier - et longtemps le seul - ecran
  // d'un serveur qui vient d'installer le bot : le charger a la demande
  // afficherait un vide la ou il faut precisement rassurer.
  import Onboarding from "./pages/Onboarding.svelte";

  const isPublicPage = $derived(
    /^\/\d{17,19}\/news\/?$/.test($router.path) ||
      /^\/\d{17,19}\/leveling\/classement(\/\d{17,20})?\/?$/.test($router.path) ||
      /^\/\d{17,19}\/prestige\/classement\/?$/.test($router.path) ||
      /^\/\d{17,19}\/leveling\/clan\/?$/.test($router.path) ||
      /^\/\d{17,19}\/clan\/?$/.test($router.path) ||
      /^\/\d{17,19}\/rpg\/?$/.test($router.path) ||
      /^\/\d{17,19}\/clan-rpg\/?$/.test($router.path) ||
      /^\/\d{17,19}\/giveaways(\/[A-Za-z0-9_-]+)?\/?$/.test($router.path) ||
      /^\/\d{17,19}\/lotteries(\/[A-Za-z0-9_-]+)?\/?$/.test($router.path) ||
      /^\/\d{17,19}\/tournaments\/[A-Za-z0-9_-]+\/?$/.test($router.path) ||
      /^\/\d{17,19}\/brackets\/[A-Za-z0-9_-]+\/?$/.test($router.path) ||
      /^\/\d{17,19}\/quiz\/[A-Za-z0-9_-]+(\/presentation)?\/?$/.test($router.path) ||
      // Un membre sans role de staff n'a pas de tableau de bord autour du
      // profil : il le voit comme un visiteur, depuis « Mon espace ».
      ($router.path.startsWith("/profile/") &&
        (!authStore.isAuthenticated || (authStore.initialized && !authStore.hasGuildAccess))) ||
      $router.path.startsWith("/transcripts/") ||
      $router.path.startsWith("/t/") ||
      $router.path.startsWith("/sanction-evidence/") ||
      $router.path.startsWith("/form/") ||
      $router.path.startsWith("/appeal/") ||
      // Formulaire de support et boutique : ouverts sans compte Discord.
      $router.path.startsWith("/support/") ||
      $router.path.startsWith("/boutique/") ||
      $router.path.startsWith("/verify/") ||
      // Wrapped partagé : lien public d'un membre, ou version publique d'un serveur.
      $router.path.startsWith("/w/"),
  );

  // `/profile/<id>` cible un autre membre, `/profile/<onglet>` mon propre profil :
  // seul un snowflake Discord est traite comme un identifiant.
  function profileUserIdFromPath(path: string): string | undefined {
    const segment = path.replace(/^\/profile\/?/, "").split("/")[0];
    return segment && /^\d{17,19}$/.test(segment) ? segment : undefined;
  }

  const featureAccess = $derived(dashboardStore.state.featureAccess || {});
  const fallbackCanView = $derived(authStore.hasGuildAccess);
  const noGuildAccess = $derived(
    authStore.initialized && !authStore.hasGuildAccess,
  );
  /** Pages qui ne parlent d'aucun serveur en particulier, donc sans garde de guilde. */
  const isGuildAgnosticPage = $derived($router.path === "/servers");

  /**
   * « Mon espace » : fiche et carte de rang, sans barre laterale. C'est aussi
   * tout ce qu'il y a a montrer a un compte staff nulle part - l'ecran « acces
   * refuse » entoure d'une navigation vide ne lui offrait rien a faire.
   */
  const isMemberSpace = $derived($router.path === "/me" || noGuildAccess);

  /**
   * Ce serveur n'a pas de tableau de bord : il a un parcours de configuration.
   *
   * Sans lui, la personne qui ouvre le dashboard pour la premiere fois
   * recevrait la coquille complete, barre laterale et en-tete compris, autour de cinquante
   * pages verrouillees : exactement l'ecran que le parcours doit epargner.
   *
   * C'est le bot qui tranche (`onboardingRequired`), et lui seul : le parcours
   * est-il alle a son terme sur ce serveur ? Rien d'autre n'entre dans la
   * reponse - ni l'offre, ni ce que garde ce navigateur, ni le fait d'etre
   * administrateur du bot. Un drapeau de navigateur vivait ici
   * (`wizard.isDone('checkout')`) : il faisait dependre d'un `localStorage` une
   * decision qui appartient au serveur - efface, le parcours recommencait ;
   * ecrit a la main, il le faisait disparaitre.
   *
   * `=== true` et non une valeur molle : tant que l'etat n'est pas charge le
   * champ est absent, et prendre l'absence pour un oui ferait clignoter le
   * parcours devant un abonne a chaque ouverture.
   */
  const inWizard = $derived(dashboardStore.state.onboardingRequired === true);

  // Une page dont la clef est refusee ne doit pas se rendre en attendant que la
  // redirection s'applique - et quand il n'existe aucune page ouverte vers ou
  // rediriger, c'est cet ecran qui reste affiche.
  const routeFeatureDenied = $derived.by(() => {
    if (!authStore.initialized || isPublicPage) return false;
    const featureKey = resolveRouteFeatureKey($router.path);
    return !!featureKey && !canViewFeature(featureKey);
  });

  function canViewFeature(featureKey: string) {
    // Meme ordre que navigationStore.canViewFeature : l'acces a la guilde
    // prime sur `featureAccess`, qui decrit la derniere guilde chargee.
    if (!fallbackCanView) return false;
    if (!featureKey) return true;
    const feature = (featureAccess as typeof dashboardStore.state.featureAccess)?.[featureKey];
    if (feature?.canView !== undefined) return feature.canView;
    return true;
  }

  /**
   * La barre laterale tranche en premier : elle porte deja la clef de chaque
   * page, et la table ci-dessous ne couvrait qu'une partie des routes. Ce qui
   * suit ne sert plus qu'aux chemins qu'elle ne liste pas - profil, widget,
   * pages d'administration, redirections.
   */
  function resolveRouteFeatureKey(path: string): string | null {
    const fromSidebar = resolvePageFeatureKey(path);
    if (fromSidebar) return fromSidebar;
    // Le profil n'est pas une section : le rattacher a « Vue d'ensemble »
    // privait de son propre profil tout role a qui le Centre de gestion fermait
    // l'accueil. Ce qu'il montre est filtre bloc par bloc par l'API.
    if (path === "/") return "dashboard";
    if (path.startsWith("/analytics")) return "analytics";
    if (path.startsWith("/events")) return "events";
    if (path.startsWith("/members") || path.startsWith("/invitations"))
      return "members";
    // Les niveaux de protection sont des prereglages AutoMod, meme s'ils
    // deplacent aussi les seuils anti-raid : c'est le droit AutoMod qui ouvre
    // la page, comme sur Securite > Filtres.
    if (path.startsWith("/security/quick-setup")) return "automod";
    if (path.startsWith("/security/sanctions")) return "sanctions";
    if (path.startsWith("/security/filters")) return "automod";
    if (path.startsWith("/security/aegis")) return "automod";
    if (path.startsWith("/security/accounts")) return "double_accounts";
    if (path.startsWith("/security")) return "raid_protection";
    if (path.startsWith("/channels-management")) return "auto_thread";
    if (path.startsWith("/logs")) return "logs";
    if (path.startsWith("/activity")) return "activity";
    if (path.startsWith("/recruitment")) return "recruitment";
    if (path.startsWith("/tickets")) return "tickets";
    if (path.startsWith("/tutoring")) return "tutoring";
    if (path.startsWith("/doing-lists")) return "doing_lists";
    if (path.startsWith("/meetings")) return "meetings";
    if (path.startsWith("/absences")) return "absences";
    if (path.startsWith("/planning") || path.startsWith("/posters")) return "absences";
    if (path.startsWith("/leveling")) return "leveling";
    if (path.startsWith("/economy") || path.startsWith("/rpg")) return "economy";
    if (path.startsWith("/giveaways")) return "giveaways";
    if (path.startsWith("/welcome") || path.startsWith("/announcement")) return "welcome_goodbye";
    if (path.startsWith("/reaction-roles")) return "reaction_roles";
    if (path.startsWith("/triggers") || path.startsWith("/workflows")) return "workflows";
    if (path.startsWith("/daily-questions")) return "events";
    if (path.startsWith("/suggestions")) return "suggestions";
    if (path.startsWith("/starboard")) return "starboard";
    if (path.startsWith("/embed-builder") || path.startsWith("/banners")) return "embed_builder";
    if (path.startsWith("/staff-management")) {
      const segment = path.split('/')[2] || '';
      if (segment === "roles") return "staff_roles";
      if (segment === "polls") return "polls";
      if (segment === "warnings") return "discipline";
      if (segment === "leadership") return "staff_directory";
      return "staff_directory";
    }
    if (path.startsWith("/evaluations")) return "evaluations";
    if (path.startsWith("/management")) return "centralized_config";
    if (path.startsWith("/modules")) return "modules";
    if (path.startsWith("/server-template")) return "settings";
    if (path.startsWith("/setup")) return "settings";
    if (path.startsWith("/command-access")) return "commands";
    if (path.startsWith("/regulation")) return "regulation";
    if (path.startsWith("/news")) return "news";
    if (path.startsWith("/site")) return "site";
    if (path.startsWith("/social-networks")) return "social_networks";
    if (path.startsWith("/backups")) return "settings";
    if (path.startsWith("/schedules")) return "settings";
    if (path.startsWith("/public-pages")) return "settings";
    if (path.startsWith("/mcp-settings")) return "settings";
    if (path.startsWith("/ai-features")) return "settings";
    if (path.startsWith("/webhooks")) return "settings";
    if (path.startsWith("/network")) return "settings";
    if (path.startsWith("/fun")) return "fun";
    if (path.startsWith("/confessions")) return "confessions";
    if (path.startsWith("/channel-health")) return "channel_health";
    if (path.startsWith("/channel-links")) return "channel_links";
    if (path.startsWith("/staff-server")) return "staff_server";
    if (path.startsWith("/widget")) return "dashboard";
    if (path.startsWith("/admin")) return "centralized_config";
    return null;
  }

  function navigate(node: HTMLElement, path: string) {
    router.goto(path);
  }

  /** Redirection d'une ancienne adresse : remplace l'entrée d'historique, « Précédent » n'y revient pas. */
  function redirectTo(node: HTMLElement, path: string) {
    router.goto(path, true);
  }

  /**
   * Une guilde qu'on n'arrive pas a resoudre ne vaut pas autorisation. Le repli
   * sur "admin" ouvrait les routes de configuration des que le serveur
   * selectionne n'etait pas dans la liste - liste pas encore lue, serveur
   * devenu inaccessible - et le test `!== "moderator"` laissait aussi passer
   * tout niveau inconnu. La liste ne porte que "admin" et "moderator", donc la
   * question posee ici est exactement celle de `authStore.isAdmin`.
   *
   * Tant que la session n'est pas chargee la reponse reste permissive, comme
   * `authStore.hasGuildAccess` : refuser pendant l'amorcage retirerait ces
   * routes de la table, et un rafraichissement sur une page de configuration
   * tomberait sur l'ecran 404 avant meme que la liste des serveurs soit connue.
   */
  /**
   * Deuxieme source, et non un assouplissement : `canManageSettings` n'est vrai
   * que pour le niveau `admin` - un moderateur le recoit a false, l'API refuse
   * de toute facon toute ecriture sans lui.
   *
   * Les deux sources ne se valent pas. `authStore.isAdmin` vient de la liste
   * des serveurs, ou le niveau est deduit des permissions rendues par OAuth :
   * elles datent de la connexion, et valent zero quand l'appel a Discord ne
   * ramene rien pour ce serveur. L'etat de guilde, lui, est calcule en allant
   * chercher le membre sur le serveur et en lisant ses permissions reelles.
   * Un administrateur dont la session porte des permissions perimees se voyait
   * donc refuser des pages que le serveur, lui, lui accordait.
   */
  const canManageSettings = $derived(
    !authStore.initialized
      || authStore.isAdmin
      || !!dashboardStore.state.access?.canManageSettings,
  );

  /**
   * Chemins que la table de routes ne monte que pour un administrateur.
   *
   * Sans cette liste, y arriver sans le droit tombait sur le 404 : l'ecran
   * disait que la page n'existe pas pendant que le fil d'Ariane affichait son
   * nom, et rien n'indiquait qu'il ne manquait qu'un role. La liste doit suivre
   * le bloc de la table de routes garde par `canManageSettings`.
   */
  const ADMIN_ROUTES = [
    "/management", "/modules", "/server-template", "/setup",
    "/migration", "/campaigns", "/module-settings", "/alerts",
    "/command-access", "/backups", "/schedules", "/public-pages", "/mcp-settings", "/ai-features", "/webhooks", "/network",
    "/custom-bot", "/automations", "/staff-management", "/channels-management",
  ];

  const routeNeedsAdmin = $derived.by(() => {
    if (canManageSettings || isPublicPage) return false;
    const path = $router.path;
    return ADMIN_ROUTES.some((route) => path === route || path.startsWith(`${route}/`));
  });

  /**
   * Module éteint auquel appartient la route courante, s'il y en a un.
   *
   * Masquer l'entrée de la barre latérale ne suffit pas : l'URL reste tapable,
   * un favori ou un lien la ramène, et la page montée derrière ne saurait
   * qu'échouer sur un 403. On la remplace par un écran qui explique et propose
   * de rallumer le module.
   */
  const disabledModuleForRoute = $derived.by(() => {
    const states = dashboardStore.state.moduleStates as
      | Record<string, boolean>
      | undefined;
    if (!states) return null;
    const moduleKey = getModuleForPath($router.path);
    if (!moduleKey) return null;
    return states[moduleKey] === false ? moduleKey : null;
  });

  onMount(() => {
    brandingStore.load();

    // Remove credentials left by the retired fragment-based OAuth flow.
    const urlParams = new URLSearchParams(window.location.search);
    let token = urlParams.get("token");

    if (!token && window.location.hash) {
      const hashParams = new URLSearchParams(window.location.hash.substring(1));
      token = hashParams.get("token");
    }

    if (token) {
      authStore.setToken(token);
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    void authStore.initialize().then(() => {
      if (!authStore.isAuthenticated && $router.path !== "/login" && !isPublicPage) {
        // L'adresse demandee est retenue avant d'etre remplacee : sans cela,
        // quelqu'un qui clique « Ajouter le bot » et doit se connecter est
        // depose ensuite sur le tableau de bord d'un serveur quelconque, et la
        // raison de son clic est perdue en chemin.
        rememberLoginReturn($router.url);
        router.goto("/login");
      } else if (authStore.isAuthenticated && ($router.path === "/login" || $router.path === "/demo" || $router.path === "/demo/")) {
        router.goto("/");
      }
    });

    const timer = setTimeout(() => {
      sessionStorage.removeItem("error_refreshed");
    }, 5000);

    // Keyboard shortcuts
    let gKeyPressed = false;
    let gKeyTimeout: number | null = null;

    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      const isEditing = activeEl && (
        activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'TEXTAREA' ||
        activeEl.tagName === 'SELECT' ||
        activeEl.getAttribute('contenteditable') === 'true'
      );

      if (isEditing) return;

      // Check for Ctrl/Cmd + Shift + key combinations
      if ((e.ctrlKey || e.metaKey) && e.shiftKey) {
        switch (e.key.toLowerCase()) {
          case 'd':
            e.preventDefault();
            router.goto("/");
            break;
          case 'm':
            e.preventDefault();
            router.goto("/members");
            break;
          case 'c':
            e.preventDefault();
            router.goto("/management");
            break;
          case 'l':
            e.preventDefault();
            router.goto("/activity");
            break;
          case 'n':
            e.preventDefault();
            showKeyboardShortcuts = true;
            break;
        }
        return;
      }

      if (!userPrefs.prefs.singleKeyShortcuts) return;

      // Handle G then key sequences
      if (e.key.toLowerCase() === 'g' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
        gKeyPressed = true;
        if (gKeyTimeout) clearTimeout(gKeyTimeout);
        gKeyTimeout = window.setTimeout(() => {
          gKeyPressed = false;
        }, 1000);
        return;
      }

      if (gKeyPressed) {
        switch (e.key.toLowerCase()) {
          case 'd':
            e.preventDefault();
            router.goto("/");
            gKeyPressed = false;
            if (gKeyTimeout) clearTimeout(gKeyTimeout);
            break;
          case 'm':
            e.preventDefault();
            router.goto("/members");
            gKeyPressed = false;
            if (gKeyTimeout) clearTimeout(gKeyTimeout);
            break;
          case 'c':
            e.preventDefault();
            router.goto("/management");
            gKeyPressed = false;
            if (gKeyTimeout) clearTimeout(gKeyTimeout);
            break;
          case 'l':
            e.preventDefault();
            router.goto("/activity");
            gKeyPressed = false;
            if (gKeyTimeout) clearTimeout(gKeyTimeout);
            break;
        }
      }
    };

    // Fonction nommee : `removeEventListener` compare les references, donc une
    // fonction anonyme recreee au nettoyage ne retire jamais le listener.
    const handleOpenKeyboardShortcuts = () => {
      showKeyboardShortcuts = true;
    };

    window.addEventListener("keydown", handleKeyDown);
    const submitShortcut = (e: KeyboardEvent) => handleSubmitShortcut(e, unsavedChanges);
    window.addEventListener("keydown", submitShortcut);
    window.addEventListener(
      "open-keyboard-shortcuts",
      handleOpenKeyboardShortcuts,
    );

    // Global error handling - ignores network/abort errors from WS reconnections
    // and Vite dev-server internal errors to avoid infinite feedback loops
    const IGNORED_MESSAGES = [
      "Failed to fetch",
      "NetworkError",
      "Load failed",
      "AbortError",
      "The operation was aborted",
      // Vite dev-server WS errors (would cause infinite loop if logged via console)
      "send was called before connect",
      "WebSocket is closed",
    ];

    // Re-entrancy guard: prevents the handler from triggering itself
    let isHandlingRejection = false;

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      if (isHandlingRejection) {
        event.preventDefault();
        return;
      }

      const reason = event.reason;
      const message: string = reason?.message || String(reason) || "";

      // Un appel au backend qui echoue n'est pas un plantage de l'application :
      // le socle HTTP a deja classe la panne, journalise et prevenu Sentry, et
      // l'ecran reste utilisable. Le filet se contente donc d'annoncer l'echec
      // a l'utilisateur, sans l'overlay plein ecran qui masquait la page pour
      // une simple lecture ratee.
      if (isDashboardApiError(reason)) {
        event.preventDefault();
        if (!isExpectedRefusal(reason)) {
          queueMicrotask(() => toast.error(reason.userMessage));
        }
        return;
      }

      // Silently ignore network errors (e.g. from WS reconnect / API temporarily down)
      if (IGNORED_MESSAGES.some((ignored) => message.includes(ignored))) {
        event.preventDefault(); // Suppress browser console error too
        return;
      }

      isHandlingRejection = true;
      try {
        // Use queueMicrotask to avoid calling toast synchronously during Vite init
        queueMicrotask(() => {
          if (!globalError) {
            globalError = {
              message:
                message ||
                m.d3_err_unexpected_promise(),
              stack: reason?.stack || undefined,
            };
          }
          toast.error(message || m.d3_err_unexpected());
          isHandlingRejection = false;
        });
      } catch {
        isHandlingRejection = false;
      }
    };

    const handleError = (event: ErrorEvent) => {
      // Only show toast for non-script-load errors
      if (
        event.message &&
        !IGNORED_MESSAGES.some((m) => event.message.includes(m))
      ) {
        if (!globalError) {
          globalError = {
            message: event.message || m.d3_err_generic(),
            stack: event.error?.stack || undefined,
          };
        }
        toast.error(event.message || m.d3_err_generic());
      }
    };

    window.addEventListener("error", handleError);
    window.addEventListener("unhandledrejection", handleUnhandledRejection);

    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keydown", submitShortcut);
      window.removeEventListener(
        "open-keyboard-shortcuts",
        handleOpenKeyboardShortcuts,
      );
      window.removeEventListener("error", handleError);
      window.removeEventListener(
        "unhandledrejection",
        handleUnhandledRejection,
      );
    };
  });

  $effect(() => {
    if (!authStore.initialized) return;
    if (
      !authStore.isAuthenticated &&
      $router.path !== "/login" &&
      !isPublicPage
    ) {
      rememberLoginReturn($router.url);
      router.goto("/login");
      return;
    }

    if (authStore.isAuthenticated && !isPublicPage) {
      // Aucun serveur accessible : il n'y a nulle part ou rediriger, c'est
      // NoAccessNotice qui prend la main.
      if (noGuildAccess) return;

      const featureKey = resolveRouteFeatureKey($router.path);
      if (featureKey && !canViewFeature(featureKey)) {
        // `/` porte la clef `dashboard` : y renvoyer quelqu'un a qui cette
        // clef est refusee ne faisait rien du tout, et l'accueil se rendait
        // malgre le refus. On vise donc la premiere page reellement ouverte.
        // Sans aucune page du serveur ouverte, on reste sur place et l'écran
        // « accès refusé » l'explique : partir sur les préférences ne disait rien.
        const target = canViewFeature("dashboard")
          ? "/"
          : navigationStore.allItems.find((item) => item.featureKey)?.href;
        if (target && $router.path !== target) {
          router.goto(target);
        }
      }
    }
  });

  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  /** Reflet des stickers holographiques du Wrapped, délégué ici pour couvrir toutes leurs surfaces. */
  function shineHolo(e: PointerEvent) {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('.holo-sticker') : null;
    if (!el || calm.matches) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--hx', ((e.clientX - r.left) / r.width).toFixed(3));
    el.style.setProperty('--hy', ((e.clientY - r.top) / r.height).toFixed(3));
  }
</script>

<svelte:window onpointermove={shineHolo} />
<WrappedPortal />

{#snippet handleLegacyRedirect(moduleId: string)}
  {@const mapping: Record<string, string> = {
    'regulation': '/regulation',
    'sanctions': '/security/sanctions',
    'logs': '/logs',
    'recruitment': '/recruitment',
    'tickets': '/tickets',
    'meetings': '/planning',
    'fun': '/fun',
  }}
  {@const target = mapping[moduleId] || "/modules"}
  <div use:navigate={target}></div>
{/snippet}

{#if globalError}
  <GlobalErrorOverlay
    errorMsg={globalError.message}
    errorStack={globalError.stack}
  />
{:else}
  <svelte:boundary>
    {#if isPublicPage}
      <!-- Anciennes pages publiques : renvoi vers le site du serveur s'il en a un. -->
      <LegacySiteGate path={$router.path}>
      <LazyRoute
        path="/:serverId/news"
        load={() => import("./pages/News.svelte")}
        props={(meta) => ({ serverId: meta.params.serverId })}
      />
      <LazyRoute
        path="/:serverId/leveling/classement"
        load={() => import("./pages/LevelingPublic.svelte")}
        props={(meta) => ({ serverId: meta.params.serverId })}
      />
      <LazyRoute
        path="/:serverId/leveling/classement/:userId"
        load={() => import("./pages/LevelingPublic.svelte")}
        props={(meta) => ({ serverId: meta.params.serverId, initialUserId: meta.params.userId })}
      />
      <LazyRoute
        path="/:serverId/prestige/classement"
        load={() => import("./pages/PrestigePublic.svelte")}
        props={(meta) => ({ serverId: meta.params.serverId })}
      />
      <LazyRoute
        path="/:serverId/leveling/clan"
        load={() => import("./pages/LevelingClanPublic.svelte")}
        props={(meta) => ({ serverId: meta.params.serverId })}
      />
      <LazyRoute
        path="/:serverId/clan"
        load={() => import("./pages/LevelingClanPublic.svelte")}
        props={(meta) => ({ serverId: meta.params.serverId })}
      />
      <LazyRoute
        path="/:serverId/rpg"
        load={() => import("./pages/RpgClanPublic.svelte")}
        props={(meta) => ({ serverId: meta.params.serverId })}
      />
      <LazyRoute
        path="/:serverId/clan-rpg"
        load={() => import("./pages/ClanBoardPublic.svelte")}
        props={(meta) => ({ serverId: meta.params.serverId })}
      />
      <LazyRoute
        path="/:serverId/giveaways"
        load={() => import("./pages/GiveawaysPublic.svelte")}
        props={(meta) => ({ serverId: meta.params.serverId })}
      />
      <LazyRoute
        path="/:serverId/giveaways/:giveawayId"
        load={() => import("./pages/GiveawaysPublic.svelte")}
        props={(meta) => ({ serverId: meta.params.serverId, giveawayId: meta.params.giveawayId })}
      />
      <LazyRoute
        path="/:serverId/lotteries"
        load={() => import("./pages/LotteriesPublic.svelte")}
        props={(meta) => ({ serverId: meta.params.serverId })}
      />
      <LazyRoute
        path="/:serverId/lotteries/:lotteryId"
        load={() => import("./pages/LotteriesPublic.svelte")}
        props={(meta) => ({ serverId: meta.params.serverId, lotteryId: meta.params.lotteryId })}
      />
      <LazyRoute
        path="/:serverId/tournaments/:eventId"
        load={() => import("./pages/TournamentPublic.svelte")}
        props={(meta) => ({ serverId: meta.params.serverId, eventId: meta.params.eventId })}
      />
      <!-- Module Tournois : /tournaments sert deja le tournoi d'un evenement. -->
      <LazyRoute
        path="/:serverId/brackets/:tournamentId"
        load={() => import("./pages/BracketPublic.svelte")}
        props={(meta) => ({ serverId: meta.params.serverId, tournamentId: meta.params.tournamentId })}
      />
      <LazyRoute
        path="/:serverId/quiz/:eventId/presentation"
        load={() => import("./pages/QuizPublic.svelte")}
        props={(meta) => ({ serverId: meta.params.serverId, eventId: meta.params.eventId, presentation: true })}
      />
      <LazyRoute
        path="/:serverId/quiz/:eventId"
        load={() => import("./pages/QuizPublic.svelte")}
        props={(meta) => ({ serverId: meta.params.serverId, eventId: meta.params.eventId })}
      />
      <LazyRoute
        path="/profile/:userId"
        load={() => import("./pages/PublicProfile.svelte")}
        props={(meta) => ({ userId: meta.params.userId })}
      />
      <LazyRoute
        path="/transcripts/:transcriptId"
        load={() => import("./pages/TranscriptDetail.svelte")}
        props={(meta) => ({ transcriptId: meta.params.transcriptId })}
      />
      <LazyRoute
        path="/t/:token"
        load={() => import("./pages/TranscriptPublic.svelte")}
        props={(meta) => ({ token: meta.params.token })}
      />
      <LazyRoute
        path="/sanction-evidence/:fileId"
        load={() => import("./pages/SanctionEvidenceFile.svelte")}
        props={(meta) => ({ fileId: meta.params.fileId })}
      />
      <LazyRoute
        path="/form/:formId"
        load={() => import("./pages/PublicForm.svelte")}
        props={(meta) => ({ formId: meta.params.formId })}
      />
      <LazyRoute
        path="/appeal/:guildId"
        load={() => import("./pages/PublicAppeal.svelte")}
        props={(meta) => ({ guildId: meta.params.guildId })}
      />
      <LazyRoute
        path="/support/track/:token"
        load={() => import("./pages/PublicTicketForm.svelte")}
      />
      <LazyRoute
        path="/support/:guildId"
        load={() => import("./pages/PublicTicketForm.svelte")}
      />
      <LazyRoute
        path="/boutique/:guildId"
        load={() => import("./pages/PublicShop.svelte")}
      />
      <LazyRoute
        path="/w/s/:guildId"
        load={() => import("./pages/WrappedPublic.svelte")}
        props={(meta) => ({ mode: "server", id: meta.params.guildId })}
      />
      <LazyRoute
        path="/w/:token"
        load={() => import("./pages/WrappedPublic.svelte")}
        props={(meta) => ({ mode: "share", id: meta.params.token })}
      />
      <LazyRoute
        path="/verify/:guildId/:token"
        load={() => import("./pages/Verify.svelte")}
        props={(meta) => ({ guildId: meta.params.guildId, token: meta.params.token })}
      />

      <!-- Fallback pages publiques -->
      <Route fallback>
        <main><NotFound /></main>
      </Route>
      </LegacySiteGate>
    {:else}
      <Route path="/login">
        <Login />
      </Route>

      {#if authStore.isAuthenticated}
        {#if isGuildAgnosticPage}
          <!-- « Mes serveurs » ne depend d'aucun serveur : c'est meme la page
               qu'il faut atteindre quand on n'en a aucun d'equipe, pour y
               inviter le bot. La garde de guilde la laisserait inaccessible.
               Elle passe donc avant la garde d'activation : sans cela, le
               visiteur dont le dernier serveur consulte n'est pas active se
               voit reclamer un code d'activation alors qu'il venait
               precisement equiper un *autre* serveur.

               Et elle se rend sans MainLayout : barre laterale et en-tete ne
               parlent que du serveur selectionne, or il n'y en a aucun ici.
               Les afficher vides - navigation morte, fil d'Ariane sans
               destination, selecteur de serveur qui ne selectionne rien -
               donne une page a moitie cassee pour ce qui est, le plus souvent,
               le tout premier ecran de quelqu'un qui decouvre Kotbo. -->
          <LazyRoute
            path="/servers"
            load={() => import("./pages/Servers.svelte")}
          />
        {:else if $router.path === "/wrapped"}
          <!-- Le Wrapped a sa propre page, sans coquille : un membre sans accès au tableau de bord y a droit. -->
          <LazyRoute
            path="/wrapped"
            load={() => import("./pages/Wrapped.svelte")}
          />
        {:else if isMemberSpace}
          <!-- Avant le parcours et l'activation : ils concernent le serveur
               selectionne, pas la fiche de la personne. -->
          {#if $router.path.startsWith("/site/edit/")}
            <!-- Rédacteur du wiki ou du blog sans accès au dashboard. -->
            <main>
              <LazyRoute
                path="/site/edit/:pageId"
                load={() => import("./pages/SitePageEditor.svelte")}
                props={(meta) => ({ pageId: meta.params.pageId })}
              />
            </main>
          {:else}
            <LazyRoute
              path="/*"
              load={() => import("./pages/MemberSpace.svelte")}
            />
          {/if}
        {:else if inWizard}
          <!-- Tant que le serveur n'a rien pris, il n'y a pas de tableau de
               bord a atteindre : toutes les adresses menent au parcours de
               configuration. Pas de barre laterale, pas d'en-tete, aucune page
               du dashboard - il n'y a rien a piloter tant que rien n'est
               monte. Ce qu'on ouvre en payant, c'est le pilotage. -->
          <Route path="/*">
            <Onboarding />
          </Route>
        {:else if noGuildAccess || routeFeatureDenied || routeNeedsAdmin}
          <MainLayout>
            <NoAccessNotice reason={noGuildAccess ? "guild" : "feature"} />
          </MainLayout>
        {:else if disabledModuleForRoute}
          <MainLayout>
            <ModuleDisabledNotice moduleKey={disabledModuleForRoute} />
          </MainLayout>
        {:else if $router.path === "/admin" || $router.path.startsWith("/admin/")}
          {#if authStore.isBotAdmin}
            <!-- Coquille admin persistante : la barre laterale, le bandeau d'en-tete
                 et la sonde de sante restent montes pendant toute la navigation. -->
            <AdminShellHost>
            <LazyRoute
              path="/admin"
              load={() => import("./pages/admin/Overview.svelte")}
            />
            <LazyRoute
              path="/admin/servers"
              load={() => import("./pages/admin/Servers.svelte")}
            />
            <LazyRoute
              path="/admin/servers/:guildId"
              load={() => import("./pages/admin/ServerSheet.svelte")}
              props={(meta) => ({ guildId: meta.params.guildId })}
            />
            <LazyRoute
              path="/admin/activity"
              load={() => import("./pages/admin/Activity.svelte")}
            />
            <LazyRoute
              path="/admin/ai"
              load={() => import("./pages/admin/AiSupervision.svelte")}
            />
            <LazyRoute
              path="/admin/performance"
              load={() => import("./pages/admin/Performance.svelte")}
            />
            <LazyRoute
              path="/admin/shards"
              load={() => import("./pages/admin/Shards.svelte")}
            />
            <LazyRoute
              path="/admin/messages"
              load={() => import("./pages/admin/MessageSearch.svelte")}
            />
            <LazyRoute
              path="/admin/security"
              load={() => import("./pages/admin/Security.svelte")}
            />
            <LazyRoute
              path="/admin/linked-accounts"
              load={() => import("./pages/admin/LinkedAccounts.svelte")}
            />
            <LazyRoute
              path="/admin/content"
              load={() => import("./pages/admin/Content.svelte")}
            />
            <LazyRoute
              path="/admin/config"
              load={() => import("./pages/admin/Config.svelte")}
            />
            <LazyRoute
              path="/admin/activation"
              load={() => import("./pages/admin/Activation.svelte")}
            />
            <!-- Ancienne page des modules : devenue l'onglet Modules d'Analytics. -->
            <Route path="/admin/modules">
              <div use:redirectTo={"/admin/analytics/modules"}></div>
            </Route>
            <LazyRoute
              path="/admin/billing"
              load={() => import("./pages/admin/Billing.svelte")}
            />
            <LazyRoute
              path="/admin/analytics"
              load={() => import("./pages/admin/Analytics.svelte")}
            />
            <LazyRoute
              path="/admin/analytics/:tab"
              load={() => import("./pages/admin/Analytics.svelte")}
              props={(meta) => ({ tab: meta.params.tab })}
            />
            <LazyRoute
              path="/admin/whitelabel"
              load={() => import("./pages/admin/WhiteLabel.svelte")}
            />
            <LazyRoute
              path="/admin/instances"
              load={() => import("./pages/admin/Instances.svelte")}
            />
            <LazyRoute
              path="/admin/broadcast"
              load={() => import("./pages/admin/Broadcast.svelte")}
            />
            <LazyRoute
              path="/admin/achievements"
              load={() => import("./pages/admin/Achievements.svelte")}
            />
            <LazyRoute
              path="/admin/support-server"
              load={() => import("./pages/admin/SupportServer.svelte")}
            />
            <LazyRoute
              path="/admin/feature-pages"
              load={() => import("./pages/admin/FeaturePages.svelte")}
            />
            <LazyRoute
              path="/admin/users"
              load={() => import("./pages/admin/UserSearch.svelte")}
            />
            <LazyRoute
              path="/admin/gdpr"
              load={() => import("./pages/admin/Gdpr.svelte")}
            />
            <LazyRoute
              path="/admin/audit"
              load={() => import("./pages/admin/Audit.svelte")}
            />
            <LazyRoute
              path="/admin/feedback"
              load={() => import("./pages/admin/Feedback.svelte")}
            />
            <LazyRoute
              path="/admin/sites"
              load={() => import("./pages/admin/Sites.svelte")}
            />
            <LazyRoute
              path="/admin/wrapped"
              load={() => import("./pages/admin/Wrapped.svelte")}
            />
            <Route fallback>
              <NotFound />
            </Route>
            </AdminShellHost>
          {:else if !authStore.initialized}
            <div class="min-h-screen bg-surface flex items-center justify-center">
              <div class="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin"></div>
            </div>
          {:else}
            <MainLayout>
              <NoAccessNotice reason="feature" />
            </MainLayout>
          {/if}
        {:else}
          <MainLayout>
            <LazyRoute
              path="/"
              load={() => import("./pages/Home.svelte")}
            />
            <Route path="/onboarding">
              <div use:navigate={"/"}></div>
            </Route>

            <LazyRoute
              path="/analytics/*"
              load={() => import("./pages/Analytics.svelte")}
            />
            <LazyRoute
              path="/activity"
              load={() => import("./pages/ActivityLog.svelte")}
            />
            <LazyRoute
              path="/logs/settings"
              load={() => import("./pages/LogsSettings.svelte")}
            />
            <!-- /logs/* attraperait aussi /logs/settings : sans cette garde les deux pages s'afficheraient ensemble. -->
            {#if !$router.path.startsWith("/logs/settings")}
              <LazyRoute
                path="/logs/*"
                load={() => import("./pages/Logs.svelte")}
              />
            {/if}
            <!-- Anciennes adresses de Déclencheurs et d'Accueil : le menu ne les
                 connaît pas et restait replié. L'onglet et les paramètres
                 (rejeu d'une alerte d'échec) suivent la redirection. -->
            <Route path="/workflows">
              <div use:redirectTo={$router.url.replace("/workflows", "/triggers")}></div>
            </Route>
            <Route path="/welcome/*">
              <div use:redirectTo={$router.url.replace("/welcome", "/announcement")}></div>
            </Route>
            <!-- Securite : six pages, la plupart decoupees en onglets.
                 Les anciennes URL sont redirigees plus bas. -->
            <LazyRoute
              path="/security/quick-setup"
              load={() => import("./pages/security/QuickSetup.svelte")}
            />
            <LazyRoute
              path="/security/anti-raid/*"
              load={() => import("./pages/security/AntiRaid.svelte")}
            />
            <LazyRoute
              path="/security/filters/*"
              load={() => import("./pages/security/Filters.svelte")}
            />
            <LazyRoute
              path="/security/aegis"
              load={() => import("./pages/security/Aegis.svelte")}
            />
            <LazyRoute
              path="/security/accounts/*"
              load={() => import("./pages/security/Accounts.svelte")}
            />
            <LazyRoute
              path="/security/sanctions/*"
              load={() => import("./pages/security/Sanctions.svelte")}
            />
            <!-- Sans etoile, et surtout pas apres les autres pages du groupe :
                 les routes de Tinro ne s'excluent pas, `/security/*` captait
                 aussi `/security/anti-raid` et consorts, et la vue d'ensemble
                 se rajoutait sous chacune d'elles. La vue d'ensemble n'ayant
                 pas d'onglets, une route exacte suffit ; lui en donner un jour
                 demandera d'ajouter sa route ici, sous celles de ses voisines. -->
            <LazyRoute
              path="/security"
              load={() => import("./pages/security/Overview.svelte")}
            />
            <LazyRoute
              path="/regulation/*"
              load={() => import("./pages/Regulation.svelte")}
            />
            <LazyRoute
              path="/news/*"
              load={() => import("./pages/News.svelte")}
            />
            <!-- Site communautaire : la page vérifie elle-même les droits par
                 section (Site, Wiki, Blog), l'API aussi. -->
            <LazyRoute
              path="/site/edit/:pageId"
              load={() => import("./pages/SitePageEditor.svelte")}
              props={(meta) => ({ pageId: meta.params.pageId })}
            />
            {#if !$router.path.startsWith("/site/edit/")}
              <LazyRoute
                path="/site/*"
                load={() => import("./pages/Site.svelte")}
              />
            {/if}
            <LazyRoute
              path="/social-networks/*"
              load={() => import("./pages/SocialNetworks.svelte")}
            />
            <!-- Une seule route : le premier segment peut etre un ID Discord
                 (profil d'un autre membre) ou un nom d'onglet (mon profil). -->
            <LazyRoute
              path="/profile/*"
              load={() => import("./pages/Profile.svelte")}
              props={() => ({ userId: profileUserIdFromPath($router.path) })}
              remountKey={() => profileUserIdFromPath($router.path)}
            />
            {#if canManageSettings}
              <LazyRoute
                path="/management/*"
                load={() => import("./pages/ManagementCenter.svelte")}
              />
              <LazyRoute
                path="/modules"
                load={() => import("./pages/ModuleCatalog.svelte")}
              />
              <!-- « Créer mon serveur » est un bloc de la prise en main depuis
                   qu'elles ont fusionné : l'ancienne adresse y renvoie, elle
                   court encore dans des liens et des favoris. -->
              <Route path="/server-template">
                <div use:redirectTo={"/setup"}></div>
              </Route>
              <LazyRoute
                path="/setup"
                load={() => import("./pages/Setup.svelte")}
              />
              <LazyRoute
                path="/migration"
                load={() => import("./pages/Migration.svelte")}
              />
              <LazyRoute
                path="/campaigns"
                load={() => import("./pages/Campaigns.svelte")}
              />
              <Route path="/module-settings/:moduleId" let:meta>
                <!-- Simple redirect logic for legacy URLs -->
                {@render handleLegacyRedirect(meta.params.moduleId)}
              </Route>
              <LazyRoute
                path="/alerts"
                load={() => import("./pages/NotificationsSettings.svelte")}
              />
              <LazyRoute
                path="/command-access/*"
                load={() => import("./pages/CommandAccess.svelte")}
              />
              <LazyRoute
                path="/backups"
                load={() => import("./pages/Backups.svelte")}
              />
              <LazyRoute
                path="/schedules"
                load={() => import("./pages/Schedules.svelte")}
              />
              <LazyRoute
                path="/public-pages"
                load={() => import("./pages/PublicPagesAppearance.svelte")}
              />
              <LazyRoute
                path="/ai-features"
                load={() => import("./pages/AiFeatures.svelte")}
              />
              <LazyRoute
                path="/mcp-settings"
                load={() => import("./pages/MCPSettings.svelte")}
              />
              <LazyRoute
                path="/webhooks/*"
                load={() => import("./pages/OutgoingWebhooks.svelte")}
              />
              <LazyRoute
                path="/extensions"
                load={() => import("./pages/Extensions.svelte")}
              />
              <LazyRoute
                path="/extensions/helloasso"
                load={() => import("./pages/HelloAsso.svelte")}
              />
              <LazyRoute
                path="/custom-bot"
                load={() => import("./pages/CustomBot.svelte")}
              />
              <LazyRoute
                path="/automations"
                load={() => import("./pages/ModuleCatalog.svelte")}
              />
              <LazyRoute
                path="/staff-management/*"
                load={() => import("./pages/StaffManagement.svelte")}
              />
              <LazyRoute
                path="/channels-management/*"
                load={() => import("./pages/ChannelsManagement.svelte")}
              />
            {/if}

            <LazyRoute
              path="/channel-health/*"
              load={() => import("./pages/ChannelHealth.svelte")}
            />
            <LazyRoute
              path="/pulse/*"
              load={() => import("./pages/Pulse.svelte")}
            />
            <LazyRoute
              path="/reputation"
              load={() => import("./pages/Reputation.svelte")}
            />
            <LazyRoute
              path="/archipelago"
              load={() => import("./pages/Archipelago.svelte")}
            />
            <LazyRoute
              path="/birthdays"
              load={() => import("./pages/Birthdays.svelte")}
            />
            <LazyRoute
              path="/confessions"
              load={() => import("./pages/Confessions.svelte")}
            />
            <Route path="/satisfaction">
              <div use:redirectTo={"/tickets"}></div>
            </Route>
            <LazyRoute
              path="/seasons"
              load={() => import("./pages/Seasons.svelte")}
            />
            <LazyRoute
              path="/prestige/*"
              load={() => import("./pages/Prestige.svelte")}
            />
            <Route path="/predictions">
              <div use:redirectTo={"/pulse"}></div>
            </Route>
            <LazyRoute
              path="/evaluations"
              load={() => import("./pages/Evaluations.svelte")}
            />
            <LazyRoute
              path="/marketplace/*"
              load={() => import("./pages/Marketplace.svelte")}
            />
            <LazyRoute
              path="/quests"
              load={() => import("./pages/Quests.svelte")}
            />
            <!-- Le widget de profil est devenu un onglet des parametres utilisateur. -->
            <Route path="/widget">
              <div use:redirectTo={"/userSettings/widget"}></div>
            </Route>
            <LazyRoute
              path="/billing"
              load={() => import("./pages/Billing.svelte")}
            />
            <LazyRoute
              path="/network"
              load={() => import("./pages/Network.svelte")}
            />
            <LazyRoute
              path="/channel-links"
              load={() => import("./pages/ChannelLinks.svelte")}
            />
            <LazyRoute
              path="/staff-server"
              load={() => import("./pages/StaffServerLinks.svelte")}
            />

            <LazyRoute
              path="/members/*"
              load={() => import("./pages/Members.svelte")}
            />
            <LazyRoute
              path="/recruitment"
              load={() => import("./pages/Recruitment.svelte")}
            />
            <LazyRoute
              path="/forms"
              load={() => import("./pages/CustomForms.svelte")}
            />
            <LazyRoute
              path="/forms/builder/:formId"
              load={() => import("./pages/FormBuilder.svelte")}
              props={(meta) => ({ formId: meta.params.formId })}
            />
            <LazyRoute
              path="/forms/:formId/responses"
              load={() => import("./pages/CustomFormResponses.svelte")}
              props={(meta) => ({ formId: meta.params.formId })}
            />
            <LazyRoute
              path="/tickets/*"
              load={() => import("./pages/Tickets.svelte")}
            />
            <LazyRoute
              path="/ticket-reviews"
              load={() => import("./pages/TicketReviews.svelte")}
            />
            <!-- Fondue dans l'onglet Transcriptions des Tickets. -->
            <Route path="/transcripts-list">
              <div use:redirectTo={"/tickets/transcripts"}></div>
            </Route>
            <LazyRoute
              path="/message-search"
              load={() => import("./pages/MessageSearch.svelte")}
            />
            <!-- Fondue dans l'onglet Reunions du Planning, qui fait la meme chose
                 avec le calendrier en plus. -->
            <Route path="/meetings">
              <div use:redirectTo={"/planning/meeting"}></div>
            </Route>
            <Route path="/absences">
              <div use:redirectTo={"/planning"}></div>
            </Route>
            <LazyRoute
              path="/planning/*"
              load={() => import("./pages/Planning.svelte")}
            />
            <!-- La boîte personnelle a pris la place de l'Inbox : les anciens liens y mènent. -->
            <Route path="/inbox/*">
              <div use:redirectTo={"/notifications"}></div>
            </Route>
            <LazyRoute
              path="/notifications"
              load={() => import("./pages/Notifications.svelte")}
            />
            <LazyRoute
              path="/updates"
              load={() => import("./pages/Updates.svelte")}
            />
            <LazyRoute
              path="/tutoring/*"
              load={() => import("./pages/Tutoring.svelte")}
            />
            <LazyRoute
              path="/wellbeing"
              load={() => import("./pages/Wellbeing.svelte")}
            />
            <LazyRoute
              path="/doing-lists"
              load={() => import("./pages/DoingLists.svelte")}
            />
            <LazyRoute
              path="/doing-lists/:listId"
              load={() => import("./pages/DoingLists.svelte")}
              props={(meta) => ({ listId: meta.params.listId })}
            />
            <LazyRoute
              path="/leveling/*"
              load={() => import("./pages/Leveling.svelte")}
            />
            <!-- Avant `/economy/*`, et surtout sur un chemin voisin plutot que dessous :
                 les routes de Tinro ne s'excluent pas, `/economy/*` capterait aussi
                 `/economy/quick-setup` et empilerait la page Economie sous celle-ci. -->
            <LazyRoute
              path="/economy-setup"
              load={() => import("./pages/EconomyQuickSetup.svelte")}
            />
            <LazyRoute
              path="/economy/*"
              load={() => import("./pages/Economy.svelte")}
            />
            <LazyRoute
              path="/rpg/*"
              load={() => import("./pages/Rpg.svelte")}
            />
            <LazyRoute
              path="/giveaways/*"
              load={() => import("./pages/Giveaways.svelte")}
            />
            <LazyRoute
              path="/announcement/*"
              load={() => import("./pages/Announcement.svelte")}
            />
            <LazyRoute
              path="/reaction-roles"
              load={() => import("./pages/ReactionRoles.svelte")}
            />
            <LazyRoute
              path="/triggers"
              load={() => import("./pages/Triggers.svelte")}
            />
            <!-- Redirections des URL d'avant la refonte securite. Un seul
                 <Route> par prefixe : `resolveSecurityRedirect` reporte les
                 segments d'onglet eventuels sur la nouvelle adresse. -->
            {#each LEGACY_SECURITY_PATHS as legacyPath (legacyPath)}
              <Route path="{legacyPath}/*">
                <div use:redirectTo={resolveSecurityRedirect($router.path) ?? "/security"}></div>
              </Route>
              <Route path={legacyPath}>
                <div use:redirectTo={resolveSecurityRedirect(legacyPath) ?? "/security"}></div>
              </Route>
            {/each}
            <LazyRoute
              path="/daily-questions"
              load={() => import("./pages/DailyQuestions.svelte")}
            />
            <LazyRoute
              path="/suggestions"
              load={() => import("./pages/Suggestions.svelte")}
            />
            <LazyRoute
              path="/starboard"
              load={() => import("./pages/Starboard.svelte")}
            />
            <LazyRoute
              path="/studio"
              load={() => import("./pages/Studio.svelte")}
            />
            <LazyRoute
              path="/stickers"
              load={() => import("./pages/Stickers.svelte")}
            />
            <LazyRoute
              path="/posters"
              load={() => import("./pages/Posters.svelte")}
            />
            <LazyRoute
              path="/role-colors"
              load={() => import("./pages/RoleColors.svelte")}
            />
            <LazyRoute
              path="/channel-names"
              load={() => import("./pages/ChannelNames.svelte")}
            />
            <LazyRoute
              path="/banners"
              load={() => import("./pages/Banners.svelte")}
            />
            <LazyRoute
              path="/embed-builder"
              load={() => import("./pages/EmbedBuilder.svelte")}
            />
            <LazyRoute
              path="/fun"
              load={() => import("./pages/FunSettings.svelte")}
            />
            <LazyRoute
              path="/clans"
              load={() => import("./pages/Clans.svelte")}
            />
            <LazyRoute
              path="/drops"
              load={() => import("./pages/Drops.svelte")}
            />
            <LazyRoute
              path="/lotteries"
              load={() => import("./pages/Lottery.svelte")}
            />
            <LazyRoute
              path="/tournaments"
              load={() => import("./pages/Tournaments.svelte")}
            />

            <LazyRoute
              path="/invitations/:code"
              load={() => import("./pages/InvitationDetail.svelte")}
              props={(meta) => ({ code: meta.params.code })}
              remountKey={(meta) => meta.params.code}
            />
            <LazyRoute
              path="/invitations/*"
              load={() => import("./pages/Invitations.svelte")}
            />

            <LazyRoute
              path="/events"
              load={() => import("./pages/Events.svelte")}
            />
            <LazyRoute
              path="/events/edit/:eventId"
              load={() => import("./pages/EventEditor.svelte")}
              props={(meta) => ({ eventId: meta.params.eventId })}
            />
            <LazyRoute
              path="/events/control/:eventId"
              load={() => import("./pages/EventControl.svelte")}
              props={(meta) => ({ eventId: meta.params.eventId })}
            />

            <LazyRoute
              path="/userSettings/*"
              load={() => import("./pages/UserSettings.svelte")}
            />

            <!-- Retirés en v10.0 : un ancien lien explique au lieu d'une 404. -->
            <LazyRoute
              path="/partnerships/*"
              load={() => import("./pages/RetiredFeature.svelte")}
              props={() => ({ feature: "partnerships" })}
            />
            <LazyRoute
              path="/daily-algo/*"
              load={() => import("./pages/RetiredFeature.svelte")}
              props={() => ({ feature: "daily_algo" })}
            />

            <!-- Fallback for authenticated users -->
            <Route fallback>
              <NotFound />
            </Route>
          </MainLayout>
        {/if}
      {:else if $router.path !== "/login"}
        <!-- Fallback for unauthenticated users -->
        <Route path="/*">
          <div class="flex items-center justify-center min-h-screen">
            <div
              class="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"
            ></div>
          </div>
        </Route>
      {/if}
    {/if}

    {#snippet failed(error)}
      <GlobalErrorOverlay
        errorMsg={error instanceof Error ? error.message : String(error)}
        errorStack={error instanceof Error ? error.stack : undefined}
      />
    {/snippet}
  </svelte:boundary>
{/if}

<BackendDownBanner />
<InstanceBlockedBanner />
<ToastContainer />
<GlobalConfirmDialog />
<GlobalNoticeModal />
<CommandPalette />
{#if !isPublicPage}<SeasonalSkin />{/if}

{#if inviteDetailsModal.open}
  {#await import("./lib/components/invitations/InviteDetailsModal.svelte") then module}
    {@const InviteDetailsModal = module.default}
    <InviteDetailsModal />
  {/await}
{/if}

{#if channelDetailsModal.open}
  {#await import("./lib/components/channels/ChannelDetailsModal.svelte") then module}
    {@const ChannelDetailsModal = module.default}
    <ChannelDetailsModal />
  {/await}
{/if}

{#if roleCardModal.open}
  {#await import("./lib/components/RoleModal.svelte") then module}
    {@const RoleModal = module.default}
    <RoleModal />
  {/await}
{/if}

{#if serverDetailsModal.open}
  {#await import("./lib/components/servers/ServerDetailsModal.svelte") then module}
    {@const ServerDetailsModal = module.default}
    <ServerDetailsModal />
  {/await}
{/if}

{#if memberCaseModal.open}
  {#await import("./lib/components/MemberCaseModalHost.svelte") then module}
    {@const MemberCaseModalHost = module.default}
    <MemberCaseModalHost />
  {/await}
{/if}

{#if staff.dialogs.addMember || staff.dialogs.warn || staff.dialogs.blacklist || staff.dialogs.grades || staff.dialogs.settings}
  {#await import("./lib/components/staff/StaffDialogs.svelte") then module}
    {@const StaffDialogs = module.default}
    <StaffDialogs />
  {/await}
{/if}

{#if feedbackModal.open}
  {#await import("./lib/components/FeedbackModal.svelte") then module}
    {@const FeedbackModal = module.default}
    <FeedbackModal />
  {/await}
{/if}

{#if showKeyboardShortcuts}
  {#await import("./lib/components/KeyboardShortcutsModal.svelte") then module}
    {@const KeyboardShortcutsModal = module.default}
    <KeyboardShortcutsModal
      isOpen={showKeyboardShortcuts}
      onClose={() => showKeyboardShortcuts = false}
    />
  {/await}
{/if}
