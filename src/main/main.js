const { app, BrowserWindow, ipcMain, shell, session, Notification, powerSaveBlocker, powerMonitor, nativeImage, screen, protocol, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const { KickApi, PARTITION, KICK, assetUrl } = require('./kick-api');
const { DropArchive, SCHEME: IMAGE_SCHEME } = require('./archive');
const { Watcher } = require('./watcher');
const { Farmer } = require('./farmer');
const { Notifier, cleanNotify, systemSettingsUrl } = require('./notifier');
const { Store } = require('./store');
const { setupSecurity, guardContents, keepOnKick, openLink } = require('./security');
const guard = require('./guard');
const { createDemo } = require('./demo');
const { TrayController, withDailyReward } = require('./tray');
const { History } = require('./history');
const { openDb, OLD_FILES } = require('./db');
const { Backups, EVERY, KEEP } = require('./backups');
const { Updates, parseChangelog } = require('./updates');
const { Connected, APP_ID } = require('./connected');
const { createAppLinks } = require('./app-links');
const { DailyReward, CLAIM_MODES, kindOf } = require('./daily-reward');
const { fileKeyStore, createLauncher } = require('@streamorchard/grapevine');
const { DevLog, diagnostics, playerState, reportLines } = require('./devlog');
const { isPaletteKey, cleanMemory } = require('./palette');

// Settings › Developer (devlog.js): this side's warnings and errors, the app's pages' and Kick's
// pages' go in its error log, kept for the next run too. Every request to Kick goes in Requests, and
// every watch event from the player in Watch events.
const devLog = new DevLog();
let devErrors = null; // where the error log is kept for the next run (a db slot)
let devSaveTimer = null;
let devSentTimer = null;
let devSavedFile = null; // the last diagnostics saved, for Show in folder
const errText = (x) => (x instanceof Error ? String(x.stack || x.message).split('\n').slice(0, 3).join(' ') : typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })());
for (const level of ['warn', 'error']) {
  const was = console[level].bind(console);
  console[level] = (...args) => {
    was(...args);
    try {
      noteError('main', '', args.map(errText).join(' '));
    } catch {}
  };
}

// Errors are logged, never shown as Electron's own error dialog.
process.on('uncaughtException', (err) => console.error('Uncaught exception:', err));
process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err));

// The PD_ settings (demo mode, tests, dev copies) only count in copies run from source.
const env = guard.devEnv({ packaged: app.isPackaged });
// An installed copy doesn't let another program drive or inspect it.
const debugging = guard.debugSwitch({ packaged: app.isPackaged, hasSwitch: (s) => app.commandLine.hasSwitch(s) });
if (debugging) {
  console.error(`Pear Drops doesn't start with --${debugging}`);
  app.exit(1);
}

const DEMO = !!env('PD_DEMO');
const HIDDEN = !!env('PD_TEST_HIDDEN');
const demo = DEMO ? createDemo() : null;
// Demo mode (and so every test) never opens the real browser: its channels are made up.
// Links it would open are kept in global.pdOpened instead, for tests to check.
if (DEMO) {
  global.pdOpened = [];
  shell.openExternal = async (url) => {
    global.pdOpened.push(String(url));
  };
}

// Dev copies and tests run against their own data folder.
if (env('PD_DEV_DATA')) app.setPath('userData', env('PD_DEV_DATA'));

// One copy per data folder: starting it again (its shortcut, Stream Multiview's Open Pear Drops) brings the
// open one to the front instead, with a link it was given (second-instance, below).
if (!app.requestSingleInstanceLock()) app.exit(0);

// Links that open Settings › Connected apps (app-links.js: peardrops://settings/connected-apps/stream-multiview,
// from Stream Multiview's Open Pear Drops). macOS: open-url, which can come before the app is ready. Windows and
// Linux: the arguments, here and in second-instance. An installed copy says it handles them (macOS:
// electron-builder's protocols).
const appLinks = createAppLinks({
  show: (link) => {
    showMain();
    sendTo(mainWindow, 'show-view', 'apps', link.from?.id ?? null);
  },
});
app.on('open-url', (event, url) => {
  event.preventDefault();
  appLinks.url(url);
});
app.on('second-instance', (_event, argv) => {
  showMain();
  appLinks.argv(argv);
});
appLinks.argv(process.argv);
if (app.isPackaged && !DEMO && process.platform !== 'darwin' && appLinks.scheme) app.setAsDefaultProtocolClient(appLinks.scheme);

// Keep the hidden/docked player running at full speed, and let it autoplay with
// sound (the window itself is muted, so nothing is audible).
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// Tests: no window ever shows or takes focus, and nothing makes a sound.
if (HIDDEN) app.commandLine.appendSwitch('mute-audio');
// Video captures render at a fixed scale (e.g. 1440×900 at 1.3333 = 1920×1200 frames).
if (env('PD_SCALE')) app.commandLine.appendSwitch('force-device-scale-factor', env('PD_SCALE'));

// The app's stored copies of drop images (see archive.js), shown like any web image.
protocol.registerSchemesAsPrivileged([{ scheme: IMAGE_SCHEME, privileges: { standard: true, secure: true } }]);

// Present as plain Chrome rather than "Electron/x pear-drops/y".
app.userAgentFallback = app.userAgentFallback.replace(/\s(Electron|pear-drops|Pear Drops)\/\S+/g, '');

let mainWindow = null;
let loginWindow = null;
let store, api, watcher, farmer;
let auth = { status: 'checking', user: null };
let powerBlocker = null;
let security = { encryption: 'unknown', setForget: () => {} };
let tray = null;
let db = null; // the app's data: history, drop archive, startup cache, small state (db.js)
let backups = null; // its copies (backups.js)
let history = null;
let archive = null;
let updates = null;
let connected = null; // Settings › Connected apps (connected.js)
let launcher = null; // the link guide's Open button (Grapevine's createLauncher)
let dailyReward = null; // Kick's daily reward (daily-reward.js)
let linkDir = null; // where it finds other apps: a folder of its own in demo mode and dev copies
let quitting = false;
/** One of the app's own windows (the dashboard, the tray popover), not a Kick page. */
const isApp = (wc) => [mainWindow, tray?.window].some((w) => w && !w.isDestroyed() && w.webContents === wc);
// What pages may ask for (guard.js), on every session: the app's own, Kick's, and any made later.
app.on('session-created', (ses) => guard.lockSession(ses, isApp));
// The app's own folder (package.json, CHANGELOG.md): the source folder, or inside the installed app.
const APP_ROOT = path.join(__dirname, '..', '..');

function appState() {
  return {
    auth,
    settings: store.get(),
    security: { encryption: security.encryption },
    farm: auth.status === 'signed-in' ? farmer.snapshot() : null,
    dailyReward: auth.status === 'signed-in' ? (dailyReward?.snapshot() ?? null) : null,
    connected: connected?.state() ?? null,
    backups: backups?.status() ?? null,
    // Settings › Developer: whether there's a hidden kick.com page to inspect (not in demo mode).
    developer: { kickPage: !!api?.win },
  };
}

/** Sends to a window's page unless it (or its page) is already gone, e.g. while quitting. */
function sendTo(win, channel, ...payload) {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  win.webContents.send(channel, ...payload);
}

/** An error for Settings › Developer: kept, saved soon, and the page told. */
function noteError(src, where, msg) {
  if (!devLog.error(src, where, msg)) return;
  if (!devSaveTimer) devSaveTimer = setTimeout(saveDevErrors, 5000);
  devChanged();
}

function saveDevErrors() {
  clearTimeout(devSaveTimer);
  devSaveTimer = null;
  try {
    devErrors?.save({ errors: devLog.toSave() });
  } catch {}
}

/** Settings › Developer refetches its page when there's something new (at most a few times a second). */
function devChanged() {
  if (devSentTimer || quitting) return;
  devSentTimer = setTimeout(() => {
    devSentTimer = null;
    sendTo(mainWindow, 'dev:changed');
  }, 300);
}

/** A Kick page's failures, for Settings › Developer: the stream's page ('player') or the hidden API page and the login ('kick'). */
function noteKickPage(contents) {
  const src = () => (contents.getType() === 'webview' ? 'player' : 'kick');
  const where = () => {
    try {
      const u = new URL(contents.getURL());
      return u.hostname + u.pathname;
    } catch {
      return '';
    }
  };
  contents.on('render-process-gone', (_e, d) => noteError(src(), where(), `The page stopped: ${d?.reason ?? 'unknown'}${d?.exitCode ? ` (exit ${d.exitCode})` : ''}`));
  contents.on('unresponsive', () => noteError(src(), where(), 'The page stopped responding'));
  // -3: a load replaced by another (a new stream), not a failure.
  contents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
    if (isMainFrame && code !== -3) noteError(src(), String(url).split('?')[0], `Couldn’t load the page: ${description} (${code})`);
  });
}

