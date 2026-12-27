/**
 * Routes de démo pour le système de tickets.
 */
import { route } from '../backend';
import { demoDb } from '../db';
import { ago, HOUR, DAY, MEMBERS, ME, role } from '../fixtures';
import type { DiscordApiMessage, DiscordConversation } from '../../discordConversation';

function ticketsSeed() {
  const lina = MEMBERS.find((m) => m.username === 'lina') || MEMBERS[6];
  const yanis = MEMBERS.find((m) => m.username === 'yanis') || MEMBERS[9];
  const tom = MEMBERS.find((m) => m.username === 'tom') || MEMBERS[13];

  return [
    {
      id: 'ticket-148',
      guildId: '900000000000000001',
      channelId: '900000000000000317',
      channelName: 'ticket-0148-yanis',
      userId: yanis.id,
      userTag: yanis.username,
      userName: yanis.displayName,
      userAvatar: null,
      status: 'OPEN',
      claimedById: null,
      claimedBy: null,
      claimedByAvatar: null,
      subject: 'Signalement de spam en MP',
      description: "Un compte se faisant passer pour un bot Discord m'a envoyé un MP proposant du nitro gratuit avec un lien. Je n'ai pas cliqué, mais d'autres membres ont peut-être reçu le même message.",
      createdAt: ago(45),
      closedAt: null,
      type: 'report',
      priority: 'HIGH',
      messages: [
        {
          id: 'msg-t-148-1',
          authorId: yanis.id,
          authorName: yanis.displayName,
          authorAvatar: null,
          isStaff: false,
          content: "Bonjour le staff, je viens de recevoir un MP suspect d'un compte se faisant passer pour un bot Discord et proposant du nitro gratuit.",
          htmlContent: "Bonjour le staff, je viens de recevoir un MP suspect d'un compte se faisant passer pour un bot Discord et proposant du nitro gratuit.",
          createdAt: ago(45),
        },
      ],
    },
    {
      id: 'ticket-147',
      guildId: '900000000000000001',
      channelId: '900000000000000317',
      channelName: 'ticket-0147-lina',
      userId: lina.id,
      userTag: lina.username,
      userName: lina.displayName,
      userAvatar: null,
      status: 'OPEN',
      claimedById: '900000000000000402',
      claimedBy: 'Lena',
      claimedByAvatar: null,
      subject: 'Question sur les rôles de niveau',
      description: "Je suis niveau 12 depuis une semaine mais je n'ai toujours pas reçu le rôle « Habitué ». Est-ce qu'il y a une condition en plus du niveau ?",
      createdAt: ago(6 * HOUR),
      closedAt: null,
      type: 'question',
      priority: 'NORMAL',
      messages: [
        {
          id: 'msg-t-147-1',
          authorId: lina.id,
          authorName: lina.displayName,
          authorAvatar: null,
          isStaff: false,
          content: 'Bonjour ! Je voulais savoir si le rôle Habitué donne accès à des salons privés ?',
          htmlContent: 'Bonjour ! Je voulais savoir si le rôle Habitué donne accès à des salons privés ?',
          createdAt: ago(6 * HOUR),
        },
        {
          id: 'msg-t-147-2',
          authorId: '900000000000000402',
          authorName: 'Lena',
          authorAvatar: null,
          isStaff: true,
          content: 'Hello Lina ! Oui, le rôle Habitué débloque le salon #salon-privé et permet de participer aux tirages au sort mensuels.',
          htmlContent: 'Hello Lina ! Oui, le rôle Habitué débloque le salon #salon-privé et permet de participer aux tirages au sort mensuels.',
          createdAt: ago(5 * HOUR),
        },
        {
          id: 'msg-t-147-3',
          authorId: lina.id,
          authorName: lina.displayName,
          authorAvatar: null,
          isStaff: false,
          content: 'Super, merci beaucoup pour la réponse rapide !',
          htmlContent: 'Super, merci beaucoup pour la réponse rapide !',
          createdAt: ago(4 * HOUR),
        },
      ],
    },
    {
      id: 'ticket-142',
      guildId: '900000000000000001',
      channelId: '900000000000000317',
      channelName: 'ticket-0142-tom',
      userId: tom.id,
      userTag: tom.username,
      userName: tom.displayName,
      userAvatar: null,
      status: 'CLOSED',
      claimedById: '900000000000000403',
      claimedBy: 'Zenox',
      claimedByAvatar: null,
      subject: 'Problème de rôle après validation du règlement',
      description: "J'ai accepté le règlement hier mais je n'ai toujours pas accès aux salons de la communauté.",
      createdAt: ago(2 * DAY),
      closedAt: ago(2 * DAY - 20),
      type: 'support',
      priority: 'LOW',
      messages: [
        {
          id: 'msg-t-142-1',
          authorId: tom.id,
          authorName: tom.displayName,
          authorAvatar: null,
          isStaff: false,
          content: "Bonjour, j'ai cliqué sur la réaction du règlement mais je n'ai pas eu le rôle Membre.",
          htmlContent: "Bonjour, j'ai cliqué sur la réaction du règlement mais je n'ai pas eu le rôle Membre.",
          createdAt: ago(2 * DAY),
        },
        {
          id: 'msg-t-142-2',
          authorId: '900000000000000403',
          authorName: 'Zenox',
          authorAvatar: null,
          isStaff: true,
          content: "C'est corrigé ! Il y avait un petit délai de synchro. Bon séjour parmi nous !",
          htmlContent: "C'est corrigé ! Il y avait un petit délai de synchro. Bon séjour parmi nous !",
          createdAt: ago(2 * DAY - 20),
        },
      ],
    },
  ];
}

