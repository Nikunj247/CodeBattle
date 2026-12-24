import express from 'express';
import User from '../models/User.js';
import { statsFor } from '../services/results.js';
import { protect, ownerOnly } from '../middleware/auth.js';

const router = express.Router();
router.use(protect);
router.get('/leaderboard', async (req, res, next) => {
  try {
    res.json(await User.find().select('username eloRating').sort({ eloRating: -1, _id: 1 }).limit(50).lean());
  } catch (error) {
    next(error);
  }
});

router.get('/:userId', ownerOnly, async (req, res, next) => {
  try {
    const profile = await User.findById(req.user.id).select('username eloRating solvedProblems').lean();
    if (!profile) return res.status(404).json({ message: 'User unavailable.' });
    res.json({ ...profile, ...(await statsFor(profile._id)) });
  } catch (error) {
    next(error);
  }
});

export default router;
