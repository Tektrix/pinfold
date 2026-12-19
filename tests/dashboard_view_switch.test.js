const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function makeRow(groupId) {
  const classes = new Set();
  return {
    dataset: { groupId },
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c)
    }
  };
}

// Loads dashboard.js with a stub DOM and records the click handlers that
// bindEventListeners installs. renderGroupsList is replaced with a redraw that
// rebuilds the rows without the highlight, so "just-saved" only survives a view
// switch if the handler runs markJustSavedRows() afterwards.
function loadDashboard({ groups, lastSave, viewMode }) {
  const rows = groups.map(g => makeRow(g.id));
  const elements = new Map();
  const getElementById = (id) => {
    if (!elements.has(id)) {
      elements.set(id, {
        listeners: {},
        textContent: '',
        addEventListener(type, handler) { this.listeners[type] = handler; },
        appendChild(child) { this.lastChild = child; },
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false }
      });
    }
    return elements.get(id);
  };
  const sandbox = {
    console,
    URL,
    CSS: { escape: (s) => s },
    document: {
      activeElement: null,
      addEventListener() {},
      getElementById,
      createElement: () => ({ style: {}, remove() {} }),
      querySelectorAll: (selector) => selector.includes('#groupsContainer') ? rows : [],
      querySelector: () => null
    },
    window: { addEventListener() {}, matchMedia: () => ({ matches: false }) },
    PinfoldStorage: {
      async updateSettings(patch) { return patch; }
    },
    SVG_ICONS: { sun: 'sun', moon: 'moon' },
    setTimeout() {},
    testGroups: groups,
    testLastSave: lastSave,
    testViewMode: viewMode
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'dashboard', 'dashboard.js'), 'utf8'), sandbox);
  vm.runInContext(
    'state.groups = testGroups; state.lastSave = testLastSave; state.viewMode = testViewMode; bindEventListeners();',
    sandbox
  );
  Object.assign(sandbox, { __rows: rows });
  vm.runInContext('renderGroupsList = () => __rows.forEach(row => row.classList.remove("just-saved"));', sandbox);
  return { rows, getElementById };
}

const group = (id, extra = {}) => ({ id, title: '', tabs: [{ id: 't' + id, url: 'https://a.com' }], ...extra });
const recentSave = (groupIds) => ({ groupIds, savedAt: Date.now() - 5 * 60 * 1000 });

test('switching from Cards to List keeps the "just saved" highlight', async () => {
  const page = loadDashboard({
    groups: [group('a'), group('b')],
    lastSave: recentSave(['a']),
    viewMode: 'cards'
  });
  page.rows.forEach(row => row.classList.add('just-saved'));

  await page.getElementById('btnViewList').listeners.click();

  assert.equal(page.rows[0].classList.contains('just-saved'), true);
  assert.equal(page.rows[1].classList.contains('just-saved'), false);
});

test('switching from List to Cards keeps the "just saved" highlight', async () => {
  const page = loadDashboard({
    groups: [group('a'), group('b')],
    lastSave: recentSave(['a']),
    viewMode: 'list'
  });
  page.rows.forEach(row => row.classList.add('just-saved'));

  await page.getElementById('btnViewCards').listeners.click();

  assert.equal(page.rows[0].classList.contains('just-saved'), true);
  assert.equal(page.rows[1].classList.contains('just-saved'), false);
});
