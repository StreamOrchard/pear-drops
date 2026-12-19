// Links that open Pear Drops on a page: the ones package.json's "grapevine" field declares, by key, which other
// apps open by that key through Grapevine. 'connected-apps' is peardrops://settings/connected-apps/stream-multiview:
// Stream Multiview's Open Pear Drops opens it to bring you to Settings › Connected apps, at its card. macOS hands
// them over in Electron's open-url, Windows and Linux in the arguments (process.argv on a first start,
// second-instance after). A link only ever opens that page: it never switches anything on or allows a
// pairing, as any web page can open one.
const { KNOWN_APPS, readAppLink, appLinkIn } = require('@streamorchard/grapevine');
const { grapevine } = require('../../package.json');

/**
 * @param {object} o
 * @param {(link: {link: string, from: {id: string} | null}) => void} o.show opens the page
 * @param {typeof KNOWN_APPS} [o.knownApps] the apps a link can be about
 * @param {{app: string, scheme?: string, links?: Record<string, string>}} [o.declared] what this app declares (package.json's "grapevine")
 */
function createAppLinks({ show, knownApps = KNOWN_APPS, declared = grapevine }) {
  const self = declared?.scheme ? { id: declared.app, scheme: declared.scheme, links: declared.links } : null;
  let ready = false;
  let waiting = null; // the last link that came before the page could show it
  const take = (link) => {
    if (link?.link !== 'connected-apps') return false;
    if (ready) show(link);
    else waiting = link;
    return true;
  };
  return {
    scheme: self?.scheme ?? null,
    /** macOS: open-url */
    url: (url) => !!self && take(readAppLink(url, self, knownApps)),
    /** Windows and Linux: the arguments */
    argv: (argv) => !!self && take(appLinkIn(argv, self, knownApps)),
    /** The page has loaded: a link that waited opens now. */
    ready() {
      ready = true;
      if (!waiting) return;
      const link = waiting;
      waiting = null;
      show(link);
    },
  };
}

module.exports = { createAppLinks };
