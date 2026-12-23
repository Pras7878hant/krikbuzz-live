import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app.js';
import Ball from '../src/models/Ball.js';
import Match from '../src/models/Match.js';
import SimulatorLease from '../src/models/SimulatorLease.js';
import User from '../src/models/User.js';
import { connectDB } from '../src/db.js';
import { seedDefaults } from '../src/seed.js';
import { MatchSimulator } from '../src/engine/simulator.js';
import { computeRunRate, computeScorecard, formatOvers } from '../src/engine/scorecard.js';

describe('scorecard engine', () => {
  it('does not count wides or no-balls as legal deliveries', () => {
    const scorecard = computeScorecard([
      {
        innings: 1,
        over: 0,
        ballInOver: 1,
        isLegal: false,
        runsOffBat: 0,
        extras: { type: 'wd', runs: 1 },
        totalRuns: 1,
        batter: 'Batter',
        bowler: 'Bowler'
      },
      {
        innings: 1,
        over: 0,
        ballInOver: 1,
        isLegal: false,
        runsOffBat: 2,
        extras: { type: 'nb', runs: 1 },
        totalRuns: 3,
        batter: 'Batter',
        bowler: 'Bowler'
      },
      {
        innings: 1,
        over: 0,
        ballInOver: 1,
        isLegal: true,
        runsOffBat: 2,
        extras: { type: null, runs: 0 },
        totalRuns: 2,
        batter: 'Batter',
        bowler: 'Bowler'
      }
    ], 1);

    expect(scorecard.legalBalls).toBe(1);
    expect(scorecard.overs).toBe('0.1');
    expect(scorecard.runs).toBe(6);
    expect(scorecard.extras).toEqual({
      byes: 0,
      legByes: 0,
      wides: 1,
      noBalls: 1,
      penalty: 0,
      total: 2
    });
    expect(scorecard.bowling[0]).toMatchObject({ legalBalls: 1, overs: '0.1', runs: 6 });
  });

  it('formats overs and calculates run rate from legal balls', () => {
    expect(formatOvers(27)).toBe('4.3');
    expect(computeRunRate(54, 27)).toBe(12);
    expect(computeRunRate(54, 0)).toBe(0);
  });

  it('tracks wickets, batter figures, and bowler figures', () => {
    const scorecard = computeScorecard([
      {
        innings: 1, seq: 1, over: 0, isLegal: true, runsOffBat: 4, totalRuns: 4,
        batter: 'A', bowler: 'X'
      },
      {
        innings: 1, seq: 2, over: 0, isLegal: true, runsOffBat: 2, totalRuns: 2,
        batter: 'A', bowler: 'X'
      },
      {
        innings: 1, seq: 3, over: 0, isLegal: true, runsOffBat: 0, totalRuns: 0,
        isWicket: true, wicketType: 'caught', batter: 'B', bowler: 'X'
      },
      {
        innings: 1, seq: 4, over: 0, isLegal: true, runsOffBat: 6, totalRuns: 6,
        batter: 'A', bowler: 'Y'
      }
    ], 1);

    expect(scorecard).toMatchObject({ runs: 12, wickets: 1, legalBalls: 4, overs: '0.4' });
    expect(scorecard.batting).toEqual([
      { batter: 'A', runs: 12, balls: 3, fours: 1, sixes: 1, strikeRate: 400, out: false, notOut: true },
      { batter: 'B', runs: 0, balls: 1, fours: 0, sixes: 0, strikeRate: 0, out: true, notOut: false }
    ]);
    expect(scorecard.bowling).toEqual([
      { bowler: 'X', legalBalls: 3, overs: '0.3', runs: 6, wickets: 1, economy: 12 },
      { bowler: 'Y', legalBalls: 1, overs: '0.1', runs: 6, wickets: 0, economy: 36 }
    ]);
    expect(scorecard.overTotals).toEqual([{ over: 0, runs: 12, wickets: 1 }]);
    expect(scorecard.partnership).toEqual({ batters: ['A'], runs: 6, balls: 1 });
    expect(scorecard.extras).toEqual({
      byes: 0,
      legByes: 0,
      wides: 0,
      noBalls: 0,
      penalty: 0,
      total: 0
    });
  });
});

