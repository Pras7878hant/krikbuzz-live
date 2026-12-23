import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app.js';
import { connectDB } from '../src/db.js';
import { seedDefaults } from '../src/seed.js';
import User from '../src/models/User.js';

let mongo;

beforeAll(async () => {
  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.ADMIN_EMAIL = 'admin@example.com';
  process.env.ADMIN_PASSWORD = 'admin-password';
  mongo = await MongoMemoryServer.create();
  await connectDB(mongo.getUri());
});

beforeEach(async () => {
  await User.deleteMany({});
  await seedDefaults();
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe('authentication and role guards', () => {
  it('creates a fan and ignores an admin role in the signup payload', async () => {
    const response = await request(app)
      .post('/api/auth/signup')
      .send({ name: 'Fan User', email: 'fan@example.com', password: 'fan-pass', role: 'admin' });

    expect(response.status).toBe(201);
    expect(response.body.user).toEqual({
      id: expect.any(String),
      name: 'Fan User',
      email: 'fan@example.com',
      role: 'fan'
    });
    expect(response.body.token).toEqual(expect.any(String));
    expect(await bcrypt.compare('fan-pass', (await User.findOne({ email: 'fan@example.com' })).passwordHash))
      .toBe(true);
  });

  it('returns 409 for a duplicate signup email', async () => {
    const credentials = { name: 'Fan User', email: 'fan@example.com', password: 'fan-pass' };
    await request(app).post('/api/auth/signup').send(credentials);

    const response = await request(app).post('/api/auth/signup').send(credentials);

    expect(response.status).toBe(409);
  });

  it('logs in and returns a token and user', async () => {
    await request(app)
      .post('/api/auth/signup')
      .send({ name: 'Fan User', email: 'fan@example.com', password: 'fan-pass' });

    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: 'FAN@example.com', password: 'fan-pass' });

    expect(response.status).toBe(200);
    expect(response.body.token).toEqual(expect.any(String));
    expect(response.body.user).toEqual({
      id: expect.any(String),
      name: 'Fan User',
      email: 'fan@example.com',
      role: 'fan'
    });
  });

  it('signs into the same restricted demo fan account on repeat requests', async () => {
    const first = await request(app).post('/api/auth/demo');
    const second = await request(app).post('/api/auth/demo');

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body.user).toMatchObject({
      id: expect.any(String),
      name: 'Demo Fan',
      email: 'demo-fan@krikbuzz.live',
      role: 'fan'
    });
    expect(second.body.user.id).toBe(first.body.user.id);
    expect(first.body.token).toEqual(expect.any(String));
  });

  it('rejects a bad password', async () => {
    await request(app)
      .post('/api/auth/signup')
      .send({ name: 'Fan User', email: 'fan@example.com', password: 'fan-pass' });

    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: 'fan@example.com', password: 'wrong-password' });

    expect(response.status).toBe(401);
  });

  it('forbids a fan from simulating a match', async () => {
    const signup = await request(app)
      .post('/api/auth/signup')
      .send({ name: 'Fan User', email: 'fan@example.com', password: 'fan-pass' });

    const response = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${signup.body.token}`);

    expect(response.status).toBe(403);
  });

  it('rejects a missing token', async () => {
    const response = await request(app).post('/api/matches/demo/simulate');

    expect(response.status).toBe(401);
  });

  it('allows an admin to simulate a match', async () => {
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });

    const response = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${login.body.token}`);

    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('admin');
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ matchId: 'demo', seq: 1 });
  });
});
