const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pluralize } = require('../utils/storage.js');

const ROOT = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(ROOT, 'options', 'options.js'), 'utf8');

function makeElement() {
  const el = {
    value: '',
    checked: false,
    style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(type, fn) { (el.listeners[type] = el.listeners[type] || []).push(fn); },
    listeners: {},
    click() { return Promise.all((el.listeners.click || []).map(fn => fn({ target: el }))); }
  };
  return el;
}

async function clickClearPreviews(groups) {
  const elements = {};
  const calls = { confirms: [], toasts: [], cleared: 0 };
  const sandbox = {
    console,
    pluralize,
    SVG_ICONS: new Proxy({}, { get: () => '' }),
    document: {
      addEventListener() {},
      body: { setAttribute() {} },
      getElementById: id => elements[id] || (elements[id] = makeElement())
    },
    window: { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) },
    chrome: { permissions: { async contains() { return false; } } },
    confirm(message) { calls.confirms.push(message); return true; },
    alert() {},
    PinfoldStorage: {
      async getSettings() { return {}; },
      async getGroups() { return groups; },
      async getFolders() { return []; },
      async clearPreviewImages() { calls.cleared++; return groups.reduce((acc, g) => acc + (g.tabs || []).filter(t => t.previewImage).length, 0); }
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'options/options.js' });
  sandbox.showToast = text => calls.toasts.push(text);
  await vm.runInContext('loadAndBindSettings()', sandbox);
  await elements.btnClearPreviews.click();
  return calls;
}

test('Delete Saved Page Previews shows a message when there are no previews', async () => {
  const calls = await clickClearPreviews([
    { id: 'g1', tabs: [{ id: 'a' }, { id: 'b', previewImage: '' }] }
  ]);

  assert.deepEqual(calls.confirms, []);
  assert.equal(calls.cleared, 0);
  assert.deepEqual(calls.toasts, ['No page previews to delete']);
});

test('Delete Saved Page Previews confirms before deleting saved previews', async () => {
  const calls = await clickClearPreviews([
    { id: 'g1', tabs: [{ id: 'a', previewImage: 'data:image/png;base64,1' }, { id: 'b' }] },
    { id: 'g2', tabs: [{ id: 'c', previewImage: 'data:image/png;base64,2' }] }
  ]);

  assert.equal(calls.confirms.length, 1);
  assert.equal(calls.cleared, 1);
  assert.deepEqual(calls.toasts, ['Deleted 2 page previews']);
});
