import Problem from '../models/Problem.js';
import { validId } from '../middleware/auth.js';

export async function getProblems(req, res, next) {
  const ids = req.query.ids;
  const list = typeof ids === 'string' ? ids.split(',') : [];
  if (ids !== undefined && (!list.length || list.length > 3 || !list.every(validId))) {
    return res.status(400).json({ message: 'Invalid problem selection.' });
  }
  try {
    const fields =
      req.query.summary === '1'
        ? 'title difficulty topic topics'
        : 'title difficulty topic topics description starterCode';
    res.json(
      await Problem.find(list.length ? { _id: { $in: list } } : {})
        .select(fields)
        .lean(),
    );
  } catch (error) {
    next(error);
  }
}
