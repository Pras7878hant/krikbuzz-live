import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const baseUrl = (process.argv[2] || 'http://localhost:4000').replace(/\/+$/, '');
const emailStem = `contract-${randomUUID()}`;
const password = `Krikbuzz-${randomUUID()}-safe`;
const primaryEmail = `${emailStem}@example.invalid`;
const rateLimitEmail = `${emailStem}-burst@example.invalid`;
const checks = [];
let fanToken;
let rateLimitToken;
let currentMatch;
let currentBalls = [];
let futurePrediction;

async function requestApi(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000)
  });
  const text = await response.text();
  let payload = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`Expected JSON from ${path}, received: ${text.slice(0, 120)}`);
    }
  }
  return { response, payload };
}

function assertStatus(result, expected) {
  assert.equal(
    result.response.status,
    expected,
    `expected HTTP ${expected}, received HTTP ${result.response.status}: ${JSON.stringify(result.payload)}`
  );
}

async function check(name, operation) {
  try {
    await operation();
    checks.push({ result: 'PASS', check: name, details: '' });
  } catch (error) {
    checks.push({
      result: 'FAIL',
      check: name,
      details: error instanceof Error ? error.message : String(error)
    });
  }
}

function assertAuthShape(payload, email) {
  assert.deepEqual(Object.keys(payload).sort(), ['token', 'user']);
  assert.equal(typeof payload.token, 'string');
  assert.deepEqual(Object.keys(payload.user).sort(), ['email', 'id', 'name', 'role']);
  assert.equal(payload.user.email, email);
  assert.equal(payload.user.role, 'fan');
}

async function loadCurrentSnapshot() {
  const [matchesResult, ballsResult] = await Promise.all([
    requestApi('/api/matches'),
    requestApi('/api/matches/demo/balls?since=0')
  ]);
  assertStatus(matchesResult, 200);
  assertStatus(ballsResult, 200);
  const match = matchesResult.payload.matches?.find(
    (item) => item.id === 'demo' || item._id === 'demo'
  );
  assert.ok(match, 'demo match was not returned');
  assert.ok(Array.isArray(ballsResult.payload.balls), 'balls must be an array');
  return { match, balls: ballsResult.payload.balls };
}

