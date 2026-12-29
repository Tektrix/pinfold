const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'dashboard.js'), 'utf8');

function makeButton() {
  const classes = new Set();
  return {
    innerHTML: 'copy-icon',
    title: 'Copy URL',
    attributes: { 'aria-label': 'Copy URL' },
    classes,
    classList: {
      add: (...names) => names.forEach(name => classes.add(name)),
      remove: (...names) => names.forEach(name => classes.delete(name)),
      toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); }
    },
    setAttribute(name, value) { this.attributes[name] = value; }
  };
}

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clipboard = { reject: false };
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    document: { addEventListener() {} },
    SVG_ICONS: { copy: 'copy-icon', check: 'check-icon', close: 'close-icon' },
    navigator: {
      clipboard: {
        async writeText() { if (clipboard.reject) throw new Error('Clipboard unavailable'); }
      }
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'dashboard/dashboard.js' });
  sandbox.showToast = () => {};
  const button = makeButton();
  return { button, clipboard, click: () => sandbox.copyUrlWithFeedback(button, 'https://a.example/') };
}

function assertReset(button) {
  assert.equal(button.innerHTML, 'copy-icon');
  assert.equal(button.title, 'Copy URL');
  assert.equal(button.attributes['aria-label'], 'Copy URL');
  assert.deepEqual([...button.classes], []);
}

test('Copy URL clicked twice shows the checkmark for the full time, then the copy icon', async t => {
  const { button, click } = setup(t);
  await click();
  t.mock.timers.tick(1000);
  await click();

  t.mock.timers.tick(1000);
  assert.equal(button.innerHTML, 'check-icon');
  assert.deepEqual([...button.classes], ['copy-success']);

  t.mock.timers.tick(500);
  assertReset(button);
});

test('Copy URL that fails twice goes back to the copy icon', async t => {
  const { button, clipboard, click } = setup(t);
  clipboard.reject = true;
  await click();
  await click();
  assert.equal(button.innerHTML, 'close-icon');

  t.mock.timers.tick(1500);
  assertReset(button);
});

test('Copy URL that works after a failed try shows only the success state', async t => {
  const { button, clipboard, click } = setup(t);
  clipboard.reject = true;
  await click();
  clipboard.reject = false;
  await click();
  assert.equal(button.innerHTML, 'check-icon');
  assert.deepEqual([...button.classes], ['copy-success']);

  t.mock.timers.tick(1500);
  assertReset(button);
});
