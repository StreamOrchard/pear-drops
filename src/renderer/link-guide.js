/* global render, icon, esc, brandMark, setHTML, $, state, ui, CAPABILITIES, closeModal, palette */
// The link guide: a page in the welcome screen's style that walks through linking Pear Drops with
// another StreamOrchard app (Stream Multiview), a step at a time, each step ticking itself off from
// how the link stands (connected.js's peers). It opens after signing in to Kick when that app is
// installed, from its card in Settings › Connected apps, from the search box, and from the
// dashboard's notice.

const guide = {
  app: null, // the app it's linking with (its id); null while closed
  phase: 'intro', // 'intro', then 'steps' once Link them is pressed
  test: null, // the round trip once linked: { running } or { result, at }
  canOpen: null, // whether the other app can be brought to the front (Grapevine's launcher, in main.js): null until asked
};

/**
 * What the guide shows for an app, from its peer (Grapevine's peers(), as connected.js's state()
 * gives it) and the round trip once linked. Pure, so every status has a test.
 * @returns {{ phase: 'intro' | 'steps' | 'linked', bond: 'off' | 'waiting' | 'linked' | 'problem', steps: object[] }}
 *   steps: [{ id, state: 'done' | 'active' | 'todo' | 'warn' | 'bad', title, text, action? }]
 */
function guideSteps(p, { phase = 'intro', test = null, canOpen = false } = {}) {
  const name = esc(p.name);
  // The steps that happen in the other app: a button that brings it to the front, when it can be.
  const open = canOpen === true ? { action: 'guide-open-app', label: `Open ${name}`, icon: 'external' } : undefined;
  const connected = p.status === 'connected';
  const tested = test?.result;
  if (connected && tested?.ok) return { phase: 'linked', bond: 'linked', steps: [] };
  if (phase === 'intro' && !p.enabled && !connected) return { phase: 'intro', bond: 'off', steps: [] };

  // 1. Here: Pear Drops' own Connect switch.
  const here = { id: 'here', title: 'Switch on Connect in Pear Drops', text: `Pear Drops listens for ${name}, on this computer only.` };
  here.state = p.enabled || connected ? 'done' : 'active';
  if (here.state === 'active') here.action = { action: 'guide-link', label: 'Switch on', icon: 'power' };

  // 2. There: its own Connect switch, which only it can turn on. Anything past "waiting" means it's on.
  const there = { id: 'there', title: `Switch on Connect in ${name}`, text: `In ${name}: <b>Settings › Connected apps › Pear Drops</b>.` };
  const thereOn = connected || ['confirm', 'pair-again', 'incompatible'].includes(p.status) || p.reason === 'confirm-there';
  if (thereOn) there.state = 'done';
  else if (here.state !== 'done') there.state = 'todo';
  else {
    there.state = 'active';
    if (p.reason === 'switched-off') there.text = `${name} is open. Switch on Connect in its <b>Settings › Connected apps › Pear Drops</b>.`;
    else if (p.reason === 'disconnected-there') there.text = `It was switched off in ${name}. Switch it on again in its <b>Settings › Connected apps</b>.`;
    else there.text = `Open ${name}, then switch on Connect in its <b>Settings › Connected apps › Pear Drops</b>.`;
    there.action = open;
  }

  // 3. The pairing: the first time, one app asks and the other allows it.
  const pair = { id: 'pair', title: 'Allow the pairing', text: 'The first time only: one app asks, and you allow it in the other.' };
  if (connected) pair.state = 'done';
  else if (p.status === 'confirm') {
    const who = esc([p.asking?.name ?? p.name, p.asking?.version].filter(Boolean).join(' '));
    Object.assign(pair, { state: 'active', text: `<b>${who}</b> asks to pair. Allow it here.`, action: { action: 'connected-allow', label: 'Allow', icon: 'check', primary: true } });
  } else if (p.reason === 'confirm-there') Object.assign(pair, { state: 'active', text: `Press <b>Allow</b> in ${name}’s Connected apps.`, action: open });
  else if (p.status === 'pair-again') {
    pair.title = 'Pair again';
    pair.state = 'warn';
    if (p.keyHeldBy === 'us') Object.assign(pair, { text: `The pairing doesn’t match ${name}’s any more (one of them was reinstalled, say). Pair again to start afresh.`, action: { action: 'connected-pair-again', label: 'Pair again', icon: 'link' } });
    else Object.assign(pair, { text: `The pairing doesn’t match. Press <b>Pair again</b> in ${name}’s Connected apps.`, action: open });
  } else if (p.status === 'incompatible') Object.assign(pair, { state: 'bad', title: 'Update one of the apps', text: esc(p.report?.text ?? `Pear Drops and ${p.name} can’t talk yet: update one of them.`) });
  else pair.state = 'todo';

  // 4. Linked: a real round trip, both ways.
  const linked = { id: 'linked', title: 'Linked', text: 'A test message goes there and back.' };
  if (!connected) linked.state = 'todo';
  else if (tested && !tested.ok) Object.assign(linked, { state: 'warn', text: esc(tested.text), action: { action: 'guide-test', label: 'Try again', icon: 'refresh' } });
  else Object.assign(linked, { state: 'active', text: `Saying hello to ${name}…` });

  const steps = [here, there, pair, linked];
  const bond = steps.some((s) => s.state === 'warn' || s.state === 'bad') ? 'problem' : connected ? 'linked' : 'waiting';
  return { phase: 'steps', bond, steps };
}

