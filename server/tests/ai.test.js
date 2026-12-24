import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app.js';
import { askMatch, buildMatchFacts, MATCH_REFUSAL, verifyNumbersGrounded } from '../src/ai/askMatch.js';
import { buildTemplateCommentary, generateAndBroadcastCommentary } from '../src/ai/commentary.js';
import { generateInningsSummary } from '../src/ai/inningsSummary.js';
import { generateText } from '../src/ai/router.js';
import Ball from '../src/models/Ball.js';
import InningsSummary from '../src/models/InningsSummary.js';
import Match from '../src/models/Match.js';
import { connectDB } from '../src/db.js';
import { seedDefaults } from '../src/seed.js';
import { clearBuffer, pushBall } from '../src/ws/ringBuffer.js';

let mongo;
let originalNodeEnv;
let originalGroqKey;
let originalGeminiKey;

function makeBall(overrides = {}) {
  return {
    matchId: 'demo',
    seq: 1,
    cycleNumber: 1,
    innings: 1,
    over: 0,
    ballInOver: 1,
    isLegal: true,
    runsOffBat: 4,
    extras: { type: null, runs: 0 },
    totalRuns: 4,
    isWicket: false,
    wicketType: null,
    batter: 'A. Batter',
    nonStriker: 'B. Batter',
    bowler: 'C. Bowler',
    commentary: '',
    scoreSnapshot: {
      runs: 4,
      wickets: 0,
      overs: 0.1,
      legalBalls: 1,
      runRate: 24
    },
    ...overrides
  };
}

beforeAll(async () => {
  originalNodeEnv = process.env.NODE_ENV;
  originalGroqKey = process.env.GROQ_API_KEY;
  originalGeminiKey = process.env.GEMINI_API_KEY;
  process.env.NODE_ENV = 'test';
  delete process.env.GROQ_API_KEY;
  delete process.env.GEMINI_API_KEY;
  mongo = await MongoMemoryServer.create();
  await connectDB(mongo.getUri());
});

beforeEach(async () => {
  clearBuffer('demo');
  await Promise.all([
    Ball.deleteMany({}),
    InningsSummary.deleteMany({})
  ]);
  await seedDefaults();
  await Match.updateOne(
    { _id: 'demo' },
    { $set: { currentInnings: 1, cycleNumber: 1, lastSeq: 0, scorecard: {} } }
  );
  delete app.locals.wsHub;
});

afterAll(async () => {
  delete app.locals.wsHub;
  await mongoose.disconnect();
  await mongo.stop();
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
  if (originalGroqKey === undefined) delete process.env.GROQ_API_KEY;
  else process.env.GROQ_API_KEY = originalGroqKey;
  if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = originalGeminiKey;
});

describe('grounded Ask the Match', () => {
  it('returns the top scorer and runs from stored balls', async () => {
    await Ball.create(makeBall({ runsOffBat: 34, totalRuns: 34 }));

    const response = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'Who is the top scorer?' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ answer: 'Top scorer is A. Batter with 34 runs.' });
  });

  it('answers from a completed match stored scorecard when ball history is unavailable', async () => {
    const response = await request(app)
      .post('/api/matches/nz-pak-odi/ask')
      .send({ question: 'Who is the top scorer?' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      answer: 'Top scorer is Devon Conway with 102 runs.'
    });
  });

  it('rejects hallucinated numbers and uses the grounded fallback', async () => {
    await Ball.create(makeBall({ runsOffBat: 34, totalRuns: 34 }));
    const facts = await buildMatchFacts('demo');
    const hallucinatedDraft = 'A. Batter scored 99 runs.';

    expect(verifyNumbersGrounded(hallucinatedDraft, facts)).toBe(false);
    await expect(askMatch('demo', 'Who is the top scorer?', {
      llmGenerator: async () => hallucinatedDraft
    })).resolves.toBe('Top scorer is A. Batter with 34 runs.');
  });

  it('refuses questions outside the recorded match feed', async () => {
    const response = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the weather at the stadium?' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ answer: MATCH_REFUSAL });
  });
});

