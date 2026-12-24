import { randomUUID, randomInt } from 'node:crypto';
import xss from 'xss';
import User from '../models/User.js';
import { authenticate } from '../middleware/auth.js';
import { compatible, validPreferences, sampleProblems, timeoutWinner } from '../services/matching.js';
import { recordRanked } from '../services/results.js';

const inviteCode = () =>
  randomInt(36 ** 6)
    .toString(36)
    .padStart(6, '0')
    .toUpperCase();
const points = { Easy: 100, Medium: 300, Hard: 500 };

export function handleSockets(io) {
  const queue = new Map(),
    invites = new Map(),
    rooms = new Map();
  // Reserve a player before asynchronous work so two tabs cannot start two games.
  const busy = new Set();
  const socketById = (id) => io.sockets.sockets.get(id);
  const fail = (socket, message) => socket?.emit('match_error', message);
  const active = (id) => [...rooms.values()].find((room) => room.players.some((p) => p.userId === id));

  async function finish(room, winner, details = {}) {
    if (room.finishing || !rooms.has(room.id)) return;
    room.finishing = true;
    clearTimeout(room.deadline);
    for (const player of room.players) clearTimeout(player.grace);
    const loser = room.players.find((p) => p !== winner);
    try {
      const changes =
        winner && !room.isPrivate ? await recordRanked(room, winner, loser) : { winnerGain: 0, loserLoss: 0 };
      io.to(room.id).emit('game_over', {
        ...details,
        ...changes,
        winnerId: winner?.socketId,
        isDraw: !winner,
        codes: Object.fromEntries(room.players.map((p) => [p.socketId, p.codes])),
      });
    } catch (error) {
      console.error('Result persistence failed', error.name);
      io.to(room.id).emit('match_error', 'Could not confirm the ranked result. Check your history.');
    } finally {
      io.in(room.id).socketsLeave(room.id);
      rooms.delete(room.id);
    }
  }

  function expire(room) {
    const winner = timeoutWinner(...room.players);
    return finish(room, winner, {
      isTimeoutWin: Boolean(winner),
      reason: winner
        ? 'Time expired. Highest score wins, then earliest last solve.'
        : 'Time expired with equal scores and times.',
    });
  }

  async function start(a, b, isPrivate) {
    const players = [a, b];
    for (const p of players) busy.add(p.userId);
    try {
      const problems = await sampleProblems(a.topic === 'All' ? b.topic : a.topic, a.questionCount);
      if (problems.length !== a.questionCount) {
        for (const p of players)
          fail(socketById(p.socketId), 'Not enough problems. Try another topic or format.');
        return;
      }
      if (players.some((p) => !socketById(p.socketId))) {
        for (const p of players) fail(socketById(p.socketId), 'Opponent disconnected. Please try again.');
        return;
      }
      const id = randomUUID(),
        duration = a.questionCount * 1800;
      const room = {
        id,
        duration,
        startTime: Date.now(),
        isPrivate,
        problems,
        problemIds: problems.map((p) => String(p._id)),
        players: players.map((p) => ({ ...p, solved: new Set(), score: 0, lastSolveTime: 0, codes: {} })),
      };
      rooms.set(id, room);
      room.deadline = setTimeout(() => expire(room), duration * 1000);
      for (const p of players) {
        const socket = socketById(p.socketId);
        socket.join(id);
        socket.emit('match_found', {
          roomId: id,
          problemIds: room.problemIds,
          startTime: room.startTime,
          duration,
        });
      }
    } catch {
      for (const p of players) fail(socketById(p.socketId), 'Could not prepare the match.');
    } finally {
      for (const p of players) busy.delete(p.userId);
    }
  }

  const tick = setInterval(() => {
    const now = Date.now();
    for (const [id, host] of invites) {
      if (now - host.joinTime >= 600000) {
        invites.delete(id);
        fail(socketById(host.socketId), 'Invitation expired.');
      }
    }
    for (const a of queue.values()) {
      for (const b of queue.values()) {
        if (!compatible(a, b, now)) continue;
        queue.delete(a.userId);
        queue.delete(b.userId);
        void start(a, b, false);
        break;
      }
    }
  }, 2000);

  io.use(async (socket, next) => {
    try {
      socket.data.user = await authenticate(socket.handshake.auth?.token);
      if (!socket.data.user) return next(new Error('Session expired'));
      next();
    } catch {
      next(new Error('Service unavailable'));
    }
  });

  io.on('connection', (socket) => {
    const { id: userId, username, expires } = socket.data.user;
    const sessionTimer = setTimeout(
      () => {
        socket.emit('session_expired');
        socket.disconnect(true);
      },
      Math.min(expires - Date.now(), 2147483647),
    );
    io.emit('online_count', io.engine.clientsCount);
    const player = (room) => room?.players.find((p) => p.userId === userId && p.socketId === socket.id);
    const unavailable = () =>
      busy.has(userId) ||
      active(userId) ||
      queue.has(userId) ||
      [...invites.values()].some((p) => p.userId === userId);
    let joining = null;
    let chats = [];
    const current = active(userId);
    const returning = current?.players.find((p) => p.userId === userId && p.grace);
    if (returning && !current.finishing) {
      clearTimeout(returning.grace);
      returning.grace = null;
      returning.socketId = socket.id;
      socket.join(current.id);
      socket.to(current.id).emit('battle_alert', { type: 'success', message: 'Opponent reconnected!' });
    }

    socket.on('join_room', (id) => {
      const room = rooms.get(id);
      const p = player(room);
      if (!p || room.finishing) return fail(socket, 'Invalid or expired match room.');
      socket.join(id);
      socket.emit('match_state', {
        problemIds: room.problemIds,
        solved: [...p.solved],
        startTime: room.startTime,
        duration: room.duration,
        isPrivate: room.isPrivate,
      });
    });

    socket.on('send_chat', (data) => {
      const room = rooms.get(data?.roomId);
      if (!player(room) || room.finishing || typeof data.message !== 'string' || data.message.length > 500)
        return;
      const message = xss(data.message.trim());
      if (!message) return;
      const now = Date.now();
      chats = chats.filter((t) => now - t < 5000);
      if (chats.length >= 3)
        return socket.emit('battle_alert', { type: 'danger', message: 'Wait before sending more messages.' });
      chats.push(now);
      socket.to(room.id).emit('receive_chat', { message, senderName: username, type: 'chat-opponent' });
    });

    socket.on('join_queue', async (prefs) => {
      if (joining || unavailable() || !validPreferences(prefs))
        return fail(socket, 'Check your preferences and other active games.');
      const request = Symbol();
      joining = request;
      try {
        const user = await User.findById(userId).select('eloRating').lean();
        if (joining !== request || !socket.connected) return;
        if (!user || unavailable()) return fail(socket, 'Already waiting or playing.');
        queue.set(userId, {
          userId,
          socketId: socket.id,
          eloRating: user.eloRating,
          questionCount: prefs.questionCount,
          topic: prefs.topic,
          joinTime: Date.now(),
        });
      } catch {
        fail(socket, 'Queue unavailable.');
      } finally {
        if (joining === request) joining = null;
      }
    });
    const leave = () => {
      joining = null;
      if (queue.get(userId)?.socketId === socket.id) queue.delete(userId);
    };
    socket.on('leave_queue', leave);
    socket.on('create_private_duel', (prefs) => {
      if (joining || unavailable() || !validPreferences(prefs))
        return fail(socket, 'Cancel your other game or invitation first.');
      let duelId = inviteCode();
      while (invites.has(duelId)) duelId = inviteCode();
      invites.set(duelId, {
        userId,
        socketId: socket.id,
        questionCount: prefs.questionCount,
        topic: prefs.topic,
        joinTime: Date.now(),
      });
      socket.emit('private_duel_created', { duelId });
    });
    socket.on('cancel_private_duel', (data) => {
      for (const [id, host] of invites) {
        if (host.socketId === socket.id && (!data?.duelId || data.duelId === id)) invites.delete(id);
      }
    });
    socket.on('join_private_duel', (data) => {
      const id = typeof data?.duelId === 'string' ? data.duelId.trim().toUpperCase() : '';
      const host = invites.get(id);
      if (!host || joining || unavailable() || host.userId === userId)
        return fail(socket, 'Invalid invite or already playing.');
      invites.delete(id);
      void start(host, { userId, socketId: socket.id, topic: host.topic }, true);
    });
    socket.on('forfeit_match', (data) => {
      const room = rooms.get(data?.roomId);
      const p = player(room);
      if (p)
        void finish(
          room,
          room.players.find((other) => other !== p),
          { isForfeit: true },
        );
    });
    socket.on('disconnect', () => {
      clearTimeout(sessionTimer);
      leave();
      for (const [id, p] of invites) if (p.socketId === socket.id) invites.delete(id);
      io.emit('online_count', io.engine.clientsCount);
      const room = active(userId);
      const p = player(room);
      if (!p || room.finishing) return;
      socket
        .to(room.id)
        .emit('battle_alert', { type: 'danger', message: 'Opponent disconnected. Waiting 60 seconds.' });
      p.grace = setTimeout(() => {
        const other = room.players.find((o) => o !== p);
        void finish(room, other.grace ? null : other, { isForfeit: true, reason: 'Connection lost.' });
      }, 60000);
    });
  });

  // The authenticated HTTP execution handler is the only caller. Recheck after judging.
  function attempt(userId, roomId, problemId) {
    const room = rooms.get(roomId);
    if (!room || room.finishing || Date.now() >= room.startTime + room.duration * 1000) return null;
    const p = room.players.find((o) => o.userId === userId);
    const index = room.problemIds.indexOf(problemId);
    if (!p || index < 0 || p.solved.has(problemId)) return null;
    return { room, p, problem: room.problems[index] };
  }

  async function accept(userId, roomId, problemId, code) {
    const entry = attempt(userId, roomId, problemId);
    if (!entry) return false;
    const { p, room, problem } = entry;
    p.codes[problemId] = code;
    p.solved.add(problemId);
    p.score += points[problem.difficulty];
    p.lastSolveTime = Date.now();
    if (p.solved.size === room.problemIds.length) await finish(room, p);
    else
      socketById(p.socketId)
        ?.to(roomId)
        .emit('battle_alert', { type: 'danger', message: 'Opponent solved ' + problem.title });
    return true;
  }

  return {
    attempt,
    accept,
    close() {
      clearInterval(tick);
      for (const room of rooms.values()) {
        clearTimeout(room.deadline);
        for (const p of room.players) clearTimeout(p.grace);
      }
      rooms.clear();
    },
  };
}
