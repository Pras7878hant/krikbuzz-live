import express from 'express';
import { requireAdmin, requireAuth } from '../middleware/auth.js';

const router = express.Router();

router.post('/:id/simulate', requireAuth, requireAdmin, (req, res) => {
  res.status(200).json({ ok: true, matchId: req.params.id });
});

export default router;
