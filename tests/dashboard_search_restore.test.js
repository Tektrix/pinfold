const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const storage = require('../utils/storage.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'dashboard.js'), 'utf8');

function makeElement() {
  const found = {};
  const el = {
    listeners: {},
    dataset: {},
    classList: { add() {}, remove() {} },
    appendChild(c) { return c; },
    addEventListener(type, fn) { el.listeners[type] = fn; },
    querySelector(sel) { return found[sel] || (found[sel] = makeElement()); },
    querySelectorAll() { return []; }
  };
  return el;
}

const tab = id => ({ id, url: 'https://' + id + '.example/', title: id });

test('Restore on a search match reopens and removes only that tab', async () => {
  const stored = { id: 'g1', locked: false, tabs: [tab('a'), tab('b'), tab('c')] };
  const sent = [];
  const removed = [];
  const sandbox = {
    console,
    pluralize: storage.pluralize,
    extractHostname: () => 'example',
    formatFullDate: () => '',
    formatTimeAgo: () => '',
    SVG_ICONS: new Proxy({}, { get: () => '' }),
    document: { addEventListener() {}, createElement: makeElement },
    chrome: {
      runtime: {
        getURL: p => p,
        async sendMessage(message) {
          sent.push(...message.tabs.map(t => t.id));
          return { success: true, openedIds: message.tabs.map(t => t.id), failedIds: [] };
        }
      }
    },
    PinfoldStorage: {
      async removeTabsFromGroup(groupId, tabIds) { removed.push(...tabIds); }
    },
    fixture: stored
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'dashboard/dashboard.js' });
  vm.runInContext('state.groups = [fixture]; state.settings = {};', sandbox);
  sandbox.showToast = () => {};
  sandbox.refreshData = async () => {};

  // Same copy renderGroupsList() builds while searching: only matching tabs.
  sandbox.copy = { ...stored, tabs: [stored.tabs[1]] };
  const row = vm.runInContext('createOneTabGroupElement(copy)', sandbox);
  await row.querySelector('.btn-restore-group').listeners.click();

  assert.deepEqual(sent, ['b']);
  assert.deepEqual(removed, ['b']);
});
