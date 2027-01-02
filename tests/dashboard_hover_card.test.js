const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function element() {
  const classes = new Set();
  const selectors = new Map();
  return {
    dataset: {},
    style: {},
    listeners: {},
    isConnected: true,
    classList: {
      add: c => classes.add(c),
      remove: c => classes.delete(c),
      contains: c => classes.has(c),
      toggle: (c, on) => on ? classes.add(c) : classes.delete(c)
    },
    querySelector(selector) {
      if (!selectors.has(selector)) selectors.set(selector, element());
      return selectors.get(selector);
    },
    querySelectorAll: () => [],
    addEventListener(type, handler) { this.listeners[type] = handler; }
  };
}

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const elements = new Map();
  const getElementById = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const sandbox = {
    console,
    URL,
    setTimeout,
    clearTimeout,
    chrome: { runtime: { getURL: p => p } },
    document: { addEventListener() {}, getElementById, createElement: element },
    window: { addEventListener() {}, innerWidth: 1200, innerHeight: 800 }
  };
  vm.createContext(sandbox);
  for (const file of ['utils/icons.js', 'utils/storage.js', 'utils/groups.js', 'dashboard/dashboard.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox);
  }
  sandbox.updateSidebarCountsAndMemory = () => {};
  sandbox.renderTreeView = () => {};
  const hover = getElementById('tabHoverCard');
  hover.classList.add('hidden');
  const tab = { id: 't1', title: 'Example', url: 'https://example.com/' };
  const group = { id: 'g1', createdAt: Date.now(), tabs: [tab] };
  const rows = [
    sandbox.createOneTabGroupElement(group),
    sandbox.createTabEntryElement(group.id, tab),
    sandbox.createTabCardElement(group, { ...tab, previewImage: 'data:image/png;base64,AAAA' })
      .querySelector('.tab-card-preview-wrap')
  ];
  return {
    sandbox, rows,
    show: row => row.listeners.mouseenter({ clientX: 50, clientY: 50 }),
    hidden: () => hover.classList.contains('hidden')
  };
}

test('a visible hover card hides when the list is rendered again', t => {
  const page = setup(t);
  page.show(page.rows[0]);
  t.mock.timers.tick(150);
  assert.equal(page.hidden(), false);
  page.sandbox.renderGroupsList();
  assert.equal(page.hidden(), true);
});

test('redrawing after the last saved tab disappears hides a visible card', t => {
  const page = setup(t);
  page.show(page.rows[0]);
  t.mock.timers.tick(150);
  assert.equal(page.hidden(), false);
  page.sandbox.renderDashboard();
  assert.equal(page.hidden(), true);
});

test('a pending hover cannot appear after the empty dashboard is rendered', t => {
  const page = setup(t);
  page.show(page.rows[0]);
  page.sandbox.renderDashboard();
  t.mock.timers.tick(300);
  assert.equal(page.hidden(), true);
});

test('all three preview entry points ignore detached elements', t => {
  const page = setup(t);
  for (const row of page.rows) {
    page.show(row);
    row.isConnected = false;
    t.mock.timers.tick(300);
    assert.equal(page.hidden(), true);
  }
});

test('connected list and card previews still appear and hide on mouseleave', t => {
  const page = setup(t);
  for (const row of page.rows) {
    page.show(row);
    t.mock.timers.tick(300);
    assert.equal(page.hidden(), false);
    row.listeners.mouseleave();
    assert.equal(page.hidden(), true);
  }
});