/** Settings › Developer › Developer tools: Inspect, and the answers' text in Requests. */
const developerTools = () => store?.get().developerTools === true;

function sendState() {
  if (quitting) return;
  const state = appState();
  sendTo(mainWindow, 'state', state);
  if (tray?.window?.isVisible()) sendTo(tray.window, 'state', state);
  updateTray();
}

function updateTray() {
  if (!tray || quitting) return;
  const info = auth.status === 'signed-in' ? withDailyReward(farmer.trayInfo(), dailyReward?.chest()) : { tone: 'idle', fraction: 0, title: '', tooltip: 'Pear Drops · signed out' };
  tray.update(info, { showPercent: store.get().trayPercent });
}

function showMain() {
  if (!mainWindow) createMainWindow();
  if (HIDDEN) return mainWindow.showInactive();
  if (process.platform === 'darwin') app.dock.show();
  mainWindow.show();
  mainWindow.focus();
}

/** The window to the front with the daily reward's card open (a click on Stream Multiview's chest). */
function showReward() {
  showMain();
  sendTo(mainWindow, 'show-view', 'reward');
}

/** The window to the front with the search box open (Ctrl/⌘+K in the docked stream, or in the tray popover). */
function showPalette() {
  showMain();
  sendTo(mainWindow, 'palette:open');
}

function hideToTray() {
  mainWindow?.hide();
  if (process.platform === 'darwin') app.dock.hide();
}

function setAuth(next) {
  auth = { ...auth, ...next };
  connected?.update();
  connected?.updateReward();
  sendState();
}

// Desktop notifications (Settings › Notifications). Demo mode and tests record them in
// global.pdNotes instead of showing them.
let notifier = null;
function createNotifier() {
  if (DEMO || HIDDEN) global.pdNotes = [];
  notifier = new Notifier({
    Notification,
    getSettings: () => store.get(),
    inFront: () => BrowserWindow.getAllWindows().some((w) => w.isFocused() && w.isVisible()),
    onClick: (view) => {
      showMain();
      if (view) sendTo(mainWindow, 'show-view', view);
    },
    icon: process.platform === 'darwin' ? undefined : path.join(__dirname, '..', 'renderer', 'assets', 'icon.png'),
    record: DEMO || HIDDEN ? (note) => global.pdNotes.push({ ...note, t: Date.now() }) : null,
  });
}

/** What the farmer and the app tell the user, as desktop notifications of each kind. */
function notifyFarming() {
  const send = (kind, title, body, view) => notifier.send(kind, { title, body, view });
  farmer.on('claimed', ({ reward, campaign }) => send('claimed', 'Drop claimed', `${reward} · ${campaign}`));
  farmer.on('ready', (list) => send('ready', list.length > 1 ? `${list.length} drops ready to claim` : 'Drop ready to claim', list.map((x) => `${x.reward} · ${x.campaign}`).join('\n')));
  farmer.on('notice', (n) => {
    if (n.kind === 'ended' || n.kind === 'raid') send('ended', n.kind === 'raid' ? 'Stream raided' : 'Stream ended', `${n.text}. Finding the next one.`, 'history');
    else send('trouble', 'Stream problem', n.text, 'history');
  });
  farmer.on('status-change', ({ code, was, message }) => {
    if (code === 'done' && was !== 'starting') send('done', 'All drops collected', message);
    if (code === 'waiting' && was === 'farming') send('done', 'Nothing to watch right now', 'No live streams for the remaining drops. Pear Drops keeps checking.');
  });
  const startsOn = (t) => new Date(t).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  farmer.on('new-drops', (list) => {
    const soon = list.every((c) => c.startsAt);
    const title = soon ? (list.length > 1 ? `${list.length} drops coming to Kick` : 'Drop coming to Kick') : list.length > 1 ? `${list.length} new drops on Kick` : 'New drop on Kick';
    send('newDrops', title, list.map((c) => `${c.name}${c.category ? ` · ${c.category}` : ''}${c.startsAt ? ` · starts ${startsOn(c.startsAt)}` : ''}`).join('\n'));
  });
}

// Opens maximized the first time, then wherever the user last left it.
function windowState() {
  const saved = store.get().window;
  if (!saved?.bounds) return { maximized: true, bounds: null };
  const visible = screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    const b = saved.bounds;
    return b.x < a.x + a.width - 100 && b.x + b.width > a.x + 100 && b.y < a.y + a.height - 100 && b.y + b.height > a.y;
  });
  return visible ? saved : { maximized: true, bounds: null };
}

function rememberWindow() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized() || !mainWindow.isVisible()) return;
  const maximized = mainWindow.isMaximized();
  const previous = store.get().window;
  store.set({ window: { maximized, bounds: maximized ? previous?.bounds ?? mainWindow.getNormalBounds() : mainWindow.getBounds() } });
}

function createMainWindow() {
  const saved = windowState();
  mainWindow = new BrowserWindow({
    width: saved.bounds?.width ?? 1480,
    height: saved.bounds?.height ?? 940,
    ...(saved.bounds ? { x: saved.bounds.x, y: saved.bounds.y } : {}),
    minWidth: 1120,
    minHeight: 700,
    title: 'Pear Drops',
    icon: path.join(__dirname, '..', 'renderer', 'assets', 'icon.png'),
    backgroundColor: '#0a0b0d',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 20 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'app.js'),
      contextIsolation: true,
      sandbox: true,
      // The docked stream and its chat are <webview>s in the page (watcher.js), so its pop-ups sit over them.
      webviewTag: true,
      // Tests: the window isn't on the screen, but draws all the same (as Stream Multiview's tests do).
      // Chromium sends each click to the page under it in the last frame drawn: a window drawing
      // rarely would send a click meant for a pop-up to the stream under it.
      ...(HIDDEN ? { backgroundThrottling: false } : {}),
    },
  });
  // Only the stream's own <webview>s, as watcher.js sets them up.
  mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    if (!watcher?.allowAttach(webPreferences, params)) event.preventDefault();
  });
  // The app's own page plays the stall alert (muted only in tests).
  mainWindow.webContents.setAudioMuted(HIDDEN);
  mainWindow.once('ready-to-show', () => {
    if (HIDDEN) {
      // Tests: painted and drivable, but invisible and never focused. Linux stops drawing a fully
      // transparent window (about one frame a second), so there it's only nearly transparent.
      mainWindow.setOpacity(process.platform === 'linux' ? 0.01 : 0);
      mainWindow.setIgnoreMouseEvents(true);
      mainWindow.showInactive();
      return;
    }
    if (saved.maximized && !env('PD_NO_MAXIMIZE')) mainWindow.maximize();
    mainWindow.show();
  });
  let saveTimer = null;
  const saveSoon = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(rememberWindow, 500);
  };
  ['resize', 'move', 'maximize', 'unmaximize'].forEach((e) => mainWindow.on(e, saveSoon));
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.webContents.once('did-finish-load', () => appLinks.ready()); // a link that came before the page can show it
  // With tray mode on, closing or minimizing keeps farming in the menu bar / tray.
  mainWindow.on('close', (event) => {
    if (quitting || !store.get().minimizeToTray) return;
    event.preventDefault();
    hideToTray();
  });
  mainWindow.on('minimize', (event) => {
    if (!store.get().minimizeToTray) return;
    event.preventDefault();
    hideToTray();
  });
  // Out of sight, the page stops drawing and the chat is left (watcher.setHidden).
  const hiddenNow = () => {
    const hidden = !mainWindow.isVisible() || mainWindow.isMinimized();
    watcher?.setHidden(hidden);
    sendTo(mainWindow, 'window:hidden', hidden);
  };
  ['hide', 'show', 'minimize', 'restore'].forEach((e) => mainWindow.on(e, hiddenNow));
  mainWindow.on('closed', () => {
    mainWindow = null;
    // Hidden helper windows (API page, tray popover) would otherwise keep the app alive.
    if (!quitting) app.quit();
  });
}

