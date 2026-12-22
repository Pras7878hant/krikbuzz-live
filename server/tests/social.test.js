import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app.js';
import Ball from '../src/models/Ball.js';
import Match from '../src/models/Match.js';
import Message from '../src/models/Message.js';
import Prediction from '../src/models/Prediction.js';
import User from '../src/models/User.js';
import { connectDB } from '../src/db.js';
import { resetRateLimits } from '../src/middleware/chatRateLimit.js';
import { seedDefaults } from '../src/seed.js';
import {
  bucketForRuns,
  getLeaderboard,
  scoreBucket,
  scoreOverPredictions
} from '../src/services/predictionScorer.js';

let mongo;

async function createFan(index = 1) {
  const response = await request(app)
    .post('/api/auth/signup')
    .send({
      name: `Fan ${index}`,
      email: `fan${index}@example.com`,
      password: 'fan-password'
    });
  return response.body;
}

beforeAll(async () => {
  process.env.JWT_SECRET = 'social-test-secret';
  process.env.ADMIN_EMAIL = 'social-admin@example.com';
  process.env.ADMIN_PASSWORD = 'social-admin-password';
  delete process.env.REDIS_URL;
  mongo = await MongoMemoryServer.create();
  await connectDB(mongo.getUri());
});

beforeEach(async () => {
  resetRateLimits();
  await Promise.all([
    Ball.deleteMany({}),
    Message.deleteMany({}),
    Prediction.deleteMany({}),
    User.deleteMany({})
  ]);
  await seedDefaults();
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
  app.locals.wsHub = { broadcast: vi.fn() };
});

afterAll(async () => {
  delete app.locals.wsHub;
  await mongoose.disconnect();
  await mongo.stop();
});

describe('over predictions', () => {
  it('accepts a prediction for a future over', async () => {
    const fan = await createFan();

    const response = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });

    expect(response.status).toBe(201);
    expect(response.body.prediction).toMatchObject({
      matchId: 'demo',
      userId: fan.user.id,
      userName: fan.user.name,
      cycleNumber: 1,
      innings: 1,
      over: 1,
      bucket: '6-10',
      status: 'pending'
    });
  });

  it('rejects a duplicate prediction for the same over', async () => {
    const fan = await createFan();
    const endpoint = '/api/matches/demo/predictions';
    const body = { innings: 1, over: 1, bucket: '0-5' };

    const first = await request(app)
      .post(endpoint)
      .set('Authorization', `Bearer ${fan.token}`)
      .send(body);
    const duplicate = await request(app)
      .post(endpoint)
      .set('Authorization', `Bearer ${fan.token}`)
      .send(body);

    expect(first.status).toBe(201);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toEqual({ error: 'Already predicted for this over' });
  });

  it('locks a prediction after the target over has started', async () => {
    const fan = await createFan();
    await Ball.create({
      matchId: 'demo',
      seq: 1,
      cycleNumber: 1,
      innings: 1,
      over: 0,
      ballInOver: 1,
      batter: 'Batter',
      bowler: 'Bowler'
    });

    const response = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 0, bucket: '0-5' });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      error: 'Over already started — predictions locked'
    });
  });

  it('rejects an invalid bucket', async () => {
    const fan = await createFan();

    const response = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '5-10' });

    expect(response.status).toBe(400);
  });
});

