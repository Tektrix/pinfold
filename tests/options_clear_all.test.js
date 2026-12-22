const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pluralize } = require('../utils/storage.js');

const ROOT = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(ROOT, 'options', 'options.js'), 'utf8');

// Fake element: one per id, so the test can fire the click handler options.js attached.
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

async function clickClearAll({ groups, folders, typed = 'DELETE' }) {
  const elements = {};
  const calls = { confirms: [], prompts: [], toasts: [], cleared: 0 };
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
    prompt(message) { calls.prompts.push(message); return typed; },
    alert() {},
    PinfoldStorage: {
      async getSettings() { return {}; },
      async getGroups() { return groups; },
      async getFolders() { return folders; },
      async clearAllData() { calls.cleared++; }
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'options/options.js' });
  sandbox.showToast = text => calls.toasts.push(text);
  await vm.runInContext('loadAndBindSettings()', sandbox);
  await elements.btnClearAll.click();
  return calls;
}

test('Clear All warns about the folder count as well as the tab count', async () => {
  const groups = [{ id: 'g1', tabs: [{ id: 'a' }, { id: 'b' }] }, { id: 'g2', tabs: [{ id: 'c' }] }];
  const calls = await clickClearAll({ groups, folders: [{ id: 'f1' }, { id: 'f2' }, { id: 'f3' }, { id: 'f4' }] });

  assert.equal(calls.confirms.length, 1);
  assert.match(calls.confirms[0], /ALL 3 saved tabs and 4 folders/);
  assert.equal(calls.cleared, 1);
  assert.deepEqual(calls.toasts, ['All saved tabs and folders have been deleted']);
});

test('Clear All uses the singular for one folder', async () => {
  const calls = await clickClearAll({ groups: [{ id: 'g1', tabs: [{ id: 'a' }] }], folders: [{ id: 'f1' }] });
  assert.match(calls.confirms[0], /ALL 1 saved tab and 1 folder\?/);
});

test('the Clear All button label names folders too', () => {
  const html = fs.readFileSync(path.join(ROOT, 'options', 'options.html'), 'utf8');
  assert.match(html, /<span>Clear All Saved Tabs and Folders<\/span>/);
});

test('Clear All skips confirmations when nothing is saved', async () => {
  const calls = await clickClearAll({ groups: [], folders: [] });
  assert.equal(calls.confirms.length, 0);
  assert.equal(calls.prompts.length, 0);
  assert.equal(calls.cleared, 0);
  assert.deepEqual(calls.toasts, ['Nothing to clear']);
});
