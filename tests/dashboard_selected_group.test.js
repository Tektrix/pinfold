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
    click() { return listeners.click({ stopPropagation() {}, preventDefault() {} }); },
    change(value) { return listeners.change({ target: { value } }); }
  };
}

const tab = id => ({ id, title: id, url: 'https://' + id + '.example/' });

async function selectGroup(group) {
  const data = { pinfold_groups: [group, { id: 'other', tabs: [tab('c')] }] };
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
  const leaf = page.createTreeGroupLeaf(group);
  await leaf.click();
  return { page, leaf, title: elements.currentViewTitle, list: elements.groupsContainer };
}

for (const action of ['delete', 'restore']) {
  test(action + ' all in the selected group returns to All Tabs and shows the remaining group', async () => {
    const { title, list } = await selectGroup({ id: 'g', title: 'Work', tabs: [tab('a'), tab('b')] });
    assert.equal(title.textContent, 'Work');
    await list.children[0].querySelector('.btn-' + action + '-group').click();
    assert.equal(title.textContent, 'All Tabs');
    assert.deepEqual(list.children.map(row => row.dataset.groupId), ['other']);
  });
}

test('renaming the selected group from the sidebar or list updates the heading', async () => {
  const { leaf, title, list } = await selectGroup({ id: 'g', title: 'Work', tabs: [tab('a'), tab('b')] });
  await leaf.querySelector('.btn-edit-tree-leaf').click();
  assert.equal(title.textContent, 'New name');
  await list.children[0].querySelector('.group-title-text').change('Reading');
  assert.equal(title.textContent, 'Reading');
  await list.children[0].querySelector('.group-title-text').change('');
  assert.equal(title.textContent, '2 tabs');
});

test('the selected single tab follows its title until it is deleted', async () => {
  const { title, list } = await selectGroup({ id: 'g', title: '', tabs: [tab('a')] });
  await list.children[0].querySelector('.btn-edit-tab-name').click();
  assert.equal(title.textContent, 'New name');
  await list.children[0].querySelector('.btn-delete-group').click();
  assert.equal(title.textContent, 'All Tabs');
});

test('a search with no matches keeps the selected group across a refresh', async () => {
  const { page, title, list } = await selectGroup({ id: 'g', title: 'Work', tabs: [tab('a')] });
  vm.runInContext("state.searchQuery = 'missing';", page);
  await page.refreshData();
  assert.equal(list.children.length, 0);
  await page.PinfoldStorage.updateGroup('g', { title: 'Reading' });
  await page.refreshData();
  assert.equal(title.textContent, 'Reading');
  vm.runInContext("state.searchQuery = '';", page);
  await page.refreshData();
  assert.deepEqual(list.children.map(row => row.dataset.groupId), ['g']);
});