async function waitForLockableOver(timeoutMs = 35_000) {
  const startedAt = Date.now();
  let lastSnapshot;
  while (Date.now() - startedAt < timeoutMs) {
    lastSnapshot = await loadCurrentSnapshot();
    const cycleBalls = lastSnapshot.balls.filter(
      (ball) => Number(ball.cycleNumber) === Number(lastSnapshot.match.cycleNumber)
    );
    const innings = Number(lastSnapshot.match.currentInnings);
    const currentInningsBalls = cycleBalls.filter((ball) => Number(ball.innings) === innings);
    const earlierInningsBalls = cycleBalls.filter((ball) => Number(ball.innings) < innings);
    const candidates = currentInningsBalls.length ? currentInningsBalls : earlierInningsBalls;
    if (candidates.length) {
      candidates.sort((a, b) => Number(b.seq) - Number(a.seq));
      const ball = candidates[0];
      return { innings: Number(ball.innings), over: Number(ball.over) };
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error(
    `No started over became available within ${Math.round(timeoutMs / 1000)} seconds`
  );
}

async function createRateLimitFan() {
  const result = await requestApi('/api/auth/signup', {
    method: 'POST',
    body: { name: 'Contract Burst Fan', email: rateLimitEmail, password }
  });
  assertStatus(result, 201);
  assertAuthShape(result.payload, rateLimitEmail);
  rateLimitToken = result.payload.token;
}

async function main() {
  await check('GET /api/health returns the exact healthy contract', async () => {
    const result = await requestApi('/api/health');
    assertStatus(result, 200);
    assert.deepEqual(result.payload, { status: 'ok' });
  });

  await check('POST /api/auth/signup creates a fan account', async () => {
    const result = await requestApi('/api/auth/signup', {
      method: 'POST',
      body: { name: 'Contract Fan', email: primaryEmail, password, role: 'admin' }
    });
    assertStatus(result, 201);
    assertAuthShape(result.payload, primaryEmail);
    fanToken = result.payload.token;
  });

  await check('POST /api/auth/login returns a fan token', async () => {
    const result = await requestApi('/api/auth/login', {
      method: 'POST',
      body: { email: primaryEmail, password }
    });
    assertStatus(result, 200);
    assertAuthShape(result.payload, primaryEmail);
    fanToken = result.payload.token;
  });

  await check('fan is forbidden from POST /api/matches/demo/simulate', async () => {
    assert.ok(fanToken, 'signup or login did not provide a token');
    const result = await requestApi('/api/matches/demo/simulate', {
      method: 'POST',
      token: fanToken,
      body: { action: 'ball' }
    });
    assertStatus(result, 403);
  });

  await check('GET /api/matches includes the demo match', async () => {
    const result = await requestApi('/api/matches');
    assertStatus(result, 200);
    assert.ok(
      result.payload.matches?.some((match) => match.id === 'demo' || match._id === 'demo'),
      'matches response did not contain id "demo"'
    );
    currentMatch = result.payload.matches.find(
      (match) => match.id === 'demo' || match._id === 'demo'
    );
  });

  await check('GET /api/matches/demo/balls?since=0 returns a ball array', async () => {
    const result = await requestApi('/api/matches/demo/balls?since=0');
    assertStatus(result, 200);
    assert.deepEqual(Object.keys(result.payload), ['balls']);
    assert.ok(Array.isArray(result.payload.balls));
    currentBalls = result.payload.balls;
  });

  await check('future-over prediction is accepted', async () => {
    assert.ok(fanToken, 'signup or login did not provide a token');
    const snapshot = await loadCurrentSnapshot();
    currentMatch = snapshot.match;
    currentBalls = snapshot.balls;
    const cycleBalls = currentBalls.filter(
      (ball) => Number(ball.cycleNumber) === Number(currentMatch.cycleNumber)
        && Number(ball.innings) === Number(currentMatch.currentInnings)
    );
    cycleBalls.sort((a, b) => Number(b.seq) - Number(a.seq));
    const targetInnings = Number(currentMatch.currentInnings);
    const targetOver = cycleBalls.length
      ? Number(cycleBalls[0].over) + 2
      : 0;
    const result = await requestApi('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: targetInnings, over: targetOver, bucket: '6-10' }
    });
    assertStatus(result, 201);
    assert.equal(result.payload.prediction?.innings, targetInnings);
    assert.equal(result.payload.prediction?.over, targetOver);
    futurePrediction = { innings: targetInnings, over: targetOver };
  });

  await check('duplicate prediction for the same over returns 409', async () => {
    assert.ok(fanToken, 'signup or login did not provide a token');
    assert.ok(futurePrediction, 'future prediction was not created');
    const result = await requestApi('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { ...futurePrediction, bucket: '0-5' }
    });
    assertStatus(result, 409);
  });

  await check('prediction for a started or past over returns 409', async () => {
    assert.ok(fanToken, 'signup or login did not provide a token');
    const started = await waitForLockableOver();
    const result = await requestApi('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { ...started, bucket: '11+' }
    });
    assertStatus(result, 409);
  });

  await check('GET /api/matches/demo/leaderboard returns a leaderboard', async () => {
    const result = await requestApi('/api/matches/demo/leaderboard');
    assertStatus(result, 200);
    assert.ok(Array.isArray(result.payload.leaderboard));
  });

  await check('clean chat message returns 201', async () => {
    assert.ok(fanToken, 'signup or login did not provide a token');
    const result = await requestApi('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: `Contract matchday message ${randomUUID()}` }
    });
    assertStatus(result, 201);
    assert.equal(typeof result.payload.message?.text, 'string');
  });

  await check('abusive chat message is blocked with 422', async () => {
    assert.ok(fanToken, 'signup or login did not provide a token');
    const result = await requestApi('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'You are an idiot' }
    });
    assertStatus(result, 422);
  });

  await check('six rapid clean chat messages return 429 on the sixth', async () => {
    await createRateLimitFan();
    const firstFive = await Promise.all(Array.from({ length: 5 }, (_, index) => (
      requestApi('/api/matches/demo/chat', {
        method: 'POST',
        token: rateLimitToken,
        body: { text: `Contract burst message ${index + 1} ${randomUUID()}` }
      })
    )));
    for (const result of firstFive) assertStatus(result, 201);

    const sixth = await requestApi('/api/matches/demo/chat', {
      method: 'POST',
      token: rateLimitToken,
      body: { text: `Contract burst message 6 ${randomUUID()}` }
    });
    assertStatus(sixth, 429);
    const retryAfter = Number(sixth.response.headers.get('Retry-After'));
    assert.ok(Number.isInteger(retryAfter) && retryAfter > 0, 'Retry-After must be a positive integer');
  });

  await check('Ask the Match returns an answer for a grounded question', async () => {
    const result = await requestApi('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'Who is the top scorer?' }
    });
    assertStatus(result, 200);
    assert.deepEqual(Object.keys(result.payload), ['answer']);
    assert.equal(typeof result.payload.answer, 'string');
    assert.ok(result.payload.answer.trim());
  });

  await check('out-of-scope Ask the Match question returns the exact refusal', async () => {
    const result = await requestApi('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What is the weather at the stadium?' }
    });
    assertStatus(result, 200);
    assert.deepEqual(Object.keys(result.payload), ['answer']);
    assert.equal(
      result.payload.answer,
      "I can only answer questions using the live match data recorded so far, and that information isn't in the match feed."
    );
    assert.equal(/\b\d+(?:\.\d+)?\b/.test(result.payload.answer), false);
  });

  console.table(checks);
  const failed = checks.filter((entry) => entry.result === 'FAIL');
  console.log(`\n${checks.length - failed.length}/${checks.length} contract checks passed.`);
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Contract verification failed unexpectedly:', error);
  console.table(checks);
  process.exitCode = 1;
});
