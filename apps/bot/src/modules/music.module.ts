/**
 * Module musique : connexion Lavalink et départ automatique des salons vides.
 * À enregistrer avant `client.login`, le connecteur Lavalink attend `clientReady`.
 */
import type { Client } from 'discord.js';
import { initLavalink } from '../services/music/lavalink.js';
import { handleVoiceStateUpdate } from '../services/music/musicService.js';
// Effet de bord voulu : branche la mise à jour du panneau sur les sessions.
import '../services/music/musicPanel.js';

export function registerMusicModule(client: Client): void {
  initLavalink(client);
  client.on('voiceStateUpdate', handleVoiceStateUpdate);
}
