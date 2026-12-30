const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadDashboard() {
  const document = { activeElement: null, addEventListener() {} };
  let storageListener;
  let refreshes = 0;
  const sandbox = vm.createContext({
    document,
    window: { addEventListener() {} },
    chrome: { storage: { onChanged: { addListener(fn) { storageListener = fn; } } } }
  });
  for (const file of ['utils/storage.js', 'dashboard/dashboard.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), sandbox);
  }
  sandbox.refreshData = async () => { refreshes++; };
  sandbox.setupStorageListener();

  return {
    document,
    change: (key, area = 'local') => storageListener({ [key]: {} }, area),
    refreshes: () => refreshes
  };
}

test('storage updates wait for the group name field to lose focus', async () => {
  const page = loadDashboard();
  const title = new EventTarget();
  title.classList = { contains: (name) => name === 'group-title-text' };
  page.document.activeElement = title;

  await page.change('pinfold_groups');
  await page.change('pinfold_folders');
  await page.change('pinfold_last_save');
  assert.equal(page.refreshes(), 0);

  page.document.activeElement = null;
  title.dispatchEvent(new Event('blur'));
  assert.equal(page.refreshes(), 1);

  title.dispatchEvent(new Event('blur'));
  assert.equal(page.refreshes(), 1);
});

test('storage updates refresh immediately while the search box is focused', async () => {
  const page = loadDashboard();
  page.document.activeElement = { tagName: 'INPUT', classList: { contains: () => false } };

  await page.change('pinfold_groups', 'sync');
  await page.change('unrelated');
  assert.equal(page.refreshes(), 0);

  await page.change('pinfold_groups');
  assert.equal(page.refreshes(), 1);
});
