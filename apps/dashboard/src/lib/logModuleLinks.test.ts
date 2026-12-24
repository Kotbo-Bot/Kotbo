import { describe, expect, test } from 'bun:test';
import { MODULE_REGISTRY } from '@kotbo/contracts';
import { allPages, isActiveNavItem } from './config/pages';
import { ACTION_PAGES, MODULE_PAGES, logModuleHref } from './logModuleLinks';

/**
 * Un lien du journal doit mener à une page que le menu sait surligner : une
 * ancienne adresse (`/workflows`, `/welcome`) affiche la bonne page, mais laisse
 * le menu replié, sans rien d'actif.
 */
const menuPages = allPages.filter((page) => !page.hidden);
const isInMenu = (path: string) => menuPages.some((page) => isActiveNavItem(page.href, path, path));

/** Pages volontairement absentes du menu : elles n'y ont aucune entrée à surligner. */
const OUTSIDE_MENU = new Set(['/migration', '/wrapped', '/activity', '/evaluations']);

describe('logModuleHref', () => {
  test('chaque page de la table est une entrée du menu', () => {
    const actionPages = Object.values(ACTION_PAGES).flat().map(([pattern, path]) => [pattern.source, path] as const);
    const lost = [...Object.entries(MODULE_PAGES), ...actionPages].filter(([, path]) => !isInMenu(path) && !OUTSIDE_MENU.has(path));
    expect(lost).toEqual([]);
  });

  test('chaque module activé ou désactivé mène à une entrée du menu, ou à rien', () => {
    const lost = MODULE_REGISTRY
      .map((mod) => [mod.key, logModuleHref(mod.key)] as const)
      .filter(([, path]) => path && !isInMenu(path) && !OUTSIDE_MENU.has(path));
    expect(lost).toEqual([]);
  });

  test('les automatisations et l’accueil mènent à l’adresse du menu', () => {
    expect(logModuleHref('Workflows')).toBe('/triggers');
    expect(logModuleHref('workflows')).toBe('/triggers');
    expect(logModuleHref('welcome_goodbye')).toBe('/announcement');
    expect(logModuleHref('WelcomeThread')).toBe('/announcement/thread');
    expect(logModuleHref('Accueil')).toBe('/announcement/experiments');
  });

  test('un module qui partage sa page ouvre son onglet', () => {
    expect(logModuleHref('Twitch')).toBe('/social-networks/twitch');
    expect(logModuleHref('GitHub')).toBe('/social-networks/github');
    expect(logModuleHref('Hugging Face')).toBe('/social-networks/huggingface');
    expect(logModuleHref('Auto-Thread')).toBe('/channels-management/auto-thread');
  });

  test('les modules jusque-là sans lien en ont un', () => {
    expect(logModuleHref("L'Archipel")).toBe('/archipelago');
    expect(logModuleHref('Starlight')).toBe('/starboard');
    expect(logModuleHref('Dashboard')).toBe('/management');
    expect(logModuleHref('reaction_roles')).toBe('/reaction-roles');
  });

  test('l’action départage les modules qui couvrent plusieurs pages', () => {
    const cases: [string, string, string][] = [
      ['Économie', 'Création monstre RPG', '/rpg/bestiaire'],
      ['Économie', 'Réinitialisation des joueurs de la Tour', '/rpg/tour'],
      ['Économie', 'Don objet RPG joueur', '/economy/players'],
      ['Économie', 'Modification événement de voyage', '/rpg/aventures'],
      ['Économie', 'Création objet boutique', '/economy/items'],
      ['Économie', 'Mise à jour configuration Économie', '/economy'],
      ['Staff Management', 'Création réunion', '/planning/meeting'],
      ['Staff Management', 'Décision absence (APPROVED)', '/planning/absence'],
      ['Staff Management', 'Suppression avertissement staff', '/staff-management/warnings'],
      ['Staff Management', 'Réorganisation rôles staff', '/staff-management/roles'],
      ['Staff Management', 'Changement de grade staff', '/staff-management/members'],
      ['Membres', 'Suppression Compte Lié', '/security/accounts'],
      ['AutoMod', 'Kotbo × AegisAI', '/security/aegis'],
      ['Dashboard', 'Sauvegarde restrictions commandes', '/command-access'],
      ['Configuration', 'Mise à jour accès rôle', '/management/acces'],
      ['Configuration', 'Mise en place du serveur', '/setup'],
      ['SecurityAudit', 'Correctif de sécurité appliqué : x', '/security'],
    ];
    expect(cases.map(([module, action]) => logModuleHref(module, action))).toEqual(cases.map(([, , path]) => path));
  });

  test('un module inconnu reste un simple texte', () => {
    expect(logModuleHref('Interactions')).toBeNull();
    expect(logModuleHref('')).toBeNull();
  });
});

describe('isActiveNavItem', () => {
  const active = (path: string) => menuPages.filter((page) => isActiveNavItem(page.href, path, path)).map((page) => page.href);

  test('un onglet staff sans entrée allume l’annuaire, et lui seul', () => {
    expect(active('/staff-management/polls')).toEqual(['/staff-management/members']);
    expect(active('/staff-management')).toEqual(['/staff-management/members']);
    expect(active('/staff-management/roles')).toEqual(['/staff-management/roles']);
  });

  test('l’entrée la plus précise gagne', () => {
    expect(active('/security/anti-raid/vision')).toEqual(['/security/anti-raid']);
    expect(active('/security')).toEqual(['/security']);
  });
});
