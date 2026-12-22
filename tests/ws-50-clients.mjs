import assert from 'node:assert/strict';

const suppliedUrl = process.argv[2] || 'ws://localhost:4000/ws';
const wsUrl = new URL(suppliedUrl);
assert.ok(wsUrl.protocol === 'ws:' || wsUrl.protocol === 'wss:', 'WS_URL must use ws:// or wss://');
const WebSocketClient = globalThis.WebSocket;
assert.ok(WebSocketClient, 'Node.js 22 or newer with the global WebSocket API is required');

const clientCount = 50;
const reconnectCount = 10;
const checks = [];
const clients = [];

function buildUrl(matchId, since) {
  const url = new URL(wsUrl);
  url.searchParams.set('matchId', matchId);
  if (since !== undefined) url.searchParams.set('since', String(since));
  else url.searchParams.delete('since');
  return url.toString();
}

function apiUrl(path) {
  const protocol = wsUrl.protocol === 'wss:' ? 'https:' : 'http:';
  return new URL(path, `${protocol}//${wsUrl.host}`).toString();
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitUntil(predicate, timeoutMs, description) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await delay(50);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

function createClient({ phase, since } = {}) {
  const client = {
    phase: phase || 'initial',
    socket: undefined,
    initialBalls: [],
    reconnectBalls: [],
    openPromise: undefined
  };
  const socket = new WebSocketClient(buildUrl('demo', since));
  client.socket = socket;
  client.openPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket connection timed out')), 15_000);
    socket.addEventListener('open', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('WebSocket connection failed'));
    }, { once: true });
  });
  socket.addEventListener('message', (event) => {
    let frame;
    try {
      frame = JSON.parse(event.data);
    } catch {
      return;
    }
    if (frame.type !== 'ball' || !Number.isFinite(Number(frame.seq))) return;
    const ball = { seq: Number(frame.seq), ts: frame.ts, receivedAt: Date.now() };
    if (client.phase === 'initial') client.initialBalls.push(ball);
    else if (client.phase === 'reconnect') client.reconnectBalls.push(ball);
  });
  clients.push(client);
  return client;
}

async function closeClient(client) {
  const socket = client?.socket;
  if (!socket || socket.readyState === WebSocketClient.CLOSED) return;
  if (socket.readyState === WebSocketClient.CONNECTING) {
    try {
      await client.openPromise;
    } catch {
      return;
    }
  }
  if (socket.readyState === WebSocketClient.CLOSED) return;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 3_000);
    socket.addEventListener('close', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
    try {
      socket.close(1000, 'load test complete');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

function commonInitialSequences() {
  if (!clients.length) return [];
  const common = new Set(clients[0].initialBalls.map((ball) => ball.seq));
  for (const client of clients.slice(1)) {
    const sequences = new Set(client.initialBalls.map((ball) => ball.seq));
    for (const sequence of common) {
      if (!sequences.has(sequence)) common.delete(sequence);
    }
  }
  return [...common].sort((a, b) => a - b);
}

async function fetchLatestSequence(since) {
  const url = new URL(apiUrl('/api/matches/demo/balls'));
  url.searchParams.set('since', String(since));
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  assert.equal(response.status, 200, `balls endpoint returned HTTP ${response.status}`);
  const payload = await response.json();
  assert.ok(Array.isArray(payload.balls), 'balls endpoint did not return a balls array');
  return payload.balls.reduce(
    (latest, ball) => Math.max(latest, Number(ball.seq) || 0),
    Number(since)
  );
}

function percentile(values, percentileValue) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil(percentileValue * sorted.length) - 1);
  return sorted[index];
}

