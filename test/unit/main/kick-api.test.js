const test = require('node:test');
const assert = require('node:assert/strict');
const { assetUrl } = require('../../../src/main/kick-api');

test('assetUrl: Kick paths get the asset host, full URLs and data URIs pass through', () => {
  assert.equal(assetUrl('drops/reward-image/a.png'), 'https://ext.kick.com/drops/reward-image/a.png');
  assert.equal(assetUrl('/drops/a.png'), 'https://ext.kick.com/drops/a.png');
  assert.equal(assetUrl('https://files.kick.com/x.webp'), 'https://files.kick.com/x.webp');
  assert.equal(assetUrl('data:image/svg+xml,abc'), 'data:image/svg+xml,abc');
  assert.equal(assetUrl(''), null);
});

const { KickApi, followsFrom, FOLLOW_APIS } = require('../../../src/main/kick-api');

test('followsFrom reads every shape of Kick follow list', () => {
  assert.deepEqual(followsFrom({ channels: [{ channel_slug: 'Arcadia', is_live: true }, { channel_slug: 'nightowl', is_live: false }], nextCursor: 20 }), [
    { slug: 'arcadia', live: true },
    { slug: 'nightowl', live: false },
  ]);
  assert.deepEqual(followsFrom({ data: [{ slug: 'pixelpear', user: { username: 'PixelPear' }, livestream: null }] }), [{ slug: 'pixelpear', live: false }]);
  assert.deepEqual(followsFrom([{ slug: 'tidepool', followers_count: 3 }]), [{ slug: 'tidepool', live: null }]);
  assert.deepEqual(followsFrom({ data: [{ slug: 'not-a-channel' }] }), [], 'objects that are not channels are ignored');
});

function fakeApi(responses) {
  const api = new KickApi();
  const calls = [];
  api.request = async (url, { query } = {}) => {
    calls.push([url.replace('https://kick.com', ''), query]);
    const r = responses(url.replace('https://kick.com', ''), query);
    if (r instanceof Error) throw r;
    return r;
  };
  return { api, calls };
}

test('followedSlugs pages followed-page and stops at the first page with nobody live', async () => {
  const page = (n, live) => ({ channels: Array.from({ length: 20 }, (_, i) => ({ channel_slug: `ch${n}_${i}`, is_live: live })), nextCursor: (n + 1) * 20 });
  const { api, calls } = fakeApi((url, q) => (url === FOLLOW_APIS[0] ? page(q.cursor / 20, q.cursor < 40) : new Error('unused')));
  const slugs = await api.followedSlugs();
  assert.equal(calls.length, 3, 'two live pages, then one with nobody live');
  assert.equal(slugs.size, 60);
  // Who's live among them comes too (the queue skips asking about a followed channel that's offline).
  assert.equal(slugs.live.size, 40);
  assert.ok(slugs.live.has('ch0_0') && !slugs.live.has('ch2_0'));
});

test('followedSlugs falls back to the next list when one fails, and stops on a repeated cursor', async () => {
  const gone = Object.assign(new Error('HTTP 404'), { status: 404 });
  const { api, calls } = fakeApi((url, q) => (url === FOLLOW_APIS[0] ? gone : { channels: [{ channel_slug: 'only', followers_count: 1 }], nextCursor: q.cursor }));
  const slugs = await api.followedSlugs();
  assert.deepEqual([...slugs], ['only']);
  assert.equal(slugs.live, undefined, 'a list that doesn\'t say who\'s live leaves it unknown');
  assert.equal(calls.filter(([u]) => u === FOLLOW_APIS[1]).length, 1);
});

test('followedSlugs passes a signed-out error up instead of guessing', async () => {
  const { api } = fakeApi(() => Object.assign(new Error('HTTP 401'), { status: 401 }));
  await assert.rejects(api.followedSlugs(), /401/);
});

test("eventOf reads the event from a campaign's url, and only kick.com event pages count", () => {
  const { eventOf } = require('../../../src/main/kick-api');
  assert.equal(eventOf('https://kick.com/events/safe-zone'), 'safe-zone');
  assert.equal(eventOf('https://kick.com/events/01a0a3d9-602d-7db9-84f4-f740827ec04f/'), '01a0a3d9-602d-7db9-84f4-f740827ec04f');
  assert.equal(eventOf('https://www.kick.com/events/x?ref=drops'), 'x');
  assert.equal(eventOf('https://kick.com/category/fortnite'), null);
  assert.equal(eventOf('https://www.lolesports.com'), null);
  assert.equal(eventOf('https://evil.example/kick.com/events/x'), null);
  assert.equal(eventOf(undefined), null);
});

