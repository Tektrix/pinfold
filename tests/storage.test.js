const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const vm = require('vm');

// In-memory chrome.storage.local whose callbacks fire asynchronously, like the real API,
// so interleaved read-modify-write sequences can actually race.
function installChromeMock() {
  let data = {};
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  globalThis.chrome = {
    runtime: { lastError: undefined },
    storage: {
      local: {
        get(keys, cb) {
          const out = {};
          (Array.isArray(keys) ? keys : [keys]).forEach(k => {
            if (data[k] !== undefined) out[k] = clone(data[k]);
          });
          setTimeout(() => cb(out), Math.random() * 5);
        },
        set(items, cb) {
          setTimeout(() => {
            Object.entries(items).forEach(([k, v]) => { data[k] = clone(v); });
            cb && cb();
          }, Math.random() * 5);
        },
        remove(keys, cb) {
          setTimeout(() => {
            (Array.isArray(keys) ? keys : [keys]).forEach(k => delete data[k]);
            cb && cb();
          }, 0);
        }
      }
    }
  };
  return {
    dump: () => clone(data),
    load: (obj) => { data = clone(obj); }
  };
}

const store = installChromeMock();
const { PinfoldStorage, STORAGE_KEYS, isSafeTabUrl } = require('../utils/storage.js');

test.beforeEach(() => store.load({}));

test('concurrent collapses keep every saved tab', async () => {
  await Promise.all([
    PinfoldStorage.addIndividualTabs([{ url: 'https://a.com', title: 'A' }]),
    PinfoldStorage.addIndividualTabs([{ url: 'https://b.com', title: 'B' }]),
    PinfoldStorage.addIndividualTabs([{ url: 'https://c.com', title: 'C' }])
  ]);
  const groups = await PinfoldStorage.getGroups();
  assert.strictEqual(groups.length, 3);
});

test('deleteUnlockedGroups reads fresh storage and keeps locked groups', async () => {
  await PinfoldStorage.addIndividualTabs([{ url: 'https://old.com' }]);
  const groups = await PinfoldStorage.getGroups();
  await PinfoldStorage.updateGroup(groups[0].id, { locked: true });
  await PinfoldStorage.addIndividualTabs([{ url: 'https://unlocked.com' }]);

  await Promise.all([
    PinfoldStorage.deleteUnlockedGroups(),
    PinfoldStorage.addIndividualTabs([{ url: 'https://saved-during-dialog.com' }])
  ]);
  const urls = (await PinfoldStorage.getGroups()).map(g => g.tabs[0].url);
  assert.ok(urls.includes('https://old.com'), 'locked group kept');
  assert.ok(!urls.includes('https://unlocked.com'), 'unlocked group deleted');
});

test('updateSettings merges patches instead of overwriting other settings', async () => {
  await Promise.all([
    PinfoldStorage.updateSettings({ theme: 'light' }),
    PinfoldStorage.updateSettings({ excludedDomains: ['example.com'] })
  ]);
  const settings = await PinfoldStorage.getSettings();
  assert.strictEqual(settings.theme, 'light');
  assert.deepStrictEqual(settings.excludedDomains, ['example.com']);
  assert.strictEqual(settings.capturePreviews, false, 'previews are off by default');
});

test('new tabs store no memory figures or remote favicon URLs', async () => {
  await PinfoldStorage.addIndividualTabs([{ url: 'https://a.com', favIconUrl: 'https://tracker.example/x.png', memoryBytes: 123 }]);
  const tab = (await PinfoldStorage.getGroups())[0].tabs[0];
  assert.strictEqual(tab.favIconUrl, undefined);
  assert.strictEqual(tab.memoryBytes, undefined);
});

function seedGroup(tabUrls) {
  const group = {
    id: 'g1', title: 'G', createdAt: 1, locked: false, starred: false, tags: [],
    tabs: tabUrls.map((u, i) => ({ id: 't' + i, title: u, url: 'https://' + u, createdAt: 1 }))
  };
  store.load({ [STORAGE_KEYS.GROUPS]: [group] });
}

test('moveTab drops below a later row in the right place', async () => {
  seedGroup(['a', 'b', 'c', 'd']);
  await PinfoldStorage.moveTab('g1', 'g1', 't0', 't2', true); // drag A below C
  const order = (await PinfoldStorage.getGroups())[0].tabs.map(t => t.title);
  assert.deepStrictEqual(order, ['b', 'c', 'a', 'd']);
});

test('moveTab drops above an earlier row in the right place', async () => {
  seedGroup(['a', 'b', 'c', 'd']);
  await PinfoldStorage.moveTab('g1', 'g1', 't3', 't1', false); // drag D above B
  const order = (await PinfoldStorage.getGroups())[0].tabs.map(t => t.title);
  assert.deepStrictEqual(order, ['a', 'd', 'b', 'c']);
});