// Kick's daily reward: the chest in the title bar and the tray, its card, claiming it.
function createDailyReward() {
  dailyReward = new DailyReward({
    kick: api,
    slot: db.slot('dailyReward'),
    settings: () => store.get(),
    watching: rewardWatching,
    userId: () => auth.user?.id ?? null,
    history,
    kickMedia: !DEMO,
  });
  dailyReward.on('change', sendState);
  const resets = (s) => (s?.endsAt ? new Date(s.endsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'midnight UTC');
  dailyReward.on('ready', (s) =>
    notifier.send('dailyReady', { title: 'Daily reward ready', body: s.claimMode === 'now' ? 'An hour watched today. Claiming it now.' : `An hour watched today. Claim it before ${resets(s)}.`, view: 'dashboard' }),
  );
  dailyReward.on('reminder', (s) =>
    notifier.send('dailyReady', { title: 'Daily reward still waiting', body: s.claimMode === 'before-reset' ? `It resets at ${resets(s)}. Pear Drops claims it 15 minutes before, if you haven’t.` : `It resets at ${resets(s)}. Claim it before then.`, view: 'dashboard' }),
  );
  // An event's crate (Kick's Trick or Treat, say), filled by watching.
  dailyReward.on('crate-ready', (c) =>
    notifier.send('dailyReady', { title: `${c.name || 'Event reward'} ready`, body: c.endsAt ? `Claim it before ${resets(c)}.` : 'Claim it in Pear Drops.', view: 'dashboard' }),
  );
  dailyReward.on('claimed', ({ reel, by, crate }) => {
    if (by === 'you') return;
    const w = reel.winner;
    const kind = kindOf(w).toLowerCase().replace('kicks', 'KICKs');
    const body = w?.xp
      ? `+${w.xp} min watch time${reel.levelTo ? ` towards Level ${reel.levelTo}` : ''}.`
      : reel.duplicate
        ? `A ${kind} you already had: level progress instead.`
        : `${w?.name ? `${w.name}, a ${kind}` : `A ${kind}`}, new to your collection.`;
    notifier.send('dailyClaimed', { title: `${crate || 'Daily reward'} claimed`, body, view: 'dashboard' });
  });
  // Kick's realtime "the hour is done", when the docked page hears it.
  watcher.on('gamification', () => dailyReward.goalReached());
  farmer.on('update', noticeWatching);
  dailyReward.on('change', () => farmer.rewardWatchChanged());
}

/** Whether the daily hour is being earned: Pear Drops is watching, or a connected app's Kick players are, as this account. */
function rewardWatching() {
  return auth.status === 'signed-in' && ((!!farmer.current && !farmer.paused) || !!connected?.kickPlayersWatching());
}

/**
 * Why Pear Drops shouldn't watch a stream for Kick's daily reward (and event crates) while there's
 * no drop to farm, or null when it should: Settings › Farming › Watch for daily rewards is on, one
 * still fills by watching, and no connected app's Kick players are watching as this account.
 */
function rewardWatchBlocker() {
  if (!store.get().rewardWatch) return 'Watch for daily rewards is off';
  if (auth.status !== 'signed-in') return 'Signed out';
  if (connected?.kickPlayersWatching()) return 'Stream Multiview is watching Kick as you';
  if (!dailyReward?.needsWatching()) return 'The daily rewards are earned';
  return null;
}

/** Watching started (here or in a connected app): the daily reward looks more often from now on. */
let wasWatching = false;
function noticeWatching() {
  const now = rewardWatching();
  if (now && !wasWatching) dailyReward?.watchingStarted();
  wasWatching = now;
}

function startFarming() {
  farmer.start();
  dailyReward?.start();
  if (powerBlocker === null) powerBlocker = powerSaveBlocker.start('prevent-app-suspension');
}

function stopFarming() {
  farmer.stop();
  dailyReward?.stop();
  if (powerBlocker !== null) {
    powerSaveBlocker.stop(powerBlocker);
    powerBlocker = null;
  }
}

async function checkAuth() {
  // Fast path: a saved login and the last known profile show the dashboard right
  // away; the real check below confirms it (or signs out).
  const last = store.get().lastUser;
  if (auth.status === 'checking' && last && (await api.hasLogin().catch(() => false))) {
    setAuth({ status: 'signed-in', user: last });
    startFarming();
  }
  try {
    const me = await api.me();
    if (me) {
      if (auth.status !== 'signed-in' && auth.status !== 'checking') history?.add('login', { text: `Signed in as ${me.username}` });
      const user = { id: me.id ?? null, username: me.username, avatar: me.profilepic ?? me.profile_pic ?? me.profile_picture ?? null, slug: me.streamer_channel?.slug ?? me.username };
      store.set({ lastUser: user });
      setAuth({ status: 'signed-in', user });
      startFarming();
      return true;
    }
  } catch (err) {
    // Kick unreachable (offline at launch): keep a saved login and try again later.
    console.error('Auth check failed', err);
    if (auth.status === 'signed-in') {
      setTimeout(checkAuth, 60_000);
      return true;
    }
  }
  if (auth.status === 'signed-in') stopFarming();
  store.set({ lastUser: null });
  setAuth({ status: 'signed-out', user: null });
  return false;
}

function openLogin() {
  if (DEMO) {
    setAuth({ status: 'signing-in' });
    setTimeout(() => {
      demo.api.loggedIn = true;
      checkAuth();
    }, 1600);
    return;
  }
  if (loginWindow && !loginWindow.isDestroyed()) {
    loginWindow.focus();
    return;
  }
  setAuth({ status: 'signing-in' });
  loginWindow = new BrowserWindow({
    width: 520,
    height: 780,
    parent: mainWindow ?? undefined,
    modal: false,
    title: 'Sign in to Kick',
    backgroundColor: '#0a0b0d',
    webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true },
  });
  loginWindow.webContents.setAudioMuted(true);
  // Sign-in providers (Google, Apple) open as pop-ups in the same Kick session. The window and its
  // pop-ups stay on Kick and those providers: anything else opens in the browser.
  keepOnKick(loginWindow.webContents, () => ({ parent: loginWindow ?? undefined, webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true } }));
  loginWindow.loadURL(`${KICK}/`);

  // Answer Kick's cookie banner first (it can sit under the login dialog, where it
  // can't be clicked), then open Kick's own login dialog for convenience.
  loginWindow.webContents.once('did-finish-load', () => {
    loginWindow?.webContents
      .executeJavaScript(`(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        for (let i = 0; i < 20; i++) {
          const reject = document.querySelector('#onetrust-reject-all-handler');
          if (reject && reject.offsetParent !== null) { reject.click(); break; }
          await wait(250);
        }
        await wait(600);
        const b = [...document.querySelectorAll('button')].find((x) => /^log ?in$/i.test(x.textContent.trim()));
        if (b) b.click();
      })()`)
      .catch(() => {});
  });

  const poll = setInterval(async () => {
    if (!loginWindow || loginWindow.isDestroyed()) return clearInterval(poll);
    if (!(await api.hasLogin())) return;
    const me = await api.me().catch(() => null);
    if (!me) return;
    clearInterval(poll);
    loginWindow.close();
    await checkAuth();
  }, 1500);

  loginWindow.on('closed', () => {
    clearInterval(poll);
    loginWindow = null;
    if (auth.status === 'signing-in') setAuth({ status: 'signed-out' });
  });
}

/** Closes (or blanks) every page using the Kick login, so none of them writes it back while it's wiped. */
function closeKickPages() {
  if (loginWindow && !loginWindow.isDestroyed()) loginWindow.destroy();
  watcher?.destroyViews();
}

async function signOut() {
  history?.add('logout', { text: 'Signed out' });
  store.set({ lastUser: null });
  stopFarming();
  await api.signOut({ closePages: closeKickPages });
  setAuth({ status: 'signed-out', user: null });
}