describe('AI provider routing', () => {
  it('uses the task-specific Groq model and supported JSON mode', async () => {
    const savedEnvironment = {
      groqKey: process.env.GROQ_API_KEY,
      geminiKey: process.env.GEMINI_API_KEY,
      fastModel: process.env.GROQ_FAST_MODEL,
      smartModel: process.env.GROQ_SMART_MODEL
    };
    const fetchMock = vi.fn(async () => new Response(
      JSON.stringify({ choices: [{ message: { content: 'provider response' } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    ));
    vi.stubGlobal('fetch', fetchMock);
    process.env.GROQ_API_KEY = 'test-groq-key';
    process.env.GROQ_FAST_MODEL = 'fast-test-model';
    process.env.GROQ_SMART_MODEL = 'smart-test-model';
    delete process.env.GEMINI_API_KEY;

    try {
      await generateText({
        task: 'moderation',
        userPrompt: '{"text":"hello"}',
        jsonMode: true
      });
      await generateText({ task: 'ask', userPrompt: '{"question":"score"}' });

      const fastRequest = JSON.parse(fetchMock.mock.calls[0][1].body);
      const smartRequest = JSON.parse(fetchMock.mock.calls[1][1].body);
      expect(fastRequest.model).toBe('fast-test-model');
      expect(fastRequest.temperature).toBe(0.1);
      expect(fastRequest.response_format).toEqual({ type: 'json_object' });
      expect(smartRequest.model).toBe('smart-test-model');
      expect(smartRequest.temperature).toBe(0.1);
    } finally {
      vi.unstubAllGlobals();
      if (savedEnvironment.groqKey === undefined) delete process.env.GROQ_API_KEY;
      else process.env.GROQ_API_KEY = savedEnvironment.groqKey;
      if (savedEnvironment.geminiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = savedEnvironment.geminiKey;
      if (savedEnvironment.fastModel === undefined) delete process.env.GROQ_FAST_MODEL;
      else process.env.GROQ_FAST_MODEL = savedEnvironment.fastModel;
      if (savedEnvironment.smartModel === undefined) delete process.env.GROQ_SMART_MODEL;
      else process.env.GROQ_SMART_MODEL = savedEnvironment.smartModel;
    }
  });
});

describe('async commentary and innings summaries', () => {
  it('varies broadcast fallback phrases while grounding each in the delivery score', () => {
    expect(buildTemplateCommentary(makeBall({ seq: 2 }))).toContain('4/0');
    expect(buildTemplateCommentary(makeBall({
      seq: 2,
      runsOffBat: 6,
      totalRuns: 6,
      scoreSnapshot: { runs: 10, wickets: 0 }
    }))).toContain('10/0');
    expect(buildTemplateCommentary(makeBall({
      seq: 2,
      runsOffBat: 0,
      totalRuns: 0,
      isWicket: true,
      wicketType: 'caught',
      scoreSnapshot: { runs: 4, wickets: 1 }
    }))).toContain('4/1');
  });

  it('persists and broadcasts deterministic commentary without API keys', async () => {
    const ball = await Ball.create(makeBall());
    pushBall('demo', ball);
    const hub = {
      getConnectedCount: vi.fn(() => 1),
      broadcast: vi.fn()
    };
    const publishEvent = vi.fn();

    const commentary = await generateAndBroadcastCommentary({
      ball: ball.toObject(),
      hub,
      publishEvent
    });

    const savedBall = await Ball.findOne({ matchId: 'demo', seq: 1 }).lean();
    expect(commentary).toBe('A. Batter cracks C. Bowler away for four, taking the score to 4/0.');
    expect(savedBall.commentary).toBe(commentary);
    expect(savedBall.commentarySource).toBe('fallback');
    expect(hub.broadcast).toHaveBeenCalledWith('demo', {
      type: 'commentary',
      matchId: 'demo',
      seq: 1,
      commentary,
      commentarySource: 'fallback'
    });
    expect(publishEvent).toHaveBeenCalledWith('demo', {
      type: 'commentary',
      matchId: 'demo',
      seq: 1,
      commentary,
      commentarySource: 'fallback'
    });
  });

  it('persists and broadcasts AI commentary attribution', async () => {
    const ball = await Ball.create(makeBall({ seq: 2 }));
    pushBall('demo', ball);
    const hub = {
      getConnectedCount: vi.fn(() => 1),
      broadcast: vi.fn()
    };
    const publishEvent = vi.fn();
    const llmGenerator = vi.fn().mockResolvedValue('A. Batter drives it for four at 4/0.');

    await generateAndBroadcastCommentary({
      ball: ball.toObject(),
      hub,
      publishEvent,
      llmGenerator
    });

    expect(await Ball.findOne({ matchId: 'demo', seq: 2 }).lean())
      .toMatchObject({ commentarySource: 'ai' });
    expect(hub.broadcast).toHaveBeenCalledWith('demo', expect.objectContaining({
      type: 'commentary',
      seq: 2,
      commentarySource: 'ai'
    }));
    expect(publishEvent).toHaveBeenCalledWith('demo', expect.objectContaining({
      type: 'commentary',
      seq: 2,
      commentarySource: 'ai'
    }));
  });

  it('persists three fallback highlights and serves the summary route', async () => {
    await Ball.create([
      makeBall(),
      makeBall({
        seq: 2,
        ballInOver: 2,
        runsOffBat: 1,
        totalRuns: 1,
        batter: 'B. Batter',
        scoreSnapshot: {
          runs: 5,
          wickets: 0,
          overs: 0.2,
          legalBalls: 2,
          runRate: 15
        }
      })
    ]);
    const hub = { broadcast: vi.fn() };
    const publishEvent = vi.fn();

    const summary = await generateInningsSummary({
      matchId: 'demo',
      cycleNumber: 1,
      innings: 1,
      hub,
      publishEvent
    });
    const response = await request(app).get('/api/matches/demo/summaries');

    expect(summary.highlights).toHaveLength(3);
    expect(hub.broadcast).toHaveBeenCalledWith('demo', {
      type: 'innings_summary',
      summary: expect.objectContaining({ matchId: 'demo', cycleNumber: 1, innings: 1 })
    });
    expect(publishEvent).toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.body.summaries).toHaveLength(1);
    expect(response.body.summaries[0].highlights).toHaveLength(3);
  });
});