type DemoTicket = ReturnType<typeof ticketsSeed>[number];

/**
 * Ligne de la boîte de réception (`InboxTicket`), tirée d'un ticket de démo.
 * Le centre de support lit des champs que la graine n'a pas (`sla`, `tags`,
 * `waitingOn`…) : ils se déduisent ici des messages, comme le fait l'API.
 */
type DemoMessage = { id: string; authorId: string; authorName: string; authorAvatar: string | null; isStaff: boolean; content: string; createdAt: string };

/**
 * Messages de démo au format que renvoie l'API (`DiscordConversation`) :
 * messages de l'API Discord et auteurs figés.
 */
export function demoConversation(messages: DemoMessage[]): DiscordConversation {
  const authors: DiscordConversation['authors'] = {};
  const apiMessages = messages.map((msg) => {
    authors[msg.authorId] ??= {
      displayName: msg.authorName,
      avatarUrl: msg.authorAvatar ?? `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(msg.authorId) % 6n)}.png`,
      bot: false,
      verified: false,
    };
    return {
      id: msg.id,
      channel_id: 'demo',
      type: 0,
      author: { id: msg.authorId, username: msg.authorName, global_name: msg.authorName, discriminator: '0', avatar: null },
      content: msg.content,
      timestamp: msg.createdAt,
      edited_timestamp: null,
      tts: false,
      mention_everyone: false,
      mentions: [],
      mention_roles: [],
      attachments: [],
      embeds: [],
      pinned: false,
    } as DiscordApiMessage;
  });
  return { messages: apiMessages, entities: {}, authors };
}

export function toInboxRow(ticket: DemoTicket, types: Array<{ id: string; label: string }>) {
  const last = (staff: boolean) => ticket.messages.filter((msg) => msg.isStaff === staff).at(-1)?.createdAt ?? null;
  const lastMessage = ticket.messages.at(-1);
  return {
    ...ticket,
    username: ticket.userName,
    reason: ticket.subject,
    claimedByName: ticket.claimedBy,
    transcriptId: null,
    ticketTypeLabel: types.find((type) => type.id === ticket.type)?.label ?? null,
    tags: [],
    firstResponseAt: ticket.messages.find((msg) => msg.isStaff)?.createdAt ?? null,
    lastMemberMessageAt: last(false),
    lastStaffMessageAt: last(true),
    waitingOn: ticket.status === 'CLOSED' || !lastMessage ? null : lastMessage.isStaff ? 'member' : 'staff',
    sla: { firstResponse: null, resolution: null, worst: null },
  };
}

function blacklistSeed() {
  const spammer = MEMBERS[MEMBERS.length - 1]!;
  return [
    { id: 'bl-1', userId: spammer.id, username: spammer.username, avatarUrl: null, reason: 'Tickets ouverts en boucle pour rien', expiresAt: new Date(Date.now() + 12 * 86_400_000).toISOString(), addedByTag: 'lena', allowReopen: false },
  ];
}

