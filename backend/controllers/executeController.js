import axios from 'axios';
import Problem from '../models/Problem.js';
import User from '../models/User.js';
import { validId } from '../middleware/auth.js';

const LANGUAGE_IDS = { cpp: 54, java: 62 };
const verdicts = { 4: 'Wrong Answer', 5: 'Time Limit Exceeded', 6: 'Compilation Error' };
const inflight = new Set();

export function compose(problem, language, sourceCode) {
  const hiddenDriverCode = problem.driverCode ? problem.driverCode[language] : '';
  let finalCode = sourceCode;

  if (hiddenDriverCode) {
    if (language === 'java') {
      const importRegex = /import\s+[\w\.*]+;/g;
      const sourceImports = sourceCode.match(importRegex) || [];
      const driverImports = hiddenDriverCode.match(importRegex) || [];
      const cleanSource = sourceCode.replace(importRegex, '').trim();
      const cleanDriver = hiddenDriverCode.replace(importRegex, '').trim();
      const allImports = [...new Set([...sourceImports, ...driverImports])].join('\n');

      if (cleanDriver.includes('// {{USER_CODE}}')) {
        finalCode = `${allImports}\n\n${cleanDriver.replace('// {{USER_CODE}}', () => cleanSource)}`;
      } else {
        finalCode = `${allImports}\n\n${cleanSource}\n\n${cleanDriver}`;
      }
    } else if (language === 'cpp') {
      const includeRegex = /#include\s*[<"].*?[>"]/g;
      const sourceIncludes = sourceCode.match(includeRegex) || [];
      const driverIncludes = hiddenDriverCode.match(includeRegex) || [];
      const cleanSource = sourceCode.replace(includeRegex, '').trim();
      const cleanDriver = hiddenDriverCode.replace(includeRegex, '').trim();
      const allIncludes = [...new Set([...sourceIncludes, ...driverIncludes])].join('\n');

      if (cleanDriver.includes('// {{USER_CODE}}')) {
        finalCode = `${allIncludes}\n\n${cleanDriver.replace('// {{USER_CODE}}', () => cleanSource)}`;
      } else {
        finalCode = `${allIncludes}\n\n${cleanSource}\n\n${cleanDriver}`;
      }
    } else {
      finalCode = `${sourceCode}\n\n${hiddenDriverCode}`;
    }
  }

  return finalCode;
}

export async function executeCode(req, res, next) {
  const { problemId, sourceCode, language, isSubmit = false, roomId, mode = 'practice' } = req.body;
  const { matches } = req.app.locals;
  const userId = req.user.id;
  const reject = (http, output) => res.status(http).json({ success: false, status: 'Error', output });
  if (
    !validId(problemId) ||
    typeof language !== 'string' ||
    !Object.hasOwn(LANGUAGE_IDS, language) ||
    typeof sourceCode !== 'string' ||
    !sourceCode.trim() ||
    sourceCode.length > 15000 ||
    typeof isSubmit !== 'boolean' ||
    !['practice', 'ranked', 'private'].includes(mode)
  ) {
    return reject(400, 'Check problem, language and code (1–15,000 characters).');
  }
  const entry = roomId && matches.attempt(userId, roomId, problemId);
  if ((roomId !== undefined || mode !== 'practice') && !entry)
    return reject(409, 'Problem unavailable in this match.');
  if (inflight.has(userId)) return reject(429, 'Wait for your current run to finish.');
  if (!req.app.locals.judge && (!process.env.JUDGE0_HOST || !process.env.JUDGE0_API_KEY)) {
    return reject(503, 'Judge service is not configured.');
  }
  const judge = req.app.locals.judge || ((opts) => axios.request(opts));
  inflight.add(userId);
  try {
    const problem = await Problem.findById(problemId).lean();
    if (!problem) return reject(404, 'Problem not found.');
    if (!problem.driverCode?.[language] || !problem.testCases?.length) {
      return reject(422, 'No usable judge configuration for this problem.');
    }
    const finalCode = compose(problem, language, sourceCode);
    const testCasesToRun = isSubmit ? problem.testCases : problem.testCases.slice(0, 1);
    let maxTime = 0,
      maxMemory = 0,
      lastOutput = '';
    if (entry) entry.p.codes[problemId] = sourceCode;
    for (const testCase of testCasesToRun) {
      if (res.destroyed) return;
      const options = {
        method: 'POST',
        timeout: 12000,
        maxRedirects: 0,
        maxContentLength: 256000,
        url: `https://${process.env.JUDGE0_HOST}/submissions`,
        params: { base64_encoded: 'true', wait: 'true' },
        headers: {
          'content-type': 'application/json',
          'X-RapidAPI-Key': process.env.JUDGE0_API_KEY,
          'X-RapidAPI-Host': process.env.JUDGE0_HOST,
        },
        data: {
          language_id: LANGUAGE_IDS[language],
          source_code: Buffer.from(finalCode).toString('base64'),
          stdin: Buffer.from(testCase.input).toString('base64'),
          expected_output: Buffer.from(testCase.expectedOutput).toString('base64'),

          // === ANTI-CHEAT 2: STRICT TIMEOUTS & MEMORY LIMITS ===
          cpu_time_limit: 2.0, // Kill infinite loops after exactly 2 seconds
          memory_limit: 128000, // Max 128MB of RAM per execution
          wall_time_limit: 5.0, // Kill entirely if stuck for 5 seconds
        },
      };

      const response = await judge(options);
      const { status, time, memory } = response.data;

      const stdout = response.data.stdout
        ? Buffer.from(response.data.stdout, 'base64').toString('utf-8')
        : '';

      if (!Number.isInteger(status?.id) || status.id < 3 || status.id > 12) {
        return reject(502, 'Judge unavailable. Please retry.');
      }
      maxTime = Math.max(maxTime, Number(time) || 0);
      maxMemory = Math.max(maxMemory, Number(memory) || 0);
      lastOutput = stdout.slice(0, 4000);
      if (status.id !== 3) {
        const label = verdicts[status.id] || 'Runtime Error';
        let output = label;
        if (!isSubmit && status.id === 4) {
          output += '\nExpected: ' + testCase.expectedOutput + '\nYour output: ' + lastOutput;
        }
        if (status.id === 6 && response.data.compile_output) {
          output += '\n' + Buffer.from(response.data.compile_output, 'base64').toString().slice(0, 2000);
        }
        return res.json({ success: false, status: label, output });
      }
    }
    if (isSubmit) {
      if (entry && !(await matches.accept(userId, roomId, problemId, sourceCode))) {
        return reject(409, 'This match or problem has already finished.');
      }
      if (!entry?.room.isPrivate) {
        await User.updateOne({ _id: userId }, { $addToSet: { solvedProblems: problemId } });
      }
    }
    const output = isSubmit
      ? 'All ' + testCasesToRun.length + ' test cases passed.'
      : 'Input: ' + testCasesToRun[0].input + '\nYour output: ' + lastOutput;
    res.json({ success: true, status: 'Accepted', output, time: maxTime.toFixed(3), memory: maxMemory });
  } catch (error) {
    if (error.name === 'MongoServerError' || error.name === 'MongooseError') return next(error);
    return reject(502, 'Judge unavailable. Please retry.');
  } finally {
    inflight.delete(userId);
  }
}