// Demo mode: the stand-in server credits watch events, and the trailer and tests
// drive the story through global.pdDemo.
function setupDemo() {
  watcher.on('watch-event', () => farmer.current && demo.api.creditWatch(farmer.current.slug));
  let seeded = !env('PD_DEMO_SEED');
  farmer.on('update', () => {
    if (seeded || !farmer.current) return;
    seeded = true;
    demo.seedHistory(farmer, demo.api);
  });
  global.pdDemo = {
    opened: [], // the apps the link guide's Open button opened (their ids)
    api: demo.api,
    farmer,
    /** One watch event from the player, credited by the stand-in server. */
    credit: async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const before = farmer.stats.eventsSent;
      const wc = watcher.view?.webContents;
      if (wc) await wc.executeJavaScript('window.__demoWatchEvent && window.__demoWatchEvent()').catch(() => {});
      for (let i = 0; i < 40 && farmer.stats.eventsSent === before; i++) await sleep(50);
      // Page not ready yet: credit as the server would have.
      if (farmer.stats.eventsSent === before && farmer.current) demo.api.creditWatch(farmer.current.slug);
      while (farmer.ticking) await sleep(50);
      await farmer.tick();
    },
    /**
     * A stand-in Stream Multiview, linked through Grapevine the way the real one is: it uses
     * drops.farming and rewards.daily, and says whether its Kick players are signed in. Off with { stop: true };
     * its own Connect switch off with { on: false } (multiviewSwitch flips it while it runs).
     */
    multiview: async ({ signedIn = false, mode = 'auto', open = ['pixelpear', 'moonlitmaple'], installed = true, stop = false, on = true } = {}) => {
      const { standInPeer } = require('@streamorchard/grapevine/stand-in-peer');
      await global.pdDemo.multiviewPeer?.stop();
      global.pdDemo.multiviewPeer = null;
      global.pdDemo.multiviewOn = on;
      const folder = path.join(app.getPath('userData'), 'demo-apps', 'Stream Multiview');
      if (installed) fs.mkdirSync(folder, { recursive: true });
      else fs.rmSync(folder, { recursive: true, force: true });
      connected.changed();
      if (stop) return false;
      const peer = await standInPeer({
        as: 'com.glowingpear.streammultiview',
        dir: linkDir,
        version: '0.4.0',
        provides: { players: '1.0' },
        uses: { 'drops.farming': '1.0', 'rewards.daily': '1.0' },
        allowed: () => global.pdDemo.multiviewOn,
        keys: fileKeyStore(path.join(app.getPath('userData'), 'demo-multiview-keys.json')),
        timing: { pollMs: 300, backoffMs: [200, 500, 1000] },
      });
      const user = auth.user?.username;
      peer.link.publish('players.changed', {
        platforms: { kick: { signedIn, mode, account: user ? { platform: 'kick', user } : null, open: open.map((slug) => ({ platform: 'kick', slug })) } },
      });
      global.pdDemo.multiviewPeer = peer;
      return true;
    },
    /** The stand-in Stream Multiview's own Connect switch, as if flipped in its Settings › Connected apps. */
    multiviewSwitch: (on) => {
      global.pdDemo.multiviewOn = !!on;
      global.pdDemo.multiviewPeer?.link.refresh();
      connected.link.refresh();
    },
    /**
     * The daily reward, set up for a test or a capture: minutes watched today (60 makes it ready),
     * 'claimed', the card the next claim wins, the streak, and an event's crate: its minutes of 180
     * (180 makes it ready), 'claimed' (on kick.com: its prize, with nothing to replay), or null for
     * none; its name (a winter one gets winter prizes), the prize its claim gives (eventWinner:
     * 'prize-0' to 'prize-4', 'gift-0' to 'gift-4', or 'xp' for watch time: eventXp minutes of it, 30 if
     * not given), how many earlier days
     * it gave a prize on (eventPast), and how many days it runs (eventDays). The Weekly Reward: its
     * minutes of 600 (600 makes it ready) or null for none, the prize its claim gives (weeklyWinner:
     * 'weekly-0', a streak recharge, or 'weekly-1'), whether Kick refuses its claim
     * (weeklyRefuse), and the earlier weeks it gave a prize in (weeklyPast: [1, 3], weeks ago). Then the app asks the stand-in again.
     */
    daily: async ({ minutes, claimed = false, winner, streak, welcome, event, eventName = 'Harvest Moon', eventWinner, eventXp, eventPast, eventDays, weekly, weeklyWinner, weeklyRefuse, weeklyPast } = {}) => {
      const d = demo.api.daily;
      if (weekly === null) demo.api.weekly = null;
      else if (weekly !== undefined) Object.assign((demo.api.weekly ??= { id: 'weekly-demo' }), { minutes: weekly, status: weekly >= 600 ? 'claimable' : 'in_progress', won: null });
      if (demo.api.weekly && weeklyWinner !== undefined) demo.api.weekly.nextWinner = weeklyWinner;
      if (demo.api.weekly && weeklyRefuse !== undefined) demo.api.weekly.refuse = weeklyRefuse;
      if (weeklyPast !== undefined) demo.api.pastWeeklyPrizes(weeklyPast);
      if (event === null) demo.api.event = null;
      else if (event !== undefined) {
        const e = (demo.api.event ??= { id: 'event-demo', minutes: 0, status: 'in_progress' });
        e.name = eventName;
        if (eventWinner !== undefined) e.nextWinner = eventWinner;
        if (eventXp !== undefined) e.xpMinutes = eventXp;
        if (event === 'claimed') {
          Object.assign(e, { minutes: 180, status: 'claimable' });
          demo.api.claimEvent();
        } else Object.assign(e, { minutes: event, status: event >= 180 ? 'claimable' : 'in_progress', won: null });
      }
      if (event === undefined && eventWinner !== undefined && demo.api.event) demo.api.event.nextWinner = eventWinner;
      if (eventPast !== undefined && demo.api.event) demo.api.pastPrizes(eventPast);
      if (eventDays !== undefined && demo.api.event) {
        const start = new Date();
        start.setUTCHours(0, 0, 0, 0);
        const from = start.getTime() - Math.max(0, eventPast ?? 0) * 86_400_000;
        demo.api.event.period = { starts_at: new Date(from).toISOString(), ends_at: new Date(from + eventDays * 86_400_000).toISOString() };
      }
      if (minutes !== undefined) Object.assign(d, { minutes, status: minutes >= 60 ? 'claimable' : 'in_progress' });
      if (claimed) d.status = 'claimed';
      if (winner !== undefined) demo.api.nextWinner = winner;
      if (streak !== undefined) demo.api.streakDays = streak;
      if (welcome !== undefined) demo.api.welcome.status = welcome;
      await dailyReward.refresh({ full: true });
      return dailyReward.snapshot();
    },
    dailyReward: () => dailyReward,
    /** Another session "takes" the credit: events keep going, credit stops. */
    conflict: (on = true) => {
      demo.api.conflict = on;
    },
    tick: () => farmer.tick(),
    openTray: () => tray.toggle(),
    /** Jump a campaign's progress (e.g. to just past a reward) and refresh. */
    advance: async (campaignId, units) => {
      demo.api.units[campaignId] = units;
      while (farmer.ticking) await new Promise((r) => setTimeout(r, 50));
      await farmer.tick();
    },
    /** A big drop: an organiser's raffle, eleven rewards on dozens of channels, with a page to link your account on. */
    bigDrop: async (units) => {
      demo.api.addBigDrop(units);
      while (farmer.ticking) await new Promise((r) => setTimeout(r, 50));
      await farmer.tick({ force: true });
    },
    /** Kick stops listing a drop (it ended or was taken down), and re-check. */
    endDrop: async (campaignId) => {
      demo.api.endCampaign(campaignId);
      while (farmer.ticking) await new Promise((r) => setTimeout(r, 50));
      await farmer.tick({ force: true });
    },
    /** Kick lists an ended drop again with a new end date, and re-check. */
    relistDrop: async (campaignId, daysLeft = 2) => {
      demo.api.relistCampaign(campaignId, daysLeft);
      while (farmer.ticking) await new Promise((r) => setTimeout(r, 50));
      await farmer.tick({ force: true });
    },
    /**
     * The stream being watched ends. how: 'video' (the player's video ends), 'kick' (Kick's realtime
     * socket says so, heard by the chat), 'player' (the player goes to its offline screen) or
     * 'quiet' (no sign at all: the next refresh finds it).
     */
    endStream: async (how = 'video') => {
      const slug = farmer.current?.slug;
      if (!slug) return null;
      demo.api.offline.add(slug);
      const run = (wc, js) => wc && !wc.isDestroyed() && wc.executeJavaScript(js).catch(() => {});
      const page = watcher.mode === 'full' ? watcher.view?.webContents : watcher.chatView?.webContents;
      if (how === 'video') run(watcher.view?.webContents, 'window.__demoEnd && window.__demoEnd()');
      if (how === 'kick') run(page, "window.__demoRealtime && window.__demoRealtime('App\\\\Events\\\\StopStreamBroadcast')");
      if (how === 'player') run(watcher.view?.webContents, `location.href = 'https://player.kick.com/${slug}/offline'`);
      return slug;
    },
    /** The stream being watched raids another channel: the player goes there. */
    raid: async (to) => {
      const slug = farmer.current?.slug;
      if (!slug) return null;
      demo.api.offline.add(slug);
      await watcher.view?.webContents.executeJavaScript(`location.href = 'https://player.kick.com/${to}'`).catch(() => {});
      return slug;
    },
    /**
     * The player's picture freezes (or moves again). The page stops drawing, and its video's time
     * stops for watch.js too: that runs in its own world (999), and a drawn stream's time runs on
     * with the clock (Chromium 156) whether a new picture comes or not.
     */
    freeze: async (on = true) => {
      const wc = watcher.view?.webContents;
      if (!wc) return;
      const pin = on
        ? "for (const v of document.querySelectorAll('video')) { const at = v.currentTime; Object.defineProperty(v, 'currentTime', { configurable: true, get: () => at }); }"
        : "for (const v of document.querySelectorAll('video')) delete v.currentTime;";
      await wc.executeJavaScript(`window.__demoFreeze && window.__demoFreeze(${!!on})`).catch(() => {});
      await wc.executeJavaScriptInIsolatedWorld(999, [{ code: pin }]).catch(() => {});
    },
    /** Take a stand-in channel offline (or back online) and re-check. */
    offline: async (slug, on = true) => {
      on ? demo.api.offline.add(slug) : demo.api.offline.delete(slug);
      farmer.streams.clear();
      await farmer.tick({ force: true });
    },
  };
}

