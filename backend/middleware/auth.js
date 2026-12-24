import jwt from 'jsonwebtoken';
import User from '../models/User.js';

export const validId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);

export async function authenticate(token) {
  if (typeof token !== 'string' || token.length > 4096) return null;
  let claims;
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    return null;
  }
  if (!validId(claims?.userId) || !Number.isInteger(claims.exp)) return null;
  const user = await User.findById(claims.userId).select('username eloRating').lean();
  return user && { id: String(user._id), username: user.username, expires: claims.exp * 1000 };
}

export async function protect(req, res, next) {
  try {
    req.user = await authenticate(/^Bearer (\S+)$/i.exec(req.get('Authorization'))?.[1]);
    if (!req.user) return res.status(401).json({ message: 'Please sign in again.' });
    next();
  } catch (error) {
    next(error);
  }
}

export function ownerOnly(req, res, next) {
  if (!validId(req.params.userId)) return res.status(400).json({ message: 'Invalid user ID.' });
  if (req.user.id !== req.params.userId) return res.status(403).json({ message: 'Private profile.' });
  next();
}