test("eventStreams pages an event's live streams by cursor, as the category list has them, each channel once", async () => {
  const stream = (id, viewers) => ({ channel: { id, slug: `ch${id}`, verified: true }, livestream: { id: `ls${id}`, title: `Stream ${id}`, view_count: viewers, language: 'en', is_mature: false, thumbnail: { src: `https://t/${id}.jpg` } }, user: { id: id + 1000, username: `Ch${id}`, profile_picture_url: `https://p/${id}.png` } });
  const pages = { undefined: { data: { streams: [stream(1, 500), stream(2, 40)], next_cursor: 'p2' } }, p2: { data: { streams: [stream(2, 40), stream(3, 7)], next_cursor: null } } };
  const { api, calls } = fakeApi((url, q) => (url.includes('/events/safe-zone/streams') ? pages[q.cursor] : new Error('unused')));
  const list = await api.eventStreams('safe-zone');
  assert.equal(calls.length, 2, 'until there is no next page');
  assert.deepEqual(list.map((s) => s.channel.id), [1, 2, 3], 'each channel once');
  assert.deepEqual(list[0], { title: 'Stream 1', viewer_count: 500, thumbnail: { src: 'https://t/1.jpg' }, language: 'en', is_mature: false, channel: { id: 1, slug: 'ch1', username: 'Ch1', profile_pic: 'https://p/1.png' }, fromEvent: true });
});

test('signing out: the pages using the login close first, then its data, cache and saved HTTP logins go, and the cookie file is written', async () => {
  const { wipeSession } = require('../../../src/main/kick-api');
  const steps = [];
  const step = (name, fail = false) => async () => {
    steps.push(name);
    if (fail) throw new Error(`${name} failed`);
  };
  const ses = { clearStorageData: step('storage'), clearCache: step('cache', true), clearAuthCache: step('auth'), cookies: { flushStore: step('flush') } };
  await wipeSession({ ses, closePages: step('close pages', true) });
  assert.deepEqual(steps, ['close pages', 'storage', 'cache', 'auth', 'flush'], 'in order, and one failing step doesn’t stop the rest');
});

test('the daily reward’s requests: Kick’s five gamification endpoints, and a claim only by POST', async () => {
  const api = new KickApi();
  const calls = [];
  const bodies = [];
  api.request = async (url, opts = {}) => {
    bodies.push('body' in opts);
    calls.push([url.replace('https://web.kick.com/api/v1/gamification', '').replace('https://web.kick.com/api/v1', ''), opts.method ?? 'GET', opts.query]);
    return { data: [] };
  };
  await api.dailyChallenges();
  await api.dailyChallenges({ recurrence: 'one_off' });
  await api.collectibles();
  await api.level();
  await api.streak(4242);
  await api.rewards();
  await api.claimDaily('ch 1');
  assert.deepEqual(calls, [
    ['/challenges', 'GET', undefined],
    ['/challenges', 'GET', { recurrence: 'one_off' }],
    ['/collectibles', 'GET', undefined],
    ['/user/level', 'GET', undefined],
    ['/users/4242/streak', 'GET', undefined],
    ['/rewards', 'GET', undefined],
    ['/challenges/ch%201/claim', 'POST', undefined],
  ]);
  assert.equal(bodies.at(-1), false, 'the claim has no body, as kick.com’s: the Weekly Reward refused one with {} (HTTP 500)');
});

test('each request tells Settings › Developer what was asked and what came back, the answer’s text only while Developer tools are on', async () => {
  const api = new KickApi();
  const answers = [
    { status: 200, ok: true, json: { data: [1], session_token: 'abc' }, text: null },
    { status: 503, ok: false, json: null, text: 'Service unavailable' },
    { status: 0, ok: false, json: null, text: 'TypeError: Failed to fetch' },
    { status: 200, ok: true, json: { data: [2] }, text: null },
  ];
  const scripts = [];
  api.ensureWindow = async () => {};
  api.win = { webContents: { executeJavaScript: async (script) => (scripts.push(script), answers.shift()) } };
  const notes = [];
  api.onRequest = (r) => notes.push(r);
  api.keepAnswers = true;
  assert.deepEqual(await api.request('https://web.kick.com/api/v1/drops/progress', { query: { a: 1 } }), { data: [1], session_token: 'abc' });
  await assert.rejects(api.request('https://web.kick.com/api/v1/drops/claim', { method: 'POST', body: {} }), /HTTP 503/);
  await assert.rejects(api.request('https://kick.com/api/v1/user'), /HTTP 0/);
  api.keepAnswers = false;
  await api.request('https://web.kick.com/api/v1/drops/campaigns');
  assert.deepEqual(
    notes.map(({ ms, ...n }) => (assert.ok(ms >= 0), n)),
    [
      { url: 'https://web.kick.com/api/v1/drops/progress?a=1', method: 'GET', status: 200, body: '{"data":[1],"session_token":"abc"}', error: null },
      { url: 'https://web.kick.com/api/v1/drops/claim', method: 'POST', status: 503, body: 'Service unavailable', error: null },
      { url: 'https://kick.com/api/v1/user', method: 'GET', status: 0, body: undefined, error: 'TypeError: Failed to fetch' },
      { url: 'https://web.kick.com/api/v1/drops/campaigns', method: 'GET', status: 200, body: undefined, error: null },
    ],
  );
  // The page gives back more of an answer that isn't JSON while it's on; the login never leaves it.
  assert.match(scripts[0], /"textMax":20000/);
  assert.match(scripts[3], /"textMax":300/);
  // Nobody listening, or a listener that fails: the request still answers.
  api.onRequest = () => {
    throw new Error('listener broke');
  };
  answers.push({ status: 200, ok: true, json: { ok: 1 }, text: null });
  assert.deepEqual(await api.request('https://kick.com/emotes'), { ok: 1 });
  api.onRequest = null;
  answers.push({ status: 200, ok: true, json: { ok: 2 }, text: null });
  assert.deepEqual(await api.request('https://kick.com/emotes'), { ok: 2 });
});

