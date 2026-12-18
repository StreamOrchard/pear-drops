// The link guide's steps (src/renderer/link-guide.js): what each step says for every way the link
// can stand, which app it offers itself for, and the two apps' picture. In a sandbox like the other
// renderer scripts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIR = path.join(__dirname, '..', '..', '..', 'src', 'renderer');
const noop = () => {};
const saved = [];
const ctx = vm.createContext({
  document: { querySelector: () => null, addEventListener: noop, documentElement: { addEventListener: noop, dataset: {} } },
  window: { addEventListener: noop, pd: { setSettings: (patch) => saved.push(patch) } },
  navigator: { platform: 'MacIntel' },
  Date,
  Math,
  Number,
  String,
  Array,
  JSON,
  Object,
  Map,
  Set,
});
for (const file of ['icons.js', 'format.js', 'link-guide.js']) vm.runInContext(fs.readFileSync(path.join(DIR, file), 'utf8'), ctx, { filename: file });
// What app.js gives it: each capability's words, the state and the ui.
vm.runInContext(
  `var CAPABILITIES = {
    'drops.farming': { out: ['pulse'], guide: ['pulse', 'Your farming in its toolbar', 'x'] },
    players: { in: ['users'], guide: ['target', 'The drop credit stays here', 'y'] },
  };
  var ui = {};
  var state = null;`,
  ctx,
);
const run = (code, vars = {}) => {
  Object.assign(ctx, vars);
  return vm.runInContext(code, ctx);
};

const MV = 'com.glowingpear.streammultiview';
const peer = (p = {}) => ({ id: MV, name: 'Stream Multiview', installed: true, enabled: false, status: 'off', shares: { out: ['drops.farming'], in: ['players'] }, ...p });
const steps = (p, g = { phase: 'steps' }) => run('guideSteps(p, g)', { p: peer(p), g });
const states = (v) => v.steps.map((s) => s.state).join(' ');
const step = (v, id) => v.steps.find((s) => s.id === id);

test('it starts on the intro while nothing is switched on', () => {
  const v = steps({}, { phase: 'intro' });
  assert.equal(v.phase, 'intro');
  assert.equal(v.bond, 'off');
  assert.equal(v.steps.length, 0);
  // Already switched on here: straight to the steps, whatever phase it asked for.
  assert.equal(steps({ enabled: true, status: 'waiting' }, { phase: 'intro' }).phase, 'steps');
});

test('step 1 is Pear Drops’ own switch, with a button while it’s off', () => {
  const v = steps({});
  assert.equal(states(v), 'active todo todo todo');
  assert.deepEqual({ ...step(v, 'here').action }, { action: 'guide-link', label: 'Switch on', icon: 'power' });
  assert.equal(v.bond, 'waiting');
});

test('step 2 waits for the other app’s switch, and says what it knows about it', () => {
  const open = steps({ enabled: true, status: 'waiting' });
  assert.equal(states(open), 'done active todo todo');
  assert.match(step(open, 'there').text, /^Open Stream Multiview, then switch on Connect/);
  assert.equal(step(open, 'there').action, undefined, 'nothing to press here: it waits, with a spinner');
  assert.match(step(steps({ enabled: true, status: 'waiting', reason: 'switched-off' }), 'there').text, /^Stream Multiview is open\. Switch on Connect/);
  assert.match(step(steps({ enabled: true, status: 'waiting', reason: 'disconnected-there' }), 'there').text, /switched off in Stream Multiview/);
});

