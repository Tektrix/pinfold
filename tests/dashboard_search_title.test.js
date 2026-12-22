const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const storage = require('../utils/storage.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'dashboard.js'), 'utf8');

function makeElement() {
  const found = {};
  const el = {
    innerHTML: '',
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
  };
  return el;
}

const tab = id => ({ id, url: `https://${id}.example/`, title: id });

test('unnamed group fallback title shows stored tab count while searching', () => {
  const storedGroup = {
    id: 'g1',
    title: '',
    locked: false,
    tabs: [tab('a'), tab('b'), tab('c'), tab('d'), tab('e')],
  };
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
    fixture: { groups: [storedGroup], folders: [], settings: {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'dashboard/dashboard.js' });
  vm.runInContext('state.groups = fixture.groups; state.folders = fixture.folders; state.settings = fixture.settings;', sandbox);

  // Filtered copy produced by renderGroupsList() while searching: only 2 of 5 tabs match.
  sandbox.__filtered = { ...storedGroup, tabs: [tab('a'), tab('c')] };
  const el = vm.runInContext('createOneTabGroupElement(__filtered)', sandbox);
  assert.match(el.innerHTML, /value="5 tabs"/);
});
