const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { cleanFolderTitle } = require('../utils/storage.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'dashboard.js'), 'utf8');

function fakeElement() {
  const selectors = new Map();
  return {
    listeners: {},
    dataset: {},
    children: [],
    addEventListener(type, fn) {
      (this.listeners[type] ||= []).push(fn);
    },
    setAttribute() {},
    appendChild(child) { this.children.push(child); },
    querySelector(selector) {
      if (!selectors.has(selector)) selectors.set(selector, fakeElement());
      return selectors.get(selector);
    },
    click() {
      return Promise.all((this.listeners.click || []).map(fn => fn({ stopPropagation() {} })));
    }
  };
}

function setup(collapsed, answer) {
  const elements = new Map();
  const getElement = id => {
    if (!elements.has(id)) elements.set(id, fakeElement());
    return elements.get(id);
  };
  const calls = [];
  const sandbox = {
    console,
    cleanFolderTitle,
    document: {
      addEventListener() {},
      getElementById: getElement,
      querySelectorAll: () => [],
      createElement: fakeElement
    },
    window: { addEventListener() {} },
    prompt: () => answer,
    PinfoldStorage: {
      async addFolder(title, parentId) { calls.push(['add', title, parentId]); },
      async updateSettings(patch) {
        calls.push(['settings', patch.rootTreeCollapsed]);
        return { rootTreeCollapsed: patch.rootTreeCollapsed };
      }
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  vm.runInContext(`state.settings = { rootTreeCollapsed: ${collapsed} }; renderTreeView(); bindEventListeners();`, sandbox);
  sandbox.refreshData = async () => calls.push(['refresh', vm.runInContext('state.settings.rootTreeCollapsed', sandbox)]);
  sandbox.showToast = text => calls.push(['toast', text]);
  const treePlus = getElement('treeViewContainer').children[0].children[0].querySelector('.btn-add-subfolder');
  return { calls, buttons: [treePlus, getElement('btnNewRootFolder')] };
}

for (const [name, index] of [['All tree button', 0], ['New folder button', 1]]) {
  test(`${name} reveals the new folder when All is collapsed`, async () => {
    const h = setup(true, 'Work');
    await h.buttons[index].click();
    assert.deepEqual(h.calls, [
      ['add', 'Work', null], ['settings', false], ['refresh', false], ['toast', 'Folder created']
    ]);
  });

  test(`${name} leaves an already open All tree alone`, async () => {
    const h = setup(false, 'Work');
    await h.buttons[index].click();
    assert.deepEqual(h.calls, [['add', 'Work', null], ['refresh', false], ['toast', 'Folder created']]);
  });

  test(`${name} does nothing when the prompt is cancelled`, async () => {
    const h = setup(true, null);
    await h.buttons[index].click();
    assert.deepEqual(h.calls, []);
  });
}