// Who may send the app's messages (guard.js): only its own windows showing their own page. A Kick
// page, a pop-up or a frame never gets an answer, even if it somehow had the app's preload.
const PAGES = { main: path.join(__dirname, '..', 'renderer', 'index.html'), tray: path.join(__dirname, '..', 'renderer', 'tray.html') };
const roleOf = guard.senderRole({ files: PAGES, windows: () => ({ main: mainWindow, tray: tray?.window }) });
const refused = (channel, e) => console.warn(`Refused ${channel} from ${e?.senderFrame?.url || 'a page that is gone'}`);
const mainIpc = guard.guardedIpc(ipcMain, roleOf, ['main'], refused); // everything that changes what the app does
const appIpc = guard.guardedIpc(ipcMain, roleOf, ['main', 'tray'], refused);
const trayIpc = guard.guardedIpc(ipcMain, roleOf, ['tray'], refused);

/** A short id from a page (a campaign, a reward, a category): a string or number, or null. */
const idArg = (v) => ((typeof v === 'string' && v.length > 0 && v.length <= 100) || Number.isSafeInteger(v) ? v : null);
/** Where the docked player goes: four numbers, or null to hide it. */
const rectArg = (r) => (r && typeof r === 'object' && ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(r[k])) ? { x: Math.round(r.x), y: Math.round(r.y), width: Math.max(0, Math.round(r.width)), height: Math.max(0, Math.round(r.height)) } : null);

