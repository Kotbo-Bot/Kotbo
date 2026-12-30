/** Outils MCP - Tournois : réglages, inscrits, déroulement et résultats. */
import { z } from 'zod';
import { provided } from '../dashboardRequest.js';
import { dashboardRoutes } from '../dashboardRoutes.js';
import type { McpToolContext } from '../toolkit.js';

const keyName = z.string().optional().describe("Nom de la clé MCP (pour l'audit)");
const tournamentId = z.string().describe('ID du tournoi (get_tournaments)');
const entrantId = z.string().describe('ID du participant (get_tournament)');
const memberArg = z.string().describe('Nom, mention ou ID du membre');

const tournamentFields = {
  description: z.string().optional(),
  channel: z.string().nullable().optional().describe("Salon de l'annonce ; ne change plus une fois le message posté"),
  phases: z.array(z.record(z.string(), z.unknown())).optional().describe(
    'Phases dans l\'ordre, chacune {kind, name, bestOf} avec kind = SINGLE (élimination ; thirdPlace), DOUBLE (double élimination ; grandFinalReset), GROUPS (poules ; groupCount, legs), SWISS (rounds, 0 = automatique), POINTS (lobbySize, games, points) ou HEATS (lobbySize, keep). source {phase, first, last} fait venir les joueurs du classement d\'une phase plus haute. Remplace la liste.',
  ),
  max_entrants: z.number().int().optional().describe('0 = sans limite'),
  team_size: z.number().int().optional().describe('Joueurs par équipe ; 1 = tournoi individuel'),
  required_role_ids: z.array(z.string()).optional().describe("IDs des rôles qui donnent le droit de s'inscrire"),
  result_role_ids: z.array(z.string()).optional().describe('IDs des rôles qui peuvent saisir les résultats sur Discord'),
  scheduled_at: z.string().nullable().optional().describe('Début prévu, ISO 8601 avec fuseau ; null = aucun'),
  vote_minutes: z.number().int().optional().describe('Durée du vote de chaque match ; 0 = résultats saisis par le staff'),
  votes_at_once: z.number().int().optional(),
  key_name: keyName,
};

const matchRef = {
  tournament_id: tournamentId,
  phase: z.number().int().min(0).describe('Repères du match, tels que donnés par get_tournament (board)'),
  stage: z.string(),
  round: z.number().int().min(0),
  position: z.number().int().min(0),
};

