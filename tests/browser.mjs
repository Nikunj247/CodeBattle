import { chromium } from 'playwright-core';
import { startReplica } from '../backend/test/replica.js';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = await startReplica();
const env = {
  ...process.env,
  VITE_API_URL: 'http://localhost:5000/api',
  HOST: '127.0.0.1',
  PORT: '5000',
  MONGO_URI: db.uri,
  JWT_SECRET: randomBytes(32).toString('hex'),
  JUDGE0_HOST: '',
  JUDGE0_API_KEY: '',
  CLIENT_ORIGINS: 'http://127.0.0.1:5173',
};
const cwd = process.cwd();
const children = [];
let browser, page;
function start(folder, args) {
  const worker = spawn(process.execPath, args, {
    cwd: cwd + '/' + folder,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(worker);
  worker.stdout.on('data', (s) => {
    if (String(s).includes('listening')) console.log('API listening');
  });
  worker.stderr.on('data', (s) => console.log('server message', String(s).split('\n')[0].slice(0, 125)));
  return worker;
}
const url = 'http://127.0.0.1:5173';
const errors = [];
try {
  for (let i = 0; i < 2; i++)
    console.log(
      execFileSync(process.execPath, ['scripts/seed.js'], {
        cwd: cwd + '/backend',
        env,
        windowsHide: true,
        encoding: 'utf8',
      }).slice(0, 110),
    );
  const api = start('backend', ['server.js']);
  const client = start('frontend', [
    'node_modules/vite/bin/vite.js',
    process.argv.includes('dev') ? 'dev' : 'preview',
    '--host',
    '127.0.0.1',
    '--port',
    '5173',
    '--strictPort',
  ]);
  for (let i = 0; i < 40; i++) {
    try {
      await fetch('http://127.0.0.1:5000/');
      await fetch(url);
      break;
    } catch {
      await wait(500);
    }
  }
  if (api.exitCode !== null || client.exitCode !== null) throw new Error('Local service failed');
  assert.equal((await fetch('http://127.0.0.1:5000/')).status, 200);
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--disable-background-networking'],
  });
  mkdirSync('test-results', { recursive: true });
  async function register(name) {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    p.setDefaultTimeout(10000);
    p.on('pageerror', (e) => {
      errors.push(e.message.slice(0, 110));
      console.log('page error', errors.at(-1));
    });
    await p.route('**/*', (r) =>
      /^https?:\/\/(127\.0\.0\.1|localhost):/.test(r.request().url()) ? r.continue() : r.abort(),
    );
    await p.goto(url + '/dashboard');
    await p.waitForURL(url + '/');
    await p.getByRole('link', { name: 'Enter Arena', exact: true }).first().click();
    await p.getByPlaceholder('Username').fill(name);
    await p.getByPlaceholder('Email Address').fill(name + '@example.test');
    const pass = randomBytes(16).toString('hex');
    await p.getByPlaceholder('Password', { exact: true }).fill(pass);
    await p.getByPlaceholder('Confirm Password').fill(pass);
    await p.getByRole('button', { name: 'Create Account' }).click();
    await p.waitForURL('**/dashboard');
    await p.getByText('Create Duel Room').waitFor();
    return p;
  }
  page = await register('DemoCoder');
  console.log('signup OK');
  const widths = [320, 375, 390, 768, 1024, 1440];
  for (const route of ['', 'auth', 'dashboard', 'leaderboard', 'problems', 'contest', 'arena']) {
    await page.goto(url + '/' + route);
    if (route === 'arena') await page.setViewportSize({ width: 320, height: 850 });
    await page.waitForTimeout(450);
    if (route === 'arena') await page.locator('.monaco-editor').first().waitFor({ timeout: 25000 });
    for (const width of widths) {
      await page.setViewportSize({ width, height: width < 800 ? 850 : 900 });
      await wait(90);
      const overflow = await page.evaluate(() => [
        document.documentElement.scrollWidth - innerWidth,
        ...[...document.querySelectorAll('button,input,select,a')]
          .filter(
            (e) =>
              e.getBoundingClientRect().right > innerWidth + 2 &&
              !e.closest('.app-links, .w-0, .monaco-editor'),
          )
          .map((e) => e.tagName + ' ' + e.textContent.trim().slice(0, 20)),
      ]);
      assert.equal(overflow[0], 0, route + ' page overflow at ' + width);
      if (width === 320 || width === 1440)
        await page.screenshot({ path: 'test-results/' + (route || 'home') + width + '.png' });
    }
    console.log(route || 'home', 'six widths');
  }
  await page.getByLabel('Language').selectOption('java');
  await page.getByRole('button', { name: 'Run Code' }).click();
  await page.getByText(/Judge service is not configured/).waitFor();
  await page.goto(url + '/problems');
  await page.getByLabel('Search problems').fill('Two Sum');
  await page.getByText('Two Sum', { exact: true }).first().waitFor();
  await page.getByRole('button', { name: 'Solve', exact: true }).first().click();
  await page.waitForURL('**/arena?problemId=*');
  await page.getByRole('heading', { name: 'Two Sum', exact: true }).waitFor();
  await page.goto(url + '/contest');
  await page.waitForTimeout(450);
  await page.getByText('Start Matchmaking').click();
  await page.getByText('Cancel Search').click();
  await page.goto(url + '/dashboard');
  const rival = await register('DemoRival');
  await page.getByLabel('Duel length').selectOption('1');
  await page.getByText('Create Duel Room').click();
  await page.getByText('Cancel Duel').waitFor();
  const invite = await page
    .getByText('Duel Code', { exact: true })
    .locator('..')
    .locator('p')
    .nth(1)
    .textContent();
  await rival.getByLabel('Duel code').fill(invite);
  await rival.getByRole('button', { name: 'Join', exact: true }).click();
  await page.waitForURL('**/contest/*');
  await rival.waitForURL('**/contest/*');
  await page.locator('.monaco-editor').first().waitFor();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 850 });
    await wait(150);
    assert(await page.getByText('Forfeit', { exact: true }).isVisible());
    if (width === 320) await page.screenshot({ path: 'test-results/match320.png' });
  }
  await page.getByLabel('Chat message').fill('Ready');
  await page.getByLabel('Send message').click();
  await rival.getByText('Ready', { exact: true }).waitFor();
  await page.setViewportSize({ width: 375, height: 850 });
  await page.getByText('Forfeit', { exact: true }).click();
  await page.getByText('Accept Defeat').click();
  await rival.getByText('Victory', { exact: true }).waitFor();
  await page.getByText('Defeat', { exact: true }).waitFor();
  await page.getByText('Analyze Match Code').click();
  await page.getByText('Post-Match Analysis').waitFor();
  await page.getByText('Exit to Dashboard').click();
  await page.waitForURL('**/dashboard');
  await page.getByTitle('Logout').click();
  await page.waitForURL(url + '/');
  console.log('duel + chat + review OK, errors', errors.length);
  assert.equal(errors.length, 0);
} catch (e) {
  console.log(
    String(e).slice(0, 450),
    e.stack?.split('\n').find((l) => l.includes('browser.mjs')),
  );
  process.exitCode = 1;
} finally {
  await browser?.close();
  for (const child of children) child.kill();
  await db.stop();
}