function registerIpc() {
  appIpc.handle('app:getState', () => appState());
  // The daily reward's Claim and Replay, from the dashboard or the tray.
  appIpc.handle('daily:claim', (_e, id) => (auth.status === 'signed-in' && dailyReward ? dailyReward.claim(idArg(id) == null ? undefined : String(id), { by: 'you' }) : { error: 'Sign in to Kick first.' }));
  appIpc.handle('daily:last-claim', (_e, id) => dailyReward?.lastClaim(idArg(id) == null ? undefined : String(id)) ?? null);
  // The card opened: what it shows comes from Kick now, not from the last check.
  appIpc.handle('daily:opened', () => {
    if (auth.status === 'signed-in') dailyReward?.opened();
  });
  // An error on the dashboard or the tray popover, for Settings › Developer.
  appIpc.on('dev:log', (e, where, msg) => noteError('page', `${roleOf(e) === 'tray' ? 'tray' : 'dashboard'}${where ? ` ${String(where).slice(0, 200)}` : ''}`, String(msg ?? '').slice(0, 2000)));
  mainIpc.handle('auth:login', () => openLogin());
  // The search box's memory of what was run (Recent, and how often), and its Quit Pear Drops.
  mainIpc.handle('palette:get', () => cleanMemory(db.get('palette', {})));
  mainIpc.handle('palette:save', (_e, m) => db.set('palette', cleanMemory(m)));
  mainIpc.handle('app:quit', () => app.quit());
  mainIpc.handle('history:view', (_e, opts = {}) => {
    const campaignId = typeof opts.campaignId === 'string' ? opts.campaignId : null;
    const view = history.view({
      since: Number(opts.since) || 0,
      campaignId,
      groups: Array.isArray(opts.groups) ? opts.groups.filter((g) => typeof g === 'string') : null,
      text: typeof opts.text === 'string' ? opts.text.slice(0, 100) : '',
      limit: Math.min(1000, Number(opts.limit) || 400),
    });
    // Each drop's details (and stored images) from the archive, for drops Kick no longer lists.
    const drops = {};
    for (const id of new Set([campaignId, ...view.campaigns.map((c) => c.campaignId)])) {
      const info = id && farmer.dropInfo(id);
      if (info) drops[id] = info;
    }
    const local = (url) => archive.img(url);
    for (const e of view.events) if (e.rewardImage) e.rewardImage = local(e.rewardImage);
    for (const c of view.campaigns) for (const r of c.rewards) r.image = local(r.image);
    return { ...view, drops };
  });
  mainIpc.handle('auth:logout', () => signOut());
  mainIpc.handle('farm:pause', (_e, paused) => farmer.setPaused(!!paused));
  mainIpc.handle('farm:refresh', () => farmer.tick({ force: true }));
  mainIpc.handle('farm:skip', () => farmer.skip());
  mainIpc.handle('farm:reload', () => farmer.reloadPlayer());
  mainIpc.handle('farm:watch', (_e, slug, categoryId) => {
    if (typeof slug !== 'string' || !/^[a-z0-9_-]{1,40}$/i.test(slug) || idArg(categoryId) === null) throw new Error('Stream is no longer available');
    return farmer.watchManual(slug, categoryId);
  });
  // Change stream, while watching for the daily reward: the streams to pick from, and the one picked.
  mainIpc.handle('reward:streams', () => farmer.rewardStreams());
  mainIpc.handle('reward:watch', (_e, slug) => {
    if (typeof slug !== 'string' || !/^[a-z0-9_-]{1,40}$/i.test(slug)) throw new Error('That stream is no longer live');
    return farmer.watchRewardStream(slug);
  });
  mainIpc.handle('farm:claim', (_e, campaignId, rewardId) => {
    if (idArg(campaignId) === null || idArg(rewardId) === null) return { error: 'That drop isn’t there any more.' };
    return farmer.claimOne(campaignId, rewardId);
  });
  mainIpc.handle('farm:follow', async (_e, slug, on) => {
    if (typeof slug !== 'string' || !/^[a-z0-9_-]{2,40}$/i.test(slug)) return { error: 'bad' };
    try {
      return await farmer.setFollow(slug, !!on);
    } catch (err) {
      return { error: err.status === 401 || err.status === 403 ? 'login' : 'failed', status: err.status ?? 0 };
    }
  });
  mainIpc.handle('settings:set', (_e, patch) => {
    const allowed = ['stallMinutes', 'refreshSeconds', 'autoClaim', 'includeGameDrops', 'unmutePlayer', 'playerOpen', 'categoryOrder', 'disabledCategories', 'forgetOnQuit', 'alertOnStall', 'repeatAlert', 'alertRepeatSeconds', 'minimizeToTray', 'trayPercent', 'prioritizeExpiring', 'queueMode', 'campaignsMinutes', 'streamsMinutes', 'followedMinutes', 'playerMode', 'showChat', 'playerQuality', 'font', 'smartRarity', 'smartHopMinutes', 'notify', 'notifyAway', 'backupEvery', 'backupKeep', 'dailyClaim', 'rewardWatch', 'developerTools', 'developerToolsWarned', 'searchBox', 'searchRecent', 'linkGuide'];
    const clean = Object.fromEntries(Object.entries(patch ?? {}).filter(([k]) => allowed.includes(k)));
    if (clean.stallMinutes !== undefined) clean.stallMinutes = Math.min(120, Math.max(5, Number(clean.stallMinutes) || 20));
    if (clean.refreshSeconds !== undefined) clean.refreshSeconds = Math.min(300, Math.max(30, Number(clean.refreshSeconds) || 60));
    const clamp = (key, min, max, fallback) => {
      if (clean[key] !== undefined) clean[key] = Math.min(max, Math.max(min, Number(clean[key]) || fallback));
    };
    clamp('campaignsMinutes', 2, 60, 10);
    clamp('streamsMinutes', 1, 15, 3);
    clamp('followedMinutes', 5, 60, 15);
    if (clean.alertRepeatSeconds !== undefined && ![15, 30, 60].includes(Number(clean.alertRepeatSeconds))) delete clean.alertRepeatSeconds;
    else if (clean.alertRepeatSeconds !== undefined) clean.alertRepeatSeconds = Number(clean.alertRepeatSeconds);
    if (clean.playerMode !== undefined && !['light', 'full'].includes(clean.playerMode)) delete clean.playerMode;
    if (clean.font !== undefined && !['system', 'bundled'].includes(clean.font)) delete clean.font;
    if (clean.smartRarity !== undefined && !['off', 'some', 'strong'].includes(clean.smartRarity)) delete clean.smartRarity;
    if (clean.smartHopMinutes !== undefined && ![15, 30, 60, 120].includes(Number(clean.smartHopMinutes))) delete clean.smartHopMinutes;
    else if (clean.smartHopMinutes !== undefined) clean.smartHopMinutes = Number(clean.smartHopMinutes);
    if (clean.backupEvery !== undefined && !Object.keys(EVERY).includes(clean.backupEvery)) delete clean.backupEvery;
    if (clean.backupKeep !== undefined && !KEEP.includes(Number(clean.backupKeep))) delete clean.backupKeep;
    else if (clean.backupKeep !== undefined) clean.backupKeep = Number(clean.backupKeep);
    if (clean.notify !== undefined) clean.notify = cleanNotify(clean.notify);
    if (clean.notifyAway !== undefined) clean.notifyAway = clean.notifyAway === true;
    if (clean.queueMode !== undefined && !['manual', 'smart'].includes(clean.queueMode)) delete clean.queueMode;
    if (clean.dailyClaim !== undefined && !CLAIM_MODES.includes(clean.dailyClaim)) delete clean.dailyClaim;
    for (const k of ['developerTools', 'developerToolsWarned']) if (clean[k] !== undefined) clean[k] = clean[k] === true;
    // The link guide: the apps it was offered for, by id ('dismissed' or 'done').
    if (clean.linkGuide !== undefined)
      clean.linkGuide = Object.fromEntries(Object.entries(clean.linkGuide && typeof clean.linkGuide === 'object' ? clean.linkGuide : {}).filter(([id, v]) => typeof id === 'string' && id.length < 200 && ['dismissed', 'done'].includes(v)));
    if (clean.developerTools === developerTools()) delete clean.developerTools;
    if (clean.playerQuality === 'auto') clean.playerQuality = null;
    if (clean.playerQuality !== undefined && clean.playerQuality !== null) clean.playerQuality = Number(clean.playerQuality);
    if (clean.playerQuality !== undefined && clean.playerQuality !== null && ![160, 360, 480, 720, 1080].includes(clean.playerQuality)) delete clean.playerQuality;
    store.set(clean);
    if ('forgetOnQuit' in clean) security.setForget(clean.forgetOnQuit);
    if ('developerTools' in clean) setDeveloperTools(clean.developerTools);
    if ('playerMode' in clean || 'showChat' in clean || 'playerQuality' in clean) watcher.applySettings();
    if ('backupKeep' in clean) backups.rotate();
    if ('backupEvery' in clean) backups.check();
    // A new way of claiming the daily reward may mean claiming it now.
    if ('dailyClaim' in clean) dailyReward?.afterRefresh();
    if ('rewardWatch' in clean) farmer.rewardWatchChanged();
    if (['includeGameDrops', 'categoryOrder', 'disabledCategories', 'queueMode', 'smartRarity', 'smartHopMinutes'].some((k) => k in clean)) {
      farmer.buildModel();
      farmer.tick();
    }
    sendState();
  });
  // Settings › Connected apps.
  mainIpc.handle('connected:set', (_e, id, on) => connected.setEnabled(String(id).slice(0, 200), !!on));
  mainIpc.handle('connected:disconnect', (_e, id) => connected.disconnect(String(id).slice(0, 200)));
  mainIpc.handle('connected:pair-again', (_e, id) => connected.pairAgain(String(id).slice(0, 200)));
  mainIpc.handle('connected:allow', (_e, id) => connected.allowPairing(String(id).slice(0, 200)));
  mainIpc.handle('connected:test', (_e, id) => connected.test(String(id).slice(0, 200)));
  mainIpc.handle('connected:icons', () => connected.icons());
  // The link guide's Open button: whether the other app can be brought to the front, and doing it, on its
  // Connected apps page when it handles its link (Grapevine's launcher).
  const knownApp = (id) => connected.knownApps.find((x) => x.id === String(id).slice(0, 200) && x.id !== APP_ID) ?? null;
  mainIpc.handle('connected:can-open', async (_e, id) => {
    const known = knownApp(id);
    return !!(known && (await launcher.find(known).catch(() => null)));
  });
  mainIpc.handle('connected:open', async (_e, id) => {
    const known = knownApp(id);
    return known ? launcher.open(known, { link: 'connected-apps', from: 'pear-drops' }) : { ok: false, link: false, text: 'Not an app Pear Drops links with' };
  });
  mainIpc.handle('connected:activity', (_e, id, opts) => {
    const o = opts && typeof opts === 'object' ? opts : {};
    return connected.activityPage(String(id).slice(0, 200), {
      filter: ['all', 'out', 'in', 'problems'].includes(o.filter) ? o.filter : 'all',
      before: Number.isInteger(o.before) ? o.before : null,
      limit: Math.min(50, Math.max(1, Number(o.limit) || 10)),
    });
  });
  mainIpc.handle('notify:test', () => notifier.test());
  // Settings › Privacy: back up now, and show where the copies are.
  mainIpc.handle('backups:run', async () => !!(await backups.run()));
  mainIpc.handle('backups:show', () => {
    fs.mkdirSync(backups.dir, { recursive: true });
    if (DEMO) global.pdOpened.push(backups.dir);
    else shell.openPath(backups.dir);
  });
  mainIpc.handle('notify:system-settings', () => {
    const url = systemSettingsUrl();
    if (url && !DEMO) shell.openExternal(url);
    return !!url;
  });
  mainIpc.handle('player:bounds', (_e, rect) => watcher.setBounds(rectArg(rect)));
  mainIpc.handle('player:sound', (_e, on) => {
    watcher.setSound(on === true);
    farmer.changed();
    return watcher.sound;
  });
  mainIpc.handle('player:spec', () => watcher.spec);
  mainIpc.handle('player:attached', (_e, role, gen, id) => watcher.attach(String(role), Number(gen), Number(id)));
  // Settings › Developer: its lists a page at a time, the report, Copy player state, Why isn't this farming?, Inspect.
  mainIpc.handle('dev:page', (_e, list, opts) => {
    const o = opts && typeof opts === 'object' ? opts : {};
    const page = devLog.page(['errors', 'requests', 'watch'].includes(list) ? list : 'errors', {
      filter: o.filter === 'problems' ? 'problems' : 'all',
      before: Number.isInteger(o.before) ? o.before : null,
      limit: Math.min(50, Math.max(1, Number(o.limit) || 10)),
    });
    return { ...page, kickPage: !!api?.win, answers: developerTools() };
  });
  mainIpc.handle('dev:clear', () => {
    devLog.clear();
    saveDevErrors();
    devChanged();
    return true;
  });
  mainIpc.handle('dev:report', () => diagnosticsReport());
  mainIpc.handle('dev:player-state', () => playerState({ farm: auth.status === 'signed-in' ? farmer.snapshot() : null, settings: store.get() }));
  // Why isn't this farming?: the farmer's checks for a drop (the one being watched, unless asked about another).
  mainIpc.handle('dev:why', (_e, campaignId) => farmer.explain({ signedIn: auth.status === 'signed-in', campaignId: ['string', 'number'].includes(typeof campaignId) ? campaignId : null }));
  // Saved straight to Downloads (no system save dialog), then shown in its folder if asked.
  mainIpc.handle('dev:save', () => {
    const d = new Date();
    const two = (n) => String(n).padStart(2, '0');
    // Demo mode and tests: the data folder's own Downloads, never the real one.
    const dir = DEMO ? path.join(app.getPath('userData'), 'Downloads') : app.getPath('downloads');
    const file = path.join(dir, `pear-drops-diagnostics-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.txt`);
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, diagnosticsReport());
      devSavedFile = file;
      return { file, name: path.basename(file) };
    } catch (err) {
      console.warn('Couldn’t save diagnostics:', err.message);
      return { error: true };
    }
  });
  mainIpc.handle('dev:show-file', () => {
    if (!devSavedFile || !fs.existsSync(devSavedFile)) return false;
    if (DEMO) global.pdOpened.push(devSavedFile);
    else shell.showItemInFolder(devSavedFile);
    return true;
  });
  mainIpc.handle('dev:inspect', (_e, which) => inspect(String(which)));
  mainIpc.handle('open:external', (_e, url) => {
    if (typeof url !== 'string') return;
    if (/^https:\/\/(www\.)?kick\.com\//.test(url)) openLink(url);
    // A drop's About page or a connect link, exactly as Kick gave them.
    else if (farmer.knownLinks().has(url)) openLink(url);
    // Links in release notes, and the release page.
    else if (/^https:\/\/github\.com\//.test(url)) openLink(url);
  });

  mainIpc.handle('update:status', () => updates.status());
  mainIpc.handle('update:check', () => updates.check());
  mainIpc.handle('update:install', () => updates.install());
  mainIpc.handle('update:restart', () => updates.restart());
  mainIpc.handle('update:settings', (_e, patch) => updates.settings(patch && typeof patch === 'object' ? patch : {}));
  mainIpc.handle('update:use-dmg', () => updates.useDmg());
  mainIpc.handle('update:open-page', () => openLink(updates.status().page || `https://github.com/${updates.status().repo}/releases/latest`));
  // Mac: System Settings > Privacy & Security > App Management, where the app may update itself.
  mainIpc.handle('update:privacy-settings', () => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_AppBundles'));
  mainIpc.handle('update:seen', () => updates.dismissJustUpdated());
  // Links in release notes (already limited to https by the page).
  mainIpc.handle('update:open-link', (_e, url) => /^https:\/\//.test(String(url)) && openLink(String(url)));
  mainIpc.handle('update:changelog', () => {
    try {
      return parseChangelog(fs.readFileSync(path.join(APP_ROOT, 'CHANGELOG.md'), 'utf8'));
    } catch {
      return [];
    }
  });
}

/** Copy diagnostics: the app, the system and its state, then the three lists. Never the account's name. */
function diagnosticsReport() {
  const os = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[process.platform] || process.platform;
  const signedIn = auth.status === 'signed-in';
  return diagnostics({
    app: { version: app.getVersion(), packaged: app.isPackaged, electron: process.versions.electron, chrome: process.versions.chrome },
    sys: { os, release: process.getSystemVersion?.() ?? '', arch: process.arch, locale: app.getLocale() },
    lines: reportLines({
      farm: signedIn ? farmer.snapshot() : null,
      settings: store.get(),
      auth,
      schema: db?.version,
      backups: backups?.status(),
      updates: updates?.status(),
      connected: connected?.state(),
      daily: signedIn ? dailyReward?.snapshot() : null,
      developerTools: developerTools(),
    }),
    errors: devLog.list('errors'),
    requests: devLog.list('requests'),
    watch: devLog.list('watch'),
  });
}

/**
 * Inspect: Chrome's developer tools for the stream's page ('player') or the hidden kick.com page the
 * API runs in ('kick'). Both can read the Kick login, so only with Developer tools on. Tests note it
 * in global.pdInspected instead of opening a window.
 */
function inspect(which) {
  if (!developerTools()) return false;
  const wc = which === 'player' ? watcher?.view?.webContents : which === 'kick' ? api?.win?.webContents : null;
  if (!wc || wc.isDestroyed()) return false;
  if (HIDDEN) (global.pdInspected ??= []).push(which);
  else wc.openDevTools({ mode: 'detach' });
  return true;
}

/** Developer tools switched on or off: the answers' text kept or not, Inspect closed, and History told. */
function setDeveloperTools(on) {
  api.keepAnswers = on;
  if (!on) devLog.forgetAnswers();
  if (!on) for (const wc of [watcher?.view?.webContents, api?.win?.webContents]) if (wc && !wc.isDestroyed() && wc.isDevToolsOpened()) wc.closeDevTools();
  history.add('developer-tools', { on, text: on ? 'Developer tools turned on: Inspect can read the Kick login' : 'Developer tools turned off' });
  devChanged();
}

function setupUpdates() {
  const { execFile, spawn } = require('child_process');
  const { net } = require('electron');
  // Tests point the updater at a stand-in GitHub and a copy of the app folder.
  const appRoot = env('PD_UPDATE_APP_ROOT') || APP_ROOT;
  require('./updater').useServer({ api: env('PD_UPDATE_API'), raw: env('PD_UPDATE_RAW') });
  // The repository comes from the folder being updated, so a test's stand-in folder brings its own.
  let pkgRepo = '';
  let formerRepos = [];
  try {
    const pkg = require(path.join(appRoot, 'package.json'));
    pkgRepo = String(pkg.updateRepo || '');
    if (Array.isArray(pkg.formerUpdateRepos)) formerRepos = pkg.formerUpdateRepos.map(String);
  } catch {}
  updates = new Updates({
    version: app.getVersion(),
    installed: app.isPackaged,
    platform: process.platform,
    appRoot,
    dataDir: app.getPath('userData'),
    saved: db.slot('updates'),
    tempDir: app.getPath('temp'),
    downloadsDir: app.getPath('downloads'),
    execPath: process.execPath,
    pid: process.pid,
    pkgRepo,
    formerRepos,
    // A git checkout or a dev copy only checks: installing would overwrite the work in progress.
    devCopy: !app.isPackaged && !env('PD_UPDATE_APP_ROOT') && (fs.existsSync(path.join(APP_ROOT, '.git')) || !!env('PD_DEV_DATA')),
    fetch: (url, opts) => net.fetch(url, opts),
    runTool: (cmd, args) => new Promise((res, rej) => execFile(cmd, args, { maxBuffer: 1 << 20 }, (e, out, err) => (e ? rej(e) : res(`${out}\n${err}`)))),
    spawn: (cmd, args) => spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref(),
    openExternal: (url) => openLink(url),
    openPath: (file) => shell.openPath(file),
    quit: () => app.quit(),
    relaunch: () => {
      app.relaunch();
      app.exit(0);
    },
  }).load();
  updates.on('status', (status) => sendTo(mainWindow, 'update:status', status));
  if (!HIDDEN || env('PD_UPDATE_API')) updates.start();
}

// Windows only shows desktop notifications for an app with an ID, the installer's appId.
if (process.platform === 'win32') {
  let appId = 'com.streamorchard.peardrops';
  try {
    appId = require(path.join(APP_ROOT, 'package.json')).build?.appId || appId;
  } catch {}
  app.setAppUserModelId(app.isPackaged ? appId : process.execPath);
}

app.whenReady().then(async () => {
  for (const ses of [session.defaultSession, session.fromPartition(PARTITION)]) guard.lockSession(ses, isApp);
  session.fromPartition(PARTITION).setUserAgent(app.userAgentFallback);
  if (HIDDEN && process.platform === 'darwin') app.dock.hide();
  if (process.platform === 'darwin' && !HIDDEN) {
    const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'renderer', 'assets', 'icon.png'));
    if (!icon.isEmpty()) app.dock.setIcon(icon);
  }

  // Every Kick page the app opens is muted at the window level.
  // Kick's pages (player, login, API page) are always muted. The app's own pages
  // aren't: the dashboard plays the alert chime.
  const kickSession = session.fromPartition(PARTITION);
  app.on('web-contents-created', (_event, contents) => {
    if (contents.session === kickSession || HIDDEN) contents.setAudioMuted(true);
    guardContents(contents, { isApp });
    if (contents.session === kickSession) noteKickPage(contents);
    // The docked stream and chat keep their keys: Ctrl/⌘+K there opens the search box all the same.
    if (contents.getType() === 'webview')
      contents.on('before-input-event', (event, input) => {
        if (!isPaletteKey(input)) return;
        event.preventDefault();
        showPalette();
      });
  });

  store = new Store();
  db = openDb(app.getPath('userData'), { log: (text) => console.warn(text) });
  devErrors = db.slot('devErrors');
  devLog.restore(devErrors.load().errors);
  // Once, from an older version's files.
  const imported = db.importFiles(app.getPath('userData'));
  security = await setupSecurity(() => store.get().forgetOnQuit, db.slot('security'), { closePages: closeKickPages });
  // The system keychain, for Connected apps' pairing keys. Asked before the window opens: from
  // there to registerIpc() nothing may wait, or the page's first questions (What's new, its
  // state) come before anything can answer them. (PD_TEST_SLOW_KEYCHAIN: a slow one, in a test.)
  const slowKeychain = Number(env('PD_TEST_SLOW_KEYCHAIN')) || 0;
  if (slowKeychain) await new Promise((r) => setTimeout(r, slowKeychain));
  const crypt = (await safeStorage.isAsyncEncryptionAvailable())
    ? {
        encrypt: async (t) => (await safeStorage.encryptStringAsync(t)).toString('base64'),
        decrypt: async (t) => {
          const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(t, 'base64'));
          return { text: result, reEncrypt: shouldReEncrypt }; // saved again with the system's new key
        },
      }
    : {};
  api = DEMO ? demo.api : new KickApi();
  api.keepAnswers = developerTools();
  api.onRequest = (r) => {
    devLog.request(r);
    devChanged();
  };
  if (DEMO) demo.installStage(session.fromPartition(PARTITION), { eventSeconds: Number(env('PD_DEMO_EVENT_SECONDS')) || 120 });
  createMainWindow();
  watcher = new Watcher(() => mainWindow, () => store.get(), { silent: HIDDEN });
  history = new History(db).load();
  // The data was damaged: say what was put back, in History.
  if (db.restored) {
    const at = db.restored.at && new Date(db.restored.at);
    history.add(db.restored.from ? 'data-restored' : 'data-reset', {
      backup: db.restored.from,
      text: at
        ? `The app’s data was damaged, so the backup from ${at.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} was put back`
        : 'The app’s data was damaged and there was no good backup, so it started afresh',
    });
  }
  backups = new Backups({ db, dir: app.getPath('userData'), settings: () => store.get(), history, log: (text) => console.warn(text) }).start();
  backups.on('change', () => sendState());
  archive = new DropArchive(app.getPath('userData'), db, {
    resolveUrl: assetUrl,
    // Downloaded in the Kick session, as the site itself would load them.
    fetchImage: async (url) => {
      const res = await session.fromPartition(PARTITION).fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length > 5 * 1024 * 1024) throw new Error('too large');
      return { buffer, type: res.headers.get('content-type') };
    },
  }).load();
  if (DEMO) demo.seedArchive(archive);
  // Drops from before the archive existed, rebuilt from what the history recorded (once: since
  // then, the archive has every drop the history mentions).
  if (imported.includes(OLD_FILES.history)) archive.backfill(history.all());
  protocol.handle(IMAGE_SCHEME, async (request) => {
    const file = archive.fileFor(request.url);
    if (!file) return new Response(null, { status: 404 });
    try {
      return new Response(await fs.promises.readFile(file.path), { headers: { 'content-type': file.type, 'cache-control': 'max-age=31536000, immutable' } });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
  if (DEMO && env('PD_DEMO_SEED') && history.isEmpty()) demo.seedHistoryLog(history);
  createNotifier();
  // The computer's own language, first choice ("en-GB"): a stream for the daily reward in it comes first.
  const language = () => app.getPreferredSystemLanguages?.()[0] ?? app.getLocale();
  farmer = new Farmer({ api, watcher, store, history, archive, cache: db.cache, rewardWatch: rewardWatchBlocker, language });
  // Settings › Developer › Watch events: each one from the player, credited once progress goes up.
  watcher.on('watch-event', ({ channelId }) => {
    devLog.watch({ slug: watcher.slug, channelId });
    devChanged();
  });
  farmer.on('credited', ({ slug }) => {
    devLog.credited(slug);
    devChanged();
  });
  notifyFarming();
  farmer.seedFromHistory();
  farmer.loadCache();
  let historyTimer = null;
  history.onAdd(() => {
    if (historyTimer) return;
    historyTimer = setTimeout(() => {
      historyTimer = null;
      sendTo(mainWindow, 'history:changed');
    }, 1000);
  });
  farmer.on('update', sendState);
  createDailyReward();
  // Connected apps, through Grapevine. Demo mode and developer copies get a folder of their own, so
  // they never see (or pair with) the apps you really use; GRAPEVINE_DIR still wins, to try one
  // with a developer copy of Stream Multiview.
  linkDir = env('GRAPEVINE_DIR') || (DEMO || env('PD_DEV_DATA') ? path.join(app.getPath('userData'), 'grapevine') : null);
  connected = new Connected({
    store,
    farmer,
    auth: () => auth,
    version: app.getVersion(),
    history,
    show: showMain, // a click on Stream Multiview's farming widget
    reward: () => (auth.status === 'signed-in' ? dailyReward.snapshot() : null),
    showReward, // a click on its daily reward chest
    keys: fileKeyStore(path.join(app.getPath('userData'), 'grapevine.json'), crypt),
    // Grapevine reads GRAPEVINE_DIR itself: an installed copy always uses the shared place.
    place: { env: { ...process.env, GRAPEVINE_DIR: linkDir ?? '' } },
    // Demo mode: "installed" means a folder the stand-in makes, not the real Stream Multiview.
    appDataDir: DEMO ? path.join(app.getPath('userData'), 'demo-apps') : app.getPath('appData'),
  });
  // The link guide's Open button: Grapevine's launcher, which finds the other app only from what the
  // system shows. Demo mode: the stand-in, "installed" by its folder and opened by noting it
  // (pdDemo.opened), never the real app.
  launcher = DEMO
    ? {
        find: async (known) => (fs.existsSync(path.join(app.getPath('userData'), 'demo-apps', known.dataFolder)) ? { path: null, links: true } : null),
        open: async (known, { link }) => {
          global.pdDemo.opened.push(known.id);
          return { ok: true, link: !!link, text: `Opened ${known.name}` };
        },
      }
    : createLauncher({
        readShortcut: (lnk) => shell.readShortcutLink(lnk),
        openPath: (file) => shell.openPath(file),
        openExternal: (url) => shell.openExternal(url),
        handlerFor: (url) => app.getApplicationNameForProtocol(url),
      });
  connected.on('change', sendState);
  connected.on('change', noticeWatching);
  connected.on('change', () => farmer.rewardWatchChanged());
  // The Activity view refetches its page when there's something new (at most a few times a second).
  let activityTimer = null;
  connected.on('activity', () => {
    if (activityTimer) return;
    activityTimer = setTimeout(() => {
      activityTimer = null;
      sendTo(mainWindow, 'connected:activity');
    }, 300);
  });
  farmer.on('update', () => connected.update());
  dailyReward.on('change', () => connected.updateReward());
  connected.sync();
  connected.updateReward();
  // Stored images replace Kick's links as they arrive.
  archive.on('images', () => {
    farmer.buildModel();
    farmer.changed();
  });
  // Dev copies and tests (own data folder) can reach the engine from Playwright.
  if (env('PD_DEV_DATA')) global.pdDebug = { api, farmer, watcher, store, connected };
  tray = new TrayController({
    ipc: trayIpc,
    preload: path.join(__dirname, '..', 'preload', 'app.js'),
    onShowMain: showMain,
    onPalette: showPalette,
    onQuit: () => app.quit(),
    onAction: (name) => {
      if (name === 'pause') farmer.setPaused(true);
      else if (name === 'resume') farmer.setPaused(false);
      else if (name === 'skip') farmer.skip();
      else if (name === 'refresh') farmer.tick({ force: true });
    },
  });
  tray.create();
  if (global.pdDebug) global.pdDebug.tray = tray;
  setInterval(updateTray, 15_000);
  if (DEMO) setupDemo();
  powerMonitor.on('resume', () => auth.status === 'signed-in' && !farmer.paused && farmer.handleResume());
  farmer.on('auth-lost', () => {
    stopFarming();
    setAuth({ status: 'signed-out', user: null });
    notifier.send('signedOut', { title: 'Signed out of Kick', body: 'Your Kick login expired. Sign in again to keep collecting drops.' });
    showMain();
  });
  farmer.on('stall-alert', ({ minutes, events }) => {
    notifier.send('conflict', { title: 'Another Kick stream is taking your drop credit', body: `${events} watch events got no credit. Kick credits only one stream per account, so close any other streams to continue progressing drops.` });
    sendTo(mainWindow, 'alert', { kind: 'stall', minutes, events });
    if (process.platform === 'darwin' && !HIDDEN && mainWindow && !mainWindow.isFocused()) app.dock.bounce('informational');
  });
  registerIpc();
  setupUpdates();

  mainWindow.webContents.once('did-finish-load', () => sendState());
  await checkAuth();

  app.on('activate', () => showMain());
});

app.on('before-quit', () => {
  quitting = true;
  connected?.stop(); // says goodbye, so the other app knows at once
  archive?.flush();
  updates?.stop();
  backups?.stop();
});

// Last, after farming has stopped: saves the run's numbers so a restart carries them on, and
// closes the database.
app.on('will-quit', () => {
  saveDevErrors();
  farmer?.flushCache();
  archive?.flush();
  db?.close();
});

app.on('window-all-closed', () => {
  stopFarming();
  app.quit();
});