describe('match and simulator integration', () => {
  let mongo;

  beforeAll(async () => {
    process.env.JWT_SECRET = 'engine-test-secret';
    process.env.ADMIN_EMAIL = 'engine-admin@example.com';
    process.env.ADMIN_PASSWORD = 'engine-admin-password';
    mongo = await MongoMemoryServer.create();
    await connectDB(mongo.getUri());
  });

  beforeEach(async () => {
    await Promise.all([
      Ball.deleteMany({}),
      User.deleteMany({}),
      SimulatorLease.deleteMany({})
    ]);
    await seedDefaults();
    await Match.updateOne(
      { _id: 'demo' },
      {
        $set: {
          lastSeq: 0,
          cycleNumber: 1,
          currentInnings: 1,
          status: 'live',
          scorecard: {}
        }
      }
    );
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo.stop();
  });

  it('keeps sequence numbers increasing across innings and match cycles', async () => {
    const matchSimulator = new MatchSimulator({ oversPerInnings: 1, random: () => 0 });
    const emittedBalls = [];
    const overCompletions = [];
    const inningsEnds = [];
    matchSimulator.on('ball', (ball) => emittedBalls.push(ball.seq));
    matchSimulator.on('overComplete', (ball) => overCompletions.push(ball.seq));
    matchSimulator.on('inningsEnd', (event) => inningsEnds.push(event.innings));

    const generated = [];
    for (let index = 0; index < 13; index += 1) {
      generated.push(await matchSimulator.triggerAction('demo', 'ball'));
    }

    expect(generated.map((ball) => ball.seq)).toEqual(
      Array.from({ length: 13 }, (_value, index) => index + 1)
    );
    expect(generated[5].innings).toBe(1);
    expect(generated[6].innings).toBe(2);
    expect(generated[12]).toMatchObject({ seq: 13, cycleNumber: 2, innings: 1 });
    expect(emittedBalls).toEqual(generated.map((ball) => ball.seq));
    expect(overCompletions).toEqual([6, 12]);
    expect(inningsEnds).toEqual([1, 2]);
  });

  it('keeps illegal deliveries on the same ball-in-over number', async () => {
    const randomValues = [0.95, 0.985, 0];
    const matchSimulator = new MatchSimulator({
      random: () => randomValues.shift() ?? 0
    });

    const deliveries = [];
    for (let index = 0; index < 3; index += 1) {
      deliveries.push(await matchSimulator.triggerAction('demo', 'ball'));
    }

    expect(deliveries.map((ball) => ball.isLegal)).toEqual([false, false, true]);
    expect(deliveries.map((ball) => ball.ballInOver)).toEqual([1, 1, 1]);
  });

  it('supports pause, resume, and reset without resetting sequence numbers', async () => {
    const matchSimulator = new MatchSimulator({ intervalMs: 100000, random: () => 0 });
    const firstBall = await matchSimulator.triggerAction('demo', 'six');

    expect(await matchSimulator.triggerAction('demo', 'pause')).toEqual({ status: 'paused' });
    expect(await matchSimulator.triggerAction('demo', 'resume')).toEqual({ status: 'running' });
    expect(await matchSimulator.triggerAction('demo', 'pause')).toEqual({ status: 'paused' });
    expect(await matchSimulator.triggerAction('demo', 'reset')).toEqual({
      status: 'reset',
      cycleNumber: 2,
      lastSeq: firstBall.seq
    });

    const nextBall = await matchSimulator.triggerAction('demo', 'ball');
    await matchSimulator.stop();

    expect(nextBall).toMatchObject({ seq: firstBall.seq + 1, cycleNumber: 2, innings: 1 });
  });

  it('creates only one automatic interval when start is called concurrently', async () => {
    const matchSimulator = new MatchSimulator({ intervalMs: 100000 });
    const intervalSpy = vi.spyOn(globalThis, 'setInterval');

    try {
      await Promise.all([matchSimulator.start(), matchSimulator.start(), matchSimulator.start()]);
      expect(intervalSpy).toHaveBeenCalledTimes(1);
    } finally {
      await matchSimulator.stop();
      intervalSpy.mockRestore();
    }
  });

  it('allows only one simulator instance to generate scheduled balls', async () => {
    const first = new MatchSimulator();
    const second = new MatchSimulator();
    try {
      await Promise.all([first.runScheduledBall(), second.runScheduledBall()]);
      expect(await Ball.countDocuments({ matchId: 'demo' })).toBe(1);
      expect(await SimulatorLease.countDocuments({
        _id: 'demo',
        owner: { $in: [first.instanceId, second.instanceId] }
      })).toBe(1);
    } finally {
      await Promise.all([first.stop(), second.stop()]);
    }
  });

  it('returns the demo match with its live scorecard', async () => {
    const response = await request(app).get('/api/matches');

    expect(response.status).toBe(200);
    expect(response.body.matches.map((match) => match.id)).toEqual([
      'demo',
      'eng-sa-t20',
      'nz-pak-odi'
    ]);
    expect(response.body.matches).toContainEqual(expect.objectContaining({
      id: 'demo',
      _id: 'demo',
      status: 'live',
      lastSeq: 0,
      scorecard: expect.objectContaining({
        innings: 1,
        runs: 0,
        legalBalls: 0,
        extras: expect.objectContaining({ total: 0 }),
        overTotals: [],
        partnership: expect.objectContaining({ runs: 0, balls: 0 })
      })
    }));
    expect(response.body.matches[2]).toMatchObject({
      status: 'completed',
      scorecard: expect.objectContaining({
        runs: 289,
        wickets: 7,
        overs: '50.0',
        runRate: 5.78
      })
    });
    expect(response.body.matches[1].scorecard).toMatchObject({
      innings: 1,
      runs: 0,
      extras: expect.objectContaining({ total: 0 }),
      overTotals: [],
      partnership: { batters: [], runs: 0, balls: 0 }
    });
    expect(response.body.matches[2].scorecard.batting[7].notOut).toBe(true);
    expect(response.body.matches[2].scorecard).toMatchObject({
      extras: expect.objectContaining({ total: 0 }),
      overTotals: [],
      partnership: { batters: [], runs: 0, balls: 0 }
    });
  });

  it('includes computed scorecard details in the live match payload', async () => {
    await Ball.create([
      {
        matchId: 'demo', seq: 1, cycleNumber: 1, innings: 1, over: 0, ballInOver: 1,
        isLegal: false, extras: { type: 'wd', runs: 1 }, totalRuns: 1,
        batter: 'A. Batter', nonStriker: 'B. Batter', bowler: 'C. Bowler'
      },
      {
        matchId: 'demo', seq: 2, cycleNumber: 1, innings: 1, over: 0, ballInOver: 1,
        runsOffBat: 4, totalRuns: 4, batter: 'A. Batter', nonStriker: 'B. Batter', bowler: 'C. Bowler'
      },
      {
        matchId: 'demo', seq: 3, cycleNumber: 1, innings: 1, over: 0, ballInOver: 2,
        isWicket: true, batter: 'B. Batter', nonStriker: 'A. Batter', bowler: 'C. Bowler'
      }
    ]);

    const response = await request(app).get('/api/matches');
    const scorecard = response.body.matches[0].scorecard;

    expect(scorecard).toMatchObject({
      runs: 5,
      wickets: 1,
      extras: { wides: 1, total: 1 },
      overTotals: [{ over: 0, runs: 5, wickets: 1 }],
      partnership: { batters: [], runs: 0, balls: 0 }
    });
    expect(scorecard.batting[0]).toMatchObject({ batter: 'A. Batter', notOut: true });
  });

  it('returns balls after the requested sequence in ascending order', async () => {
    for (let seq = 1; seq <= 4; seq += 1) {
      await Ball.create({
        matchId: 'demo',
        seq,
        cycleNumber: 1,
        innings: 1,
        over: 0,
        ballInOver: seq,
        batter: 'Batter',
        bowler: 'Bowler'
      });
    }
    await Match.updateOne({ _id: 'demo' }, { $set: { lastSeq: 4 } });

    const response = await request(app).get('/api/matches/demo/balls?since=2');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      balls: expect.arrayContaining([
        expect.objectContaining({ seq: 3 }),
        expect.objectContaining({ seq: 4 })
      ])
    });
    expect(response.body.balls.map((ball) => ball.seq)).toEqual([3, 4]);
  });

  it('persists and returns admin-triggered sixes and wickets', async () => {
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
    const authorization = `Bearer ${login.body.token}`;

    const sixResponse = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', authorization)
      .send({ action: 'six' });
    const wicketResponse = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', authorization)
      .send({ action: 'wicket' });

    expect(login.status).toBe(200);
    expect(sixResponse.status).toBe(200);
    expect(sixResponse.body).toMatchObject({
      matchId: 'demo',
      seq: 1,
      runsOffBat: 6,
      totalRuns: 6,
      isWicket: false
    });
    expect(wicketResponse.status).toBe(200);
    expect(wicketResponse.body).toMatchObject({
      matchId: 'demo',
      seq: 2,
      isWicket: true,
      wicketType: expect.stringMatching(/^(bowled|caught|lbw)$/)
    });
    expect(await Ball.countDocuments({ matchId: 'demo' })).toBe(2);
  });
});