test('step 3 is the pairing: Allow here, or in the other app', () => {
  const here = steps({ enabled: true, status: 'confirm', asking: { name: 'Stream Multiview', version: '0.4.0' } });
  assert.equal(states(here), 'done done active todo');
  assert.match(step(here, 'pair').text, /<b>Stream Multiview 0\.4\.0<\/b> asks to pair/);
  assert.deepEqual({ ...step(here, 'pair').action }, { action: 'connected-allow', label: 'Allow', icon: 'check', primary: true });
  assert.match(step(steps({ enabled: true, status: 'confirm' }), 'pair').text, /<b>Stream Multiview<\/b> asks/, 'no asking: its own name');
  const there = steps({ enabled: true, status: 'waiting', reason: 'confirm-there' });
  assert.equal(states(there), 'done done active todo');
  assert.match(step(there, 'pair').text, /Press <b>Allow<\/b> in Stream Multiview’s Connected apps/);
  assert.equal(step(there, 'pair').action, undefined);
});

test('a pairing that doesn’t match, or apps that can’t talk, say what to do', () => {
  const us = steps({ enabled: true, status: 'pair-again', keyHeldBy: 'us' });
  assert.equal(states(us), 'done done warn todo');
  assert.equal(step(us, 'pair').title, 'Pair again');
  assert.equal(step(us, 'pair').action.action, 'connected-pair-again');
  assert.equal(us.bond, 'problem');
  const them = steps({ enabled: true, status: 'pair-again', keyHeldBy: 'them' });
  assert.match(step(them, 'pair').text, /Press <b>Pair again<\/b> in Stream Multiview’s/);
  assert.equal(step(them, 'pair').action, undefined);
  const old = steps({ enabled: true, status: 'incompatible', report: { text: 'Update Stream Multiview to 0.5.0 or later' } });
  assert.equal(states(old), 'done done bad todo');
  assert.equal(step(old, 'pair').text, 'Update Stream Multiview to 0.5.0 or later');
  assert.match(step(steps({ enabled: true, status: 'incompatible' }), 'pair').text, /can’t talk yet/);
});

test('step 4 is a real round trip: linked once it answers', () => {
  const testing = steps({ enabled: true, status: 'connected' }, { phase: 'steps', test: { running: true } });
  assert.equal(states(testing), 'done done done active');
  assert.match(step(testing, 'linked').text, /Saying hello/);
  assert.equal(testing.bond, 'linked');
  const failed = steps({ enabled: true, status: 'connected' }, { phase: 'steps', test: { result: { ok: false, text: 'No answer' } } });
  assert.equal(states(failed), 'done done done warn');
  assert.equal(step(failed, 'linked').action.action, 'guide-test');
  const ok = steps({ enabled: true, status: 'connected' }, { phase: 'intro', test: { result: { ok: true, ms: 3, text: 'Stream Multiview 0.4.0 answered in 3 ms' } } });
  assert.deepEqual({ ...ok, steps: [...ok.steps] }, { phase: 'linked', bond: 'linked', steps: [] });
});

test('the steps that happen in the other app can bring it to the front, once it’s been found', () => {
  const g = { phase: 'steps', canOpen: true };
  const open = { action: 'guide-open-app', label: 'Open Stream Multiview', icon: 'external' };
  assert.deepEqual({ ...step(steps({ enabled: true, status: 'waiting' }, g), 'there').action }, open);
  assert.deepEqual({ ...step(steps({ enabled: true, status: 'waiting', reason: 'confirm-there' }, g), 'pair').action }, open);
  assert.deepEqual({ ...step(steps({ enabled: true, status: 'pair-again', keyHeldBy: 'them' }, g), 'pair').action }, open);
  // Not for what happens here, and not while it's still being looked for ('asking') or wasn't found.
  assert.equal(step(steps({ enabled: true, status: 'confirm' }, g), 'pair').action.action, 'connected-allow');
  assert.equal(step(steps({ enabled: true, status: 'pair-again', keyHeldBy: 'us' }, g), 'pair').action.action, 'connected-pair-again');
  assert.equal(step(steps({ enabled: true, status: 'waiting' }, { phase: 'steps', canOpen: 'asking' }), 'there').action, undefined);
  assert.equal(step(steps({ enabled: true, status: 'waiting' }, { phase: 'steps', canOpen: false }), 'there').action, undefined);
});