/** The peer the guide is about, from the latest state. */
const guidePeer = () => state?.connected?.peers?.find((p) => p.id === guide.app) ?? null;

/**
 * The app the guide offers to link (after signing in, and in the dashboard's notice): installed, not
 * switched on, and not offered before (Settings' linkGuide: 'dismissed' or 'done'). With `any` (the
 * search box), the first one not linked yet, installed or not.
 */
function guideOffer({ any = false } = {}) {
  const peers = state?.connected?.peers ?? [];
  if (any) return peers.find((p) => p.status !== 'connected' && p.installed !== false) ?? peers.find((p) => p.status !== 'connected') ?? null;
  const seen = state?.settings?.linkGuide ?? {};
  return peers.find((p) => p.installed === true && !p.enabled && p.status !== 'connected' && !seen[p.id]) ?? null;
}

/** Remembers that the guide was offered for an app, so it isn't again. */
function rememberGuide(id, how) {
  if (!id || state?.settings?.linkGuide?.[id]) return;
  window.pd.setSettings({ linkGuide: { ...(state.settings.linkGuide ?? {}), [id]: how } });
}

function startGuide(p) {
  guide.app = p.id;
  guide.phase = p.enabled || p.status === 'connected' ? 'steps' : 'intro';
  guide.test = null;
  guide.canOpen = null;
}

function openGuide(id) {
  const p = state?.connected?.peers?.find((x) => x.id === id);
  if (!p) return;
  startGuide(p);
  if (ui.modal) closeModal();
  render();
}

function closeGuide() {
  const p = guidePeer();
  if (p) rememberGuide(p.id, p.status === 'connected' ? 'done' : 'dismissed');
  guide.app = null;
  guide.test = null;
  render();
}

/** Just signed in to Kick: the guide opens by itself for an app that's installed and not linked yet. */
function offerGuide() {
  if (!ui.freshSignIn || !state.connected) return;
  ui.freshSignIn = false;
  const p = guideOffer();
  if (p) startGuide(p);
}

/** Linked: a real round trip, once (and again after the link drops and comes back). */
function followGuide() {
  const p = guidePeer();
  if (!p) return;
  // Once per opening: can the other app be brought to the front from here?
  if (guide.canOpen === null) {
    guide.canOpen = 'asking';
    window.pd.connected
      .canOpen(p.id)
      .catch(() => false)
      .then((can) => {
        if (guide.app !== p.id) return;
        guide.canOpen = can === true;
        render();
      });
  }
  if (p.status !== 'connected') {
    if (!guide.test?.running) guide.test = null;
    return;
  }
  if (guide.test) return;
  guide.test = { running: true };
  window.pd.connected
    .test(p.id)
    .catch(() => ({ ok: false, text: 'The test couldn’t run' }))
    .then((result) => {
      if (guide.app !== p.id) return;
      guide.test = { result, at: Date.now() };
      if (result.ok) rememberGuide(p.id, 'done');
      render();
    });
}

