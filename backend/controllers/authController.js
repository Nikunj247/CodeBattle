import User from '../models/User.js';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

function session(user) {
  return {
    _id: user._id,
    username: user.username,
    email: user.email,
    eloRating: user.eloRating,
    token: jwt.sign({ userId: user.id }, process.env.JWT_SECRET, { expiresIn: '24h' }),
  };
}

const clean = (value) => (typeof value === 'string' ? value.trim() : '');
export async function registerUser(req, res, next) {
  const username = clean(req.body.username);
  const email = clean(req.body.email).toLowerCase();
  const { password } = req.body;
  if (
    !/^[^\s<>]{2,32}$/u.test(username) ||
    email.length > 254 ||
    !/^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/.test(email)
  ) {
    return res.status(400).json({
      message: 'Enter a valid email and a 2–32 character username without spaces or angle brackets.',
    });
  }
  if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72) {
    return res
      .status(400)
      .json({ message: 'Use at least 8 characters and at most 72 bytes for your password.' });
  }
  try {
    const user = await User.create({ username, email, password: await bcrypt.hash(password, 10) });
    res.status(201).json(session(user));
  } catch (error) {
    if (error.code === 11000)
      return res.status(409).json({ message: 'Username or email already registered.' });
    next(error);
  }
}

export async function loginUser(req, res, next) {
  const username = clean(req.body.username);
  const { password } = req.body;
  if (!username || username.length > 256 || typeof password !== 'string' || !password) {
    return res.status(400).json({ message: 'Enter your username and password.' });
  }
  try {
    const user = await User.findOne({ username }).select('+password');
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ message: 'Invalid username or password.' });
    }
    res.json(session(user));
  } catch (error) {
    next(error);
  }
}
