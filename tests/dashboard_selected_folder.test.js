const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function element() {
  const controls = new Map();
  const listeners = {};
  return {
    dataset: {}, style: {}, children: [],
    classList: { add() {}, remove() {}, toggle() {} },
    set innerHTML(html) { this.children = []; },
    setAttribute() {},
    appendChild(child) { this.children.push(child); },
    addEventListener(type, fn) { listeners[type] = fn; },
    querySelector(selector) {
      if (!controls.has(selector)) controls.set(selector, element());
      return controls.get(selector);
    },
    querySelectorAll() { return []; },
    click() { return listeners.click({ stopPropagation() {}, preventDefault() {} }); }
  };
}

const tab = id => ({ id, title: id, url: 'https://' + id + '.example/' });

async function selectFolder(folder) {
  const data = {
    pinfold_folders: [folder, { id: 'other', title: 'Other', parentId: null }],
    pinfold_groups: [{ id: 'g', title: 'Work', folderId: folder.id, tabs: [tab('a')] }]
  };
  const elements = {};
  const page = vm.createContext({
    URL,
    document: {
      addEventListener() {}, createElement: element,
      getElementById: id => elements[id] ||= element()
    },
    chrome: {
      runtime: {
        getURL: path => path,
        sendMessage: async ({ tabs }) => ({ success: true, openedIds: tabs.map(t => t.id) })
      },
      storage: { local: {
        get(keys, cb) { queueMicrotask(() => cb(structuredClone(data))); },
        set(items, cb) { Object.assign(data, structuredClone(items)); queueMicrotask(cb); }
      } }
    },
    prompt: () => 'New name',
    confirm: () => true
  });
  for (const file of ['utils/icons.js', 'utils/storage.js', 'utils/groups.js', 'dashboard/dashboard.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), page);
  }
  // Keep the real refresh, filtering and row handlers, skipping unrelated dashboard widgets.
  page.showToast = () => {};
  page.renderDashboard = page.renderGroupsList;
  await page.refreshData();
  const branch = page.createTreeFolderBranch(folder);
  await branch.children[0].click();
  return { page, title: elements.currentViewTitle, list: elements.groupsContainer };
}

test('a folder deleted in another tab returns the view to All Tabs', async () => {
  const { page, title, list } = await selectFolder({ id: 'f', title: 'Reading', parentId: null });
  assert.equal(title.textContent, 'Reading');
  await page.PinfoldStorage.deleteFolder('f');
  await page.refreshData();
  assert.equal(vm.runInContext('state.activeFilter', page), 'all');
  assert.equal(title.textContent, 'All Tabs');
  assert.deepEqual(list.children.map(row => row.dataset.groupId), ['g']);
});

test('a folder renamed in another tab updates the heading', async () => {
  const { page, title } = await selectFolder({ id: 'f', title: 'Reading', parentId: null });
  await page.PinfoldStorage.updateFolder('f', { title: 'Reference' });
  await page.refreshData();
  assert.equal(vm.runInContext('state.activeFilter', page), 'folder:f');
  assert.equal(title.textContent, 'Reference');
});