test('an app’s name is escaped wherever the steps say it', () => {
  const v = steps({ name: '<i>Multi</i>', enabled: true, status: 'waiting' }, { phase: 'steps', canOpen: true });
  assert.doesNotMatch(v.steps.map((s) => s.title + s.text + (s.action?.label ?? '')).join(''), /<i>/);
});

test('it offers itself for an app that’s installed, not switched on, and not offered before', () => {
  const offer = (peers, linkGuide = {}) => run('guideOffer(o)?.id ?? null', { state: { connected: { peers }, settings: { linkGuide } }, o: {} });
  assert.equal(offer([peer()]), MV);
  assert.equal(offer([peer({ installed: false })]), null, 'not installed: nothing');
  assert.equal(offer([peer({ enabled: true, status: 'waiting' })]), null, 'switched on already');
  assert.equal(offer([peer({ status: 'connected', enabled: true })]), null);
  assert.equal(offer([peer()], { [MV]: 'dismissed' }), null, 'Not now is remembered');
  assert.equal(offer([peer()], { [MV]: 'done' }), null);
  // The search box: any app not linked yet, installed first.
  const any = (peers) => run('guideOffer({ any: true })?.id ?? null', { state: { connected: { peers }, settings: {} } });
  assert.equal(any([peer({ id: 'a', installed: false }), peer({ id: 'b' })]), 'b');
  assert.equal(any([peer({ id: 'a', installed: false })]), 'a');
  assert.equal(any([peer({ status: 'connected' })]), null);
  assert.equal(run('guideOffer()', { state: null }), null);
});

test('closing remembers it once, as done or dismissed', () => {
  saved.length = 0;
  run('rememberGuide(id, "dismissed")', { id: MV, state: { settings: { linkGuide: { other: 'done' } } } });
  assert.deepEqual(JSON.parse(JSON.stringify(saved)), [{ linkGuide: { other: 'done', [MV]: 'dismissed' } }]);
  run('rememberGuide(id, "done")', { id: MV, state: { settings: { linkGuide: { [MV]: 'dismissed' } } } });
  run('rememberGuide(null, "done")', { state: { settings: {} } });
  assert.equal(saved.length, 1, 'already remembered, or no app: nothing more saved');
});

test('signing in opens it for an app to offer, once', () => {
  run('guide.app = null; ui.freshSignIn = true', { state: { connected: { peers: [peer({ enabled: true, status: 'waiting' })] }, settings: {} } });
  run('offerGuide()');
  assert.equal(run('guide.app'), null, 'nothing to offer');
  assert.equal(run('ui.freshSignIn'), false, 'and it doesn’t ask again');
  run('ui.freshSignIn = true', { state: { connected: { peers: [peer()] }, settings: {} } });
  run('offerGuide()');
  assert.equal(run('guide.app'), MV);
  assert.equal(run('guide.phase'), 'intro');
  run('guide.app = null; offerGuide()');
  assert.equal(run('guide.app'), null, 'only right after signing in');
});

test('the picture: the two apps, the link between them, and what rides it once linked', () => {
  const bond = (v) => run('guideBond(p, v)', { p: peer(), v });
  assert.match(bond({ bond: 'off' }), /gb-off[\s\S]*On this computer/);
  assert.match(bond({ bond: 'waiting' }), /Waiting…/);
  assert.match(bond({ bond: 'problem' }), /Needs a hand/);
  run('guide.test = { result: { ok: true, ms: 4 } }');
  const linked = bond({ bond: 'linked' });
  assert.match(linked, /Linked · 4 ms/);
  assert.equal((linked.match(/gb-rider out/g) ?? []).length, 1, 'what Pear Drops tells it');
  assert.equal((linked.match(/gb-rider in/g) ?? []).length, 1, 'what it tells Pear Drops');
  assert.match(linked, /gb-burst/);
  assert.doesNotMatch(bond({ bond: 'waiting' }), /gb-rider|gb-burst/);
});