async function run() {
  const startedAt = Date.now();
  let latency = { p50: NaN, p95: NaN, p99: NaN };
  let reconnectStatus = 'not run';

  try {
    for (let index = 0; index < clientCount; index += 1) createClient();
    await Promise.all(clients.map((client) => client.openPromise));
    checks.push({ result: 'PASS', check: '50 concurrent WebSocket connections', details: '' });

    await waitUntil(
      () => commonInitialSequences().length >= 2,
      60_000,
      'two live ball frames received by all 50 clients'
    );
    const measuredSequences = commonInitialSequences().slice(0, 2);
    const latencies = [];
    for (const client of clients) {
      for (const sequence of measuredSequences) {
        const ball = client.initialBalls.find((item) => item.seq === sequence);
        assert.ok(ball, `client missed measured sequence ${sequence}`);
        const emittedAt = Date.parse(ball.ts);
        assert.ok(Number.isFinite(emittedAt), `ball ${sequence} has an invalid ts`);
        latencies.push(Math.max(0, ball.receivedAt - emittedAt));
      }
    }
    latency = {
      p50: percentile(latencies, 0.50),
      p95: percentile(latencies, 0.95),
      p99: percentile(latencies, 0.99)
    };
    assert.ok(latency.p99 < 1_000, `p99 delivery latency was ${latency.p99}ms (limit: 1000ms)`);
    checks.push({
      result: 'PASS',
      check: 'live ball latency p99 < 1000ms',
      details: `p50 ${latency.p50}ms; p95 ${latency.p95}ms; p99 ${latency.p99}ms`
    });

    const disconnectedClients = clients.slice(clientCount - reconnectCount);
    await Promise.all(disconnectedClients.map(closeClient));
    const cursors = disconnectedClients.map((client) => (
      Math.max(...client.initialBalls.map((ball) => ball.seq))
    ));
    await delay(8_000);
    const sequenceAfterDisconnect = await fetchLatestSequence(Math.min(...cursors));

    for (let index = 0; index < disconnectedClients.length; index += 1) {
      const client = disconnectedClients[index];
      client.phase = 'reconnect';
      client.reconnectBalls = [];
      client.openPromise = undefined;
      const socket = new WebSocketClient(buildUrl('demo', cursors[index]));
      client.socket = socket;
      client.openPromise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('reconnect timed out')), 15_000);
        socket.addEventListener('open', () => {
          clearTimeout(timer);
          resolve();
        }, { once: true });
        socket.addEventListener('error', () => {
          clearTimeout(timer);
          reject(new Error('reconnect failed'));
        }, { once: true });
      });
      socket.addEventListener('message', (event) => {
        let frame;
        try {
          frame = JSON.parse(event.data);
        } catch {
          return;
        }
        if (frame.type === 'ball' && Number.isFinite(Number(frame.seq))) {
          client.reconnectBalls.push({ seq: Number(frame.seq), ts: frame.ts });
        }
      });
    }
    await Promise.all(disconnectedClients.map((client) => client.openPromise));

    const targetSequence = sequenceAfterDisconnect + 2;
    await waitUntil(
      () => disconnectedClients.every((client) => (
        client.reconnectBalls.some((ball) => ball.seq >= targetSequence)
      )),
      60_000,
      'two new live balls after reconnect'
    );

    const reconnectErrors = [];
    for (let index = 0; index < disconnectedClients.length; index += 1) {
      const client = disconnectedClients[index];
      const cursor = cursors[index];
      const sequences = client.reconnectBalls.map((ball) => ball.seq);
      const uniqueSequences = new Set(sequences);
      if (uniqueSequences.size !== sequences.length) {
        reconnectErrors.push(`client ${index + 1} received duplicate sequences`);
      }
      for (let item = 0; item < sequences.length; item += 1) {
        if (item > 0 && sequences[item] <= sequences[item - 1]) {
          reconnectErrors.push(`client ${index + 1} sequences are not strictly ascending`);
          break;
        }
      }
      if (sequences.length && sequences[0] !== cursor + 1) {
        reconnectErrors.push(
          `client ${index + 1} first replay was ${sequences[0]}, expected ${cursor + 1}`
        );
      }
      for (let item = 1; item < sequences.length; item += 1) {
        if (sequences[item] !== sequences[item - 1] + 1) {
          reconnectErrors.push(
            `client ${index + 1} has a gap between ${sequences[item - 1]} and ${sequences[item]}`
          );
          break;
        }
      }
      if (!sequences.some((sequence) => sequence >= targetSequence)) {
        reconnectErrors.push(`client ${index + 1} did not receive two post-reconnect live balls`);
      }
    }
    assert.deepEqual(reconnectErrors, []);
    reconnectStatus = `PASS (${reconnectCount} clients; no gaps or duplicates)`;
    checks.push({
      result: 'PASS',
      check: '8-second disconnect/reconnect replay',
      details: `${reconnectCount} clients resumed from their own lastSeq`
    });
  } catch (error) {
    checks.push({
      result: 'FAIL',
      check: 'WebSocket load and reconnect verification',
      details: error instanceof Error ? error.message : String(error)
    });
    reconnectStatus = 'FAIL';
  } finally {
    await Promise.all(clients.map(closeClient));
  }

  console.table(checks);
  console.log(
    `Latency: p50 ${Number.isFinite(latency.p50) ? `${latency.p50}ms` : 'n/a'}, `
      + `p95 ${Number.isFinite(latency.p95) ? `${latency.p95}ms` : 'n/a'}, `
      + `p99 ${Number.isFinite(latency.p99) ? `${latency.p99}ms` : 'n/a'}`
  );
  console.log(`Reconnect verification: ${reconnectStatus}`);
  console.log(`Duration: ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
  if (checks.some((entry) => entry.result === 'FAIL')) process.exitCode = 1;
}

run().catch((error) => {
  console.error('Load test failed unexpectedly:', error);
  process.exitCode = 1;
});
