const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

// Loads dashboard.js (as tests/sidebar_delete.test.js does) and records the storage calls
// renameSidebarLeaf makes.
function loadDashboard() {
  const calls = [];
  const sandbox = {
    console,
    URL,
    CSS: { escape: (s) => s },
    document: {
      addEventListener() {},
      getElementById: () => null,
      querySelectorAll: () => [],
      querySelector: () => null
    },
    window: { addEventListener() {} }
  };
  vm.createContext(sandbox);
  for (const file of ['utils/icons.js', 'utils/storage.js', 'dashboard/dashboard.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox);
  }
  sandbox.PinfoldStorage.updateGroup = async (groupId, changes) => { calls.push(['updateGroup', groupId, changes.title]); };
  sandbox.PinfoldStorage.updateTabTitle = async (groupId, tabId, title) => { calls.push(['updateTabTitle', groupId, tabId, title]); };
  return { sandbox, calls };
}

const tab = { id: 't1', title: 'React', url: 'https://react.dev/' };

test('renaming a named one-tab entry from the sidebar changes the entry name', async () => {
  const page = loadDashboard();
  await page.sandbox.renameSidebarLeaf({ id: 'g1', title: 'Read later', tabs: [tab] }, 'Weekend');
  assert.deepEqual(page.calls, [['updateGroup', 'g1', 'Weekend']]);
});

test('renaming an unnamed one-tab entry from the sidebar changes the tab title', async () => {
  const page = loadDashboard();
  await page.sandbox.renameSidebarLeaf({ id: 'g1', title: '', tabs: [tab] }, 'React docs');
  assert.deepEqual(page.calls, [['updateTabTitle', 'g1', 't1', 'React docs']]);
});

test('renaming an entry with several tabs from the sidebar changes the entry name', async () => {
  const page = loadDashboard();
  await page.sandbox.renameSidebarLeaf({ id: 'g1', title: '', tabs: [tab, { ...tab, id: 't2' }] }, 'Research');
  assert.deepEqual(page.calls, [['updateGroup', 'g1', 'Research']]);
});