test('moveTab refuses to move a tab out of a locked group and leaves groups unchanged', async () => {
  store.load({
    [STORAGE_KEYS.GROUPS]: [
      {
        id: 'gLocked', title: 'Locked Group', createdAt: 1, locked: true, starred: false, tags: [],
        tabs: [{ id: 't0', title: 'a', url: 'https://a', createdAt: 1 }]
      },
      {
        id: 'gUnlocked', title: 'Unlocked Group', createdAt: 1, locked: false, starred: false, tags: [],
        tabs: [{ id: 't1', title: 'b', url: 'https://b', createdAt: 1 }]
      }
    ]
  });

  const result = await PinfoldStorage.moveTab('gLocked', 'gUnlocked', 't0');
  assert.strictEqual(result, false);

  const groups = await PinfoldStorage.getGroups();
  const lockedGroup = groups.find(g => g.id === 'gLocked');
  const unlockedGroup = groups.find(g => g.id === 'gUnlocked');

  assert.strictEqual(lockedGroup.tabs.length, 1);
  assert.strictEqual(lockedGroup.tabs[0].id, 't0');
  assert.strictEqual(unlockedGroup.tabs.length, 1);
  assert.strictEqual(unlockedGroup.tabs[0].id, 't1');
});

test('moveTab allows reordering tabs inside a locked group', async () => {
  store.load({
    [STORAGE_KEYS.GROUPS]: [
      {
        id: 'gLocked', title: 'Locked Group', createdAt: 1, locked: true, starred: false, tags: [],
        tabs: [
          { id: 't0', title: 'a', url: 'https://a', createdAt: 1 },
          { id: 't1', title: 'b', url: 'https://b', createdAt: 1 },
          { id: 't2', title: 'c', url: 'https://c', createdAt: 1 }
        ]
      }
    ]
  });

  const result = await PinfoldStorage.moveTab('gLocked', 'gLocked', 't0', 't2', true);
  assert.strictEqual(result, true);

  const groups = await PinfoldStorage.getGroups();
  const lockedGroup = groups.find(g => g.id === 'gLocked');
  assert.deepStrictEqual(lockedGroup.tabs.map(t => t.id), ['t1', 't2', 't0']);
});

test('moveTab allows moving a tab from an unlocked group into a locked group', async () => {
  store.load({
    [STORAGE_KEYS.GROUPS]: [
      {
        id: 'gUnlocked', title: 'Unlocked Group', createdAt: 1, locked: false, starred: false, tags: [],
        tabs: [{ id: 't0', title: 'a', url: 'https://a', createdAt: 1 }]
      },
      {
        id: 'gLocked', title: 'Locked Group', createdAt: 1, locked: true, starred: false, tags: [],
        tabs: [{ id: 't1', title: 'b', url: 'https://b', createdAt: 1 }]
      }
    ]
  });

  const result = await PinfoldStorage.moveTab('gUnlocked', 'gLocked', 't0');
  assert.strictEqual(result, true);

  const groups = await PinfoldStorage.getGroups();
  const unlockedGroup = groups.find(g => g.id === 'gUnlocked');
  const lockedGroup = groups.find(g => g.id === 'gLocked');

  // gUnlocked should have 0 tabs and be pruned if not locked
  assert.strictEqual(unlockedGroup, undefined);
  assert.strictEqual(lockedGroup.tabs.length, 2);
  assert.deepStrictEqual(lockedGroup.tabs.map(t => t.id), ['t1', 't0']);
});

test('moveTab returns false when source or target group does not exist, leaving groups unchanged', async () => {
  const initialGroups = [
    {
      id: 'gExisting', title: 'Existing Group', createdAt: 1, locked: false, starred: false, tags: [],
      tabs: [{ id: 't0', title: 'a', url: 'https://a', createdAt: 1 }]
    }
  ];
  store.load({ [STORAGE_KEYS.GROUPS]: initialGroups });

  assert.strictEqual(await PinfoldStorage.moveTab('gNonExistent', 'gExisting', 't0'), false);
  assert.strictEqual(await PinfoldStorage.moveTab('gExisting', 'gNonExistent', 't0'), false);
  assert.strictEqual(await PinfoldStorage.moveTab('gNonExistent', 'gNonExistent', 't0'), false);

  const groups = await PinfoldStorage.getGroups();
  assert.strictEqual(groups.length, 1);
  assert.strictEqual(groups[0].id, 'gExisting');
  assert.strictEqual(groups[0].tabs.length, 1);
  assert.strictEqual(groups[0].tabs[0].id, 't0');
});

