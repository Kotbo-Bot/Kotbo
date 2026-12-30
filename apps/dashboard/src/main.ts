import { DEMO_MODE } from './lib/demo/mode'

// La connexion est chargée seule : passer par le dashboard lui faisait télécharger
// toute l'application et ses traductions pour un bouton.
if (DEMO_MODE) {
  // Le faux back-end d'abord : il doit remplacer `fetch` avant que le store de
  // session, évalué avec le dashboard, ne lise la sienne.
  void import('./lib/demo/install').then(() => import('./dashboard'))
} else if (window.location.pathname === '/login') {
  void import('./loginPage')
} else {
  void import('./dashboard')
}
