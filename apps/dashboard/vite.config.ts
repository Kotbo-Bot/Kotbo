import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import tailwindcss from '@tailwindcss/vite'
import { paraglideVitePlugin } from '@inlang/paraglide-js'
import { applyDemoHead } from './scripts/demo-head.mjs'

/** Titre, description et canonique de la démo publique (cf. scripts/demo-head.mjs). */
function demoHead(): Plugin {
  let isDemo = false
  return {
    name: 'kotbo-demo-head',
    configResolved(config) {
      isDemo = config.mode === 'demo'
    },
    transformIndexHtml(html) {
      return isDemo ? applyDemoHead(html) : html
    },
  }
}


const dashboardDir = dirname(fileURLToPath(import.meta.url))
const localEnvDir = resolve(dashboardDir, '.')
const rootEnvDir = resolve(dashboardDir, '../..')
const envDir = existsSync(resolve(localEnvDir, '.env')) ? localEnvDir : rootEnvDir

export default defineConfig(({ command }) => ({
  envDir,
  envPrefix: ['VITE_', 'DISCORD_'],
  plugins: [
    svelte({
      experimental: {
        disableSvelteResolveWarnings: true,
      },
    }),
    tailwindcss(),
    // Le Dockerfile compile paraglide dans une couche cachee, puis pose cette
    // variable. Garder la strategie ci-dessous alignee avec DockerfileDash.
    ...(process.env.KOTBO_SKIP_PARAGLIDE
      ? []
      : [
          paraglideVitePlugin({
            project: './project.inlang',
            outdir: './src/lib/paraglide',
            strategy: ['localStorage', 'preferredLanguage', 'baseLocale'],
            // Au build, un fichier par message : chaque page n'emporte que les siens.
            // En dev, ce serait des milliers de requêtes. Aligné sur DockerfileDash.
            outputStructure: command === 'build' ? 'message-modules' : 'locale-modules',
          }),
        ]),
    demoHead(),
  ],
  server: {
    // Sites communautaires en développement : même relais que nginx en
    // production, l'API ne servant le site qu'à un dashboard connu.
    proxy: {
      '/s/': {
        target: process.env.VITE_API_URL || 'http://localhost:8787',
        changeOrigin: true,
        rewrite: (path) => `/api/site/render${path}`,
        headers: { 'X-Forwarded-Host': 'localhost:5173', 'X-Forwarded-Proto': 'http' },
      },
      '/robots.txt': {
        target: process.env.VITE_API_URL || 'http://localhost:8787',
        changeOrigin: true,
        rewrite: () => '/api/site/robots.txt',
      },
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    // Relayé sous kotbo.fr/beta, le dashboard de recette ne doit pas piocher ses
    // fichiers dans /assets, qui est celui de la prod.
    assetsDir: process.env.VITE_PUBLIC_URL
      ? `${new URL(process.env.VITE_PUBLIC_URL).pathname.replace(/^\/|\/$/g, '')}-assets`.replace(/^-/, '')
      : 'assets',
    // Le calcul de la taille gzip de chaque asset au build est purement
    // informatif et coute plusieurs secondes sur un projet de cette taille.
    reportCompressedSize: false,
    rollupOptions: {
      output: {
        // Le registre n'importe que les icônes utilisées : un bloc stable, gardé
        // un an par nginx entre deux déploiements. Le moteur Svelte passe avant,
        // sinon il suit les icônes et la page de connexion les télécharge toutes.
        codeSplitting: {
          groups: [
            { name: 'vendor-svelte', test: /node_modules[\\/]svelte[\\/]/, priority: 2 },
            { name: 'vendor-icons', test: /node_modules[\\/]lucide-svelte/, priority: 1 },
          ],
        },
      },
    },
  },
}))