test('removeTabsFromGroup only removes the given tabs', async () => {
  seedGroup(['a', 'b', 'c']);
  await PinfoldStorage.removeTabsFromGroup('g1', ['t0', 't2']);
  const tabs = (await PinfoldStorage.getGroups())[0].tabs.map(t => t.title);
  assert.deepStrictEqual(tabs, ['b']);
});

test('removeRestoredTabs only deletes opened tabs from unlocked groups', async () => {
  store.load({
    [STORAGE_KEYS.GROUPS]: [
      { id: 'open', locked: false, tabs: [{ id: 'a' }, { id: 'b' }] },
      { id: 'locked', locked: true, tabs: [{ id: 'c' }] },
      { id: 'empty', locked: false, tabs: [] },
      { id: 'fully-restored', locked: false, tabs: [{ id: 'd' }] }
    ]
  });
  const removed = await PinfoldStorage.removeRestoredTabs(['a', 'c', 'd', 'unknown']);
  assert.strictEqual(removed, 2);
  const groups = await PinfoldStorage.getGroups();
  assert.deepStrictEqual(groups.map(g => g.id), ['open', 'locked', 'empty']);
  assert.deepStrictEqual(groups[0].tabs.map(t => t.id), ['b']);
  assert.deepStrictEqual(groups[1].tabs.map(t => t.id), ['c']);
});

test('removeRestoredTabs does not erase a newly saved tab during restore', async () => {
  seedGroup(['a', 'b']);
  await Promise.all([
    PinfoldStorage.addIndividualTabs([{ url: 'https://new.example', title: 'New' }]),
    PinfoldStorage.removeRestoredTabs(['t0'])
  ]);
  const groups = await PinfoldStorage.getGroups();
  assert.ok(groups.some(g => g.tabs.some(t => t.url === 'https://new.example')));
  assert.deepStrictEqual(groups.find(g => g.id === 'g1').tabs.map(t => t.id), ['t1']);
});

test('deleteFolder removes nested subfolders and moves their groups to root', async () => {
  store.load({
    [STORAGE_KEYS.FOLDERS]: [
      { id: 'f1', parentId: null }, { id: 'f2', parentId: 'f1' }, { id: 'f3', parentId: 'f2' }, { id: 'other', parentId: null }
    ],
    [STORAGE_KEYS.GROUPS]: [
      { id: 'g1', folderId: 'f3', tabs: [] }, { id: 'g2', folderId: 'other', tabs: [] }
    ]
  });
  await PinfoldStorage.deleteFolder('f1');
  const folders = (await PinfoldStorage.getFolders()).map(f => f.id);
  const groups = await PinfoldStorage.getGroups();
  assert.deepStrictEqual(folders, ['other']);
  assert.strictEqual(groups.find(g => g.id === 'g1').folderId, null);
  assert.strictEqual(groups.find(g => g.id === 'g2').folderId, 'other');
});

test('addFolder and updateFolder trim titles, cap them to 100 characters and fallback for empty titles', async () => {
  store.load({ [STORAGE_KEYS.FOLDERS]: [] });

  const f1 = await PinfoldStorage.addFolder('   Work   ');
  assert.strictEqual(f1.title, 'Work');

  const f2 = await PinfoldStorage.addFolder('   ');
  assert.strictEqual(f2.title, 'New Folder');

  const f3 = await PinfoldStorage.addFolder('Z'.repeat(150));
  assert.strictEqual(f3.title, 'Z'.repeat(100));

  const updated = await PinfoldStorage.updateFolder(f1.id, { title: '   ' + 'Y'.repeat(120) + '   ' });
  assert.strictEqual(updated.title, 'Y'.repeat(100));
});

test('clearPreviewImages removes stored screenshots but keeps tabs', async () => {
  await PinfoldStorage.addIndividualTabs([{ url: 'https://a.com', previewImage: 'data:image/jpeg;base64,xx' }]);
  assert.strictEqual(await PinfoldStorage.clearPreviewImages(), 1);
  const tab = (await PinfoldStorage.getGroups())[0].tabs[0];
  assert.strictEqual(tab.previewImage, '');
  assert.strictEqual(tab.url, 'https://a.com');
});

test('isSafeTabUrl allows normal pages and blocks script/data URLs', () => {
  ['https://a.com', 'http://localhost:3000/x', 'chrome://settings', 'file:///C:/x.txt'].forEach(u =>
    assert.ok(isSafeTabUrl(u), u));
  ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'blob:https://a.com/1', 'not a url', '', null, 5].forEach(u =>
    assert.ok(!isSafeTabUrl(u), String(u)));
});

