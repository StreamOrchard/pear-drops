// The link guide (src/renderer/link-guide.js) in the real app, with a stand-in Stream Multiview: it
// offers itself after signing in when the app is installed, once; the dashboard's notice for someone
// signed in already; Guide me on the card; every step ticking itself off up to a real round trip;
// the Open button (demo mode's stand-in, never the real app); and every phase fitting a small window.
const test = require('node:test');
const assert = require('node:assert/strict');
const { launchApp, until } = require('./app');

const MV = 'com.glowingpear.streammultiview';
let a;
test.before(async () => {
  a = await launchApp({ signedIn: false, size: { width: 1280, height: 720 } });
});
test.after(async () => {
  await a.demo((d) => d.multiview({ stop: true })).catch(() => {});
  assert.deepEqual(a.errors, []);
  await a.close();
});

const guideOpen = () => a.win.evaluate(() => !document.querySelector('#guide').hidden);
const stepStates = () => a.win.$$eval('#guide .gs', (els) => els.map((e) => [...e.classList].find((c) => c !== 'gs')).join(' '));
const linkGuide = () => a.app.evaluate(() => global.pdDebug.store.get().linkGuide);
/** The guide's left column fits: nothing hidden below the window, every button on screen. */
async function fits(what) {
  const [scroll, client, bottom, height] = await a.win.evaluate(() => {
    const l = document.querySelector('#guide .guide-left');
    return [l.scrollHeight, l.clientHeight, Math.max(...[...l.querySelectorAll('.btn')].map((b) => b.getBoundingClientRect().bottom)), innerHeight];
  });
  assert.ok(scroll <= client, `${what} fits without scrolling (${scroll} > ${client})`);
  assert.ok(bottom <= height, `${what}: its buttons are on screen (${bottom} > ${height})`);
}
async function signIn() {
  await until(a.win, () => !document.querySelector('#welcome').hidden, 'the welcome screen');
  await a.win.click('#welcome [data-action="login"]');
  await until(a.win, () => document.querySelector('#welcome').hidden, 'signed in', 20000);
}

test('not installed: signing in goes straight to the dashboard, with no notice', async () => {
  await signIn();
  await until(a.win, () => document.querySelector('#hero .hero-title'), 'the dashboard', 20000);
  assert.equal(await guideOpen(), false);
  assert.equal(await a.win.locator('.banner.link-offer').count(), 0);
});

test('installed later, signed in already: a notice on the dashboard instead, until it’s dismissed', async () => {
  await a.demo((d) => d.multiview({ stop: true })); // installed, not running
  await until(a.win, () => document.querySelector('.banner.link-offer'), 'the Link notice');
  assert.match(await a.win.textContent('.banner.link-offer'), /Stream Multiview is on this computer/);
  assert.equal(await guideOpen(), false, 'no takeover for someone signed in already');
  await until(a.win, () => document.querySelector('.banner.link-offer .icon-wrap img'), 'its logo');
  await a.win.click('.banner.link-offer [data-action="guide-dismiss"]');
  await until(a.win, () => !document.querySelector('.banner.link-offer'), 'the notice gone');
  assert.deepEqual(await linkGuide(), { [MV]: 'dismissed' });
});

test('only what it should be is kept: an app id and done or dismissed', async () => {
  await a.win.evaluate((id) => window.pd.setSettings({ linkGuide: { [id]: 'done', other: 'bogus', more: 5 } }), MV);
  assert.deepEqual(await linkGuide(), { [MV]: 'done' });
  await a.win.evaluate(() => window.pd.setSettings({ linkGuide: 'everything' }));
  assert.deepEqual(await linkGuide(), {});
});

test('signing in with it installed: the guide offers itself, and Not now is remembered', async () => {
  await a.win.evaluate(() => window.pd.logout());
  await signIn();
  await until(a.win, () => !document.querySelector('#guide').hidden, 'the link guide');
  assert.equal(await a.win.evaluate(() => document.querySelector('#app').hidden), true, 'it takes the window');
  assert.match(await a.win.textContent('#guide h1'), /Link Pear Drops with Stream Multiview/);
  assert.match(await a.win.textContent('#guide .features'), /The drop credit stays here/);
  await fits('the intro');
  assert.equal(await a.app.evaluate(() => global.pdDebug.connected.state().running), false, 'nothing listens yet');
  await a.win.click('#guide [data-action="guide-close"]');
  await until(a.win, () => document.querySelector('#guide').hidden && !document.querySelector('#app').hidden, 'the dashboard');
  assert.deepEqual(await linkGuide(), { [MV]: 'dismissed' });
  assert.equal(await a.win.locator('.banner.link-offer').count(), 0, 'and no notice after it');
});

