import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app.js';
import PushSubscription from '../src/models/PushSubscription.js';
import { connectDB } from '../src/db.js';

let mongo;

async function createUser() {
  const response = await request(app)
    .post('/api/auth/signup')
    .send({
      name: 'Push Fan',
      email: 'push-fan@example.com',
      password: 'push-password'
    });
  return response.body;
}

beforeAll(async () => {
  process.env.JWT_SECRET = 'push-test-secret';
  delete process.env.REDIS_URL;
  mongo = await MongoMemoryServer.create();
  await connectDB(mongo.getUri());
});

beforeEach(async () => {
  await PushSubscription.deleteMany({});
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe('push notification routes', () => {
  it('returns the configured public VAPID key or null', async () => {
    const savedKeys = {
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY,
      subject: process.env.VAPID_SUBJECT
    };
    delete process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_SUBJECT;
    delete process.env.VAPID_PUBLIC_KEY;

    try {
      const missing = await request(app).get('/api/push/vapid-public-key');
      expect(missing.status).toBe(200);
      expect(missing.body).toEqual({ publicKey: null });

      process.env.VAPID_PUBLIC_KEY = 'test-public-key';
      const response = await request(app).get('/api/push/vapid-public-key');
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ publicKey: 'test-public-key' });
    } finally {
      if (savedKeys.publicKey === undefined) delete process.env.VAPID_PUBLIC_KEY;
      else process.env.VAPID_PUBLIC_KEY = savedKeys.publicKey;
      if (savedKeys.privateKey === undefined) delete process.env.VAPID_PRIVATE_KEY;
      else process.env.VAPID_PRIVATE_KEY = savedKeys.privateKey;
      if (savedKeys.subject === undefined) delete process.env.VAPID_SUBJECT;
      else process.env.VAPID_SUBJECT = savedKeys.subject;
    }
  });

  it('upserts and removes an authenticated push subscription', async () => {
    const user = await createUser();
    const endpoint = 'https://push.example.test/subscription';
    const subscription = {
      endpoint,
      matchId: 'demo',
      keys: { p256dh: 'public-key', auth: 'auth-key' }
    };
    const created = await request(app)
      .post('/api/push/subscribe')
      .set('Authorization', `Bearer ${user.token}`)
      .send(subscription);

    expect(created.status).toBe(201);
    expect(created.body).toEqual({ subscribed: true });

    const updated = await request(app)
      .post('/api/push/subscribe')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        ...subscription,
        keys: { p256dh: 'updated-public-key', auth: 'updated-auth-key' }
      });
    expect(updated.status).toBe(201);
    expect(await PushSubscription.countDocuments({ endpoint })).toBe(1);

    const stored = await PushSubscription.findOne({ endpoint }).lean();
    expect(stored.matchId).toBe('demo');
    expect(String(stored.userId)).toBe(user.user.id);
    expect(stored.keys).toEqual({ p256dh: 'updated-public-key', auth: 'updated-auth-key' });

    const removed = await request(app)
      .delete('/api/push/subscribe')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ endpoint });

    expect(removed.status).toBe(200);
    expect(removed.body).toEqual({ subscribed: false });
    await expect(PushSubscription.findOne({ endpoint })).resolves.toBeNull();
  });
});