// The service worker registers chrome listeners at load, so run it in a sandbox with
// stub APIs and pull one function out of it. extraChrome adds stubs, e.g. tabs.create.
function loadServiceWorkerFunction(name, extraChrome = {}){
  const stubEvent = { addListener() {} };
  const sandbox = {
    console,
    URL,
    setTimeout,
    importScripts() {},
    PinfoldStorage,
    isSafeTabUrl,
    chrome: {
      runtime: { onInstalled: stubEvent, onStartup: stubEvent, onMessage: stubEvent, getURL: (p) => 'chrome-extension://id/' + p },
      contextMenus: { onClicked: stubEvent },
      commands: { onCommand: stubEvent },
      storage: { onChanged: stubEvent },
      tabs: { onCreated: stubEvent, onUpdated: stubEvent, ...extraChrome.tabs },
      windows: { ...extraChrome.windows }
    }
  };
  const src = fs.readFileSync(path.join(__dirname, '..', 'background', 'service_worker.js'), 'utf8');
  vm.runInNewContext(src + `\n;globalThis.__fn = ${name};`, sandbox);
  return sandbox.__fn;
}

test('excluded domains match the domain and its subdomains only', () => {
  const isDomainExcluded = loadServiceWorkerFunction('isDomainExcluded');
  const list = ['x.com', 'zoom.us', 'localhost:3000'];
  assert.ok(isDomainExcluded('https://x.com/home', list));
  assert.ok(isDomainExcluded('https://www.x.com/home', list));
  assert.ok(isDomainExcluded('https://us02web.zoom.us/j/1', list));
  assert.ok(isDomainExcluded('http://localhost:3000/', list));
  assert.ok(!isDomainExcluded('https://netflix.com', list), 'x.com must not match netflix.com');
  assert.ok(!isDomainExcluded('https://notzoom.us', list));
  assert.ok(!isDomainExcluded('http://localhost:8080/', list));
});

test('excluded entries with a default port match their site', () => {
  const isDomainExcluded = loadServiceWorkerFunction('isDomainExcluded');
  for (const entry of ['youtube.com:443', 'https://youtube.com:443/', 'youtube.com:80']) {
    assert.ok(isDomainExcluded('https://www.youtube.com/watch', [entry]), entry);
  }
  assert.ok(isDomainExcluded('http://localhost:3000/', ['localhost:3000']));
  assert.ok(!isDomainExcluded('http://localhost:8080/', ['localhost:3000']));
});

test('excluded entries written as *.domain or .domain match their site', () => {
  const isDomainExcluded = loadServiceWorkerFunction('isDomainExcluded');
  for (const entry of ['*.wikipedia.org', '.wikipedia.org', 'wikipedia.org']) {
    assert.ok(isDomainExcluded('https://en.wikipedia.org/', [entry]), entry);
    assert.ok(isDomainExcluded('https://wikipedia.org/', [entry]), entry);
    assert.ok(!isDomainExcluded('https://notwikipedia.org/', [entry]), entry);
  }
});

test('excluded entries pasted as an address still match their host', () => {
  const isDomainExcluded = loadServiceWorkerFunction('isDomainExcluded');
  const list = ['https://www.youtube.com/', 'youtube.com/watch', 'youtube.com?v=1', 'youtube.com#top', 'http://localhost:3000/app'];
  assert.ok(isDomainExcluded('https://www.youtube.com/watch?v=1', list), 'scheme + path entry');
  assert.ok(isDomainExcluded('https://youtube.com/', list), 'bare-host URL');
  assert.ok(isDomainExcluded('https://music.youtube.com/watch?v=1', list), 'subdomain of a pasted URL');
  assert.ok(isDomainExcluded('https://www.youtube.com/', list), 'query-only entry');
  assert.ok(isDomainExcluded('https://youtube.com/watch?v=1', list), 'fragment-only entry');
  assert.ok(isDomainExcluded('http://localhost:3000/', list), 'URL entry keeps its port');
  assert.ok(!isDomainExcluded('https://example.com', list));
  assert.ok(!isDomainExcluded('http://localhost:8080/', list));
});

