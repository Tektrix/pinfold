const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pluralize, cleanFolderTitle } = require('../utils/storage.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'dashboard.js'), 'utf8');

function makeGroup(id, tabIds, locked = false) {
  return {
    id,
    locked,
    tabs: tabIds.map(tabId => ({ id: tabId, url: 'https://' + tabId + '.example/' }))
  };
}

function setup({ groups = [], keep = false, newWindow = false, activeFilter = 'all', searchQuery = '', response, reject = false, approve = true } = {}) {
  const calls = { requests: [], removals: [], confirmations: [], toasts: [], refreshes: 0 };
  const sandbox = {
    console,
    pluralize,
    cleanFolderTitle,
    document: { addEventListener() {} },
    confirm(message) {
      calls.confirmations.push(message);
      return approve;
    },
    chrome: {
      runtime: {
        async sendMessage(request) {
          calls.requests.push(JSON.parse(JSON.stringify(request)));
          if (reject) throw new Error('Service worker unavailable');
          return response;
        }
      }
    },
    PinfoldStorage: {
      async removeRestoredTabs(ids) {
        calls.removals.push(Array.from(ids));
        return ids.length;
      }
    },
    fixture: { groups, activeFilter, searchQuery, settings: { keepTabOnRestore: keep, restoreInNewWindow: newWindow } }
  };

  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'dashboard/dashboard.js' });
  vm.runInContext('state.groups = fixture.groups; state.settings = fixture.settings; state.activeFilter = fixture.activeFilter; state.searchQuery = fixture.searchQuery;', sandbox);
  sandbox.showToast = text => calls.toasts.push(text);
  sandbox.refreshData = async () => { calls.refreshes++; };

  return { calls, run: () => vm.runInContext('handleRestoreAll()', sandbox) };
}

test('Restore All removes only confirmed opened tabs from unlocked groups', async () => {
  const h = setup({
    groups: [makeGroup('open', ['a', 'b']), makeGroup('locked', ['c'], true)],
    newWindow: true,
    response: { success: true, openedIds: ['a', 'c'], failedIds: ['b'] }
  });
  await h.run();
  assert.equal(h.calls.requests.length, 1);
  assert.equal(h.calls.requests[0].action, 'RESTORE_TABS');
  assert.equal(h.calls.requests[0].options.newWindow, true);
  assert.deepEqual(h.calls.requests[0].tabs.map(t => t.id), ['a', 'b', 'c']);
  assert.deepEqual(h.calls.removals, [['a', 'c']], 'one batch of confirmed ids');
  assert.equal(h.calls.refreshes, 1);
  assert.equal(h.calls.toasts[0], 'Restored 2 tabs. 1 tab could not be opened and was kept.');
});

test('Restore All uses the current window when the setting is off', async () => {
  const h = setup({
    groups: [makeGroup('open', ['a'])],
    newWindow: false,
    response: { success: true, openedIds: ['a'], failedIds: [] }
  });
  await h.run();
  assert.equal(h.calls.requests[0].options.newWindow, false);
});

test('Restore All opens a new window when the setting is on', async () => {
  const h = setup({
    groups: [makeGroup('open', ['a'])],
    newWindow: true,
    response: { success: true, openedIds: ['a'], failedIds: [] }
  });
  await h.run();
  assert.equal(h.calls.requests[0].options.newWindow, true);
});

test('Restore All respects Keep restored tabs', async () => {
  const h = setup({
    groups: [makeGroup('open', ['a', 'b'])],
    keep: true,
    response: { success: true, openedIds: ['a', 'b'], failedIds: [] }
  });
  await h.run();
  assert.deepEqual(h.calls.removals, []);
  assert.equal(h.calls.toasts[0], 'Restored 2 tabs');
  assert.equal(h.calls.refreshes, 1);
});

test('Restore All keeps every saved tab if the worker reports failure', async () => {
  const h = setup({
    groups: [makeGroup('open', ['a'])],
    response: { success: false, error: 'failed' }
  });
  await h.run();
  assert.deepEqual(h.calls.removals, []);
  assert.equal(h.calls.refreshes, 0);
  assert.match(h.calls.toasts[0], /still saved/);
});

test('Restore All keeps every saved tab when messaging rejects', async () => {
  const h = setup({ groups: [makeGroup('open', ['a'])], reject: true });
  await h.run();
  assert.deepEqual(h.calls.removals, []);
  assert.equal(h.calls.refreshes, 0);
  assert.match(h.calls.toasts[0], /still saved/);
});

test('Restore All does nothing when confirmation is cancelled', async () => {
  const h = setup({ groups: [makeGroup('open', ['a'])], approve: false });
  await h.run();
  assert.equal(h.calls.confirmations.length, 1);
  assert.deepEqual(h.calls.requests, []);
  assert.deepEqual(h.calls.removals, []);
});

test('Restore All does nothing when no saved tabs exist', async () => {
  const h = setup({ groups: [makeGroup('empty', [])] });
  await h.run();
  assert.deepEqual(h.calls.confirmations, []);
  assert.deepEqual(h.calls.requests, []);
});

test('Restore All confirmation keeps plain text in All Tabs with no search', async () => {
  const h = setup({
    groups: [makeGroup('open', ['a', 'b'])],
    activeFilter: 'all',
    searchQuery: '',
    approve: false
  });
  await h.run();
  assert.deepEqual(h.calls.confirmations, ['Restore all 2 tabs?']);
});

test('Restore All confirmation warns about all folders when a filter or search is active', async () => {
  for (const scenario of [
    { activeFilter: 'folder:work', searchQuery: '' },
    { activeFilter: 'favorites', searchQuery: '' },
    { activeFilter: 'group:open', searchQuery: '' },
    { activeFilter: 'all', searchQuery: 'docs' }
  ]) {
    const h = setup({
      groups: [makeGroup('open', ['a', 'b'])],
      ...scenario,
      approve: false
    });
    await h.run();
    assert.deepEqual(
      h.calls.confirmations,
      ['Restore all 2 tabs in every folder, not just the ones shown here?']
    );
  }
});
