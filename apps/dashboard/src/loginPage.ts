// Entrée de /login : rien d'ici ne doit importer le store de session, le client
// d'API complet ou `lib/i18n`, qui ramèneraient tout le dashboard.
import { mount } from 'svelte'
import './app.css'
import Login from './pages/Login.svelte'
import { API_BASE_URL } from './lib/api/base'
import { brandingStore } from './lib/stores/branding.svelte'

// Déjà connecté : le dashboard prend la main. Un échec laisse la page telle quelle.
void fetch(`${API_BASE_URL}/api/auth/session`, { credentials: 'include', headers: { Accept: 'application/json' } })
  .then((response) => {
    if (response.ok) window.location.replace('/')
  })
  .catch(() => {})

void brandingStore.load()

mount(Login, { target: document.getElementById('app')! })
