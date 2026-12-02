const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Loads utils/storage.js and background/service_worker.js into one sandbox with
// an in-memory chrome.storage.local, then drives collapseTabs with stub tabs.
function loadCollapseTabs(openTabs) {
  const stubEvent = { addListener() {} };
  const store = {};
  const removed = [];
  const created = [];
  const sandbox = {
    console,
    URL,
    setTimeout,
    clearTimeout,
    fetch: async () => { throw new Error('no network in tests'); },
    importScripts(...urls) {
      for (const u of urls) {
        const rel = u.replace(/^\//, '');
        const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
        vm.runInContext(src, context);
      }
    },
    chrome: {
      runtime: {
        onInstalled: stubEvent,
        onStartup: stubEvent,
        onMessage: stubEvent,
        getURL: (p) => 'chrome-extension://id/' + p
      },
      contextMenus: { onClicked: stubEvent, removeAll(cb) { if (cb) cb(); }, create() {} },
      commands: { onCommand: stubEvent },
      alarms: { onAlarm: stubEvent, async create() {}, async clear() {} },
      permissions: { async remove() {} },
      action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
      storage: {
        onChanged: stubEvent,
        local: {
          get(keys, cb) {
            if (typeof keys === 'string') keys = [keys];
            if (keys === null || keys === undefined) { cb({ ...store }); return; }
            const res = {};
            const list = Array.isArray(keys) ? keys : Object.keys(keys);
            for (const k of list) if (k in store) res[k] = store[k];
            cb(res);
          },
          set(items, cb) { Object.assign(store, items); if (cb) cb(); },
          remove(keys, cb) {
            for (const k of [].concat(keys)) delete store[k];
            if (cb) cb();
          }
        }
      },
      windows: {
        async getCurrent() { return { id: 1 }; },
        async create(props) { created.push(props); return { id: 2 }; },
        async update() {}
      },
      tabs: {
        onCreated: stubEvent,
        onUpdated: stubEvent,
        onActivated: stubEvent,
        async query(q = {}) {
          let tabs = openTabs;
          if (q.currentWindow) tabs = tabs.filter(t => t.windowId === 1);
          if (q.windowId !== undefined) tabs = tabs.filter(t => t.windowId === q.windowId);
          if (q.url) {
            const patterns = [].concat(q.url);
            tabs = tabs.filter(t => patterns.some(p => t.url && t.url.startsWith(p.replace(/\*$/, ''))));
          }
          return tabs;
        },
        async remove(ids) { removed.push(...[].concat(ids)); },
        async update() {},
        async create(props) { created.push(props); return { id: 99, ...props }; },
        async discard() { return {}; }
      }
    }
  };
  const context = vm.createContext(sandbox);
  sandbox.__context = context;
  const swSrc = fs.readFileSync(path.join(__dirname, '..', 'background', 'service_worker.js'), 'utf8');
  vm.runInContext(swSrc + '\n;globalThis.__collapseTabs = collapseTabs; globalThis.__storage = PinfoldStorage;', context);
  return { collapseTabs: sandbox.__collapseTabs, storage: sandbox.__storage, removed, created, store };
}

const tab = (extra = {}) => ({ id: 1, windowId: 1, active: true, incognito: false, url: 'https://example.com/', ...extra });

test('Current Tab on an empty New Tab page saves nothing and closes nothing', async () => {
  const { collapseTabs, removed, store } = loadCollapseTabs([tab({ url: 'chrome://newtab/' })]);
  const res = await collapseTabs({ scope: 'CURRENT_TAB', windowId: 1 });
  assert.equal(res.collapsedCount, 0);
  assert.deepEqual(removed, []);
  assert.equal(Object.keys(store).length, 0);
});

test('Current Tab on an empty New Tab page skips every New Tab variant', async () => {
  for (const url of ['chrome://newtab/', 'chrome://new-tab-page/', 'chrome-search://local-ntp/local-ntp.html', 'edge://newtab/']) {
    const { collapseTabs, removed } = loadCollapseTabs([tab({ url })]);
    const res = await collapseTabs({ scope: 'CURRENT_TAB', windowId: 1 });
    assert.equal(res.collapsedCount, 0, url);
    assert.deepEqual(removed, [], url);
  }
});

test('Current Tab on a normal https tab is still saved and closed', async () => {
  const { collapseTabs, storage, removed } = loadCollapseTabs([tab({ id: 7 })]);
  const res = await collapseTabs({ scope: 'CURRENT_TAB', windowId: 1 });
  assert.equal(res.collapsedCount, 1);
  assert.deepEqual(removed, [7]);
  const groups = await storage.getGroups();
  const savedUrls = groups.flatMap(g => g.tabs || []).map(t => t.url);
  assert.deepEqual(JSON.parse(JSON.stringify(savedUrls)), ['https://example.com/']);
});

test('Collapse All with auto-open off opens a new tab when every tab in the window is closed', async () => {
  const { collapseTabs, removed, created, storage } = loadCollapseTabs([
    tab({ id: 1 }),
    tab({ id: 2, active: false, url: 'https://example.org/' })
  ]);
  await storage.updateSettings({ autoOpenDashboardOnCollapse: false });
  const res = await collapseTabs({ scope: 'ALL_IN_WINDOW', windowId: 1 });
  assert.equal(res.collapsedCount, 2);
  assert.deepEqual(removed, [1, 2]);
  assert.deepEqual(JSON.parse(JSON.stringify(created)), [{ windowId: 1 }]);
});

test('Collapse All with auto-open off opens no extra tab when a tab stays in the window', async () => {
  const { collapseTabs, removed, created, storage } = loadCollapseTabs([
    tab({ id: 1 }),
    tab({ id: 2, active: false, url: 'chrome://newtab/' })
  ]);
  await storage.updateSettings({ autoOpenDashboardOnCollapse: false });
  await collapseTabs({ scope: 'ALL_IN_WINDOW', windowId: 1 });
  assert.deepEqual(removed, [1]);
  assert.deepEqual(created, []);
});
