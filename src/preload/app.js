const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pd', {
  getState: () => ipcRenderer.invoke('app:getState'),
  onState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('state', listener);
    return () => ipcRenderer.removeListener('state', listener);
  },
  onAlert: (callback) => {
    const listener = (_event, alert) => callback(alert);
    ipcRenderer.on('alert', listener);
    return () => ipcRenderer.removeListener('alert', listener);
  },
  // The window was hidden or minimized (true), or shown again.
  onHidden: (callback) => {
    const listener = (_event, hidden) => callback(hidden);
    ipcRenderer.on('window:hidden', listener);
    return () => ipcRenderer.removeListener('window:hidden', listener);
  },
  onPlayerFrame: (callback) => {
    const listener = (_event, role, jpeg) => callback(role, jpeg);
    ipcRenderer.on('player:frame', listener);
    return () => ipcRenderer.removeListener('player:frame', listener);
  },
  tray: {
    showMain: () => ipcRenderer.invoke('tray:show-main'),
    quit: () => ipcRenderer.invoke('tray:quit'),
    palette: () => ipcRenderer.invoke('tray:palette'),
    resize: (height) => ipcRenderer.invoke('tray:resize', height),
    action: (name) => ipcRenderer.invoke('tray:action', name),
  },
  dailyReward: {
    claim: (id) => ipcRenderer.invoke('daily:claim', id),
    lastClaim: (id) => ipcRenderer.invoke('daily:last-claim', id),
    opened: () => ipcRenderer.invoke('daily:opened'),
  },
  history: (opts) => ipcRenderer.invoke('history:view', opts),
  onHistoryChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('history:changed', listener);
    return () => ipcRenderer.removeListener('history:changed', listener);
  },
  login: () => ipcRenderer.invoke('auth:login'),
  quit: () => ipcRenderer.invoke('app:quit'),
  // The search box (Ctrl/⌘+K): opened from the docked stream or the tray, and its memory of what was run.
  onPaletteOpen: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('palette:open', listener);
    return () => ipcRenderer.removeListener('palette:open', listener);
  },
  palette: {
    get: () => ipcRenderer.invoke('palette:get'),
    save: (m) => ipcRenderer.invoke('palette:save', m),
  },
  logout: () => ipcRenderer.invoke('auth:logout'),
  pause: (paused) => ipcRenderer.invoke('farm:pause', paused),
  refresh: () => ipcRenderer.invoke('farm:refresh'),
  skip: () => ipcRenderer.invoke('farm:skip'),
  reload: () => ipcRenderer.invoke('farm:reload'),
  watch: (slug, categoryId) => ipcRenderer.invoke('farm:watch', slug, categoryId),
  // Change stream, while watching for the daily reward.
  rewardStreams: () => ipcRenderer.invoke('reward:streams'),
  watchRewardStream: (slug) => ipcRenderer.invoke('reward:watch', slug),
  claim: (campaignId, rewardId) => ipcRenderer.invoke('farm:claim', campaignId, rewardId),
  follow: (slug, on) => ipcRenderer.invoke('farm:follow', slug, on),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  connected: {
    set: (id, on) => ipcRenderer.invoke('connected:set', id, on),
    disconnect: (id) => ipcRenderer.invoke('connected:disconnect', id),
    pairAgain: (id) => ipcRenderer.invoke('connected:pair-again', id),
    allow: (id) => ipcRenderer.invoke('connected:allow', id),
    test: (id) => ipcRenderer.invoke('connected:test', id),
    icons: () => ipcRenderer.invoke('connected:icons'),
    canOpen: (id) => ipcRenderer.invoke('connected:can-open', id),
    open: (id) => ipcRenderer.invoke('connected:open', id),
    activity: (id, opts) => ipcRenderer.invoke('connected:activity', id, opts),
    onActivity: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('connected:activity', listener);
      return () => ipcRenderer.removeListener('connected:activity', listener);
    },
  },
  // Settings › Developer: its lists, the report, Copy player state, Why isn't this farming?, Inspect, and the page's own errors.
  developer: {
    page: (list, opts) => ipcRenderer.invoke('dev:page', list, opts),
    clear: () => ipcRenderer.invoke('dev:clear'),
    report: () => ipcRenderer.invoke('dev:report'),
    save: () => ipcRenderer.invoke('dev:save'),
    showFile: () => ipcRenderer.invoke('dev:show-file'),
    playerState: () => ipcRenderer.invoke('dev:player-state'),
    why: (campaignId) => ipcRenderer.invoke('dev:why', campaignId ?? null),
    inspect: (which) => ipcRenderer.invoke('dev:inspect', which),
    log: (where, msg) => ipcRenderer.send('dev:log', String(where ?? '').slice(0, 200), String(msg ?? '').slice(0, 2000)),
    onChanged: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('dev:changed', listener);
      return () => ipcRenderer.removeListener('dev:changed', listener);
    },
  },
  notifyTest: () => ipcRenderer.invoke('notify:test'),
  backups: {
    run: () => ipcRenderer.invoke('backups:run'),
    show: () => ipcRenderer.invoke('backups:show'),
  },
  notifySystemSettings: () => ipcRenderer.invoke('notify:system-settings'),
  // A view to show: 'reward' (Stream Multiview's chest), a notification's, or 'apps' with the app it's
  // about (a peardrops:// link).
  onShowView: (callback) => {
    const listener = (_event, view, about) => callback(view, typeof about === 'string' ? about : null);
    ipcRenderer.on('show-view', listener);
    return () => ipcRenderer.removeListener('show-view', listener);
  },
  setPlayerBounds: (rect) => ipcRenderer.invoke('player:bounds', rect),
  // The stream's sound, by the stream: on or off for this run.
  setSound: (on) => ipcRenderer.invoke('player:sound', on === true),
  // The docked stream's <webview>s: which to have, and each one's contents once attached.
  playerSpec: () => ipcRenderer.invoke('player:spec'),
  onPlayerSpec: (cb) => {
    const listener = (_e, spec) => cb(spec);
    ipcRenderer.on('player:spec', listener);
    return () => ipcRenderer.removeListener('player:spec', listener);
  },
  playerAttached: (role, gen, id) => ipcRenderer.invoke('player:attached', role, gen, id),
  openExternal: (url) => ipcRenderer.invoke('open:external', url),
  updates: {
    status: () => ipcRenderer.invoke('update:status'),
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.invoke('update:install'),
    restart: () => ipcRenderer.invoke('update:restart'),
    settings: (patch) => ipcRenderer.invoke('update:settings', patch),
    useDmg: () => ipcRenderer.invoke('update:use-dmg'),
    openPage: () => ipcRenderer.invoke('update:open-page'),
    privacySettings: () => ipcRenderer.invoke('update:privacy-settings'),
    seen: () => ipcRenderer.invoke('update:seen'),
    changelog: () => ipcRenderer.invoke('update:changelog'),
    openLink: (url) => ipcRenderer.invoke('update:open-link', url),
    onStatus: (callback) => {
      const listener = (_event, status) => callback(status);
      ipcRenderer.on('update:status', listener);
      return () => ipcRenderer.removeListener('update:status', listener);
    },
  },
});