/** Forme de `ticketStatsService` côté bot. Durées en minutes. */
function ticketStats(days: number, timezone: string) {
  const dates = Array.from({ length: days }, (_, i) => new Date(Date.now() - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10));
  const wave = (i: number, base: number, amp: number) => Math.max(0, Math.round(base + amp * Math.sin(i * 0.9 + base)));
  const series = (shift: number) => ({
    created: dates.map((_, i) => wave(i + shift, 3, 2)),
    closed: dates.map((_, i) => wave(i + shift + 1, 3, 2)),
    firstResponse: dates.map((_, i) => 9 + wave(i + shift, 6, 5)),
    resolution: dates.map((_, i) => 180 + wave(i + shift, 120, 90)),
    satisfaction: dates.map((_, i) => (i % 3 === 0 ? null : 4 + (wave(i + shift, 5, 4) % 10) / 10)),
  });
  const current = series(0);
  const previous = series(7);
  const total = (list: number[]) => list.reduce((s, n) => s + n, 0);
  const created = total(current.created);
  const closed = total(current.closed);
  const staff = [MEMBERS[1]!, MEMBERS[2]!, ME];
  return {
    window: { days, from: dates[0], to: dates[dates.length - 1] },
    daily: { dates, current, previous },
    previous: { created: total(previous.created), closed: total(previous.closed), firstResponseMedian: 16, resolutionMedian: 290, satisfaction: 4.2 },
    timezone,
    volume: { created, closed, byDay: dates.map((date, i) => ({ date, created: current.created[i]!, closed: current.closed[i]! })) },
    firstResponse: { count: closed, median: 14, p90: 52 },
    resolution: { count: closed, median: 265, p90: 1_140 },
    sla: { configured: true, firstResponseMinutes: 30, resolutionHours: 24, firstResponseMet: 87, resolutionMet: 93 },
    satisfaction: { average: 4.3, count: 35, distribution: [1, 1, 4, 11, 18] },
    backlog: { active: 3, unassigned: 1, waitingStaff: 1, breached: 0, oldestActiveAt: ago(2 * DAY) },
    unanswered: { tickets: 2, reminders: 3 },
    agents: staff.map((user, i) => {
      const handled = Math.round(created * [0.45, 0.35, 0.2][i]!);
      return {
        userId: user.id,
        name: user.displayName,
        handled,
        closed: Math.max(0, handled - 1),
        firstResponse: { count: handled, median: 10 + i * 6, p90: 40 + i * 15 },
        resolution: { count: handled, median: 220 + i * 60, p90: 900 + i * 200 },
        rating: [4.6, 4.3, 4.1][i]!,
        ratings: 12 - i * 3,
        openNow: i === 2 ? 0 : 1,
        unanswered: i === 1 ? 1 : 0,
      };
    }),
    byType: [
      { label: 'Support & Questions', count: Math.round(created * 0.7), resolution: { count: 0, median: 180, p90: 700 } },
      { label: 'Signalement', count: Math.round(created * 0.3), resolution: { count: 0, median: 420, p90: 1_500 } },
    ],
    byTag: [],
  };
}

