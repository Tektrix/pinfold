const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pluralize } = require('../utils/storage.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'dashboard.js'), 'utf8');

function setup({ activeFilter = 'all', searchQuery = '' } = {}) {
  const calls = { confirmations: [], deletions: 0, toasts: [] };
  const elements = {};
  const getElement = id => (elements[id] || (elements[id] = {
    listeners: {},
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    click() { return Promise.all((this.listeners.click || []).map(fn => fn({ target: this }))); }
  }));
  const sandbox = {
    console,
    pluralize,
    document: { addEventListener() {}, getElementById: getElement, querySelectorAll: () => [] },
    window: { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) },
    confirm(message) { calls.confirmations.push(message); return true; },
    PinfoldStorage: {
      async deleteUnlockedGroups() { calls.deletions++; return 2; }
    },
    fixture: {
      groups: [
        { id: 'g1', locked: false, tabs: [{ id: 'a', url: 'https://a.example/' }] },
        { id: 'g2', locked: false, tabs: [{ id: 'b', url: 'https://b.example/' }] },
        { id: 'g3', locked: true, tabs: [{ id: 'c', url: 'https://c.example/' }] }
      ],
      settings: {}
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'dashboard/dashboard.js' });
  vm.runInContext(
    `state.groups = fixture.groups; state.settings = fixture.settings;
     state.activeFilter = ${JSON.stringify(activeFilter)};
     state.searchQuery = ${JSON.stringify(searchQuery)};`,
    sandbox
  );
  sandbox.showToast = text => calls.toasts.push(text);
  sandbox.refreshData = async () => {};
  vm.runInContext('bindEventListeners()', sandbox);
  return { calls, run: () => getElement('btnDeleteAllUnlocked').click() };
}

test('Delete all keeps the short confirmation in the plain All Tabs view', async () => {
  const h = setup();
  await h.run();
  assert.deepEqual(h.calls.confirmations, ['Delete all 2 unlocked groups?']);
  assert.equal(h.calls.deletions, 1);
});

test('Delete all warns that it covers every folder when a folder is selected', async () => {
  const h = setup({ activeFilter: 'folder:f1' });
  await h.run();
  assert.deepEqual(h.calls.confirmations, [
    'Delete all 2 unlocked groups in every folder, not just the ones shown here?'
  ]);
  assert.equal(h.calls.deletions, 1);
});

test('Delete all warns when Favorites, a group or a search is active', async () => {
  for (const opts of [
    { activeFilter: 'favorites' },
    { activeFilter: 'group:g1' },
    { searchQuery: 'example' }
  ]) {
    const h = setup(opts);
    await h.run();
    assert.match(h.calls.confirmations[0], /in every folder, not just the ones shown here\?/);
  }
});
