import { createServer } from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import WebSocket from 'ws';
import app from '../src/app.js';
import Ball from '../src/models/Ball.js';
import Match from '../src/models/Match.js';
import { connectDB } from '../src/db.js';
import { simulator } from '../src/engine/simulator.js';
import { publishEvent, closeRedis } from '../src/services/redisBus.js';
import { clearBuffer, getBallsSince, pushBall } from '../src/ws/ringBuffer.js';
import { createWsHub } from '../src/ws/hub.js';

delete process.env.REDIS_URL;

function toPlainBall(ball) {
  return typeof ball.toObject === 'function' ? ball.toObject() : ball;
}

function handleSimulatorBall(ball) {
  const savedBall = toPlainBall(ball);
  const payload = { type: 'ball', ...savedBall };
  pushBall(savedBall.matchId, savedBall);
  hub.broadcast(savedBall.matchId, payload);
}

function openSocket(url) {
  const socket = new WebSocket(url);
  const opened = new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  return { socket, opened };
}

function collectMessages(socket, count, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const messages = [];
    const timer = setTimeout(() => {
      socket.off('message', onMessage);
      reject(new Error(`Timed out after receiving ${messages.length} of ${count} messages`));
    }, timeoutMs);

    function onMessage(raw) {
      messages.push(JSON.parse(raw.toString()));
      if (messages.length === count) {
        clearTimeout(timer);
        socket.off('message', onMessage);
        resolve(messages);
      }
    }

    socket.on('message', onMessage);
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.once('close', () => {
      clearTimeout(timer);
      reject(new Error('WebSocket closed before receiving expected messages'));
    });
  });
}

async function closeSocket(socket) {
  if (socket.readyState === WebSocket.CLOSED) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      socket.terminate();
      resolve();
    }, 500);
    socket.once('close', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.close();
  });
}

async function saveBall(seq) {
  return Ball.create({
    matchId: 'demo',
    seq,
    cycleNumber: 1,
    innings: 1,
    over: Math.floor((seq - 1) / 6),
    ballInOver: ((seq - 1) % 6) + 1,
    batter: 'Batter',
    bowler: 'Bowler'
  });
}

let mongo;
let server;
let hub;
let address;
let clients = [];

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await connectDB(mongo.getUri());
  await Match.updateOne(
    { _id: 'demo' },
    { $setOnInsert: { _id: 'demo', title: 'Demo', teams: { a: 'A', b: 'B' } } },
    { upsert: true }
  );
  server = createServer(app);
  hub = createWsHub(server);
  simulator.on('ball', handleSimulatorBall);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  address = `ws://127.0.0.1:${server.address().port}/ws`;
});

beforeEach(async () => {
  clients = [];
  clearBuffer('demo');
  await Ball.deleteMany({});
  await Match.updateOne(
    { _id: 'demo' },
    {
      $set: {
        lastSeq: 0,
        cycleNumber: 1,
        currentInnings: 1,
        scorecard: {},
        status: 'live'
      }
    }
  );
});

afterEach(async () => {
  await Promise.all(clients.map(closeSocket));
});

afterAll(async () => {
  simulator.off('ball', handleSimulatorBall);
  await simulator.stop();
  await hub.close();
  await new Promise((resolve) => server.close(resolve));
  await closeRedis();
  await mongoose.disconnect();
  await mongo.stop();
  clearBuffer('demo');
});

describe('WebSocket ring buffer', () => {
  it('keeps the latest 500 balls sorted and reports cache coverage', () => {
    for (let seq = 501; seq >= 1; seq -= 1) {
      pushBall('demo', { seq, matchId: 'demo' });
    }

    const miss = getBallsSince('demo', 0);
    const hit = getBallsSince('demo', 1);

    expect(miss).toEqual({ hit: false });
    expect(hit.hit).toBe(true);
    expect(hit.balls).toHaveLength(500);
    expect(hit.balls[0].seq).toBe(2);
    expect(hit.balls[499].seq).toBe(501);

    clearBuffer('demo');
    expect(getBallsSince('demo', 0)).toEqual({ hit: false });
  });
});

describe('WebSocket hub', () => {
  it('fans a simulator ball out to 50 concurrent clients within one second', async () => {
    const connections = Array.from({ length: 50 }, () => openSocket(`${address}?matchId=demo`));
    clients = connections.map(({ socket }) => socket);
    await Promise.all(connections.map(({ opened }) => opened));
    const messages = clients.map((socket) => collectMessages(socket, 1, 1000));

    const ball = await simulator.triggerAction('demo', 'six');
    const received = await Promise.all(messages);

    expect(received).toHaveLength(50);
    expect(received.every(([message]) => (
      message.type === 'ball' && message.seq === ball.seq
    ))).toBe(true);
  });

  it('uses the local fan-out callback when Redis is not configured', async () => {
    const { socket, opened } = openSocket(`${address}?matchId=demo`);
    clients = [socket];
    const received = collectMessages(socket, 1);
    await opened;

    await publishEvent('demo', {
      type: 'chat',
      message: { text: 'Local pub/sub fan-out' }
    });

    expect(await received).toEqual([
      { type: 'chat', message: { text: 'Local pub/sub fan-out' } }
    ]);
  });

  it('replays missed balls and flushes live balls without gaps or duplicates', async () => {
    for (let seq = 1; seq <= 5; seq += 1) await saveBall(seq);
    await Match.updateOne({ _id: 'demo' }, { $set: { lastSeq: 5 } });

    const messages = [];
    const { socket, opened } = openSocket(`${address}?matchId=demo&since=2`);
    clients = [socket];
    const received = collectMessages(socket, 5);
    hub.wss.once('connection', () => {
      hub.broadcast('demo', { type: 'ball', matchId: 'demo', seq: 6 });
      hub.broadcast('demo', { type: 'ball', matchId: 'demo', seq: 7 });
    });

    socket.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
    await opened;
    const result = await received;

    expect(result.map((message) => message.seq)).toEqual([3, 4, 5, 6, 7]);
    expect(new Set(result.map((message) => message.seq)).size).toBe(5);
    expect(messages.map((message) => message.seq)).toEqual([3, 4, 5, 6, 7]);
  });

  it('replays missed balls from the ring buffer when its range is complete', async () => {
    for (let seq = 1; seq <= 5; seq += 1) {
      const ball = await saveBall(seq);
      pushBall('demo', toPlainBall(ball));
    }

    const { socket, opened } = openSocket(`${address}?matchId=demo&since=2`);
    clients = [socket];
    const received = collectMessages(socket, 3);

    await opened;
    const result = await received;

    expect(result.map((message) => message.seq)).toEqual([3, 4, 5]);
  });

  it('falls back to MongoDB when the ring buffer is empty', async () => {
    for (let seq = 1; seq <= 5; seq += 1) await saveBall(seq);
    clearBuffer('demo');
    await Match.updateOne({ _id: 'demo' }, { $set: { lastSeq: 5 } });

    const { socket, opened } = openSocket(`${address}?matchId=demo&since=2`);
    clients = [socket];
    const received = collectMessages(socket, 3);

    await opened;
    const result = await received;

    expect(result.map((message) => message.seq)).toEqual([3, 4, 5]);
    expect(result.every((message) => message.type === 'ball')).toBe(true);
  });
});
