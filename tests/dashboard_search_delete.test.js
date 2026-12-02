const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const storage = require('../utils/storage.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'dashboard.js'), 'utf8');

// Fake element: querySelector hands back one stable fake per selector, so a
// test can fire the click handler the dashboard attached to it.
function makeElement() {
  const found = {};
  const el = {
    children: [],
    listeners: {},
    dataset: {},
    style: {},
    classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
    appendChild(c) { return c; },
    setAttribute() {},
    getAttribute() { return null; },
    addEventListener(type, fn) { (el.listeners[type] = el.listeners[type] || []).push(fn); },
    querySelector(sel) { return found[sel] || (found[sel] = makeElement()); },
    querySelectorAll(sel) { return [el.querySelector(sel)]; },
    click() {
      const event = { target: el, stopPropagation() {}, preventDefault() {} };
      return Promise.all((el.listeners.click || []).map(fn => fn(event)));
    }
  };
  return el;
}

function setup(storedGroup) {
  const calls = { removedTabs: [], deletedGroups: [] };
  const sandbox = {
    console,
    pluralize: storage.pluralize,
    extractHostname: () => 'example',
    escapeHtml: s => String(s),
    formatFullDate: () => '',
    formatTimeAgo: () => '',
    chrome: { runtime: { getURL: p => p } },
    SVG_ICONS: new Proxy({}, { get: () => '' }),
    document: { addEventListener() {}, createElement: makeElement },
    confirm: () => true,
    PinfoldStorage: {
      async removeTabFromGroup(groupId, tabId) { calls.removedTabs.push({ groupId, tabId }); },
      async deleteGroup(groupId) { calls.deletedGroups.push(groupId); }
    },
    fixture: { groups: [storedGroup], settings: {} }
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'dashboard/dashboard.js' });
  vm.runInContext('state.groups = fixture.groups; state.settings = fixture.settings;', sandbox);
  sandbox.showToast = () => {};
  sandbox.refreshData = async () => {};

  // Same copy renderGroupsList() builds while searching: only matching tabs.
  async function clickDeleteOnMatch(tabId) {
    sandbox.__copy = { ...storedGroup, tabs: storedGroup.tabs.filter(t => t.id === tabId) };
    const row = vm.runInContext('createOneTabGroupElement(__copy)', sandbox);
    await row.querySelector('.btn-delete-group').click();
  }
  return { calls, clickDeleteOnMatch };
}

const tab = id => ({ id, url: 'https://' + id + '.example/', title: id });

test('Delete on a search match removes only that tab, not its group', async () => {
  const h = setup({ id: 'g1', locked: false, tabs: [tab('a'), tab('b'), tab('c')] });
  await h.clickDeleteOnMatch('b');

  assert.deepEqual(h.calls.removedTabs, [{ groupId: 'g1', tabId: 'b' }]);
  assert.deepEqual(h.calls.deletedGroups, []);
});

test('Delete on the only tab of a one-tab group still deletes the group', async () => {
  const h = setup({ id: 'g1', locked: false, tabs: [tab('a')] });
  await h.clickDeleteOnMatch('a');

  assert.deepEqual(h.calls.deletedGroups, ['g1']);
  assert.deepEqual(h.calls.removedTabs, []);
});
