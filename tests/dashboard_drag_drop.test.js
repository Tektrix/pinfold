const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'dashboard.js'), 'utf8');

function setup({ locked = false, targetGroupId = 'g1', moved = false } = {}) {
  const moves = [], toasts = [], removed = [];
  const handlers = new Map();
  const row = { dataset: { tabId: 'a' }, closest: () => row,
    classList: { contains: () => false, remove: (...classes) => removed.push(...classes) } };
  const list = { addEventListener: (type, handler) => handlers.set(type, handler) };
  const sandbox = {
    document: { addEventListener() {}, querySelectorAll: () => [row] },
    chrome: { runtime: { onMessage: { addListener() {} } }, storage: { onChanged: { addListener() {} } } },
    PinfoldStorage: { async moveTab(...args) { moves.push(args); return moved; } },
    fixture: { groups: [{ id: 'g1', locked }], list, targetGroupId }
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  vm.runInContext("state.groups = fixture.groups; state.draggedTabInfo = { sourceGroupId: 'g1', tabId: 'a' }; setupGroupDragDrop(fixture.list, fixture.targetGroupId);", sandbox);
  sandbox.showToast = message => toasts.push(message);
  sandbox.refreshData = async () => {};
  return { moves, toasts, removed, async drop(anchor) {
    row.dataset.tabId = anchor;
    await handlers.get('drop')({ preventDefault() {}, target: row });
  } };
}

test('dropping a tab on itself clears highlights without a move or toast', async () => {
  const h = setup();
  await h.drop('a');
  assert.deepEqual(h.removed, ['drag-over-top', 'drag-over-bottom']);
  assert.deepEqual(h.moves, []);
  assert.deepEqual(h.toasts, []);
});

test('a genuinely failed move still shows an error', async () => {
  const h = setup();
  await h.drop('b');
  assert.deepEqual(h.moves, [['g1', 'g1', 'a', 'b', false]]);
  assert.deepEqual(h.toasts, ['Could not move tab']);
});

test('a locked source group still explains a failed cross-group move', async () => {
  const h = setup({ locked: true, targetGroupId: 'g2' });
  await h.drop('b');
  assert.deepEqual(h.moves, [['g1', 'g2', 'a', 'b', false]]);
  assert.deepEqual(h.toasts, ['Unlock this group before moving its tabs']);
});
