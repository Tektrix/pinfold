const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function makeElement() {
  const classes = new Set();
  return {
    textContent: '',
    innerHTML: '',
    classList: {
      add: c => classes.add(c),
      remove: c => classes.delete(c),
      contains: c => classes.has(c)
    }
  };
}

function loadDashboard() {
  const elements = {};
  const getElementById = id => elements[id] || (elements[id] = makeElement());
  const sandbox = {
    console,
    URL,
    document: { addEventListener() {}, getElementById },
    window: { addEventListener() {} }
  };
  vm.createContext(sandbox);
  for (const file of ['utils/icons.js', 'utils/storage.js', 'utils/groups.js', 'dashboard/dashboard.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox);
  }
  // Only the search bar matters here, so the rest of the page is not drawn.
  for (const name of ['updateSidebarCountsAndMemory', 'renderTreeView', 'renderJustSavedBanner', 'markJustSavedRows']) {
    sandbox[name] = () => {};
  }
  sandbox.createOneTabGroupElement = makeElement;
  sandbox.createCardElement = makeElement;
  const render = (groups, searchQuery) => {
    Object.assign(sandbox, { __groups: groups, __query: searchQuery });
    vm.runInContext('state.groups = __groups; state.searchQuery = __query; renderDashboard();', sandbox);
  };
  return { render, isHidden: id => getElementById(id).classList.contains('hidden') };
}

const group = { id: 'g', title: '', tabs: [{ id: 't', title: 'Alpha', url: 'https://alpha.example/' }] };

test('the search bar is hidden once the last saved tab is deleted', () => {
  const page = loadDashboard();
  page.render([{ ...group }], 'zzz');
  assert.equal(page.isHidden('searchStatusBar'), false);

  page.render([], 'zzz');
  assert.equal(page.isHidden('searchStatusBar'), true);
  assert.equal(page.isHidden('emptyState'), false);
});