test('excluded domains match internationalized domain names', () => {
  const isDomainExcluded = loadServiceWorkerFunction('isDomainExcluded');

  const idnList = ['bücher.de'];
  assert.ok(isDomainExcluded('https://xn--bcher-kva.de/', idnList), 'unicode entry matches punycode URL');
  assert.ok(isDomainExcluded('https://bücher.de/', idnList), 'unicode entry matches unicode URL');
  assert.ok(isDomainExcluded('https://shop.xn--bcher-kva.de/', idnList), 'unicode entry matches punycode subdomain');

  assert.ok(
    isDomainExcluded('https://xn--bcher-kva.de/', ['https://www.bücher.de:443/book']),
    'pasted unicode URL with default port matches punycode host'
  );

  const cyrillic = ['пример.рф'];
  assert.ok(isDomainExcluded('https://xn--e1afmkfd.xn--p1ai/', cyrillic), 'cyrillic entry matches punycode URL');
  assert.ok(isDomainExcluded('https://пример.рф/', cyrillic), 'cyrillic entry matches unicode URL');

  const punycodeEntry = ['xn--bcher-kva.de'];
  assert.ok(isDomainExcluded('https://bücher.de/', punycodeEntry), 'punycode entry matches unicode URL');
  assert.ok(isDomainExcluded('https://xn--bcher-kva.de/', punycodeEntry), 'punycode entry matches punycode URL');

  const idnPort = ['bücher.de:8080'];
  assert.ok(isDomainExcluded('https://xn--bcher-kva.de:8080/', idnPort), 'IDN entry with port matches punycode host:port');
  assert.ok(!isDomainExcluded('https://xn--bcher-kva.de:9000/', idnPort), 'IDN entry with port does not match different port');

  assert.doesNotThrow(() => isDomainExcluded('https://example.com', ['[invalid', 'xn--!!!.com', '']));
  assert.strictEqual(isDomainExcluded('https://example.com', ['[invalid', 'xn--!!!.com', '']), false);
});

test('dropDuplicateTabs keeps one tab per URL and preserves fragment-only differences', () => {
  const dropDuplicateTabs = loadServiceWorkerFunction('dropDuplicateTabs');
  const tab = (url) => ({ id: url, url });

  assert.deepStrictEqual(dropDuplicateTabs([tab('https://a.com/'), tab('https://b.com/')]),
    [tab('https://a.com/'), tab('https://b.com/')], 'no duplicates');

  assert.deepStrictEqual(dropDuplicateTabs([tab('https://a.com/'), tab('https://a.com/'), tab('https://b.com/')]),
    [tab('https://a.com/'), tab('https://b.com/')], 'second copy of the same URL is dropped, first kept');

  assert.deepStrictEqual(dropDuplicateTabs([tab('https://a.com/'), tab('https://a.com/#one'), tab('https://a.com/#two')]),
    [tab('https://a.com/'), tab('https://a.com/#one'), tab('https://a.com/#two')], 'URLs differing only after # are different pages');

  assert.deepStrictEqual(dropDuplicateTabs([]), [], 'empty input');
  // The fallback array is created inside the vm sandbox, so its prototype is not the host one.
  assert.deepStrictEqual(Array.from(dropDuplicateTabs(null)), [], 'null input');
});

test('migrateLegacyStorage moves legacy data to the new keys once', async () => {
  const legacyGroups = [{ id: 'g1', tabs: [{ id: 't1', url: 'https://a.com' }] }];
  store.load({
    tabi_groups: legacyGroups,
    tabi_folders: [{ id: 'f1', parentId: null }],
    tabi_settings: { theme: 'light' },
    tabi_stats: { totalTabsCollapsed: 3 }
  });

  assert.strictEqual(await PinfoldStorage.migrateLegacyStorage(), true);
  const data = store.dump();
  assert.deepStrictEqual(data[STORAGE_KEYS.GROUPS], legacyGroups);
  assert.deepStrictEqual(data[STORAGE_KEYS.FOLDERS], [{ id: 'f1', parentId: null }]);
  assert.strictEqual((await PinfoldStorage.getSettings()).theme, 'light');
  ['tabi_groups', 'tabi_folders', 'tabi_settings', 'tabi_stats'].forEach(k => assert.strictEqual(data[k], undefined, k));

  assert.strictEqual(await PinfoldStorage.migrateLegacyStorage(), false, 'second run is a no-op');
});

test('migrateLegacyStorage never overwrites data already under the new keys', async () => {
  store.load({
    tabi_groups: [{ id: 'old', tabs: [] }],
    [STORAGE_KEYS.GROUPS]: [{ id: 'new', tabs: [] }]
  });
  assert.strictEqual(await PinfoldStorage.migrateLegacyStorage(), false);
  assert.deepStrictEqual((await PinfoldStorage.getGroups()).map(g => g.id), ['new']);
  assert.deepStrictEqual(store.dump().tabi_groups, [{ id: 'old', tabs: [] }], 'old copy kept, not lost');
});

test('locked groups keep their tabs unless removal is forced', async () => {
  seedGroup(['a', 'b']);
  await PinfoldStorage.updateGroup('g1', { locked: true });
  assert.strictEqual(await PinfoldStorage.removeTabFromGroup('g1', 't0'), false);
  assert.strictEqual((await PinfoldStorage.getGroups())[0].tabs.length, 2);
  assert.strictEqual(await PinfoldStorage.removeTabFromGroup('g1', 't0', true), true);
  assert.strictEqual((await PinfoldStorage.getGroups())[0].tabs.length, 1);
});