/** A hidden page whose loads go as `loads` says (true: lands on kick.com; false: Chromium's error page). */
function fakePage(loads, answer = () => ({ status: 200, ok: true, json: { ok: 1 }, text: null })) {
  const page = { origin: null, loaded: 0, crashed: false, answer };
  const webContents = {
    setAudioMuted() {},
    get mainFrame() {
      if (page.crashed) throw new Error('Render frame was disposed before WebFrameMain could be accessed');
      return { origin: page.origin };
    },
    executeJavaScript: async () => page.answer(),
  };
  page.win = {
    webContents,
    isDestroyed: () => false,
    loadURL: async (url) => {
      assert.equal(url, 'https://kick.com/robots.txt');
      page.loaded += 1;
      page.crashed = false;
      const ok = loads.shift() ?? true;
      page.origin = ok ? 'https://kick.com' : 'null';
      if (!ok) throw Object.assign(new Error('ERR_INTERNET_DISCONNECTED (-106) loading https://kick.com/robots.txt'), { code: 'ERR_INTERNET_DISCONNECTED' });
    },
  };
  const api = new KickApi();
  api.createWindow = () => page.win;
  return { api, page };
}

test('a first load that fails (no network yet) is tried again on the next request, instead of leaving the page on Chromium’s error page', async () => {
  const { api, page } = fakePage([false, false, true]);
  await assert.rejects(api.request('https://web.kick.com/api/v1/drops/campaigns'), { message: 'Kick’s page did not load' });
  await assert.rejects(api.request('https://web.kick.com/api/v1/drops/campaigns'), { message: 'Kick’s page did not load' });
  assert.deepEqual(await api.request('https://web.kick.com/api/v1/drops/campaigns'), { ok: 1 }, 'the network is back');
  assert.deepEqual(await api.request('https://web.kick.com/api/v1/drops/progress'), { ok: 1 });
  assert.equal(page.loaded, 3, 'a page on kick.com is kept, not loaded again for each request');
});

test('requests waiting on the page together share one load', async () => {
  const { api, page } = fakePage([true]);
  const answers = await Promise.all([api.request('https://kick.com/a'), api.request('https://kick.com/b'), api.request('https://kick.com/c')]);
  assert.deepEqual(answers, [{ ok: 1 }, { ok: 1 }, { ok: 1 }]);
  assert.equal(page.loaded, 1);
});

test('a page that crashed or left kick.com is loaded again', async () => {
  const { api, page } = fakePage([]);
  await api.request('https://kick.com/a');
  page.crashed = true;
  assert.deepEqual(await api.request('https://kick.com/b'), { ok: 1 });
  assert.equal(page.loaded, 2);
  page.origin = 'null';
  await api.request('https://kick.com/c');
  assert.equal(page.loaded, 3);
});

test('a request the page could not run fails with words to say, and the page is loaded again next time', async () => {
  const { api, page } = fakePage([]);
  const notes = [];
  api.onRequest = (r) => notes.push(r);
  // What Electron gives back when the page throws a DOMException: an empty object.
  page.answer = () => Promise.reject({});
  await assert.rejects(api.request('https://kick.com/api/v1/user'), { message: 'Kick’s page could not run the request' });
  page.answer = () => Promise.reject(new Error('Render frame was disposed before WebFrameMain could be accessed'));
  await assert.rejects(api.request('https://kick.com/api/v1/user'), { message: 'Kick’s page could not run the request: Render frame was disposed before WebFrameMain could be accessed' });
  assert.deepEqual(
    notes.map(({ ms, ...n }) => n),
    [
      { url: 'https://kick.com/api/v1/user', method: 'GET', status: 0, body: undefined, error: 'Kick’s page could not run the request' },
      { url: 'https://kick.com/api/v1/user', method: 'GET', status: 0, body: undefined, error: 'Kick’s page could not run the request: Render frame was disposed before WebFrameMain could be accessed' },
    ],
  );
  assert.equal(page.loaded, 2, 'the request after a failure loads the page again');
  page.answer = () => ({ status: 200, ok: true, json: { ok: 2 }, text: null });
  assert.deepEqual(await api.request('https://kick.com/emotes'), { ok: 2 });
  assert.equal(page.loaded, 3);
});
