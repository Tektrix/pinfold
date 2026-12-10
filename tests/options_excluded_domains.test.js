const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pluralize } = require('../utils/storage.js');

const ROOT = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(ROOT, 'options', 'options.js'), 'utf8');

// Arrays built inside the vm context have a different Array prototype.
const plain = value => JSON.parse(JSON.stringify(value));

function makeElement() {
  const el = {
    value: '',
    checked: false,
    style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(type, fn) { (el.listeners[type] = el.listeners[type] || []).push(fn); },
    listeners: {},
    fire(type) { return Promise.all((el.listeners[type] || []).map(fn => fn({ target: el }))); }
  };
  return el;
}

// Manual clock so the test decides when the debounce timer runs.
function makeClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    setTimeout(fn, ms) { const id = nextId++; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    async advance(ms) {
      now += ms;
      for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (t.at <= now && timers.has(id)) {
          timers.delete(id);
          await t.fn();
        }
      }
    }
  };
}

async function openOptions(settings = {}) {
  const elements = {};
  const clock = makeClock();
  const calls = { saves: [], toasts: [] };
  let stored = { ...settings };
  const sandbox = {
    console,
    pluralize,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    SVG_ICONS: new Proxy({}, { get: () => '' }),
    document: {
      addEventListener() {},
      body: { setAttribute() {} },
      getElementById: id => elements[id] || (elements[id] = makeElement())
    },
    window: { matchMedia: () => ({ matches: false, addEventListener() {} }) },
    chrome: { permissions: { async contains() { return false; } } },
    PinfoldStorage: {
      async getSettings() { return { ...stored }; },
      async updateSettings(patch) {
        calls.saves.push(patch);
        stored = { ...stored, ...patch };
        return { ...stored };
      }
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'options/options.js' });
  sandbox.showToast = text => calls.toasts.push(text);
  await vm.runInContext('loadAndBindSettings()', sandbox);
  const box = elements.settingExcludedDomains;
  return { box, clock, calls };
}

test('typing in Excluded Domains saves after a short pause without leaving the box', async () => {
  const { box, clock, calls } = await openOptions({ excludedDomains: ['example.com'] });
  assert.equal(box.value, 'example.com');

  box.value = 'example.com\nspotify.com';
  await box.fire('input');
  await clock.advance(499);
  assert.deepEqual(plain(calls.saves), []);

  await clock.advance(1);
  assert.deepEqual(plain(calls.saves), [{ excludedDomains: ['example.com', 'spotify.com'] }]);
  assert.deepEqual(calls.toasts, ['Settings saved']);
});

test('several keystrokes in a row save once, with the final text', async () => {
  const { box, clock, calls } = await openOptions();
  for (const text of ['s', 'sp', 'spo', 'spotify.com']) {
    box.value = text;
    await box.fire('input');
    await clock.advance(200);
  }
  assert.deepEqual(plain(calls.saves), []);

  await clock.advance(300);
  assert.deepEqual(plain(calls.saves), [{ excludedDomains: ['spotify.com'] }]);
  assert.equal(calls.toasts.length, 1);
});

test('leaving the box saves right away and cancels the pending save', async () => {
  const { box, clock, calls } = await openOptions();
  box.value = 'spotify.com';
  await box.fire('input');
  await box.fire('change');
  assert.deepEqual(plain(calls.saves), [{ excludedDomains: ['spotify.com'] }]);

  await clock.advance(1000);
  assert.equal(calls.saves.length, 1);
  assert.equal(calls.toasts.length, 1);
});

test('leaving the box after the pause has saved does not save or toast again', async () => {
  const { box, clock, calls } = await openOptions();
  box.value = 'spotify.com';
  await box.fire('input');
  await clock.advance(500);
  await box.fire('change');
  assert.equal(calls.saves.length, 1);
  assert.equal(calls.toasts.length, 1);
});

test('blank lines, surrounding spaces and Windows line endings are dropped', async () => {
  const { box, clock, calls } = await openOptions();
  box.value = '  example.com \r\n\r\n\n   \n spotify.com\n';
  await box.fire('input');
  await clock.advance(500);
  assert.deepEqual(plain(calls.saves), [{ excludedDomains: ['example.com', 'spotify.com'] }]);
});

test('edits that do not change the list (extra blank line) are not saved', async () => {
  const { box, clock, calls } = await openOptions({ excludedDomains: ['example.com'] });
  box.value = 'example.com\n';
  await box.fire('input');
  await clock.advance(500);
  await box.fire('change');
  assert.deepEqual(plain(calls.saves), []);
  assert.deepEqual(calls.toasts, []);
});

test('emptying the box saves an empty list', async () => {
  const { box, clock, calls } = await openOptions({ excludedDomains: ['example.com'] });
  box.value = '';
  await box.fire('input');
  await clock.advance(500);
  assert.deepEqual(plain(calls.saves), [{ excludedDomains: [] }]);
});