test('importGroups refuses to replace saved tabs with an empty import', async () => {
  seedGroup(['a', 'b']);
  await assert.rejects(() => PinfoldStorage.importGroups([], 'replace'), /empty import/);
  await assert.rejects(() => PinfoldStorage.importGroups([{ id: 'x', tabs: [] }], 'replace'), /empty import/);
  assert.deepStrictEqual((await PinfoldStorage.getGroups())[0].tabs.map(t => t.id), ['t0', 't1'], 'saved tabs untouched');
});

test('importGroups in replace mode keeps locked groups and removes unlocked ones', async () => {
  store.load({
    [STORAGE_KEYS.GROUPS]: [
      { id: 'locked', locked: true, tabs: [{ id: 'l1', url: 'https://locked.example' }] },
      { id: 'open', tabs: [{ id: 'o1', url: 'https://open.example' }] }
    ]
  });
  const imported = [{ id: 'new', tabs: [{ id: 'n1', url: 'https://new.example' }] }];
  const result = await PinfoldStorage.importGroups(imported, 'replace');
  assert.deepStrictEqual(result, { keptLocked: 1 });
  assert.deepStrictEqual((await PinfoldStorage.getGroups()).map(g => g.id), ['new', 'locked']);
});

test('importGroups in replace mode keeps nothing extra when no group is locked', async () => {
  seedGroup(['a']);
  const result = await PinfoldStorage.importGroups([{ id: 'new', tabs: [{ id: 'n1', url: 'https://new.example' }] }], 'replace');
  assert.deepStrictEqual(result, { keptLocked: 0 });
  assert.deepStrictEqual((await PinfoldStorage.getGroups()).map(g => g.id), ['new']);
});

test('importGroups in merge mode adds the imported groups and keeps every current group', async () => {
  store.load({
    [STORAGE_KEYS.GROUPS]: [
      { id: 'locked', locked: true, tabs: [{ id: 'l1', url: 'https://locked.example' }] },
      { id: 'open', tabs: [{ id: 'o1', url: 'https://open.example' }] }
    ]
  });
  const result = await PinfoldStorage.importGroups([{ id: 'new', tabs: [{ id: 'n1', url: 'https://new.example' }] }], 'merge');
  assert.deepStrictEqual(result, { keptLocked: 0 });
  assert.deepStrictEqual((await PinfoldStorage.getGroups()).map(g => g.id), ['new', 'locked', 'open']);
});

test('importFolders in replace mode drops the old tree and moves a kept locked group to the root', async () => {
  store.load({
    [STORAGE_KEYS.FOLDERS]: [{ id: 'oldfolder', title: 'Old', parentId: null, collapsed: false, createdAt: 1 }],
    [STORAGE_KEYS.GROUPS]: [
      { id: 'locked', locked: true, folderId: 'oldfolder', tabs: [{ id: 'l1', url: 'https://locked.example' }] }
    ]
  });
  await PinfoldStorage.importGroups(
    [{ id: 'new', folderId: 'f1', tabs: [{ id: 'n1', url: 'https://new.example' }] }],
    'replace'
  );
  const result = await PinfoldStorage.importFolders([{ id: 'f1', title: 'Work', parentId: null }], 'replace');
  assert.deepStrictEqual(result, { folderCount: 1, movedToRoot: 1 });
  assert.deepStrictEqual((await PinfoldStorage.getFolders()).map(f => f.id), ['f1']);
  const groups = await PinfoldStorage.getGroups();
  assert.strictEqual(groups.find(g => g.id === 'locked').folderId, null, 'no folder id left pointing at a dropped folder');
  assert.strictEqual(groups.find(g => g.id === 'new').folderId, 'f1', 'imported group keeps its restored folder');
});

test('importFolders in merge mode keeps the existing tree and leaves filed groups where they are', async () => {
  store.load({
    [STORAGE_KEYS.FOLDERS]: [{ id: 'keep', title: 'Keep', parentId: null, collapsed: false, createdAt: 1 }],
    [STORAGE_KEYS.GROUPS]: [
      { id: 'filed', folderId: 'keep', tabs: [{ id: 't0', url: 'https://a.example' }] }
    ]
  });
  const result = await PinfoldStorage.importFolders([{ id: 'imported', title: 'Imported', parentId: null }], 'merge');
  assert.deepStrictEqual(result, { folderCount: 2, movedToRoot: 0 });
  assert.deepStrictEqual((await PinfoldStorage.getFolders()).map(f => f.id), ['keep', 'imported']);
  assert.strictEqual((await PinfoldStorage.getGroups())[0].folderId, 'keep');
});

