import express from 'express';
import Ball from '../models/Ball.js';
import Match from '../models/Match.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { simulator } from '../engine/simulator.js';
import { computeScorecard } from '../engine/scorecard.js';

const router = express.Router();

router.get('/', async (_req, res, next) => {
  try {
    const matches = await Match.find({}).sort({ _id: 1 }).lean();
    matches.sort((a, b) => (a._id === 'demo' ? -1 : b._id === 'demo' ? 1 : 0));
    const responseMatches = await Promise.all(matches.map(async (match) => {
      const balls = await Ball.find({
        matchId: match._id,
        cycleNumber: match.cycleNumber
      }).sort({ seq: 1 }).lean();
      const scorecard = balls.length || match.status === 'live'
        ? computeScorecard(balls, match.currentInnings)
        : match.scorecard;

      return {
        ...match,
        id: match._id,
        _id: match._id,
        scorecard
      };
    }));

    return res.status(200).json({ matches: responseMatches });
  } catch (error) {
    return next(error);
  }
});

router.get('/:id/balls', async (req, res, next) => {
  const since = req.query.since === undefined ? 0 : Number(req.query.since);
  if (!Number.isInteger(since) || since < 0) {
    return res.status(400).json({ error: 'since must be a non-negative integer' });
  }

  try {
    const balls = await Ball.find({ matchId: req.params.id, seq: { $gt: since } })
      .sort({ seq: 1 })
      .lean();
    return res.status(200).json({
      balls: balls.map((ball) => ({ ...ball, id: String(ball._id) }))
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/:id/simulate', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const result = await simulator.triggerAction(req.params.id, req.body?.action || 'ball');
    if (result?._id) {
      return res.status(200).json({
        ...result.toObject(),
        id: String(result._id)
      });
    }
    return res.status(200).json(result);
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    return next(error);
  }
});

export default router;