/** The two apps and the link between them, on the right: how the link stands, at a glance. */
function guideBond(p, view) {
  const logo = ui.appIcons?.[p.id] ? `<img src="${ui.appIcons[p.id]}" alt="" />` : '';
  const ms = guide.test?.result?.ok && Number.isFinite(guide.test.result.ms) ? `${guide.test.result.ms} ms` : '';
  const label = {
    off: 'On this computer',
    waiting: 'Waiting…',
    problem: 'Needs a hand',
    linked: ms ? `Linked · ${ms}` : 'Linked',
  }[view.bond];
  // What goes each way once linked: the capabilities' icons, riding the line.
  const riders = view.bond === 'linked' ? [...p.shares.out.map((c) => ['out', c]), ...p.shares.in.map((c) => ['in', c])] : [];
  const rider = ([way, cap], i) => `<span class="gb-rider ${way}" style="animation-delay:${(i * 1.1).toFixed(1)}s">${icon(CAPABILITIES[cap]?.[way]?.[0] ?? 'link')}</span>`;
  return `<div class="gb gb-${view.bond}">
    <div class="gb-glow"></div>
    <div class="gb-app here"><div class="gb-tile">${brandMark(76)}</div><b>Pear Drops</b></div>
    <div class="gb-line"><span class="gb-track"></span>${riders.map(rider).join('')}<span class="gb-chip">${view.bond === 'linked' ? `<span class="live-dot green"></span>` : view.bond === 'waiting' ? '<span class="live-dot amber"></span>' : view.bond === 'problem' ? icon('alert') : icon('lock')}${label}</span></div>
    <div class="gb-app there"><div class="gb-tile">${logo}</div><b>${esc(p.name)}</b></div>
    ${view.bond === 'linked' ? '<div class="gb-burst">' + Array.from({ length: 10 }, (_, i) => `<i style="--a:${i * 36}deg;--d:${(i % 3) * 0.08}s"></i>`).join('') + '</div>' : ''}
  </div>`;
}

const guideStep = (s, i) => `<li class="gs ${s.state}">
    <span class="gs-mark">${s.state === 'done' ? icon('check') : s.state === 'warn' || s.state === 'bad' ? icon('alert') : i + 1}</span>
    <div class="gs-body"><b>${s.title}</b><span>${s.text}</span></div>
    ${s.action ? `<button class="btn sm ${s.action.primary ? 'primary' : ''}" data-action="${s.action.action}" data-id="${esc(guide.app)}">${icon(s.action.icon)} ${s.action.label}</button>` : s.state === 'active' ? '<span class="gs-wait"><span class="spinner"></span></span>' : ''}
  </li>`;

function renderGuide() {
  const el = $('#guide');
  const p = guidePeer();
  if (!p) return;
  const view = guideSteps(p, guide);
  const name = esc(p.name);
  const shares = [...p.shares.in, ...p.shares.out].map((cap) => CAPABILITIES[cap]?.guide).filter(Boolean);
  let left;
  if (view.phase === 'intro') {
    left = `<span class="guide-eyebrow"><span class="live-dot green"></span>${name} is on this computer</span>
      <h1>Link Pear Drops with <em>${name}</em>.</h1>
      <p class="lede">They work better together. Link them once, and they keep each other in the loop from then on.</p>
      <div class="features">${shares.map(([ic, title, text]) => `<div class="feature"><div class="fi">${icon(ic)}</div><div><b>${title}</b><span>${text}</span></div></div>`).join('')}</div>
      <div class="welcome-cta">
        <button class="btn primary lg" data-action="guide-link">${icon('link')} Link them</button>
        <button class="btn lg ghost" data-action="guide-close">Not now</button>
      </div>
      <div class="welcome-note">${icon('lock')} They talk directly on this computer; nothing goes online. Nothing listens until you link them.</div>`;
  } else if (view.phase === 'steps') {
    left = `<span class="guide-eyebrow">${icon('link')} Linking ${name}</span>
      <h1>A few steps, <em>both apps</em>.</h1>
      <p class="lede">Each step ticks itself off as it happens. Keep this open while you switch to ${name}.</p>
      <ol class="guide-steps">${view.steps.map(guideStep).join('')}</ol>
      <div class="welcome-cta"><button class="btn ghost" data-action="guide-close">I’ll finish later</button></div>`;
  } else {
    const r = guide.test?.result;
    left = `<span class="guide-eyebrow ok">${icon('check')} All set</span>
      <h1>Linked with <em>${name}</em>.</h1>
      <p class="lede">${r?.text ? `${esc(r.text)}. ` : ''}From now on they keep each other up to date whenever both are open.</p>
      <div class="features">${shares.map(([ic, title, text]) => `<div class="feature done"><div class="fi">${icon(ic)}</div><div><b>${title}</b><span>${text}</span></div></div>`).join('')}</div>
      <div class="welcome-cta">
        <button class="btn primary lg" data-action="guide-close">${icon('arrowRight')} Go to the dashboard</button>
        <button class="btn lg ghost" data-action="guide-settings">Connected apps</button>
      </div>`;
  }
  setHTML(
    el,
    `<div class="welcome-left guide-left phase-${view.phase}">
      <div class="brand">${brandMark(40)}<span class="brand-name" style="font-size:18px">Pear <b>Drops</b></span></div>
      ${left}
    </div>
    <div class="welcome-right guide-right">${guideBond(p, view)}</div>`,
  );
}
