// Avant les stores : le serveur demande par un lien (?guild=) doit etre pose
// avant que la session ne lise le serveur courant.
import './lib/guildFromUrl'
// Avant tout rendu : la langue devient un etat Svelte, pour qu'un changement
// de langue retraduise l'interface sans recharger la page.
import './lib/liveLocale.svelte'
import './lib/kotboUiBridge'
import { mount } from 'svelte'
import './app.css'
import App from './App.svelte'
import { isPublicPath, RELAY_BASE } from './lib/publicPaths'
import { router } from 'tinro'
import { installDemoLinks } from './lib/demo/demoLinks'
import { API_BASE_URL } from './lib/api/base'

// Page servie sous kotbo.fr/beta : même mécanique de préfixe que la démo.
if (RELAY_BASE && window.location.pathname.startsWith(`${RELAY_BASE}/`)) {
  router.base(RELAY_BASE)
  // Un store importé plus haut a pu lire le chemin avant la base : on le relit.
  router.goto(window.location.pathname.slice(RELAY_BASE.length) + window.location.search + window.location.hash, true)
  installDemoLinks(RELAY_BASE)
}

if (import.meta.env.VITE_DEMO !== '1') {
  const nativeFetch = window.fetch.bind(window)
  const apiOrigin = new URL(API_BASE_URL || '/', window.location.origin).origin

  window.fetch = (input: RequestInfo | URL, init: RequestInit = {}) => {
    const requestUrl = input instanceof Request ? input.url : new URL(String(input), window.location.origin).href
    if (new URL(requestUrl).origin !== apiOrigin) return nativeFetch(input, init)

    const headers = new Headers(input instanceof Request ? input.headers : undefined)
    new Headers(init.headers).forEach((value, key) => headers.set(key, value))
    if (headers.get('Authorization') === 'Bearer cookie-session') headers.delete('Authorization')

    return nativeFetch(input, { ...init, headers, credentials: init.credentials ?? 'include' })
  }
}

// Le suivi d'erreurs ne doit pas retarder le premier rendu. Son chunk est
// chargé après l'événement load, pendant une période d'inactivité.
if (import.meta.env.VITE_SENTRY_DSN) {
  window.addEventListener('load', () => {
    const initialize = () => {
      void import('./lib/sentry').then(({ initDashboardSentry }) => initDashboardSentry())
    }

    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(initialize, { timeout: 2_000 })
    } else {
      window.setTimeout(initialize, 500)
    }
  }, { once: true })
}

// PWA : service worker (offline shell + widget Windows 11/Edge).
// Uniquement en production pour ne pas interférer avec le HMR de Vite, et
// jamais dans la démo : servie sous kotbo.fr/demo, elle enregistrerait un
// worker sur le site vitrine.
if (import.meta.env.PROD && import.meta.env.VITE_DEMO !== '1' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}

// Apres un deploiement, les chunks hashes de l'ancienne version n'existent plus :
// un import dynamique (fiche serveur, salon...) echoue et plante la page. On
// recharge une fois (garde 1 min contre une boucle) pour recuperer la nouvelle version.
function reloadOnStaleChunk() {
  try {
    const last = Number(sessionStorage.getItem('kotbo:chunk-reload') ?? 0)
    if (Date.now() - last < 60_000) return false
    sessionStorage.setItem('kotbo:chunk-reload', String(Date.now()))
  } catch {
    return false
  }
  window.location.reload()
  return true
}
window.addEventListener('vite:preloadError', (event) => {
  if (reloadOnStaleChunk()) event.preventDefault()
})
window.addEventListener('unhandledrejection', (event) => {
  const message = String((event.reason as Error | undefined)?.message ?? event.reason ?? '')
  if (/dynamically imported module|Importing a module script failed/i.test(message) && reloadOnStaleChunk()) {
    event.preventDefault()
  }
})

// La mise en page n'est pas dans le bloc de départ : demandée tout de suite pour
// les pages qui l'affichent, sans attendre le premier rendu.
if (!isPublicPath(window.location.pathname)) void import('./lib/components/MainLayout.svelte')

const app = mount(App, {
  target: document.getElementById('app'),
})

export default app

// Une image introuvable (emoji supprimé, avatar périmé) laisse une vignette neutre, pas l'icône cassée du navigateur.
const BROKEN_IMAGE = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#8884" /><path d="M7 16l3.5-4 2.5 2.5 1.5-1.5L17 16z" fill="#888" /><circle cx="9" cy="8.5" r="1.5" fill="#888" /></svg>',
);
// En capture : `error` ne remonte pas. Les `onerror` des composants passent après et gardent la main.
document.addEventListener('error', ({ target }) => {
  if (!(target instanceof HTMLImageElement) || target.src === BROKEN_IMAGE) return;
  target.removeAttribute('srcset');
  target.src = BROKEN_IMAGE;
}, true);
