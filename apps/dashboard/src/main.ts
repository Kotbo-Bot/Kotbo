import { DEMO_MODE } from './lib/demo/mode'
import { API_BASE_URL } from './lib/api/base'
import { rememberLoginReturn } from './lib/loginReturn'
import { isPublicPath } from './lib/publicPaths'

// La connexion est chargée seule : passer par le dashboard lui faisait télécharger
// toute l'application et ses traductions pour un bouton.
if (DEMO_MODE) {
  // Le faux back-end d'abord : il doit remplacer `fetch` avant que le store de
  // session, évalué avec le dashboard, ne lise la sienne.
  void import('./lib/demo/install').then(() => import('./dashboard'))
} else if (window.location.pathname === '/login') {
  void import('./loginPage')
} else {
  void needsLogin().then((needed) => {
    if (!needed) return import('./dashboard')
    rememberLoginReturn(window.location.pathname + window.location.search + window.location.hash)
    window.location.replace('/login')
  })
}

/**
 * Visiteur sans session : envoyé à la connexion avant de télécharger le
 * dashboard. Une session déjà vue dans ce navigateur évite l'aller-retour, et au
 * moindre doute on charge le dashboard, dont la garde tranche.
 */
async function needsLogin(): Promise<boolean> {
  const path = window.location.pathname
  // `/profile/<id>` se consulte sans session.
  if (isPublicPath(path) || path.startsWith('/profile/')) return false
  try {
    if (localStorage.getItem('kotbo_signed_in') || localStorage.getItem('kotbo_token')) return false
    const response = await fetch(`${API_BASE_URL}/api/auth/session`, { credentials: 'include', headers: { Accept: 'application/json' } })
    return response.status === 401
  } catch {
    return false
  }
}
