const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'popup', 'popup.js'), 'utf8');

async function openPopup(theme, migratedTheme) {
  let ready;
  const body = {};
  const at = {};
  vm.runInNewContext(source, {
    document: {
      body: { setAttribute(name, value) { body[name] = value; } },
      getElementById: () => null,
      addEventListener(type, fn) { if (type === 'DOMContentLoaded') ready = fn; }
    },
    window: { matchMedia: () => ({ matches: true }) },
    PinfoldStorage: {
      getSettings: async () => ({ theme }),
      getGroups: async () => [],
      async migrateLegacyStorage() {
        at.migration = body['data-theme'];
        if (!migratedTheme) return false;
        theme = migratedTheme;
        return true;
      }
    },
    chrome: {
      tabs: { query: async () => [] },
      commands: { async getAll() { at.shortcuts = body['data-theme']; return []; } }
    }
  });
  await ready();
  return at;
}

test('popup applies the saved or system theme before migration and shortcut lookup', async () => {
  for (const theme of ['light', 'system']) {
    assert.deepEqual(await openPopup(theme), { migration: 'light', shortcuts: 'light' });
  }
});

test('popup picks up a migrated theme on the first open', async () => {
  assert.deepEqual(await openPopup('system', 'dark'), { migration: 'light', shortcuts: 'dark' });
});