export function registerTournamentTools(ctx: McpToolContext) {
  const { server, shouldRegister, guard, toolMeta } = ctx;
  const { get, post, put, patch, remove, channel: channelId, member, run } = dashboardRoutes(ctx);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tournamentBody = (args: any) => provided({
    title: args.title,
    description: args.description,
    channelId: channelId(args.channel),
    phases: args.phases,
    maxEntrants: args.max_entrants,
    teamSize: args.team_size,
    requiredRoleIds: args.required_role_ids,
    resultRoleIds: args.result_role_ids,
    scheduledAt: args.scheduled_at,
    voteMinutes: args.vote_minutes,
    votesAtOnce: args.votes_at_once,
  });
  const matchPath = (section: 'results' | 'schedule', { tournament_id, phase, stage, round, position }: { tournament_id: string; phase: number; stage: string; round: number; position: number }) =>
    ['tournaments', tournament_id, section, phase, stage, round, position];

  if (shouldRegister('READ_COMMUNITY')) {
    server.registerTool(
      'get_tournaments',
      {
        description: 'Tournois du serveur (50 plus récents) : statut, phases, nombre d\'inscrits, avancement et champion. Requiert READ_COMMUNITY.',
        inputSchema: {},
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(async () => (await get(['tournaments'])).tournaments)),
    );

    server.registerTool(
      'get_tournament',
      {
        description: "Un tournoi en détail : participants, liste d'attente, tableau et matchs (avec les repères phase/stage/round/position à reprendre pour saisir un résultat). Requiert READ_COMMUNITY.",
        inputSchema: { tournament_id: tournamentId },
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(async ({ tournament_id }) => {
        const { entrants, ...tournament } = await get(['tournaments', tournament_id]);
        // Le code d'équipe laisse entrer dans l'équipe : il ne sort pas du dashboard.
        return { ...tournament, entrants: entrants.map(({ teamCode: _teamCode, ...entrant }: { teamCode?: string }) => entrant) };
      })),
    );

    server.registerTool(
      'get_tournament_history',
      {
        description: 'Historique des résultats saisis dans un tournoi, avec les ID à donner à undo_tournament_result. Requiert READ_COMMUNITY.',
        inputSchema: { tournament_id: tournamentId },
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(({ tournament_id }) => get(['tournaments', tournament_id, 'history']))),
    );
  }

  if (shouldRegister('WRITE_COMMUNITY')) {
    server.registerTool(
      'create_tournament',
      {
        description: "Prépare un tournoi en brouillon, invisible des membres jusqu'à publish_tournament. Sans phases, une élimination directe. Requiert WRITE_COMMUNITY.",
        inputSchema: { title: z.string(), ...tournamentFields },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => post(['tournaments'], tournamentBody(args)))),
    );

    server.registerTool(
      'update_tournament',
      {
        description: 'Modifie un tournoi ; seuls les champs fournis changent. Une fois lancé, le format des phases, les votes et la taille des équipes sont figés. Requiert WRITE_COMMUNITY.',
        inputSchema: { tournament_id: tournamentId, title: z.string().optional(), ...tournamentFields },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => patch(['tournaments', args.tournament_id], tournamentBody(args)))),
    );

    server.registerTool(
      'publish_tournament',
      {
        description: "Publie un brouillon dans son salon et ouvre les inscriptions. Confirme avec l'utilisateur avant. Requiert WRITE_COMMUNITY.",
        inputSchema: { tournament_id: tournamentId, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ tournament_id }) => post(['tournaments', tournament_id, 'publish']))),
    );

    server.registerTool(
      'start_tournament',
      {
        description: 'Ferme les inscriptions et lance le tournoi. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          tournament_id: tournamentId,
          seeding: z.enum(['order', 'random', 'live']).optional().describe('Têtes de série : ordre de la liste (défaut), au hasard, ou tirage au sort en direct dans le salon'),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ tournament_id, seeding }) => post(['tournaments', tournament_id, 'start'], provided({ seeding })))),
    );

    server.registerTool(
      'cancel_tournament',
      {
        description: "Annule un tournoi publié ou en cours. Définitif : confirme avec l'utilisateur avant. Requiert WRITE_COMMUNITY.",
        inputSchema: { tournament_id: tournamentId, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ tournament_id }) => post(['tournaments', tournament_id, 'cancel']))),
    );

    server.registerTool(
      'delete_tournament',
      {
        description: "Supprime un tournoi, ses inscrits et ses résultats. Définitif : confirme avec l'utilisateur avant. Requiert WRITE_COMMUNITY.",
        inputSchema: { tournament_id: tournamentId, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ tournament_id }) => remove(['tournaments', tournament_id]))),
    );

    server.registerTool(
      'remove_tournament_results',
      {
        description: "Efface tous les résultats d'un tournoi en cours et rouvre les inscriptions. Définitif : confirme avec l'utilisateur avant. Requiert WRITE_COMMUNITY.",
        inputSchema: { tournament_id: tournamentId, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ tournament_id }) => post(['tournaments', tournament_id, 'reopen']))),
    );

    server.registerTool(
      'add_tournament_entrants',
      {
        description: 'Inscrit un membre, ou une liste de noms libres (équipes, invités). Requiert WRITE_COMMUNITY.',
        inputSchema: {
          tournament_id: tournamentId,
          member: memberArg.optional(),
          names: z.array(z.string()).optional().describe('Noms libres, sans compte Discord'),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(async ({ tournament_id, member: raw, names }) => (raw === undefined
        ? post(['tournaments', tournament_id, 'entrants', 'bulk'], { names })
        : post(['tournaments', tournament_id, 'entrants'], { userId: await member(raw) })))),
    );

    server.registerTool(
      'update_tournament_entrant',
      {
        description: "Renomme un participant, le remplace par un membre, ou déclare (ou annule) son forfait. Requiert WRITE_COMMUNITY.",
        inputSchema: {
          tournament_id: tournamentId,
          entrant_id: entrantId,
          name: z.string().optional(),
          member: memberArg.nullable().optional().describe('Membre qui prend la place ; null détache la place de tout compte'),
          withdrawn: z.boolean().optional().describe('true = forfait, une fois le tournoi lancé'),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(async ({ tournament_id, entrant_id, name, member: raw, withdrawn }) => {
        const path = ['tournaments', tournament_id, 'entrants', entrant_id];
        if (name !== undefined || raw !== undefined) {
          await patch(path, provided({ name, userId: raw ? await member(raw) : raw }));
        }
        if (withdrawn !== undefined) await put([...path, 'withdrawn'], { withdrawn });
        return { ok: true };
      })),
    );

    server.registerTool(
      'remove_tournament_entrant',
      {
        description: "Retire un participant avant le lancement ; ensuite, utilise update_tournament_entrant (forfait). Requiert WRITE_COMMUNITY.",
        inputSchema: { tournament_id: tournamentId, entrant_id: entrantId, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ tournament_id, entrant_id }) => remove(['tournaments', tournament_id, 'entrants', entrant_id]))),
    );

    server.registerTool(
      'reorder_tournament_entrants',
      {
        description: "Range les participants par tête de série, avant le lancement. Requiert WRITE_COMMUNITY.",
        inputSchema: { tournament_id: tournamentId, entrant_ids: z.array(z.string()).describe('Tous les participants, du mieux classé au moins bien classé'), key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ tournament_id, entrant_ids }) => put(['tournaments', tournament_id, 'entrants', 'order'], { entrantIds: entrant_ids }))),
    );

    server.registerTool(
      'set_tournament_team_player',
      {
        description: "Ajoute un membre à une équipe du tournoi, ou l'en retire. Requiert WRITE_COMMUNITY.",
        inputSchema: { tournament_id: tournamentId, entrant_id: entrantId, member: memberArg, action: z.enum(['add', 'remove']), key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(async ({ tournament_id, entrant_id, member: raw, action }) => {
        const path = ['tournaments', tournament_id, 'entrants', entrant_id, 'members'];
        const userId = await member(raw);
        return action === 'add' ? post(path, { userId }) : remove([...path, userId]);
      })),
    );

    server.registerTool(
      'set_tournament_result',
      {
        description: "Saisit le résultat d'un match, ou l'efface sans scores ni places. Corriger un résultat remet en jeu les matchs suivants qui en dépendent. Requiert WRITE_COMMUNITY.",
        inputSchema: {
          ...matchRef,
          scores: z.array(z.number().int()).optional().describe('Duel : manches gagnées par chacun, dans l\'ordre du match'),
          places: z.array(z.number().int()).optional().describe('Manche à points : place de chacun (1 = premier), dans l\'ordre du match'),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(async ({ scores, places, ...ref }) => {
        const path = matchPath('results', ref);
        await (scores === undefined && places === undefined ? remove(path) : put(path, provided({ scores, places })));
        return { ok: true };
      })),
    );

    server.registerTool(
      'undo_tournament_result',
      {
        description: 'Annule une saisie de résultat. Requiert WRITE_COMMUNITY.',
        inputSchema: { tournament_id: tournamentId, change_id: z.string().describe('ID de la saisie (get_tournament_history)'), key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ tournament_id, change_id }) => post(['tournaments', tournament_id, 'history', change_id, 'undo']))),
    );

    server.registerTool(
      'schedule_tournament_match',
      {
        description: "Fixe l'heure et le lieu d'un match : les deux sont remplacés, et sans heure ni lieu la programmation est retirée. Requiert WRITE_COMMUNITY.",
        inputSchema: {
          ...matchRef,
          starts_at: z.string().nullable().optional().describe('ISO 8601 avec fuseau ; null = pas d\'heure'),
          place: z.string().optional(),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ starts_at, place, ...ref }) => put(matchPath('schedule', ref), provided({ startsAt: starts_at, place })))),
    );
  }
}
