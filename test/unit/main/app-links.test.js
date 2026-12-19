// Links that open Pear Drops on a page (src/main/app-links.js): Grapevine's peardrops://settings/connected-apps/stream-multiview,
// from macOS' open-url or the arguments, waiting until the page can show it; anything else is ignored.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppLinks } = require('../../../src/main/app-links');

test('a link waits for the page, then opens Connected apps about the app it names; others are ignored', () => {
  const shown = [];
  const links = createAppLinks({
    show: (l) => shown.push([l.link, l.from?.id ?? null]),
  });
  assert.equal(links.scheme, 'peardrops');
  assert.equal(links.argv(['/Applications/Pear Drops.app', '--flag']), false, 'no link: nothing');
  assert.equal(links.url('peardrops://settings/connected-apps/stream-multiview'), true);
  assert.deepEqual(shown, [], 'the page isn’t ready yet');
  links.ready();
  assert.deepEqual(shown, [['connected-apps', 'com.glowingpear.streammultiview']]);
  links.ready();
  assert.equal(shown.length, 1, 'shown once');
  assert.equal(links.argv(['C:\\Pear Drops.exe', 'peardrops://settings/connected-apps']), true);
  assert.deepEqual(shown.at(-1), ['connected-apps', null]);
  for (const bad of ['streammultiview://settings/connected-apps/pear-drops', 'peardrops://settings/sync', 'https://example.com', 42])
    assert.equal(links.url(bad), false, String(bad));
  assert.equal(shown.length, 2);
});

test('the links package.json declares are the ones Grapevine’s list says Pear Drops has, so other apps open them', () => {
  const { grapevine, build } = require('../../../package.json');
  const known = require('@streamorchard/grapevine').KNOWN_APPS.find((a) => a.id === grapevine.app);
  assert.equal(grapevine.scheme, known.scheme);
  assert.deepEqual(grapevine.links, known.links);
  // and electron-builder registers that scheme with the system
  assert.deepEqual(
    build.protocols.flatMap((p) => p.schemes),
    [grapevine.scheme],
  );
});

test('nothing declared: no scheme, and links do nothing', () => {
  const links = createAppLinks({ show: () => assert.fail('shown'), declared: { app: 'com.streamorchard.peardrops' } });
  assert.equal(links.scheme, null);
  assert.equal(links.url('peardrops://settings/connected-apps'), false);
  assert.equal(links.argv(['peardrops://settings/connected-apps']), false);
});
