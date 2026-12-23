import bcrypt from 'bcryptjs';
import express from 'express';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import User from '../models/User.js';

const router = express.Router();
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function createToken(user) {
  return jwt.sign({
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    role: user.role
  }, process.env.JWT_SECRET, { expiresIn: '7d' });
}

function publicUser(user) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role
  };
}

router.post('/signup', async (req, res, next) => {
  const { email, password, name } = req.body ?? {};
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const normalizedName = typeof name === 'string' ? name.trim() : '';

  if (
    !emailPattern.test(normalizedEmail)
    || typeof password !== 'string'
    || password.length < 6
    || !normalizedName
  ) {
    return res.status(400).json({ error: 'Valid name, email, and password are required' });
  }

  try {
    if (await User.exists({ email: normalizedEmail })) {
      return res.status(409).json({ error: 'Email is already registered' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await User.create({
      name: normalizedName,
      email: normalizedEmail,
      passwordHash,
      role: 'fan'
    });

    return res.status(201).json({
      token: createToken(user),
      user: publicUser(user)
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ error: 'Email is already registered' });
    }
    return next(error);
  }
});

router.post('/login', async (req, res, next) => {
  const { email, password } = req.body ?? {};
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

  if (!normalizedEmail || typeof password !== 'string') {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  try {
    const user = await User.findOne({ email: normalizedEmail });
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    return res.status(200).json({
      token: createToken(user),
      user: publicUser(user)
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/demo', async (_req, res, next) => {
  const email = 'demo-fan@krikbuzz.live';

  try {
    let user = await User.findOne({ email });
    if (!user) {
      try {
        user = await User.create({
          name: 'Demo Fan',
          email,
          passwordHash: await bcrypt.hash(randomBytes(32).toString('hex'), 10),
          role: 'fan'
        });
      } catch (error) {
        if (error?.code !== 11000) throw error;
        user = await User.findOne({ email });
      }
    }

    if (!user || user.role !== 'fan') {
      return res.status(409).json({ error: 'Demo fan sign-in is unavailable' });
    }

    return res.status(200).json({
      token: createToken(user),
      user: publicUser(user)
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