// Fake chrome.tabs / chrome.windows for restoreTabs that record every call.
// Tabs whose url is in rejectUrls make tabs.create throw, like Chrome would on failure.
function restoreStubs({rejectUrls = []} = {}){
  const calls = {windowsCreate: [], tabsCreate: [], tabsUpdate: []};
  const stubs = {
    windows : {
      async create(props){
        calls.windowsCreate.push(props);
        return {id : 500, tabs: [{id: 700}]};
      }
    },
    tabs : {
      async update(id, props) {
        calls.tabsUpdate.push({id, ...props});
        return {id, ...props};
      },
      async create(props) {
        calls.tabsCreate.push(props);
        if (rejectUrls.includes(props.url)) throw new Error('create failed')
        return {id: 999 + calls.tabsCreate.length, ...props};
      }
    }
  };
  return {stubs, calls};
}


test('restoreTabs opens safe URLs and fails unsafe or null entries', async () => {
  // ARRANGE
  const { stubs, calls } = restoreStubs();
  const restoreTabs = loadServiceWorkerFunction('restoreTabs', stubs);

  // ACT
  const result = await restoreTabs([
    { id: 't1', url: 'https://a.com' },
    { id: 't2', url: 'javascript:alert(1)' },
    null,
    { id: 't3', url: 'https://b.com' }
  ], { newWindow: false });

  // ASSERT
  assert.deepStrictEqual([...result.openedIds], ['t1', 't3']);
  assert.deepStrictEqual([...result.failedIds], ['t2', null]);
  assert.strictEqual(calls.windowsCreate.length, 0);
  assert.deepStrictEqual(calls.tabsCreate.map(c => c.url), ['https://a.com', 'https://b.com']);
});


test('restoreTabs with newWindow opens one window and adds the rest to it', async () => {
  // ARRANGE
  const { stubs, calls } = restoreStubs();
  const restoreTabs = loadServiceWorkerFunction('restoreTabs', stubs);

  // ACT
  const result = await restoreTabs([
    { id: 't1', url: 'https://a.com' },
    { id: 't2', url: 'https://b.com' },
    { id: 't3', url: 'https://c.com' }
  ], { newWindow: true });

  // ASSERT
  assert.strictEqual(calls.windowsCreate.length, 1);
  assert.strictEqual(calls.windowsCreate[0].url, 'https://a.com');
  assert.deepStrictEqual(calls.tabsCreate.map(c => c.windowId), [500, 500]);
  assert.deepStrictEqual([...result.openedIds], ['t1', 't2', 't3']);
});

test('restoreTabs reopens pinned tabs pinned', async () => {
  // ARRANGE
  const { stubs, calls } = restoreStubs();
  const restoreTabs = loadServiceWorkerFunction('restoreTabs', stubs);

  // ACT
  await restoreTabs([
    { id: 't1', url: 'https://a.com', pinned: true },
    { id: 't2', url: 'https://b.com', pinned: true },
    { id: 't3', url: 'https://c.com' }
  ], { newWindow: true });

  // ASSERT
  assert.deepStrictEqual(calls.tabsUpdate, [{ id: 700, pinned: true }]);
  assert.deepStrictEqual(calls.tabsCreate.map(c => c.pinned), [true, false]);
});

test('restoreTabs reopens pinned tabs pinned in the current window', async () => {
  // ARRANGE
  const { stubs, calls } = restoreStubs();
  const restoreTabs = loadServiceWorkerFunction('restoreTabs', stubs);

  // ACT
  await restoreTabs([
    { id: 't1', url: 'https://a.com', pinned: true },
    { id: 't2', url: 'https://b.com' }
  ], { newWindow: false });

  // ASSERT
  assert.deepStrictEqual(calls.tabsCreate.map(c => c.pinned), [true, false]);
});

test('restoreTabs keeps going after one create rejects', async () => {
  // ARRANGE
  const { stubs, calls } = restoreStubs({ rejectUrls: ['https://b.com'] });
  const restoreTabs = loadServiceWorkerFunction('restoreTabs', stubs);

  // ACT
  const result = await restoreTabs([
    { id: 't1', url: 'https://a.com' },
    { id: 't2', url: 'https://b.com' },
    { id: 't3', url: 'https://c.com' }
  ], { newWindow: false });

  // ASSERT
  assert.deepStrictEqual([...result.openedIds], ['t1', 't3']);
  assert.deepStrictEqual([...result.failedIds], ['t2']);
  assert.strictEqual(calls.windowsCreate.length, 0);
  assert.deepStrictEqual(calls.tabsCreate.map(c => c.url), ['https://a.com', 'https://b.com', 'https://c.com']);
});

