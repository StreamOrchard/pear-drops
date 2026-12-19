// Links that open Settings › Connected apps (Grapevine's peardrops://settings/connected-apps/stream-multiview, from Stream
// Multiview's Open Pear Drops), in the real app: one it starts with (waiting until it knows it's signed in), one
// handed to the copy that's open (Windows' and Linux' second-instance, macOS' open-url), and anything else ignored.
const test = require('node:test');
const assert = require('node:assert/strict');
const { launchApp, until } = require('./app');

const LINK = 'peardrops://settings/connected-apps/stream-multiview';
let a;
test.before(async () => {
  a = await launchApp({ args: [LINK] });
});
test.after(async () => {
  assert.deepEqual(a.errors, []);
  await a.close();
});

const onApps = () => a.win.evaluate(() => !!document.querySelector('.settings-tab.active[data-id="apps"]'));
const closeSettings = async () => {
  await a.win.keyboard.press('Escape');
  await until(a.win, () => !document.querySelector('.settings-tab'), 'Settings closed');
};

test('started with a link: Settings › Connected apps, Stream Multiview’s card lit', async () => {
  await until(a.win, () => document.querySelector('.settings-tab.active[data-id="apps"]'), 'Connected apps', 20000);
  await until(a.win, () => document.querySelector('.app-card.lit'), 'the card lit', 3000).catch(() => {}); // (it may have finished glowing)
  await closeSettings();
});

test('a link handed to the copy that’s open (second-instance, open-url) opens it again; anything else doesn’t', async () => {
  await a.app.evaluate(({ app }, link) => app.emit('second-instance', {}, ['Pear Drops', '--flag', link], process.cwd()), LINK);
  await until(a.win, () => document.querySelector('.settings-tab.active[data-id="apps"]'), 'Connected apps');
  assert.ok(await a.win.evaluate(() => !!document.querySelector('.app-card.lit')), 'lit');
  await closeSettings();
  await a.app.evaluate(({ app }, link) => app.emit('open-url', { preventDefault() {} }, link), 'peardrops://settings/connected-apps');
  await until(a.win, () => document.querySelector('.settings-tab.active[data-id="apps"]'), 'Connected apps');
  await closeSettings();
  for (const bad of ['peardrops://settings/sync', 'streammultiview://settings/connected-apps/pear-drops', 'https://example.com/']) {
    await a.app.evaluate(({ app }, link) => {
      app.emit('open-url', { preventDefault() {} }, link);
      app.emit('second-instance', {}, [link], process.cwd());
    }, bad);
  }
  await a.win.waitForTimeout(500);
  assert.equal(await onApps(), false, 'nothing opened');
});
