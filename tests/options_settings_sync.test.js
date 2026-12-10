const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { STORAGE_KEYS } = require('../utils/storage.js');

const ROOT = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(ROOT, 'options', 'options.js'), 'utf8');

// Fake element: one per id (the same setup as tests/options_clear_all.test.js).
function makeElement() {
  const el = {
    value: '',
    checked: false,
    style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(type, fn) { (el.listeners[type] = el.listeners[type] || []).push(fn); },
    listeners: {}
  };
  return el;
}

// Opens the Settings page with `initial` settings and returns a way to change them "from the
// dashboard": the stored settings are replaced and chrome.storage.onChanged fires.
async function openSettings(initial) {
  const elements = {};
  const listeners = [];
  let stored = initial;
  const body = { theme: null, setAttribute(name, value) { if (name === 'data-theme') body.theme = value; } };
  const sandbox = {
    console,
    STORAGE_KEYS,
    SVG_ICONS: new Proxy({}, { get: () => '' }),
    document: {
      activeElement: null,
      addEventListener() {},
      body,
      getElementById: id => elements[id] || (elements[id] = makeElement())
    },
    window: { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) },
    chrome: {
      permissions: { async contains() { return false; } },
      storage: { onChanged: { addListener: fn => listeners.push(fn) } }
    },
    PinfoldStorage: { async getSettings() { return stored; } }
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'options/options.js' });
  await vm.runInContext('loadAndBindSettings()', sandbox);
  vm.runInContext('watchSettingsChanges()', sandbox);

  const change = async (settings, area = 'local', key = STORAGE_KEYS.SETTINGS) => {
    stored = settings;
    await Promise.all(listeners.map(fn => fn({ [key]: { newValue: settings } }, area)));
  };
  return { elements, body, sandbox, change };
}

test('a theme change made in the dashboard updates the Theme dropdown and the page theme', async () => {
  const page = await openSettings({ theme: 'dark', viewMode: 'list' });
  assert.equal(page.elements.settingTheme.value, 'dark');

  await page.change({ theme: 'light', viewMode: 'list' });

  assert.equal(page.elements.settingTheme.value, 'light');
  assert.equal(page.body.theme, 'light');
});

test('a view change made in the dashboard updates the Default View dropdown', async () => {
  const page = await openSettings({ theme: 'dark', viewMode: 'list' });

  await page.change({ theme: 'dark', viewMode: 'cards' });

  assert.equal(page.elements.settingViewMode.value, 'cards');
});

test('a settings change does not overwrite the Excluded Domains box while it has focus', async () => {
  const page = await openSettings({ theme: 'dark', excludedDomains: ['a.com'] });
  const box = page.elements.settingExcludedDomains;
  assert.equal(box.value, 'a.com');
  box.value = 'a.com\nb.co';
  page.sandbox.document.activeElement = box;

  await page.change({ theme: 'light', excludedDomains: ['a.com'] });

  assert.equal(box.value, 'a.com\nb.co');
  assert.equal(page.elements.settingTheme.value, 'light');
});

test('changes to other storage keys or areas leave the controls alone', async () => {
  const page = await openSettings({ theme: 'dark' });

  await page.change({ theme: 'light' }, 'local', STORAGE_KEYS.GROUPS);
  await page.change({ theme: 'light' }, 'sync');

  assert.equal(page.elements.settingTheme.value, 'dark');
});
