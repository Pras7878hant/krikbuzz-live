import WebSocket, { WebSocketServer } from 'ws';
import Ball from '../models/Ball.js';
import { onMessage } from '../services/redisBus.js';
import { getBallsSince, pushBall } from './ringBuffer.js';

const maxBufferedAmount = 1024 * 1024;
const maxChatBufferedAmount = 256 * 1024;
const heartbeatIntervalMs = 25_000;

function plainBall(ball) {
  return typeof ball?.toObject === 'function' ? ball.toObject() : ball;
}

function sendRaw(socket, raw, payload) {
  if (socket.readyState !== WebSocket.OPEN) return false;
  if (socket.bufferedAmount > maxBufferedAmount) {
    socket.close(1013, 'Connection backpressure');
    return false;
  }
  if (payload.type === 'chat' && socket.bufferedAmount > maxChatBufferedAmount) {
    return false;
  }

  try {
    socket.send(raw);
    return true;
  } catch (error) {
    console.error('WebSocket send error:', error);
    socket.terminate();
    return false;
  }
}

export function createWsHub(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  const rooms = new Map();

  function removeSocket(socket) {
    const room = rooms.get(socket.matchId);
    if (!room) return;
    room.delete(socket);
    if (!room.size) rooms.delete(socket.matchId);
  }

  function broadcast(matchId, payload) {
    const room = rooms.get(matchId);
    if (!room?.size) return 0;

    const raw = JSON.stringify(payload);
    const sequence = payload.type === 'ball' ? Number(payload.seq) : null;
    let sent = 0;

    for (const socket of room) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      if (socket.state === 'REPLAYING') {
        socket.pendingLive.push(payload);
        continue;
      }
      if (Number.isSafeInteger(sequence) && sequence <= socket.lastSentSeq) continue;
      if (sendRaw(socket, raw, payload)) {
        if (Number.isSafeInteger(sequence)) socket.lastSentSeq = sequence;
        sent += 1;
      }
    }
    return sent;
  }

  const unsubscribe = onMessage((matchId, payload) => {
    if (payload.type === 'ball') {
      const { type, ...ball } = payload;
      pushBall(matchId, ball);
    }
    broadcast(matchId, payload);
  });

  async function replaySocket(socket, since, replayRequested) {
    try {
      if (replayRequested) {
        const cached = getBallsSince(socket.matchId, since);
        const balls = cached.hit
          ? cached.balls
          : await Ball.find({ matchId: socket.matchId, seq: { $gt: since } })
            .sort({ seq: 1 })
            .lean();

        for (const item of balls) {
          if (item.seq <= socket.lastSentSeq) continue;
          const ball = plainBall(item);
          const payload = { type: 'ball', ...ball };
          if (!sendRaw(socket, JSON.stringify(payload), payload)) return;
          socket.lastSentSeq = item.seq;
        }
      }

      const pending = socket.pendingLive.splice(0);
      for (const payload of pending) {
        const sequence = payload.type === 'ball' ? Number(payload.seq) : null;
        if (Number.isSafeInteger(sequence) && sequence <= socket.lastSentSeq) continue;
        if (!sendRaw(socket, JSON.stringify(payload), payload)) return;
        if (Number.isSafeInteger(sequence)) socket.lastSentSeq = sequence;
      }
      socket.state = 'LIVE';
    } catch (error) {
      console.error('WebSocket replay error:', error);
      socket.close(1011, 'Replay failed');
    }
  }

  wss.on('connection', (socket, req) => {
    const requestUrl = new URL(req.url || '/ws', 'http://localhost');
    const matchId = requestUrl.searchParams.get('matchId') || 'demo';
    const sinceValue = requestUrl.searchParams.get('since');
    const since = sinceValue === null ? 0 : Number(sinceValue);

    if (
      !Number.isSafeInteger(since)
      || since < 0
      || (sinceValue !== null && sinceValue.trim() === '')
    ) {
      socket.close(1008, 'since must be a non-negative integer');
      return;
    }

    socket.matchId = matchId;
    socket.state = 'REPLAYING';
    socket.pendingLive = [];
    socket.lastSentSeq = since;
    socket.isAlive = true;
    socket.on('pong', () => {
      socket.isAlive = true;
    });

    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    rooms.get(matchId).add(socket);
    void replaySocket(socket, since, sinceValue !== null || since > 0);
  });

  wss.on('connection', (socket) => {
    socket.once('close', () => removeSocket(socket));
  });

  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (socket.readyState !== WebSocket.OPEN) {
        socket.terminate();
        continue;
      }
      if (socket.isAlive === false) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, heartbeatIntervalMs);
  heartbeat.unref();

  return {
    wss,
    broadcast,
    getConnectedCount(matchId) {
      const room = rooms.get(matchId);
      if (!room) return 0;
      return [...room].filter((socket) => socket.readyState === WebSocket.OPEN).length;
    },
    async close() {
      clearInterval(heartbeat);
      unsubscribe();
      for (const socket of wss.clients) socket.terminate();
      rooms.clear();
      await new Promise((resolve) => wss.close(resolve));
    }
  };
}