test('restoreTabs returns empty results for empty or non-array input', async () => {
  // ARRANGE
  const { stubs, calls } = restoreStubs();
  const restoreTabs = loadServiceWorkerFunction('restoreTabs', stubs);

  for (const input of [[], null, undefined, 'x', { id: 1 }]) {
    // ACT
    const result = await restoreTabs(input, { newWindow: false });

    // ASSERT
    assert.deepStrictEqual([...result.openedIds], []);
    assert.deepStrictEqual([...result.failedIds], []);
  }
  assert.strictEqual(calls.windowsCreate.length, 0);
  assert.strictEqual(calls.tabsCreate.length, 0);
});

test('moving a group updates recent folders', async () => {
  store.load({
    [STORAGE_KEYS.FOLDERS]: [
      { id: 'f1', createdAt: 1 },
      { id: 'f2', createdAt: 2, lastUsedAt: 3 }
    ],
    [STORAGE_KEYS.GROUPS]: [{ id: 'g1', tabs: [] }]
  });

  await PinfoldStorage.assignGroupToFolder('g1', 'f1');

  const recent = await PinfoldStorage.getRecentFolders();
  assert.strictEqual(recent[0].id, 'f1');
  assert.ok(recent[0].lastUsedAt);
});

test('updateTabTitle renames only the tab when its group holds several tabs', async () => {
  seedGroup(['a', 'b']);
  assert.strictEqual(await PinfoldStorage.updateTabTitle('g1', 't1', 'Renamed'), true);
  const [group] = await PinfoldStorage.getGroups();
  assert.deepStrictEqual(group.tabs.map(t => t.title), ['a', 'Renamed']);
  assert.strictEqual(group.title, 'G');
});

test('updateTabTitle also renames a titled group that holds a single tab', async () => {
  seedGroup(['a']);
  assert.strictEqual(await PinfoldStorage.updateTabTitle('g1', 't0', 'Renamed'), true);
  const [group] = await PinfoldStorage.getGroups();
  assert.strictEqual(group.tabs[0].title, 'Renamed');
  assert.strictEqual(group.title, 'Renamed');
});

test('updateTabTitle leaves an untitled single-tab group untitled', async () => {
  store.load({
    [STORAGE_KEYS.GROUPS]: [{ id: 'g1', title: '', tabs: [{ id: 't0', title: 'a', url: 'https://a.example' }] }]
  });
  assert.strictEqual(await PinfoldStorage.updateTabTitle('g1', 't0', 'Renamed'), true);
  const [group] = await PinfoldStorage.getGroups();
  assert.strictEqual(group.tabs[0].title, 'Renamed');
  assert.strictEqual(group.title, '');
});

test('updateTabTitle returns false for an unknown group or tab and changes nothing', async () => {
  seedGroup(['a']);
  const before = store.dump();
  assert.strictEqual(await PinfoldStorage.updateTabTitle('missing', 't0', 'Renamed'), false);
  assert.strictEqual(await PinfoldStorage.updateTabTitle('g1', 'missing', 'Renamed'), false);
  assert.deepStrictEqual(store.dump(), before);
});

test('assignGroupToFolder stores null when there is no folder', async () => {
  for (const noFolder of ['', null, undefined]) {
    store.load({
      [STORAGE_KEYS.GROUPS]: [{ id: 'g1', folderId: 'f1', tabs: [{ id: 't0', url: 'https://a.example' }] }]
    });
    assert.strictEqual(await PinfoldStorage.assignGroupToFolder('g1', noFolder), true);
    assert.strictEqual(store.dump()[STORAGE_KEYS.GROUPS][0].folderId, null, `folderId ${JSON.stringify(noFolder)}`);
  }
});

test('assignGroupToFolder returns false for an unknown group and changes nothing', async () => {
  seedGroup(['a']);
  const before = store.dump();
  assert.strictEqual(await PinfoldStorage.assignGroupToFolder('missing', 'f1'), false);
  assert.deepStrictEqual(store.dump(), before);
});

test('clearAllData removes groups and folders but keeps settings', async () => {
  const settings = { theme: 'light', excludedDomains: ['example.com'] };
  store.load({
    [STORAGE_KEYS.GROUPS]: [{ id: 'g1', tabs: [{ id: 't0', url: 'https://a.example' }] }],
    [STORAGE_KEYS.FOLDERS]: [{ id: 'f1', title: 'Work', parentId: null }],
    [STORAGE_KEYS.SETTINGS]: settings
  });
  await PinfoldStorage.clearAllData();
  assert.deepStrictEqual(store.dump(), { [STORAGE_KEYS.SETTINGS]: settings });
});

test('migrateLegacyStorage removes leftover stats and returns false when nothing else is there', async () => {
  store.load({ tabi_stats: { totalTabsCollapsed: 3 } });
  assert.strictEqual(await PinfoldStorage.migrateLegacyStorage(), false);
  assert.deepStrictEqual(store.dump(), {});
});
