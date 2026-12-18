// The link guide's Open button (src/main/launcher.js): finding another StreamOrchard app from what the
// system already shows, on each system, and opening it.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createLauncher, bundleId } = require('../../../src/main/launcher');

const MV = { id: 'com.glowingpear.streammultiview', name: 'Stream Multiview' };
const plist = (id) => `<?xml version="1.0"?><plist><dict><key>CFBundleName</key><string>x</string><key>CFBundleIdentifier</key>\n\t<string>${id}</string></dict></plist>`;
/** A pretend disk: a path -> its text (or '' for a folder or a file whose text doesn't matter). */
const disk = (files) => ({ exists: (f) => f in files, read: (f) => (f in files ? files[f] : (() => { throw new Error('ENOENT'); })()) });

test('a bundle id from an Info.plist', () => {
  assert.equal(bundleId(plist('com.example.app')), 'com.example.app');
  assert.equal(bundleId('<plist/>'), null);
});

test('macOS: the app in an Applications folder, when its bundle id matches', async () => {
  const app = '/Applications/Stream Multiview.app';
  const runs = [];
  const l = createLauncher({ platform: 'darwin', home: '/Users/pat', ...disk({ [app]: '', [path.posix.join(app, 'Contents', 'Info.plist')]: plist(MV.id) }), run: async (...a) => (runs.push(a), '') });
  assert.equal(await l.find(MV), app);
  assert.equal(runs.length, 0, 'no Spotlight needed');
  // The user's own Applications folder.
  const mine = '/Users/pat/Applications/Stream Multiview.app';
  assert.equal(await createLauncher({ platform: 'darwin', home: '/Users/pat', ...disk({ [mine]: '', [path.posix.join(mine, 'Contents', 'Info.plist')]: plist(MV.id) }), run: async () => '' }).find(MV), mine);
});

test('macOS: another app by that name isn’t it; Spotlight finds it elsewhere by its bundle id', async () => {
  const other = '/Applications/Stream Multiview.app';
  const moved = '/Volumes/Apps/Multiview.app';
  const runs = [];
  const l = createLauncher({
    platform: 'darwin',
    home: '/Users/pat',
    ...disk({ [other]: '', [path.posix.join(other, 'Contents', 'Info.plist')]: plist('com.someone.else'), [moved]: '', [path.posix.join(moved, 'Contents', 'Info.plist')]: plist(MV.id) }),
    run: async (cmd, args) => (runs.push([cmd, ...args]), `/gone/Old.app\n/Users/pat/notes.txt\n${moved}\n`),
  });
  assert.equal(await l.find(MV), moved);
  assert.deepEqual(runs, [['mdfind', `kMDItemCFBundleIdentifier == '${MV.id}'`]]);
  // A folder by that name with no Info.plist isn't an app.
  assert.equal(await createLauncher({ platform: 'darwin', home: '/Users/pat', ...disk({ [other]: '' }), run: async () => '' }).find(MV), null);
  // Nowhere: nothing.
  assert.equal(await createLauncher({ platform: 'darwin', home: '/Users/pat', ...disk({}), run: async () => '' }).find(MV), null);
});

test('macOS: a copy from before a rename (Grapevine’s formerIds) is found too', async () => {
  const moved = { id: 'com.streamorchard.streammultiview', formerIds: ['com.glowingpear.streammultiview', "bad' || x"], name: 'Stream Multiview' };
  const app = '/Applications/Stream Multiview.app';
  const old = disk({ [app]: '', [path.posix.join(app, 'Contents', 'Info.plist')]: plist('com.glowingpear.streammultiview') });
  assert.equal(await createLauncher({ platform: 'darwin', home: '/h', ...old, run: async () => '' }).find(moved), app);
  // Spotlight is asked for each, the bad one left out.
  const runs = [];
  await createLauncher({ platform: 'darwin', home: '/h', ...disk({}), run: async (cmd, args) => (runs.push(args[0]), '') }).find(moved);
  assert.deepEqual(runs, ["kMDItemCFBundleIdentifier == 'com.streamorchard.streammultiview' || kMDItemCFBundleIdentifier == 'com.glowingpear.streammultiview'"]);
});

test('Windows: its shortcut in the Start Menu or on the Desktop, when what it points to is there', async () => {
  const env = { APPDATA: 'C:\\Users\\pat\\AppData\\Roaming', ProgramData: 'C:\\ProgramData', USERPROFILE: 'C:\\Users\\pat', PUBLIC: 'C:\\Users\\Public' };
  const startMenu = 'C:\\Users\\pat\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Stream Multiview.lnk';
  const desktop = 'C:\\Users\\pat\\Desktop\\Stream Multiview.lnk';
  const exe = 'D:\\Apps\\Stream Multiview\\Stream Multiview.exe';
  const targets = { [startMenu]: 'C:\\gone.exe', [desktop]: exe };
  const l = createLauncher({ platform: 'win32', env, ...disk({ [startMenu]: '', [desktop]: '', [exe]: '' }), readShortcut: (lnk) => ({ target: targets[lnk] }) });
  assert.equal(await l.find(MV), desktop, 'the Start Menu one points nowhere: the Desktop one');
  const broken = createLauncher({ platform: 'win32', env, ...disk({ [startMenu]: '' }), readShortcut: () => { throw new Error('not a shortcut'); } });
  assert.equal(await broken.find(MV), null);
  assert.equal(await createLauncher({ platform: 'win32', env: {}, ...disk({}) }).find(MV), null, 'no folders known');
});

test('elsewhere, or an app it can’t name: nothing', async () => {
  assert.equal(await createLauncher({ platform: 'linux', ...disk({}) }).find(MV), null);
  const l = createLauncher({ platform: 'darwin', ...disk({}), run: async () => { throw new Error('never asked'); } });
  assert.equal(await l.find({ id: "x' || true", name: 'X' }), null, 'only plain ids reach Spotlight');
  assert.equal(await l.find({ id: 'com.x' }), null);
  assert.equal(await l.find(null), null);
});

test('a look is good for a minute', async () => {
  let t = 0;
  let runs = 0;
  const l = createLauncher({ platform: 'darwin', home: '/h', ...disk({}), run: async () => (runs++, ''), now: () => t });
  await l.find(MV);
  await l.find(MV);
  assert.equal(runs, 1);
  t = 61_000;
  await l.find(MV);
  assert.equal(runs, 2);
});

test('opening: it, or why not, and a fresh look after a failure', async () => {
  const app = '/Applications/Stream Multiview.app';
  const files = { [app]: '', [path.posix.join(app, 'Contents', 'Info.plist')]: plist(MV.id) };
  const opened = [];
  let answer = '';
  const l = createLauncher({ platform: 'darwin', home: '/h', ...disk(files), run: async () => '', openPath: async (f) => (opened.push(f), answer) });
  assert.deepEqual(await l.open(MV), { ok: true, text: 'Opened Stream Multiview' });
  assert.deepEqual(opened, [app]);
  answer = 'Failed to open';
  assert.deepEqual(await l.open(MV), { ok: false, text: 'Failed to open' });
  delete files[app];
  assert.deepEqual(await l.open(MV), { ok: false, text: 'Stream Multiview wasn’t found' }, 'looked again');
  assert.equal((await createLauncher({ platform: 'linux' }).open(null)).ok, false);
  assert.deepEqual(await createLauncher({ platform: 'darwin', home: '/h', ...disk(files), run: async () => '' }).open(MV), { ok: false, text: 'Stream Multiview wasn’t found' });
});