export function registerTicketsRoutes(): void {
  // GET /api/dashboard/guilds/:id/doing-lists/for/:source : aucune liste reliée dans la démo.
  route('GET', '/api/dashboard/guilds/:id/doing-lists/for/:source', () => ({ lists: [], items: [] }));

  // GET /api/dashboard/guilds/:id/tickets
  route('GET', '/api/dashboard/guilds/:id/tickets', ({ query }) => {
    const config = demoDb.get('tickets-config', () => ({
      ticketCategoryId: '900000000000000302',
      ticketStaffRoleId: role('Modérateur').id,
      ticketEmbedTitle: "Centre d'Assistance",
      ticketEmbedDesc: 'Clique sur un bouton ci-dessous pour ouvrir un ticket privé avec le staff.',
      ticketTypes: [
        { id: 'support', label: 'Support & Questions', emoji: '❓' },
        { id: 'report', label: 'Signalement', emoji: '🛡️' },
      ],
    }));

    const view = query.get('view') ?? 'open';
    const search = (query.get('q') ?? '').toLowerCase();
    const rows = demoDb
      .get('tickets-list', ticketsSeed)
      .map((ticket) => toInboxRow(ticket, config.ticketTypes))
      .filter((row) => {
        const closed = row.status === 'CLOSED';
        if (search && !`${row.reason} ${row.username}`.toLowerCase().includes(search)) return false;
        if (view === 'all') return true;
        if (view === 'closed') return closed;
        if (closed) return false;
        if (view === 'unassigned') return !row.claimedById;
        if (view === 'mine') return row.claimedById === ME.id;
        if (view === 'waiting_staff') return row.waitingOn === 'staff';
        // Aucun ticket de démo n'a d'échéance ni n'attend de validation.
        if (view === 'breached' || view === 'pending') return false;
        return true;
      });
    if (query.get('sort') === 'oldest') rows.reverse();

    return {
      tickets: rows,
      config,
      pagination: {
        limit: 50,
        offset: 0,
        hasMore: false,
        nextOffset: null,
      },
    };
  });

  route('GET', '/api/dashboard/guilds/:id/tickets/support-hours-auto', () => ({
    slots: [1, 2, 3, 4, 5].flatMap((day) => [{ day, from: '09:00', to: '12:00' }, { day, from: '14:00', to: '18:00' }]),
  }));

  // GET /api/dashboard/guilds/:id/tickets/config
  route('GET', '/api/dashboard/guilds/:id/tickets/config', () => {
    return demoDb.get('tickets-config', () => ({
      ticketCategoryId: '900000000000000302',
      ticketStaffRoleId: role('Modérateur').id,
      ticketEmbedTitle: "Centre d'Assistance",
      ticketEmbedDesc: 'Clique sur un bouton ci-dessous pour ouvrir un ticket privé avec le staff.',
      ticketTypes: [
        { id: 'support', label: 'Support & Questions', emoji: '❓' },
        { id: 'report', label: 'Signalement', emoji: '🛡️' },
      ],
    }));
  });

  // PATCH /api/dashboard/guilds/:id/tickets/config
  route('PATCH', '/api/dashboard/guilds/:id/tickets/config', ({ body }) => {
    return demoDb.update('tickets-config', () => ({}), (current) => ({ ...current, ...body }));
  });

  // GET /api/dashboard/guilds/:id/tickets/:ticketId
  route('GET', '/api/dashboard/guilds/:id/tickets/:ticketId', ({ params }) => {
    const list = demoDb.get('tickets-list', ticketsSeed);
    const ticket = list.find((t) => t.id === params.ticketId);
    if (!ticket) return new Response(JSON.stringify({ error: 'Ticket introuvable' }), { status: 404 });
    const typeLabels: Record<string, string> = { support: 'Support & Questions', report: 'Signalement', question: 'Question' };
    return {
      ticket: { ...ticket, reason: ticket.subject, username: ticket.userName, mode: 'CHANNEL', ticketTypeLabel: typeLabels[ticket.type] ?? null },
      channelName: ticket.channelName,
      ...demoConversation(ticket.messages || []),
    };
  });

  // POST /api/dashboard/guilds/:id/tickets/:ticketId/message
  route('POST', '/api/dashboard/guilds/:id/tickets/:ticketId/message', ({ params, body }) => {
    const content = body?.message || body?.content || '';
    const newMsg = {
      id: `msg-${Date.now()}`,
      authorId: ME.id,
      authorName: ME.displayName,
      authorAvatar: null,
      isStaff: true,
      content,
      htmlContent: content,
      createdAt: new Date().toISOString(),
    };

    demoDb.update('tickets-list', ticketsSeed, (list) => {
      const t = list.find((x) => x.id === params.ticketId);
      if (t) {
        t.messages = [...(t.messages || []), newMsg];
      }
      return list;
    });

    return { success: true, message: newMsg };
  });

  // POST /api/dashboard/guilds/:id/tickets/:ticketId/claim
  route('POST', '/api/dashboard/guilds/:id/tickets/:ticketId/claim', ({ params }) => {
    demoDb.update('tickets-list', ticketsSeed, (list) => {
      const t = list.find((x) => x.id === params.ticketId);
      if (t) {
        t.claimedById = ME.id;
        t.claimedBy = ME.displayName;
      }
      return list;
    });
    return { success: true };
  });

  // POST /api/dashboard/guilds/:id/tickets/:ticketId/close
  route('POST', '/api/dashboard/guilds/:id/tickets/:ticketId/close', ({ params }) => {
    demoDb.update('tickets-list', ticketsSeed, (list) => {
      const t = list.find((x) => x.id === params.ticketId);
      if (t) {
        t.status = 'CLOSED';
        t.closedAt = new Date().toISOString();
      }
      return list;
    });
    return { success: true };
  });

  // POST /api/dashboard/guilds/:id/tickets/:ticketId/reopen
  route('POST', '/api/dashboard/guilds/:id/tickets/:ticketId/reopen', ({ params }) => {
    demoDb.update('tickets-list', ticketsSeed, (list) => {
      const t = list.find((x) => x.id === params.ticketId);
      if (t) {
        t.status = 'OPEN';
        t.closedAt = null;
      }
      return list;
    });
    return { success: true };
  });

  // POST /api/dashboard/guilds/:id/tickets/:ticketId/rename
  route('POST', '/api/dashboard/guilds/:id/tickets/:ticketId/rename', ({ params, body }) => {
    const name = body?.name ?? '';
    demoDb.update('tickets-list', ticketsSeed, (list) => {
      const t = list.find((x) => x.id === params.ticketId);
      if (t && name) {
        t.channelName = name;
      }
      return list;
    });
    return { success: true };
  });

  // GET /api/dashboard/guilds/:id/tickets/macros
  route('GET', '/api/dashboard/guilds/:id/tickets/macros', () => ({ macros: [] }));

  // GET|POST|DELETE /api/dashboard/guilds/:id/tickets/blacklist
  route('GET', '/api/dashboard/guilds/:id/tickets/blacklist', () => ({ entries: demoDb.get('tickets-blacklist', blacklistSeed) }));
  route('POST', '/api/dashboard/guilds/:id/tickets/blacklist', ({ body }) => {
    const person = MEMBERS.find((m) => m.id === body?.userId);
    const entry = {
      id: `bl-${Date.now()}`,
      userId: String(body?.userId ?? ''),
      username: person?.username ?? String(body?.userId ?? ''),
      avatarUrl: null,
      reason: body?.reason || null,
      expiresAt: body?.durationDays ? new Date(Date.now() + Number(body.durationDays) * 86_400_000).toISOString() : null,
      addedByTag: ME.username,
      allowReopen: !!body?.allowReopen,
    };
    demoDb.update('tickets-blacklist', blacklistSeed, (list) => [entry, ...list.filter((e) => e.userId !== entry.userId)]);
    return { success: true, entry };
  });
  route('DELETE', '/api/dashboard/guilds/:id/tickets/blacklist/:userId', ({ params }) => {
    demoDb.update('tickets-blacklist', blacklistSeed, (list) => list.filter((e) => e.userId !== params.userId));
    return { success: true };
  });

  // GET /api/dashboard/guilds/:id/tickets/stats
  route('GET', '/api/dashboard/guilds/:id/tickets/stats', ({ query }) => ticketStats(Math.max(1, Number(query.get('days')) || 30), query.get('tz') ?? 'Europe/Paris'));

  // GET|PUT /api/dashboard/guilds/:id/tickets/signature
  route('GET', '/api/dashboard/guilds/:id/tickets/signature', () => ({ content: '', sendAsMe: false }));
  route('PUT', '/api/dashboard/guilds/:id/tickets/signature', () => ({ content: '', sendAsMe: false }));

  // GET /api/dashboard/guilds/:id/tickets/transcripts
  route('GET', '/api/dashboard/guilds/:id/tickets/transcripts', () => ({ transcripts: [] }));

  // GET /api/dashboard/guilds/:id/satisfaction
  route('GET', '/api/dashboard/guilds/:id/satisfaction', () => {
    const staff = [MEMBERS[1], MEMBERS[2], ME].filter(Boolean);
    const counts: Array<[number, number]> = [[5, 18], [4, 11], [3, 4], [2, 1], [1, 1]];
    const averages = [4.6, 4.3, 4.1];
    return {
      global: {
        averageRating: 4.3,
        totalResponses: 35,
        distribution: counts.map(([rating, count]) => ({ rating, count })),
        recent: staff.map((user, i) => ({
          rating: 5 - i,
          comment: i === 0 ? 'Réponse rapide, merci !' : null,
          userId: user.id,
          user,
          staffId: staff[(i + 1) % staff.length].id,
          staff: staff[(i + 1) % staff.length],
          createdAt: ago((i + 1) * DAY),
        })),
      },
      byStaff: staff.map((user, i) => ({
        staffId: user.id,
        staff: user,
        averageRating: averages[i],
        totalResponses: 12 - i * 3,
        commentCount: 0,
        recentComments: [],
      })),
    };
  });

  // GET /api/dashboard/guilds/:id/tickets/agents : les membres du staff à qui attribuer un ticket.
  route('GET', '/api/dashboard/guilds/:id/tickets/agents', () => ({
    agents: [ME, MEMBERS[1], MEMBERS[2]].filter(Boolean).map((person, i) => ({
      id: person.id,
      name: person.displayName,
      avatar: '',
      openTickets: 2 - (i % 2),
    })),
  }));

  // GET /api/dashboard/guilds/:id/satisfaction/trend?days=
  route('GET', '/api/dashboard/guilds/:id/satisfaction/trend', ({ query }) => {
    const days = Math.min(90, Math.max(7, Number(query.get('days')) || 30));
    const series = (offset: number) =>
      Array.from({ length: days }, (_, i) => {
        const count = (i * 7 + offset * 3) % 5;
        return {
          date: new Date(Date.now() - (days - i + offset * days) * 86_400_000).toISOString().slice(0, 10),
          count,
          average: count ? 3.6 + ((i + offset) % 5) * 0.3 : null,
          comments: count > 1 ? 1 : 0,
        };
      });
    const sum = (list: ReturnType<typeof series>) => {
      const rated = list.filter((d) => d.average !== null);
      return {
        count: list.reduce((n, d) => n + d.count, 0),
        average: rated.length ? Math.round((rated.reduce((n, d) => n + (d.average ?? 0), 0) / rated.length) * 10) / 10 : null,
        comments: list.reduce((n, d) => n + d.comments, 0),
      };
    };
    const current = series(0);
    const previous = series(1);
    return { current, previous, summary: { current: sum(current), previous: sum(previous) } };
  });

  // GET /api/dashboard/guilds/:id/satisfaction/reviews
  route('GET', '/api/dashboard/guilds/:id/satisfaction/reviews', ({ query }) => {
    const staff = [MEMBERS[1], MEMBERS[2], ME].filter(Boolean);
    const comments = ['Réponse rapide, merci !', null, 'Très clair, problème réglé.', null, 'Un peu long mais efficace.', 'Parfait, rien à redire.', null, 'Pas vraiment résolu, je reviendrai.'];
    const all = Array.from({ length: 24 }, (_, i) => {
      const user = MEMBERS[(i + 3) % MEMBERS.length];
      const by = staff[i % staff.length];
      return {
        rating: [5, 5, 4, 5, 3, 4, 2, 5][i % 8],
        staffId: by.id,
        userId: user.id,
        comment: comments[i % comments.length],
        createdAt: ago((i + 1) * 380),
        ticketId: `ticket-${140 - i}`,
        user,
        staff: by,
      };
    });
    const q = (query.get('q') ?? '').toLowerCase();
    const rating = Number(query.get('rating')) || null;
    const staffId = query.get('staffId');
    const list = all.filter(
      (r) =>
        (!rating || r.rating === rating) &&
        (!staffId || r.staffId === staffId) &&
        (query.get('commentsOnly') !== 'true' || r.comment) &&
        (!q || (r.comment ?? '').toLowerCase().includes(q)),
    );
    const limit = Number(query.get('limit')) || 20;
    const offset = Number(query.get('offset')) || 0;
    return { reviews: list.slice(offset, offset + limit), total: list.length, hasMore: offset + limit < list.length };
  });

  // GET /api/dashboard/guilds/:id/satisfaction/staff/:staffId/reviews
  route('GET', '/api/dashboard/guilds/:id/satisfaction/staff/:staffId/reviews', () => ({
    reviews: [],
    total: 0,
    hasMore: false,
  }));

  // GET /api/dashboard/guilds/:id/staff-server/channels
  route('GET', '/api/dashboard/guilds/:id/staff-server/channels', () => ({
    staffGuildId: null,
    staffGuildName: null,
    channels: [],
    voiceChannels: [],
    categories: [],
  }));
}
