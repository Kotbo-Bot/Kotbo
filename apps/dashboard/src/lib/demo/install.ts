/**
 * Mise en route de la démo. Chargé par `main.ts`, en démo seulement.
 *
 * L'ordre compte : le store d'authentification lit la session dès son import,
 * avant même que l'App soit montée. Ce module doit donc avoir remplacé `fetch`
 * avant que le reste du graphe d'imports s'évalue : `main.ts` l'attend avant de
 * charger `dashboard.ts`. Ne l'importe jamais statiquement ailleurs, les données
 * fictives reviendraient dans le paquet de production.
 */
import { router } from 'tinro';
import { installDemoBackend } from './backend';
import { DEMO_BASE, DEMO_GUILD_ID, DEMO_MODE } from './mode';
import { registerDemoRoutes } from './routes';
import { installDemoLinks } from './demoLinks';

if (DEMO_MODE) {
  registerDemoRoutes();
  installDemoBackend();

  // Servie sous kotbo.fr/demo : les routes du dashboard restent écrites
  // depuis la racine, tinro retire et rajoute le préfixe.
  if (DEMO_BASE) {
    router.base(DEMO_BASE);
    if (typeof window !== 'undefined') {
      // `?to=` : la page d'erreur de kotbo.fr y renvoie les liens profonds, que
      // GitHub Pages ne sait pas servir. Seul un chemin interne est suivi.
      const to = new URLSearchParams(window.location.search).get('to');
      const currentRel = window.location.pathname.replace(new RegExp(`^${DEMO_BASE}`), '') || '/';
      router.goto(to?.startsWith('/') && !to.startsWith('//') ? to : currentRel + window.location.search + window.location.hash, true);
      // Nouvel onglet, copie du lien : le navigateur doit voir le prefixe.
      installDemoLinks(DEMO_BASE);
    }
  }

  // Le serveur de démo est sélectionné d'office, avant que le store
  // d'authentification ne relise ce choix.
  try {
    localStorage.setItem('kotbo_guild_id', DEMO_GUILD_ID);
    if (!localStorage.getItem(`onboarding-${DEMO_GUILD_ID}`)) {
      localStorage.setItem(`onboarding-${DEMO_GUILD_ID}`, JSON.stringify({
        welcomeSeen: true,
        checklistDismissed: true,
        checklistMinimized: true,
        completedTasks: [],
        completedSetupTasks: [],
        activeTab: 'discover',
        visitedPages: [],
        startedAt: Date.now(),
      }));
    }
  } catch {
    // Stockage refusé : la première guilde de la liste sera choisie.
  }
}
