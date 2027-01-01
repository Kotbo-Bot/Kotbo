// Sert les pages publiques du dashboard sous kotbo.fr. Les routes de wrangler.jsonc
// font le tri : tout ce qu'elles ne couvrent pas continue d'aller sur GitHub Pages.
// Déploiement, depuis ce dossier : bunx wrangler login, puis bunx wrangler deploy
export default {
  async fetch(request) {
    const url = new URL(request.url);
    const publicHost = url.host;
    url.host = 'dash.kotbo.fr';

    const proxied = new Request(url, request);
    // Pour que les aperçus de liens annoncent kotbo.fr et non dash.kotbo.fr.
    proxied.headers.set('X-Kotbo-Public-Host', publicHost);

    const response = await fetch(proxied, { redirect: 'manual' });
    const headers = new Headers(response.headers);
    // `includeSubDomains` du dashboard s'étendrait à tous les sous-domaines de kotbo.fr.
    headers.delete('Strict-Transport-Security');
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },
};
