import express from 'express';
import Match from '../models/Match.js';
import User from '../models/User.js';
import { protect, ownerOnly } from '../middleware/auth.js';

const router = express.Router();
router.use('/:userId', protect, ownerOnly);

router.get('/:userId/solved', async (req, res, next) => {
  try {
    const user = await User.findById(req.user.id).select('solvedProblems').lean();
    res.json(user?.solvedProblems ?? []);
  } catch (error) {
    next(error);
  }
});

router.get('/:userId', async (req, res, next) => {
  try {
    const history = await Match.find({ players: req.user.id })
      .sort({ createdAt: -1, _id: -1 })
      .limit(10)
      .populate('winner loser', 'username')
      .populate('problems', 'title')
      .lean();
    res.json(history);
  } catch (error) {
    next(error);
  }
});

export default router;