describe('prediction scoring and leaderboard', () => {
  it('scores exact, adjacent, and distant buckets and ranks users by points', async () => {
    expect(bucketForRuns(5)).toBe('0-5');
    expect(bucketForRuns(6)).toBe('6-10');
    expect(bucketForRuns(11)).toBe('11+');
    expect(scoreBucket('0-5', 5)).toBe(10);
    expect(scoreBucket('6-10', 5)).toBe(3);
    expect(scoreBucket('11+', 5)).toBe(0);

    const [exactUser, adjacentUser, distantUser] = await User.create([
      { name: 'Exact', email: 'exact@example.com', passwordHash: 'hash' },
      { name: 'Adjacent', email: 'adjacent@example.com', passwordHash: 'hash' },
      { name: 'Distant', email: 'distant@example.com', passwordHash: 'hash' }
    ]);
    await Prediction.create([
      {
        matchId: 'demo', userId: exactUser._id, userName: exactUser.name,
        cycleNumber: 1, innings: 1, over: 1, bucket: '0-5'
      },
      {
        matchId: 'demo', userId: adjacentUser._id, userName: adjacentUser.name,
        cycleNumber: 1, innings: 1, over: 1, bucket: '6-10'
      },
      {
        matchId: 'demo', userId: distantUser._id, userName: distantUser.name,
        cycleNumber: 1, innings: 1, over: 1, bucket: '11+'
      },
      {
        matchId: 'demo', userId: exactUser._id, userName: exactUser.name,
        cycleNumber: 1, innings: 1, over: 2, bucket: '6-10'
      }
    ]);

    const firstLeaderboard = await scoreOverPredictions({
      matchId: 'demo',
      cycleNumber: 1,
      innings: 1,
      over: 1,
      totalOverRuns: 5
    });
    const leaderboard = await scoreOverPredictions({
      matchId: 'demo',
      cycleNumber: 1,
      innings: 1,
      over: 2,
      totalOverRuns: 5
    });
    const response = await request(app).get('/api/matches/demo/leaderboard');

    expect(firstLeaderboard.map((user) => user.points)).toEqual([10, 3, 0]);
    expect(leaderboard).toEqual([
      expect.objectContaining({ userName: 'Exact', points: 13, exactHits: 1, totalPredictions: 2 }),
      expect.objectContaining({ userName: 'Adjacent', points: 3, exactHits: 0, totalPredictions: 1 }),
      expect.objectContaining({ userName: 'Distant', points: 0, exactHits: 0, totalPredictions: 1 })
    ]);
    expect(await getLeaderboard('demo')).toEqual(leaderboard);
    expect(response.status).toBe(200);
    expect(response.body.leaderboard.map((user) => user.userName)).toEqual([
      'Exact',
      'Adjacent',
      'Distant'
    ]);
  });
});

describe('moderated fan chat', () => {
  it('returns the latest 50 messages in chronological order', async () => {
    const fan = await createFan();
    const baseTime = Date.now();
    await Message.create(Array.from({ length: 55 }, (_value, index) => ({
      matchId: 'demo',
      userId: fan.user.id,
      userName: fan.user.name,
      text: `Message ${index}`,
      createdAt: new Date(baseTime + index * 1000)
    })));

    const response = await request(app).get('/api/matches/demo/chat');

    expect(response.status).toBe(200);
    expect(response.body.messages).toHaveLength(50);
    expect(response.body.messages[0].text).toBe('Message 5');
    expect(response.body.messages[49].text).toBe('Message 54');
  });

  it('persists and broadcasts a clean message', async () => {
    const fan = await createFan();
    const response = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'What a great finish!' });

    expect(response.status).toBe(201);
    expect(response.body.message).toMatchObject({
      matchId: 'demo',
      userId: fan.user.id,
      userName: fan.user.name,
      text: 'What a great finish!'
    });
    expect(await Message.countDocuments({ matchId: 'demo' })).toBe(1);
    expect(app.locals.wsHub.broadcast).toHaveBeenCalledWith(
      'demo',
      expect.objectContaining({
        type: 'chat',
        message: expect.objectContaining({ text: 'What a great finish!' })
      })
    );
  });

  it('blocks abusive text without persisting it', async () => {
    const fan = await createFan();
    const response = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'I will kill you' });

    expect(response.status).toBe(422);
    expect(response.body).toEqual({ error: 'Message blocked by moderation' });
    expect(await Message.countDocuments({ matchId: 'demo' })).toBe(0);
    expect(app.locals.wsHub.broadcast).not.toHaveBeenCalled();
  });

  it('rate limits the sixth message within ten seconds', async () => {
    const fan = await createFan();
    const responses = [];

    for (let index = 0; index < 6; index += 1) {
      responses.push(await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ text: `Live update ${index}` }));
    }

    expect(responses.slice(0, 5).every((response) => response.status === 201)).toBe(true);
    expect(responses[5].status).toBe(429);
    expect(responses[5].headers['retry-after']).toMatch(/^\d+$/);
    expect(responses[5].body).toEqual({ error: 'Rate limit exceeded' });
    expect(await Message.countDocuments({ matchId: 'demo' })).toBe(5);
  });
});
