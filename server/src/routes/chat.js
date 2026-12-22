import express from 'express';
import Message from '../models/Message.js';
import { requireAuth } from '../middleware/auth.js';
import { chatRateLimit } from '../middleware/chatRateLimit.js';
import { moderateText } from '../ai/moderation.js';
import { publishEvent } from '../services/redisBus.js';

const router = express.Router();

router.get('/:id/chat', async (req, res, next) => {
  try {
    const messages = await Message.find({ matchId: req.params.id })
      .sort({ createdAt: -1, _id: -1 })
      .limit(50)
      .lean();
    return res.status(200).json({
      messages: messages.reverse().map((message) => ({
        ...message,
        id: String(message._id)
      }))
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/:id/chat', requireAuth, chatRateLimit, async (req, res, next) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text || text.length > 300) {
    return res.status(400).json({ error: 'Message must be between 1 and 300 characters' });
  }

  try {
    const moderation = await moderateText(text);
    if (!moderation.allowed) {
      return res.status(422).json({
        error: moderation.reason || 'Message blocked by moderation'
      });
    }

    const savedMessage = await Message.create({
      matchId: req.params.id,
      userId: req.user.id,
      userName: req.user.name,
      text
    });
    const message = {
      ...savedMessage.toObject(),
      id: String(savedMessage._id)
    };
    const payload = { type: 'chat', message };
    const wsHub = req.app.locals.wsHub;

    if (wsHub) {
      if (process.env.REDIS_URL) {
        await publishEvent(req.params.id, payload);
      } else {
        wsHub.broadcast(req.params.id, payload);
      }
    }

    return res.status(201).json({ message });
  } catch (error) {
    return next(error);
  }
});

export default router;
