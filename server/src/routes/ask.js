import express from 'express';
import InningsSummary from '../models/InningsSummary.js';
import { askMatch } from '../ai/askMatch.js';

const router = express.Router();

router.post('/:id/ask', async (req, res, next) => {
  const question = typeof req.body?.question === 'string'
    ? req.body.question.trim()
    : '';
  if (!question || question.length > 300) {
    return res.status(400).json({ error: 'Question must be between 1 and 300 characters' });
  }

  try {
    const answer = await askMatch(req.params.id, question);
    return res.status(200).json({ answer });
  } catch (error) {
    return next(error);
  }
});

router.get('/:id/summaries', async (req, res, next) => {
  try {
    const summaries = await InningsSummary.find({ matchId: req.params.id })
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();
    return res.status(200).json({ summaries });
  } catch (error) {
    return next(error);
  }
});

export default router;
