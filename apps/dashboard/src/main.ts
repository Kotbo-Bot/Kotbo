// La connexion est chargée seule : passer par le dashboard lui faisait télécharger
// toute l'application et ses traductions pour un bouton. La démo vit sous /demo/.
if (window.location.pathname === '/login' && import.meta.env.VITE_DEMO !== '1') {
  void import('./loginPage')
} else {
  void import('./dashboard')
}
