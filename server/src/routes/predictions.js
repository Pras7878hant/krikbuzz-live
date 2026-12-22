import express from 'express';
import Ball from '../models/Ball.js';
import Match from '../models/Match.js';
import Prediction from '../models/Prediction.js';
import { requireAuth } from '../middleware/auth.js';
import { getLeaderboard } from '../services/predictionScorer.js';

const router = express.Router();
const validBuckets = new Set(['0-5', '6-10', '11+']);

router.post('/:id/predictions', requireAuth, async (req, res, next) => {
  const { innings, over, bucket } = req.body ?? {};
  if (
    !Number.isInteger(innings)
    || innings < 1
    || innings > 2
    || !Number.isInteger(over)
    || over < 0
    || !validBuckets.has(bucket)
  ) {
    return res.status(400).json({ error: 'Valid innings, over, and bucket are required' });
  }

  try {
    const match = await Match.findById(req.params.id).lean();
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const latestBall = await Ball.findOne({
      matchId: req.params.id,
      cycleNumber: match.cycleNumber,
      innings: match.currentInnings
    }).sort({ seq: -1 }).select({ over: 1 }).lean();
    const currentOver = latestBall?.over ?? 0;
    const currentOverStarted = Boolean(latestBall);

    if (
      innings < match.currentInnings
      || (
        innings === match.currentInnings
        && (over < currentOver || (over === currentOver && currentOverStarted))
      )
    ) {
      return res.status(409).json({ error: 'Over already started — predictions locked' });
    }

    const prediction = await Prediction.create({
      matchId: req.params.id,
      userId: req.user.id,
      userName: req.user.name,
      cycleNumber: match.cycleNumber,
      innings,
      over,
      bucket
    });

    return res.status(201).json({ prediction });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ error: 'Already predicted for this over' });
    }
    return next(error);
  }
});

router.get('/:id/leaderboard', async (req, res, next) => {
  try {
    const leaderboard = await getLeaderboard(req.params.id);
    return res.status(200).json({ leaderboard });
  } catch (error) {
    return next(error);
  }
});

export default router;
