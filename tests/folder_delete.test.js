const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pluralize } = require('../utils/storage.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'dashboard.js'), 'utf8');

function makeElement() {
  const el = {
    children: [], listeners: {}, dataset: {}, style: {}, attributes: {},
    className: '', textContent: '', innerHTML: '', _found: {},
    classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    appendChild(c) { el.children.push(c); return c; },
    append() {},
    setAttribute(k, v) { el.attributes[k] = v; },
    getAttribute(k) { return el.attributes[k]; },
    addEventListener(t, fn) { (el.listeners[t] = el.listeners[t] || []).push(fn); },
    querySelector(sel) { return el._found[sel] || (el._found[sel] = makeElement()); },
    querySelectorAll() { return []; },
    click() {
      const ev = { target: el, stopPropagation() {}, preventDefault() {} };
      return Promise.all((el.listeners.click || []).map(fn => fn(ev)));
    }
  };
  return el;
}

function setup(activeFilter) {
  const title = makeElement();
  title.textContent = 'B';
  const sandbox = {
    console,
    document: { addEventListener() {}, createElement: makeElement, getElementById: () => title },
    escapeHtml: s => String(s),
    SVG_ICONS: new Proxy({}, { get: () => '' }),
    pluralize,
    confirm: () => true,
    PinfoldStorage: { async deleteFolder() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'dashboard/dashboard.js' });
  sandbox.showToast = () => {};
  sandbox.refreshData = async () => {};
  vm.runInContext(
    `state.folders = [{ id: 'A', title: 'A', parentId: null }, { id: 'B', title: 'B', parentId: 'A' }, { id: 'C', title: 'C', parentId: null }];
     state.groups = [];
     state.activeFilter = ${JSON.stringify(activeFilter)};`,
    sandbox
  );
  let branch;
  for (let i = 0; i < 40; i++) {
    try {
      branch = vm.runInContext("createTreeFolderBranch(state.folders.find(f => f.id === 'A'))", sandbox);
      break;
    } catch (err) {
      const m = /^(\w+) is not defined$/.exec(String(err.message));
      if (!m) throw err;
      sandbox[m[1]] = () => '';
    }
  }
  assert.ok(branch);
  const item = branch.children[0];
  return { sandbox, title, deleteButton: item.querySelector('.btn-del-folder') };
}

test('Deleting the folder you are viewing resets the header to All Tabs', async () => {
  const h = setup('folder:A');
  await h.deleteButton.click();
  assert.equal(vm.runInContext('state.activeFilter', h.sandbox), 'all');
  assert.equal(h.title.textContent, 'All Tabs');
});

test('Deleting a folder while viewing its subfolder resets the view', async () => {
  const h = setup('folder:B');
  await h.deleteButton.click();
  assert.equal(vm.runInContext('state.activeFilter', h.sandbox), 'all');
  assert.equal(h.title.textContent, 'All Tabs');
});

test('Deleting an unrelated folder keeps the current view', async () => {
  const h = setup('folder:C');
  await h.deleteButton.click();
  assert.equal(vm.runInContext('state.activeFilter', h.sandbox), 'folder:C');
  assert.equal(h.title.textContent, 'B');
});

for (const [count, suffix] of [[0, ''], [1, ' and its 1 subfolder'], [2, ' and its 2 subfolders']]) {
  test(`Delete confirmation counts ${count} subfolders and respects cancellation`, async () => {
    const h = setup('folder:A');
    if (count === 0) vm.runInContext("state.folders = state.folders.filter(f => f.id !== 'B')", h.sandbox);
    if (count === 2) vm.runInContext("state.folders.push({ id: 'D', title: 'D', parentId: 'B' })", h.sandbox);

    let message;
    h.sandbox.confirm = text => { message = text; return false; };
    h.sandbox.PinfoldStorage.deleteFolder = () => assert.fail('Cancelled deletion reached storage');
    await h.deleteButton.click();

    assert.equal(message, `Delete folder "A"${suffix}? (Tabs inside will be moved to root)`);
    assert.equal(vm.runInContext('state.activeFilter', h.sandbox), 'folder:A');
  });
}
