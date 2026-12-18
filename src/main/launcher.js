// Bringing another StreamOrchard app (Stream Multiview) to the front, for the link guide's steps that
// happen in it, before the two are linked (so Grapevine can't ask it). Only from what the system
// already shows: on macOS the app with its bundle id (Grapevine's install id, or one it had before a
// rename: its formerIds, so a copy from before a move to StreamOrchard is still found), in an
// Applications folder or found by Spotlight; on Windows its shortcut (Grapevine's name) in the Start Menu or on the Desktop,
// when what it points to is there. Starting it again brings the window that's open forward (its
// single-instance lock). Nothing found, or another system: no button.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const FOUND_MS = 60_000; // how long a look is good for
const ID = /^[A-Za-z0-9.-]+$/;

/** A macOS app's bundle id, from its Info.plist (electron-builder writes it as XML), or null. */
function bundleId(plist) {
  return /<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1] ?? null;
}

/**
 * @param {object} [o]
 * @param {string} [o.platform]
 * @param {Record<string, string | undefined>} [o.env]
 * @param {string} [o.home]
 * @param {(file: string) => boolean} [o.exists]
 * @param {(file: string) => string} [o.read]
 * @param {(cmd: string, args: string[]) => Promise<string>} [o.run] a command's output
 * @param {(lnk: string) => {target?: string}} [o.readShortcut] Electron's shell.readShortcutLink (Windows)
 * @param {(file: string) => Promise<string>} [o.openPath] Electron's shell.openPath: '' when it opened
 * @param {() => number} [o.now]
 */
function createLauncher({
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
  exists = fs.existsSync,
  read = (file) => fs.readFileSync(file, 'utf8'),
  run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { timeout: 5000 }, (err, out) => resolve(err ? '' : String(out)))),
  readShortcut = () => ({}),
  openPath = async () => 'Can’t open apps here',
  now = Date.now,
} = {}) {
  const looked = new Map(); // app id -> { at, found }

  const isApp = (dir, ids) => {
    try {
      return exists(dir) && ids.includes(bundleId(read(path.posix.join(dir, 'Contents', 'Info.plist'))));
    } catch {
      return false;
    }
  };

  async function mac(app, ids) {
    // macOS paths, whatever system this runs on (its tests run everywhere).
    const named = [path.posix.join('/Applications', `${app.name}.app`), path.posix.join(home, 'Applications', `${app.name}.app`)];
    const here = named.find((dir) => isApp(dir, ids));
    if (here) return here;
    // Somewhere else (renamed, another folder): Spotlight knows it by its bundle id.
    const out = await run('mdfind', [ids.map((id) => `kMDItemCFBundleIdentifier == '${id}'`).join(' || ')]);
    return out.split('\n').map((s) => s.trim()).find((dir) => dir.endsWith('.app') && isApp(dir, ids)) ?? null;
  }

  function windows(app) {
    const menu = ['Microsoft', 'Windows', 'Start Menu', 'Programs'];
    const dirs = [env.APPDATA && path.win32.join(env.APPDATA, ...menu), env.ProgramData && path.win32.join(env.ProgramData, ...menu), env.USERPROFILE && path.win32.join(env.USERPROFILE, 'Desktop'), env.PUBLIC && path.win32.join(env.PUBLIC, 'Desktop')];
    for (const dir of dirs.filter(Boolean)) {
      const lnk = path.win32.join(dir, `${app.name}.lnk`);
      if (!exists(lnk)) continue;
      try {
        const target = readShortcut(lnk)?.target;
        if (target && exists(target)) return lnk;
      } catch {}
    }
    return null;
  }

  /** Where the app can be opened from (an .app or a shortcut), or null. */
  async function find(app) {
    if (!app?.name || !ID.test(app.id ?? '')) return null;
    const last = looked.get(app.id);
    if (last && now() - last.at < FOUND_MS) return last.found;
    const ids = [app.id, ...(app.formerIds ?? []).filter((id) => ID.test(id))];
    const found = platform === 'darwin' ? await mac(app, ids) : platform === 'win32' ? windows(app) : null;
    looked.set(app.id, { at: now(), found });
    return found;
  }

  /** Opens it, or brings the copy that's open to the front. */
  async function open(app) {
    const found = await find(app);
    if (!found) return { ok: false, text: `${app?.name ?? 'The app'} wasn’t found` };
    const err = await openPath(found);
    if (err) looked.delete(app.id); // look again next time
    return err ? { ok: false, text: String(err) } : { ok: true, text: `Opened ${app.name}` };
  }

  return { find, open };
}

module.exports = { createLauncher, bundleId };
