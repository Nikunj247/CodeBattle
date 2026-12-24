import Problem from '../models/Problem.js';

export function compatible(a, b, now) {
  const range = (p) => Math.min(400, 50 + 5 * Math.floor((now - p.joinTime) / 1000));
  return (
    a.userId !== b.userId &&
    a.questionCount === b.questionCount &&
    (a.topic === b.topic || a.topic === 'All' || b.topic === 'All') &&
    Math.abs(a.eloRating - b.eloRating) <= Math.min(range(a), range(b))
  );
}

export function validPreferences(p) {
  return (
    [1, 2, 3].includes(p?.questionCount) &&
    typeof p.topic === 'string' &&
    p.topic.trim().length > 0 &&
    p.topic.length <= 80
  );
}

export async function sampleProblems(topic, count) {
  const base = topic === 'All' ? {} : { $or: [{ topic }, { topics: topic }] };
  const sample = async (difficulty) => {
    const query = difficulty ? { ...base, difficulty } : base;
    const [problem] = await Problem.aggregate([
      { $match: query },
      { $sample: { size: 1 } },
      { $project: { title: 1, difficulty: 1 } },
    ]);
    return problem;
  };
  if (count === 1) return [await sample()].filter(Boolean);
  const [easy, medium, hard] = await Promise.all(['Easy', 'Medium', 'Hard'].map(sample));
  if (count === 3) return [easy, medium, hard].filter(Boolean);
  if (!medium) return [];
  return (easy && (!hard || Math.random() < 0.5) ? [easy, medium] : [medium, hard]).filter(Boolean);
}

export function timeoutWinner(a, b) {
  if (a.score !== b.score) return a.score > b.score ? a : b;
  if (a.lastSolveTime === b.lastSolveTime) return null;
  return a.lastSolveTime < b.lastSolveTime ? a : b;
}
