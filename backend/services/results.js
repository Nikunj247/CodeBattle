import mongoose from 'mongoose';
import User from '../models/User.js';
import Match from '../models/Match.js';

const calculateEarnedBadges = (totalMatches, wins, currentStreak, currentElo) => {
  const earned = [];
  if (wins >= 1) earned.push('first_blood');
  if (totalMatches >= 10) earned.push('veteran_1');
  if (totalMatches >= 50) earned.push('veteran_2');
  if (totalMatches >= 100) earned.push('veteran_3');
  if (currentStreak >= 3) earned.push('streak_3');
  if (currentStreak >= 5) earned.push('streak_5');
  if (currentStreak >= 10) earned.push('streak_10');
  if (currentStreak >= 20) earned.push('streak_20');
  if (currentElo >= 1150) earned.push('elo_silver');
  if (currentElo >= 1300) earned.push('elo_gold');
  if (currentElo >= 1450) earned.push('elo_platinum');
  if (currentElo >= 1600) earned.push('elo_diamond');
  if (currentElo >= 1750) earned.push('elo_champion');
  if (currentElo >= 2000) earned.push('elo_grand_champion');
  return earned;
};

// History is the source of truth, including matches from before counters existed.
export async function statsFor(id) {
  const cursor = Match.find({ players: id })
    .sort({ createdAt: -1, _id: -1 })
    .select('winner -_id')
    .lean()
    .cursor();
  let matchesPlayed = 0,
    wins = 0,
    currentStreak = 0;
  for await (const match of cursor) {
    if (String(match.winner) === String(id)) {
      if (matchesPlayed === currentStreak) currentStreak++;
      wins++;
    }
    matchesPlayed++;
  }
  return { matchesPlayed, wins, currentStreak };
}

export function ratingChange(winner, loser) {
  const expected = 1 / (1 + 10 ** ((loser - winner) / 400));
  return Math.max(1, Math.round(32 * (1 - expected)));
}

export async function recordRanked(room, winner, loser) {
  const stats = await statsFor(winner.userId);
  return mongoose.connection.transaction(async (session) => {
    const players = [winner.userId, loser.userId];
    const docs = await User.find({ _id: { $in: players } }).session(session);
    const [a, b] = players.map((id) => docs.find((doc) => doc.id === id));
    if (!a || !b) throw new Error('Player unavailable');
    const gain = ratingChange(a.eloRating, b.eloRating);
    const changes = { winnerGain: gain, loserLoss: -gain };
    await Match.create(
      [
        {
          roomId: room.id,
          players,
          winner: a._id,
          loser: b._id,
          problems: room.problemIds,
          eloChanges: changes,
        },
      ],
      { session },
    );
    const before = calculateEarnedBadges(stats.matchesPlayed, stats.wins, stats.currentStreak, a.eloRating);
    const after = calculateEarnedBadges(
      stats.matchesPlayed + 1,
      stats.wins + 1,
      stats.currentStreak + 1,
      a.eloRating + gain,
    );
    await User.updateOne({ _id: a._id }, { $inc: { eloRating: gain } }, { session });
    await User.updateOne({ _id: b._id }, { $inc: { eloRating: -gain } }, { session });
    return { ...changes, newlyUnlockedBadges: after.filter((badge) => !before.includes(badge)) };
  });
}
