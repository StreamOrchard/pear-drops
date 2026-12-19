// Starts the real app in demo mode (stand-in Kick, made-up data) with its own
// temporary data folder, for launch tests, screenshots and the trailer.
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

function playwright() {
  try {
    return require('playwright');
  } catch {
    throw new Error('Playwright is not installed: run `npm install` first.');
  }
}

/**
 * options: signedIn (skip the welcome screen), seed (believable history),
 * eventSeconds (stand-in player's watch event interval), hidden, settings.
 * The daily reward is claimed by hand unless settings say otherwise: the default claims a ready
 * crate 15 minutes before midnight UTC, which a run then would do mid-test. test/unit/main/daily-reward.test.js
 * holds the default.
 */
const SETTLE_MS = 500;

async function launchApp({ signedIn = true, seed = true, eventSeconds = 120, hidden = !process.env.PD_TEST_VISIBLE, mirror = false, settings, files = {}, env: extraEnv = {}, scale, size = { width: 1480, height: 940 }, args = [] } = {}) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-test-'));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ dailyClaim: 'self', ...settings }));
  // Other files to start with in the data folder, e.g. { 'updates.json': {...} } or { 'backups/x.db': buffer }.
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(data, name)), { recursive: true });
    fs.writeFileSync(path.join(data, name), typeof content === 'string' || Buffer.isBuffer(content) ? content : JSON.stringify(content));
  }
  const env = {
    ...process.env,
    PD_DEMO: '1',
    PD_DEV_DATA: data,
    PD_DEMO_EVENT_SECONDS: String(eventSeconds),
    ...(size ? { PD_NO_MAXIMIZE: '1' } : {}),
    ...(signedIn ? { PD_DEMO_SIGNED_IN: '1' } : {}),
    ...(seed ? { PD_DEMO_SEED: '1' } : {}),
    ...(hidden ? { PD_TEST_HIDDEN: '1' } : {}),
    ...(mirror ? { PD_MIRROR_PLAYER: '1' } : {}),
    ...(scale ? { PD_SCALE: String(scale) } : {}),
    ...extraEnv,
  };
  // --no-sandbox: Ubuntu (GitHub's Linux runners) blocks the user namespaces Electron's sandbox needs, so it
  // wouldn't start there. The app's own pages keep their per-page sandbox.
  const app = await playwright()._electron.launch({ args: ['--no-sandbox', ROOT, ...args], cwd: ROOT, env });
  const errors = [];
  // An app that ends on its own (a crash) only fails the next call with "Target page, context or
  // browser has been closed": say how it ended, with the last lines it wrote.
  let closing = false;
  const tail = [];
  const proc = app.process();
  for (const stream of [proc.stdout, proc.stderr]) {
    stream?.on('data', (chunk) => {
      tail.push(...String(chunk).split('\n').filter((line) => line.trim() && !/dbus/.test(line)));
      tail.splice(0, Math.max(0, tail.length - 40));
    });
  }
  proc.on('exit', (code, signal) => {
    // Exit code 0: the app quit itself, as tests that restart or quit it ask.
    if (closing || (!signal && code === 0)) return;
    console.error(`The app ended on its own (${signal ?? `exit code ${code}`}). Its last lines:\n  ${tail.join('\n  ') || '(none)'}`);
  });
  // The dashboard, not just the first window: the hidden kick.com page for API calls can open first.
  let win = null;
  for (const end = Date.now() + 30000; !win; await new Promise((r) => setTimeout(r, 100))) {
    win = app.windows().find((w) => w.url().endsWith('/renderer/index.html')) ?? null;
    if (!win && Date.now() > end) throw new Error(`No dashboard window (open: ${app.windows().map((w) => w.url()).join(', ') || 'none'})`);
  }
  win.on('pageerror', (err) => errors.push(String(err)));
  await win.waitForLoadState('domcontentloaded');
  if (size) {
    const got = await app.evaluate(({ BrowserWindow, screen }, s) => {
      const w = BrowserWindow.getAllWindows().find((x) => /index\.html$/.test(x.webContents.getURL()));
      if (!w) return null;
      // Allow sizes bigger than this screen (to check large monitors).
      w.setMinimumSize(800, 600);
      w.setBounds({ x: 0, y: 0, width: s.width, height: s.height }, false);
      return [w.getBounds(), screen.getPrimaryDisplay().workAreaSize];
    }, size);
    await win.waitForTimeout(400);
    if (process.env.PD_DEBUG_SIZE) console.log('window', got);
  }
  // The stream is a <webview> under the page's pop-ups. Chromium sends a click to the page under it in
  // a picture of the window a few frames old, so a click just after a pop-up opens (or the stream
  // moves) can go to the stream: no person is that quick, a test is. Clicks wait until the stream
  // has been still for half a second (the app marks when it last changed, on #player-views).
  const settled = () =>
    win
      .evaluate(
        (ms) =>
          new Promise((done) => {
            const quiet = () => performance.now() - Number(document.querySelector('#player-views')?.dataset.changedAt ?? -Infinity) >= ms;
            const look = () => (quiet() ? done() : requestAnimationFrame(look));
            look();
          }),
        SETTLE_MS,
      )
      .catch(() => {});
  for (const target of [win, win.mouse]) {
    const click = target.click.bind(target);
    target.click = async (...args) => {
      await settled();
      return click(...args);
    };
  }
  return {
    app,
    win,
    errors,
    data,
    /** Runs fn(pdDemo) in the main process. */
    demo: (fn, arg) => app.evaluate(new Function('electron', 'arg', `return (${fn.toString()})(global.pdDemo, arg)`), arg),
    /** Waits for the dashboard to show a drop being farmed; if it doesn't, says what the app logged. */
    async farming(timeout = 20000) {
      try {
        await until(win, () => document.querySelector('#hero .hero-title'), 'farming to start', timeout);
      } catch (err) {
        const log = await app.evaluate(() => global.pdDebug?.farmer.log.slice(-12).map((e) => `${e.level}: ${e.text}`)).catch(() => null);
        err.message += `. The app's last log lines:\n  ${(log ?? ['(none)']).join('\n  ')}`;
        throw err;
      }
    },
    async close() {
      closing = true;
      await app.close().catch(() => {});
      fs.rmSync(data, { recursive: true, force: true });
    },
  };
}

/**
 * Reads the app's database (db.js) in a data folder, while it runs or after: fn(db) gets a
 * read-only Db, so tests check what was saved the way the app reads it.
 */
function readDb(data, fn) {
  const { Db, FILE } = require('../../src/main/db');
  const db = new Db(path.join(data, FILE));
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

/** Waits until fn(page) is truthy (polling), or fails with `what`. */
async function until(page, fn, what, timeout = 15000, arg) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await page.evaluate(fn, arg).catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await page.waitForTimeout(150);
  }
}

module.exports = { launchApp, until, readDb, ROOT };