test('Guide me on the card, and Esc', async () => {
  await a.win.click('button.icon-only[data-action="settings"]');
  await a.win.click('[data-action="settings-tab"][data-id="apps"]');
  await until(a.win, () => document.querySelector('.app-card [data-action="link-guide"]'), 'Guide me');
  await a.win.click('.app-card [data-action="link-guide"]');
  await until(a.win, () => !document.querySelector('#guide').hidden, 'the guide');
  assert.equal(await a.win.locator('.settings-modal').count(), 0, 'Settings closed under it');
  await a.win.keyboard.press('Escape');
  await until(a.win, () => document.querySelector('#guide').hidden, 'closed by Esc');
});

test('every step ticks itself off, up to a real round trip', async () => {
  // From the search box this time.
  await a.win.evaluate(() => palette.open());
  await a.win.type('#pal-q', 'Link Stream Multiview');
  await until(a.win, () => document.querySelector('.pal-row.on')?.textContent.includes('Link Stream Multiview'), 'the command');
  await a.win.keyboard.press('Enter');
  await until(a.win, () => !document.querySelector('#guide').hidden && document.querySelector('#guide [data-action="guide-link"]'), 'the intro');
  await a.win.click('#guide .welcome-cta [data-action="guide-link"]');
  await until(a.win, () => document.querySelectorAll('#guide .gs').length === 4, 'the steps');
  await until(a.win, () => document.querySelector('#guide .gs.active')?.textContent.includes('Switch on Connect in Stream Multiview'), 'waiting for Stream Multiview');
  assert.equal(await stepStates(), 'done active todo todo');
  assert.equal(await a.app.evaluate(() => global.pdDebug.connected.state().running), true, 'Link them switched it on');
  await fits('the steps');
  // Found (demo mode: the stand-in's folder): Open brings it to the front, never the real app.
  await until(a.win, () => document.querySelector('#guide .gs.active [data-action="guide-open-app"]'), 'Open Stream Multiview');
  await a.win.click('#guide .gs.active [data-action="guide-open-app"]');
  let opened = [];
  for (let i = 0; i < 40 && !opened.length; i++) opened = (await a.app.evaluate(() => global.pdDemo.opened)) || (await a.win.waitForTimeout(100), []);
  assert.deepEqual(opened, [MV]);
  // Open, its switch still off; then switched on there: it asks to pair, and Allow is right here.
  await a.demo((d) => d.multiview({ on: false }));
  await a.win.waitForTimeout(1500);
  assert.equal(await stepStates(), 'done active todo todo');
  await a.demo((d) => d.multiviewSwitch(true));
  await until(a.win, () => document.querySelector('#guide .gs.active [data-action="connected-allow"]'), 'Allow', 20000);
  assert.equal(await stepStates(), 'done done active todo');
  assert.match(await a.win.textContent('#guide .gs.active'), /Stream Multiview \(stand-in\) 0\.4\.0 asks to pair/);
  await fits('Allow');
  await a.win.click('#guide .gs.active [data-action="connected-allow"]');
  await until(a.win, () => document.querySelector('#guide .guide-left.phase-linked'), 'linked', 30000);
  assert.match(await a.win.textContent('#guide .lede'), /Stream Multiview 0\.4\.0 answered in \d+ ms/);
  assert.match(await a.win.textContent('#guide .gb-chip'), /Linked · \d+ ms/);
  assert.equal(await a.win.locator('#guide .gb-rider').count(), 3, 'what goes each way, riding the line');
  await fits('Linked');
  // Connected apps from here: Settings on its card, the guide closed.
  await a.win.click('#guide [data-action="guide-settings"]');
  await until(a.win, () => document.querySelector('.settings-modal .app-card.connected'), 'the card, connected');
  assert.equal(await guideOpen(), false);
  assert.equal(await a.win.locator('.app-card [data-action="link-guide"]').count(), 0, 'no Guide me once linked');
  await a.win.keyboard.press('Escape');
});
