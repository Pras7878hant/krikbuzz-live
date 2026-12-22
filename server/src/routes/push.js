import express from 'express';
import PushSubscription from '../models/PushSubscription.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();

router.get('/vapid-public-key', (_req, res) => {
  return res.status(200).json({
    publicKey: process.env.VAPID_PUBLIC_KEY || null
  });
});

router.post('/subscribe', requireAuth, async (req, res, next) => {
  const { endpoint, keys, matchId = 'demo' } = req.body ?? {};
  if (
    typeof endpoint !== 'string'
    || !endpoint.trim()
    || typeof keys?.p256dh !== 'string'
    || !keys.p256dh.trim()
    || typeof keys?.auth !== 'string'
    || !keys.auth.trim()
    || typeof matchId !== 'string'
    || !matchId.trim()
  ) {
    return res.status(400).json({ error: 'A valid endpoint, keys, and matchId are required' });
  }

  try {
    await PushSubscription.findOneAndUpdate(
      { endpoint: endpoint.trim() },
      {
        $set: {
          keys: { p256dh: keys.p256dh.trim(), auth: keys.auth.trim() },
          matchId: matchId.trim(),
          userId: req.user.id
        }
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
    return res.status(201).json({ subscribed: true });
  } catch (error) {
    return next(error);
  }
});

router.delete('/subscribe', requireAuth, async (req, res, next) => {
  const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
  if (!endpoint) {
    return res.status(400).json({ error: 'A subscription endpoint is required' });
  }

  try {
    await PushSubscription.deleteOne({ endpoint, userId: req.user.id });
    return res.status(200).json({ subscribed: false });
  } catch (error) {
    return next(error);
  }
});

export default router;
