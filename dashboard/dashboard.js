const ESTIMATED_MB_PER_TAB = 50;
const VALID_SORT_ORDERS = new Set(['newest', 'oldest', 'most_tabs', 'title']);
// How long after saving the dashboard still offers to file unfiled tabs
const JUST_SAVED_WINDOW_MS = 30 * 60 * 1000;

let state = {
  groups: [],
  folders: [],
  settings: null,
  activeFilter: 'all',
  viewMode: 'list',
  searchQuery: '',
  sortBy: 'newest',
  lastSave: null,
  draggedTabInfo: null,
  draggedGroupInfo: null
};

document.addEventListener('DOMContentLoaded', async () => {
  await PinfoldStorage.migrateLegacyStorage();
  renderStaticIcons();
  await renderEmptyStateShortcut();
  await loadSettingsAndApplyTheme();
  watchSystemTheme();
  await refreshData();
  bindEventListeners();
  setupStorageListener();
  setupPeriodicRefresh();
});

const REDRAW_INTERVAL_MS = 60 * 1000;

// True while the user is typing in a field or has a dropdown focused, so a redraw
// doesn't wipe their text, cursor or selection.
function isUserEditing() {
  const el = document.activeElement;
  if (!el) return false;
  return el.isContentEditable === true || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

// Redraw once a minute while visible, and when the tab becomes visible again, so the
// "saved just now" banner expires and the "… ago" times stay current.
// True between dragstart and dragend/drop. A redraw in the middle of a drag would
// remove the element being dragged, so the drop would silently do nothing.
let dragInProgress = false;

function refreshTimeLabels() {
  if (document.hidden || isUserEditing() || dragInProgress) return;
  renderDashboard();
}

function setupPeriodicRefresh() {
  setInterval(refreshTimeLabels, REDRAW_INTERVAL_MS);
  document.addEventListener('visibilitychange', refreshTimeLabels);
  document.addEventListener('dragstart', () => { dragInProgress = true; });
  document.addEventListener('dragend', () => { dragInProgress = false; });
  document.addEventListener('drop', () => { dragInProgress = false; });
}

function renderStaticIcons() {
  document.getElementById('mainLogo').innerHTML = SVG_ICONS.logo;
  document.getElementById('searchIcon').innerHTML = SVG_ICONS.search;
  document.getElementById('collapseWindowIcon').innerHTML = SVG_ICONS.layers;
  document.getElementById('headerSettingsIcon').innerHTML = SVG_ICONS.settings;
}

// Show the browser's actual "save all tabs" shortcut, or drop the hint when it is
// unassigned. getAll() also returns _execute_action, so match by command name.
async function renderEmptyStateShortcut() {
  let commands = [];
  try {
    commands = await chrome.commands.getAll();
  } catch (err) {
    console.error('Pinfold shortcuts error:', err);
  }
  const command = commands.find(c => c.name === 'send_all_tabs');
  const shortcut = (command && command.shortcut) || '';
  document.getElementById('emptyShortcutKbd').textContent = shortcut;
  document.getElementById('emptyShortcutHint').hidden = !shortcut;
}

async function loadSettingsAndApplyTheme() {
  state.settings = await PinfoldStorage.getSettings();
  state.viewMode = state.settings.viewMode || 'list';
  state.sortBy = VALID_SORT_ORDERS.has(state.settings.sortBy) ? state.settings.sortBy : 'newest';
  document.getElementById('sortSelect').value = state.sortBy;
  updateViewModeButtons();
  applyTheme(state.settings.theme);
}

function watchSystemTheme() {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    if (state.settings?.theme === 'system') applyTheme('system');
  });
}

function updateViewModeButtons() {
  const isCards = state.viewMode === 'cards';
  document.getElementById('btnViewCards')?.classList.toggle('active', isCards);
  document.getElementById('btnViewList')?.classList.toggle('active', !isCards);
}

function applyTheme(theme) {
  let activeTheme = theme;
  if (theme === 'system') {
    activeTheme = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  document.body.setAttribute('data-theme', activeTheme);

  const themeIconEl = document.getElementById('themeIcon');
  if (activeTheme === 'light') {
    themeIconEl.innerHTML = SVG_ICONS.sun;
  } else {
    themeIconEl.innerHTML = SVG_ICONS.moon;
  }
}

async function refreshData() {
  state.groups = await PinfoldStorage.getGroups();
  state.folders = await PinfoldStorage.getFolders();
  state.lastSave = await PinfoldStorage.getLastSave();

  // Use the full saved groups, even when a search hides the selected one.
  if (state.activeFilter.startsWith('group:')) {
    const id = state.activeFilter.slice('group:'.length);
    const selected = state.groups.find(group => group.id === id);
    if (!selected) state.activeFilter = 'all';
    document.getElementById('currentViewTitle').textContent = selected ? sidebarGroupName(selected) : 'All Tabs';
  }
  if (state.activeFilter.startsWith('folder:')) {
    const id = state.activeFilter.slice('folder:'.length);
    const selected = state.folders.find(folder => folder.id === id);
    if (!selected) state.activeFilter = 'all';
    document.getElementById('currentViewTitle').textContent = selected ? selected.title : 'All Tabs';
  }
  renderDashboard();
}

// Groups from the latest unfiled save that still exist and are still unfiled
function getJustSavedGroups() {
  const lastSave = state.lastSave;
  if (!lastSave || !Array.isArray(lastSave.groupIds)) return [];
  if (!lastSave.savedAt || Date.now() - lastSave.savedAt > JUST_SAVED_WINDOW_MS) return [];
  const ids = new Set(lastSave.groupIds);
  return state.groups.filter(g => ids.has(g.id) && !g.folderId);
}

function renderJustSavedBanner() {
  const banner = document.getElementById('justSavedBanner');
  const groups = getJustSavedGroups();
  if (groups.length === 0) {
    banner.classList.add('hidden');
    return;
  }
  const tabCount = groups.reduce((acc, g) => acc + (g.tabs ? g.tabs.length : 0), 0);
  document.getElementById('justSavedText').textContent =
    `${tabCount} ${pluralize(tabCount, 'tab')} saved ${formatTimeAgo(state.lastSave.savedAt).toLowerCase()}`;

  const select = document.getElementById('justSavedMoveSelect');
  select.textContent = '';
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = 'Move to folder…';
  select.appendChild(placeholder);
  sortFoldersByRecentUse(state.folders).forEach(f => {
    const option = document.createElement('option');
    option.value = f.id;
    option.textContent = f.title || 'Untitled folder';
    select.appendChild(option);
  });
  select.hidden = state.folders.length === 0;
  banner.classList.remove('hidden');
}

function markJustSavedRows() {
  const ids = new Set(getJustSavedGroups().map(g => g.id));
  if (ids.size === 0) return;
  document.querySelectorAll('#groupsContainer .single-tab-row, #groupsContainer .tab-card-entry').forEach(el => {
    if (ids.has(el.dataset.groupId)) el.classList.add('just-saved');
  });
}

async function fileJustSavedGroups(folderId, folderTitle) {
  const groups = getJustSavedGroups();
  if (groups.length === 0) return;
  const tabCount = groups.reduce((acc, g) => acc + (g.tabs ? g.tabs.length : 0), 0);
  await PinfoldStorage.assignGroupsToFolder(groups.map(g => g.id), folderId);
  await PinfoldStorage.clearLastSave();
  await refreshData();
  showToast(`Moved ${tabCount} ${pluralize(tabCount, 'tab')} to ${folderTitle}`);
}

const copyFeedbackTimers = new WeakMap();

async function copyUrlWithFeedback(buttonEl, url) {
  if (!buttonEl || !url) return;
  let copied = true;
  try {
    await navigator.clipboard.writeText(url);
  } catch (err) {
    copied = false;
  }
  // A second click restarts the feedback instead of being cut short by the first timer.
  clearTimeout(copyFeedbackTimers.get(buttonEl));
  const label = copied ? 'Copied!' : 'Failed to copy';
  buttonEl.innerHTML = copied ? SVG_ICONS.check : SVG_ICONS.close;
  buttonEl.classList.toggle('copy-success', copied);
  buttonEl.classList.toggle('copy-error', !copied);
  buttonEl.title = label;
  buttonEl.setAttribute('aria-label', label);
  showToast(copied ? 'URL copied to clipboard' : 'Failed to copy URL');
  copyFeedbackTimers.set(buttonEl, setTimeout(() => {
    buttonEl.innerHTML = SVG_ICONS.copy;
    buttonEl.classList.remove('copy-success', 'copy-error');
    buttonEl.title = 'Copy URL';
    buttonEl.setAttribute('aria-label', 'Copy URL');
  }, 1500));
}

function renderDashboard() {

  updateSidebarCountsAndMemory();
  renderTreeView();

  if (state.groups.length === 0) {
    document.getElementById('justSavedBanner').classList.add('hidden');
    document.getElementById('searchStatusBar').classList.add('hidden');
    document.getElementById('emptyState').classList.remove('hidden');
    document.getElementById('groupsContainer').classList.add('hidden');
    return;
  }

  document.getElementById('emptyState').classList.add('hidden');
  document.getElementById('groupsContainer').classList.remove('hidden');
  renderJustSavedBanner();
  renderGroupsList();
  markJustSavedRows();
}

function updateSidebarCountsAndMemory() {
  const totalTabs = state.groups.reduce((acc, g) => acc + (g.tabs ? g.tabs.length : 0), 0);
  const totalFavorites = state.groups.filter(g => g.starred).reduce((acc, g) => acc + (g.tabs ? g.tabs.length : 0), 0);

  const countAllEl = document.getElementById('countAllTabs');
  if (countAllEl) countAllEl.textContent = totalTabs;

  const countFavEl = document.getElementById('countFavorites');
  if (countFavEl) countFavEl.textContent = totalFavorites;

  document.getElementById('navAllTabs')?.classList.toggle('active', state.activeFilter === 'all');
  document.getElementById('navFavorites')?.classList.toggle('active', state.activeFilter === 'favorites');

  // Extensions can't measure a tab's real memory use, so this is a labelled rough estimate.
  const totalRamMB = totalTabs * ESTIMATED_MB_PER_TAB;
  document.getElementById('sidebarRamSaved').textContent = `~${formatMemory(totalRamMB)}`;
}

// Keyboard support for a sidebar tree item: Enter and Space activate it like a
// click, and folders also take Arrow Right to expand and Arrow Left to collapse.
// Events from the item's own buttons are left to those buttons.
function setupTreeItemKeyboard(item, { onToggle = null, isCollapsed = false } = {}) {
  item.addEventListener('keydown', (e) => {
    if (e.target !== item) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      item.click();
    } else if (onToggle && e.key === 'ArrowRight' && isCollapsed) {
      e.preventDefault();
      onToggle();
    } else if (onToggle && e.key === 'ArrowLeft' && !isCollapsed) {
      e.preventDefault();
      onToggle();
    }
  });
}

async function addRootFolder(title) {
  await PinfoldStorage.addFolder(title, null);
  if (state.settings?.rootTreeCollapsed === true) {
    state.settings = await PinfoldStorage.updateSettings({ rootTreeCollapsed: false });
  }
  await refreshData();
  showToast('Folder created');
}

function renderTreeView() {
  const container = document.getElementById('treeViewContainer');
  // The rebuild drops keyboard focus; remember which item had it and restore it below.
  const focusKey = document.activeElement && document.activeElement.dataset
    ? document.activeElement.dataset.focusKey : null;
  container.innerHTML = '';

  const totalTabs = state.groups.reduce((acc, g) => acc + (g.tabs ? g.tabs.length : 0), 0);

  const rootNodeGroup = document.createElement('div');
  rootNodeGroup.className = 'tree-node-group';

  const isAllActive = state.activeFilter === 'all';
  const isRootCollapsed = state.settings?.rootTreeCollapsed === true;

  const rootItem = document.createElement('div');
  rootItem.className = `tree-node-item ${isAllActive ? 'active' : ''}`;
  rootItem.setAttribute('tabindex', '0');
  rootItem.setAttribute('role', 'treeitem');
  rootItem.setAttribute('aria-expanded', String(!isRootCollapsed));
  if (isAllActive) rootItem.setAttribute('aria-current', 'true');
  rootItem.dataset.focusKey = 'root';
  rootItem.innerHTML = `
    <span class="tree-toggle-arrow ${isRootCollapsed ? 'collapsed' : ''}">▼</span>
    <span class="tree-node-icon">📁</span>
    <span class="tree-node-label">All</span>
    <span class="tree-node-count">${totalTabs}</span>
    <div class="tree-item-actions">
      <button class="tree-action-btn btn-add-subfolder" title="Add Folder" aria-label="Add Folder"><span aria-hidden="true">+</span></button>
    </div>
  `;

  const rootToggle = rootItem.querySelector('.tree-toggle-arrow');
  rootToggle.addEventListener('click', async (e) => {
    e.stopPropagation();
    state.settings = await PinfoldStorage.updateSettings({ rootTreeCollapsed: !isRootCollapsed });
    renderTreeView();
  });

  rootItem.addEventListener('click', () => {
    state.activeFilter = 'all';
    document.getElementById('currentViewTitle').textContent = 'All Tabs';
    renderDashboard();
  });

  rootItem.querySelector('.btn-add-subfolder').addEventListener('click', async (e) => {
    e.stopPropagation();
    const title = cleanFolderTitle(prompt('Enter folder name (e.g. Work, Reference):'));
    if (!title) return;
    await addRootFolder(title);
  });

  setupTreeItemKeyboard(rootItem, { onToggle: () => rootToggle.click(), isCollapsed: isRootCollapsed });
  setupTreeDropTarget(rootItem, null);
  rootNodeGroup.appendChild(rootItem);

  const rootChildrenContainer = document.createElement('div');
  rootChildrenContainer.className = `tree-children-container ${isRootCollapsed ? 'collapsed' : ''}`;

  const rootGroups = state.groups.filter(g => !g.folderId);
  rootGroups.forEach(group => {
    const leafItem = createTreeGroupLeaf(group);
    rootChildrenContainer.appendChild(leafItem);
  });

  const rootFolders = state.folders.filter(f => !f.parentId);
  rootFolders.forEach(folder => {
    const folderBranch = createTreeFolderBranch(folder);
    rootChildrenContainer.appendChild(folderBranch);
  });

  rootNodeGroup.appendChild(rootChildrenContainer);
  container.appendChild(rootNodeGroup);

  if (focusKey) {
    const restored = container.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`);
    if (restored) restored.focus();
  }
}

function createTreeFolderBranch(folder) {
  const branchGroup = document.createElement('div');
  branchGroup.className = 'tree-node-group';

  const isFolderActive = state.activeFilter === `folder:${folder.id}`;
  const isCollapsed = !!folder.collapsed;
  const folderTabsCount = getFolderTabCount(folder.id);

  const folderItem = document.createElement('div');
  folderItem.className = `tree-node-item ${isFolderActive ? 'active' : ''}`;
  folderItem.setAttribute('tabindex', '0');
  folderItem.setAttribute('role', 'treeitem');
  folderItem.setAttribute('aria-expanded', String(!isCollapsed));
  if (isFolderActive) folderItem.setAttribute('aria-current', 'true');
  folderItem.dataset.folderId = folder.id;
  folderItem.dataset.focusKey = `folder:${folder.id}`;
  folderItem.innerHTML = `
    <span class="tree-toggle-arrow ${isCollapsed ? 'collapsed' : ''}">▼</span>
    <span class="tree-node-icon">📁</span>
    <span class="tree-node-label" title="${escapeHtml(folder.title)}">${escapeHtml(folder.title)}</span>
    <span class="tree-node-count">${folderTabsCount}</span>
    <div class="tree-item-actions">
      <button class="tree-action-btn btn-edit-folder" title="Rename folder" aria-label="Rename folder">${SVG_ICONS.edit}</button>
      <button class="tree-action-btn btn-add-subfolder" title="Add Subfolder" aria-label="Add Subfolder"><span aria-hidden="true">+</span></button>
      <button class="tree-action-btn delete btn-del-folder" title="Delete folder" aria-label="Delete folder"><span aria-hidden="true">✕</span></button>
    </div>
  `;

  folderItem.querySelector('.btn-edit-folder').addEventListener('click', async (e) => {
    e.stopPropagation();
    const newTitle = cleanFolderTitle(prompt('Rename folder:', folder.title));
    if (!newTitle) return;
    await PinfoldStorage.updateFolder(folder.id, { title: newTitle });
    if (state.activeFilter === `folder:${folder.id}`) {
      document.getElementById('currentViewTitle').textContent = newTitle;
    }
    await refreshData();
    showToast('Folder renamed');
  });

  folderItem.querySelector('.tree-toggle-arrow').addEventListener('click', async (e) => {
    e.stopPropagation();
    await PinfoldStorage.updateFolder(folder.id, { collapsed: !folder.collapsed });
    await refreshData();
  });

  folderItem.addEventListener('click', () => {
    state.activeFilter = `folder:${folder.id}`;
    document.getElementById('currentViewTitle').textContent = folder.title;
    renderDashboard();
  });

  folderItem.querySelector('.btn-add-subfolder').addEventListener('click', async (e) => {
    e.stopPropagation();
    const title = cleanFolderTitle(prompt(`Enter subfolder name inside "${folder.title}":`));
    if (!title) return;
    await PinfoldStorage.addFolder(title, folder.id);
    if (folder.collapsed) {
      await PinfoldStorage.updateFolder(folder.id, { collapsed: false });
    }
    await refreshData();
    showToast('Subfolder created');
  });

  folderItem.querySelector('.btn-del-folder').addEventListener('click', async (e) => {
    e.stopPropagation();
    const removedIds = getFolderAndDescendantIds(folder.id);
    const count = removedIds.length - 1;
    const suffix = count ? ` and its ${count} ${pluralize(count, 'subfolder')}` : '';
    if (!confirm(`Delete folder "${folder.title}"${suffix}? (Tabs inside will be moved to root)`)) return;
    await PinfoldStorage.deleteFolder(folder.id);
    if (removedIds.some(id => state.activeFilter === `folder:${id}`)) {
      state.activeFilter = 'all';
      document.getElementById('currentViewTitle').textContent = 'All Tabs';
    }
    await refreshData();
    showToast('Folder deleted');
  });

  setupTreeItemKeyboard(folderItem, {
    onToggle: () => folderItem.querySelector('.tree-toggle-arrow').click(),
    isCollapsed
  });
  setupTreeDropTarget(folderItem, folder.id);
  branchGroup.appendChild(folderItem);

  const childrenContainer = document.createElement('div');
  childrenContainer.className = `tree-children-container ${isCollapsed ? 'collapsed' : ''}`;

  const folderGroups = state.groups.filter(g => g.folderId === folder.id);
  folderGroups.forEach(group => {
    const leafItem = createTreeGroupLeaf(group);
    childrenContainer.appendChild(leafItem);
  });

  const subFolders = state.folders.filter(f => f.parentId === folder.id);
  subFolders.forEach(sub => {
    const subBranch = createTreeFolderBranch(sub);
    childrenContainer.appendChild(subBranch);
  });

  branchGroup.appendChild(childrenContainer);
  return branchGroup;
}

// Renames what a sidebar leaf shows: the entry's own name when it has one, otherwise
// (an unnamed entry with a single tab, labelled by that tab) the tab's title.
async function renameSidebarLeaf(group, newTitle) {
  const tabs = group.tabs || [];
  if (!group.title && tabs.length === 1 && tabs[0]) {
    await PinfoldStorage.updateTabTitle(group.id, tabs[0].id, newTitle);
  } else {
    await PinfoldStorage.updateGroup(group.id, { title: newTitle });
  }
}

function sidebarGroupName(group) {
  if (group.title) return group.title;
  const count = group.tabs?.length || 0;
  if (count === 1 && group.tabs[0]) {
    const tab = group.tabs[0];
    return tab.title || tab.url || 'Untitled Tab';
  }
  const folder = state.folders.find(f => f.id === group.folderId);
  return folder ? folder.title : `${count} ${pluralize(count, 'tab')}`;
}

function createTreeGroupLeaf(group) {
  const leafItem = document.createElement('div');
  const isGroupActive = state.activeFilter === `group:${group.id}`;
  leafItem.className = `tree-node-item ${isGroupActive ? 'active' : ''}`;
  leafItem.setAttribute('tabindex', '0');
  leafItem.setAttribute('role', 'treeitem');
  if (isGroupActive) leafItem.setAttribute('aria-current', 'true');
  leafItem.dataset.groupId = group.id;
  leafItem.dataset.focusKey = `group:${group.id}`;
  leafItem.draggable = true;

  const name = sidebarGroupName(group);
  let iconHtml = '';

  if (group.tabs?.length === 1 && group.tabs[0]) {
    const tab = group.tabs[0];
    const domain = extractHostname(tab.url);
    iconHtml = `<span class="tree-node-favicon">${buildFaviconHtml(tab, domain)}</span>`;
  } else {
    iconHtml = `<span class="tree-node-circle">○</span>`;
  }

  leafItem.innerHTML = `
    <span class="tree-toggle-arrow hidden"></span>
    ${iconHtml}
    <span class="tree-node-label" title="${escapeHtml(name)}">${escapeHtml(name)}</span>
    <button class="tree-mini-edit-btn btn-edit-tree-leaf" title="Edit name">${SVG_ICONS.edit}</button>
    <button class="tree-mini-edit-btn tree-mini-delete-btn btn-delete-tree-leaf" title="Delete" aria-label="Delete ${escapeHtml(name)}">${SVG_ICONS.trash}</button>
  `;

  setupTreeItemKeyboard(leafItem);
  attachFaviconErrorHandlers(leafItem);

  const editLeafBtn = leafItem.querySelector('.btn-edit-tree-leaf');
  if (editLeafBtn) {
    editLeafBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const newTitle = prompt('Edit tab name:', name);
      if (newTitle !== null && newTitle.trim()) {
        await renameSidebarLeaf(group, newTitle.trim());
        await refreshData();
        showToast('Name updated');
      }
    });
  }

  leafItem.querySelector('.btn-delete-tree-leaf').addEventListener('click', async (e) => {
    e.stopPropagation();
    await deleteGroupFromSidebar(group.id);
  });

  leafItem.addEventListener('click', () => {
    state.activeFilter = `group:${group.id}`;
    document.getElementById('currentViewTitle').textContent = name;
    renderDashboard();
  });

  leafItem.addEventListener('dragstart', (e) => {
    state.draggedGroupInfo = { groupId: group.id };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', group.id);
  });

  leafItem.addEventListener('dragend', () => {
    state.draggedGroupInfo = null;
    document.querySelectorAll('.tree-node-item').forEach(el => el.classList.remove('drag-target'));
  });

  return leafItem;
}

// Deletes a saved tab (or group) picked in the sidebar, with the same confirmation the
// tab list uses. If it was the selected item, the next one in the sidebar gets selected
// so pressing Delete again keeps working.
async function deleteGroupFromSidebar(groupId) {
  const group = state.groups.find(g => g.id === groupId);
  if (!group) return;
  const tabCount = group.tabs ? group.tabs.length : 0;
  if (group.locked) {
    showToast(tabCount === 1 ? 'Unlock this tab before deleting' : 'Unlock this group before deleting');
    return;
  }
  if (tabCount === 1) {
    if (state.settings?.confirmTabDelete !== false && !confirm('Delete this tab?')) return;
  } else if (state.settings?.confirmGroupDelete) {
    if (!confirm(`Delete this group of ${tabCount} ${pluralize(tabCount, 'tab')}?`)) return;
  }

  const wasSelected = state.activeFilter === `group:${groupId}`;
  const hadFocus = document.activeElement?.dataset?.groupId === groupId;
  const leaves = [...document.querySelectorAll('#treeViewContainer .tree-node-item[data-group-id]')];
  const idx = leaves.findIndex(el => el.dataset.groupId === groupId);
  const nextLeaf = idx === -1 ? null : (leaves[idx + 1] || leaves[idx - 1] || null);
  const nextId = nextLeaf ? nextLeaf.dataset.groupId : null;

  const removed = await PinfoldStorage.deleteGroup(groupId);
  if (!removed) {
    showToast('Could not delete. It may be locked.');
    return;
  }
  if (wasSelected) {
    state.activeFilter = 'all';
    document.getElementById('currentViewTitle').textContent = 'All Tabs';
  }
  await refreshData();
  showToast(tabCount === 1 ? 'Tab deleted' : 'Group deleted');

  if (wasSelected && nextId) {
    const next = document.querySelector(`#treeViewContainer .tree-node-item[data-group-id="${CSS.escape(nextId)}"]`);
    if (next) next.click();
  }
  if (hadFocus) {
    // The tree is rebuilt after a delete, so put keyboard focus back on the next item
    const target = nextId && document.querySelector(`#treeViewContainer .tree-node-item[data-group-id="${CSS.escape(nextId)}"]`);
    (target || document.getElementById('navAllTabs'))?.focus?.();
  }
}

// The group Delete acts on: the sidebar item that has keyboard focus, else the selected one.
function getDeleteTargetGroupId() {
  const focusedId = document.activeElement?.dataset?.groupId;
  if (focusedId && document.activeElement.classList?.contains('tree-node-item')) return focusedId;
  return state.activeFilter.startsWith('group:') ? state.activeFilter.slice('group:'.length) : null;
}

function setupTreeDropTarget(element, targetFolderId) {
  element.addEventListener('dragover', (e) => {
    if (state.draggedGroupInfo) {
      e.preventDefault();
      element.classList.add('drag-target');
    }
  });

  element.addEventListener('dragleave', () => {
    element.classList.remove('drag-target');
  });

  element.addEventListener('drop', async (e) => {
    if (state.draggedGroupInfo) {
      e.preventDefault();
      element.classList.remove('drag-target');
      const { groupId } = state.draggedGroupInfo;
      await PinfoldStorage.assignGroupToFolder(groupId, targetFolderId);
      await refreshData();
      showToast('Tab group moved');
    }
  });
}

function getFolderTabCount(folderId) {
  let count = 0;
  state.groups.filter(g => g.folderId === folderId).forEach(g => {
    count += (g.tabs?.length || 0);
  });

  const subFolders = state.folders.filter(f => f.parentId === folderId);
  subFolders.forEach(sub => {
    count += getFolderTabCount(sub.id);
  });

  return count;
}

function renderGroupsList() {
  const container = document.getElementById('groupsContainer');
  container.innerHTML = '';

  let filteredGroups = [...state.groups];

  if (state.activeFilter === 'favorites') {
    filteredGroups = filteredGroups.filter(g => g.starred);
  } else if (state.activeFilter.startsWith('group:')) {
    const targetId = state.activeFilter.replace('group:', '');
    filteredGroups = filteredGroups.filter(g => g.id === targetId);
  } else if (state.activeFilter.startsWith('folder:')) {
    const folderId = state.activeFilter.replace('folder:', '');
    const allowedFolderIds = getFolderAndDescendantIds(folderId);
    filteredGroups = filteredGroups.filter(g => allowedFolderIds.includes(g.folderId));
  }

  if (state.searchQuery) {
    const q = state.searchQuery.toLowerCase();
    let totalMatches = 0;

    filteredGroups = filteredGroups.map(group => {
      const matchingTabs = (group.tabs || []).filter(tab => {
        const titleMatch = tab.title && tab.title.toLowerCase().includes(q);
        const urlMatch = tab.url && tab.url.toLowerCase().includes(q);
        const domainMatch = extractHostname(tab.url).toLowerCase().includes(q);
        return titleMatch || urlMatch || domainMatch;
      });

      const groupNameMatch = group.title && group.title.toLowerCase().includes(q);
      if (groupNameMatch || matchingTabs.length > 0) {
        totalMatches += (groupNameMatch ? group.tabs : matchingTabs).length;
        return {
          ...group,
          tabs: groupNameMatch ? group.tabs : matchingTabs
        };
      }
      return null;
    }).filter(Boolean);

    const statusBar = document.getElementById('searchStatusBar');
    document.getElementById('searchStatusText').textContent = `Found ${totalMatches} ${pluralize(totalMatches, 'tab')} matching "${state.searchQuery}"`;
    statusBar.classList.remove('hidden');
  } else {
    document.getElementById('searchStatusBar').classList.add('hidden');
  }

  sortGroups(filteredGroups);

  if (filteredGroups.length === 0) {
    container.innerHTML = `
      <div style="padding: 24px 0; color: var(--text-secondary);">
        <p>No tabs match your current selection.</p>
      </div>
    `;
    return;
  }

  if (state.viewMode === 'cards') {
    const gridContainer = document.createElement('div');
    gridContainer.className = 'pf-cards-grid';

    filteredGroups.forEach((group) => {
      (group.tabs || []).forEach((tab) => {
        const cardEl = createTabCardElement(group, tab);
        gridContainer.appendChild(cardEl);
      });
    });

    container.appendChild(gridContainer);
    return;
  }

  filteredGroups.forEach((group) => {
    const groupEl = createOneTabGroupElement(group);
    container.appendChild(groupEl);
  });
}

function getFolderAndDescendantIds(folderId) {
  const ids = [folderId];
  const subs = state.folders.filter(f => f.parentId === folderId);
  subs.forEach(s => {
    ids.push(...getFolderAndDescendantIds(s.id));
  });
  return ids;
}

function sortGroups(groups) {
  groups.sort((a, b) => compareGroups(a, b, state.sortBy));
}

// Favicons come from Chrome's local favicon cache (the "favicon" permission), never from
// the saved site's server, so rendering the dashboard makes no network requests.
function buildFaviconHtml(tab, domain) {
  if (tab.url && (tab.url.startsWith('http://') || tab.url.startsWith('https://'))) {
    const src = chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(tab.url)}&size=32`);
    return `<img src="${escapeHtml(src)}" class="tab-favicon-img" data-domain="${escapeHtml(domain)}" alt="" loading="lazy" />`;
  }
  return createDomainFallbackBadge(domain);
}

function attachFaviconErrorHandlers(containerEl) {
  if (!containerEl) return;
  const imgs = containerEl.querySelectorAll('.tab-favicon-img');
  imgs.forEach(img => {
    img.addEventListener('error', () => {
      const d = img.dataset.domain || '';
      img.outerHTML = createDomainFallbackBadge(d);
    }, { once: true });
  });
}

function createOneTabGroupElement(group) {
  const tabCount = group.tabs ? group.tabs.length : 0;
  const folder = state.folders.find(f => f.id === group.folderId);
  const dateStr = formatFullDate(group.createdAt);

  const folderOptionsHtml = state.folders.map(f =>
    `<option value="${escapeHtml(f.id)}" ${f.id === group.folderId ? 'selected' : ''}>📁 ${escapeHtml(f.title)}</option>`
  ).join('');

  if (tabCount === 1) {
    const tab = group.tabs[0];
    const row = document.createElement('div');
    row.className = 'single-tab-row';
    row.dataset.groupId = group.id;
    row.dataset.tabId = tab.id;
    row.draggable = true;

    const domain = extractHostname(tab.url);
    const cleanTitle = tab.title || tab.url || 'Untitled Tab';
    const faviconHtml = buildFaviconHtml(tab, domain);

    row.innerHTML = `
      <span class="tab-drag-dot" title="Drag to reorder">⋮⋮</span>
      <button class="star-icon-btn btn-star-group ${group.starred ? 'starred' : ''}" title="${group.starred ? 'Remove from favorites' : 'Add to favorites'}" aria-label="${group.starred ? 'Remove from favorites' : 'Add to favorites'}" aria-pressed="${group.starred}"><span aria-hidden="true">${group.starred ? '⭐' : '☆'}</span></button>
      <span class="tab-icon-box">${faviconHtml}</span>

      <a href="${escapeHtml(tab.url)}" class="tab-title-link" title="${escapeHtml(tab.url)}">
        ${escapeHtml(cleanTitle)}
      </a>
      <button class="row-pencil-btn btn-edit-tab-name" title="Edit tab name" aria-label="Edit tab name">${SVG_ICONS.edit}</button>
      <button class="row-copy-btn btn-copy-tab-url" title="Copy URL" aria-label="Copy URL">${SVG_ICONS.copy}</button>
      ${folder ? `<span class="group-folder-pill" style="font-size:10.5px; padding:1px 5px;">📁 ${escapeHtml(folder.title)}</span>` : ''}
      <span class="tab-row-meta" title="${dateStr}">${formatTimeAgo(group.createdAt)} (${dateStr})</span>
      <div class="tab-row-actions">
        <button class="row-action-link btn-restore-group">Restore</button>
        <span class="sep">|</span>
        <button class="row-action-link btn-delete-group danger">Delete</button>
        <span class="sep">|</span>
        <button class="row-action-link btn-lock-group">${group.locked ? 'Unlock' : 'Lock'}</button>
        <span class="sep">|</span>
        <select class="clean-mini-select btn-move-folder" title="Move to folder">
          <option value="">📁 Move to...</option>
          <option value="root">📁 Root (All)</option>
          ${folderOptionsHtml}
        </select>
      </div>
    `;

    const editTabBtn = row.querySelector('.btn-edit-tab-name');
    if (editTabBtn) {
      editTabBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        e.preventDefault();
        const newTitle = prompt('Edit tab name:', cleanTitle);
        if (newTitle !== null && newTitle.trim()) {
          await PinfoldStorage.updateTabTitle(group.id, tab.id, newTitle.trim());
          await refreshData();
          showToast('Tab name updated');
        }
      });
    }

    const copyTabBtn = row.querySelector('.btn-copy-tab-url');
    if (copyTabBtn) {
      copyTabBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        e.preventDefault();
        await copyUrlWithFeedback(copyTabBtn, tab.url);
      });
    }

    row.querySelector('.tab-title-link').addEventListener('click', async (e) => {
      e.preventDefault();
      await handleOpenTab(group.id, tab, !state.settings?.keepTabOnRestore);
    });

    const moveSelect = row.querySelector('.btn-move-folder');
    moveSelect.addEventListener('change', async (e) => {
      const val = e.target.value;
      if (!val) return;
      const targetFolderId = val === 'root' ? null : val;
      await PinfoldStorage.assignGroupToFolder(group.id, targetFolderId);
      await refreshData();
      showToast('Tab moved');
    });

    row.querySelector('.btn-restore-group').addEventListener('click', async () => {
      // While searching, this row can be one match from a larger stored group.
      await handleRestoreGroup(group, tab.id);
    });

    row.querySelector('.btn-delete-group').addEventListener('click', async () => {
      if (group.locked) {
        showToast('Unlock this tab before deleting');
        return;
      }
      if (state.settings?.confirmTabDelete !== false) {
        if (!confirm('Delete this tab?')) return;
      }
      // While searching, `group` is a copy holding only the matching tabs.
      const stored = state.groups.find(g => g.id === group.id);
      if (stored && stored.tabs.length > 1) {
        await PinfoldStorage.removeTabFromGroup(group.id, tab.id);
      } else {
        await PinfoldStorage.deleteGroup(group.id);
      }
      await refreshData();
      showToast('Tab deleted');
    });

    row.querySelector('.btn-lock-group').addEventListener('click', async () => {
      await PinfoldStorage.updateGroup(group.id, { locked: !group.locked });
      await refreshData();
      showToast(group.locked ? 'Tab unlocked' : 'Tab locked 🔒');
    });


    row.querySelector('.btn-star-group').addEventListener('click', async (e) => {
      e.stopPropagation();
      e.preventDefault();
      await PinfoldStorage.updateGroup(group.id, { starred: !group.starred });
      await refreshData();
      showToast(group.starred ? 'Removed from favorites' : 'Added to favorites ⭐');
    });

    let hoverTimer = null;
    row.addEventListener('mouseenter', (e) => {
      hoverTimer = setTimeout(() => {
        showHoverCard(tab, e);
      }, 150);
    });
    row.addEventListener('mousemove', (e) => {
      updateHoverCardPosition(e);
    });
    row.addEventListener('mouseleave', () => {
      if (hoverTimer) clearTimeout(hoverTimer);
      hideHoverCard();
    });

    row.addEventListener('dragstart', (e) => {
      hideHoverCard();
      state.draggedGroupInfo = { groupId: group.id };
      state.draggedTabInfo = { sourceGroupId: group.id, tabId: tab.id };
      row.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', tab.url);
    });

    row.addEventListener('dragend', () => {
      row.classList.remove('dragging');
      state.draggedGroupInfo = null;
      state.draggedTabInfo = null;
    });

    attachFaviconErrorHandlers(row);
    return row;
  }

  const groupEl = document.createElement('div');
  groupEl.className = 'pf-group';
  groupEl.dataset.groupId = group.id;

  let groupTitle = group.title;
  if (!groupTitle) {
    const storedGroup = state.groups.find(g => g.id === group.id);
    const storedCount = storedGroup && storedGroup.tabs ? storedGroup.tabs.length : tabCount;
    groupTitle = folder ? folder.title : `${storedCount} ${pluralize(storedCount, 'tab')}`;
  }

  groupEl.innerHTML = `
    <div class="group-title-row">
      <button class="star-icon-btn btn-star-group ${group.starred ? 'starred' : ''}" title="${group.starred ? 'Remove from favorites' : 'Add to favorites'}" aria-label="${group.starred ? 'Remove from favorites' : 'Add to favorites'}" aria-pressed="${group.starred}"><span aria-hidden="true">${group.starred ? '⭐' : '☆'}</span></button>
      <input 
        type="text" 
        class="group-title-text" 
        value="${escapeHtml(groupTitle)}" 
        placeholder="Name this tab group"
        title="Click to rename"
      />
      ${folder ? `<span class="group-folder-pill" title="In folder: ${escapeHtml(folder.title)}">📁 ${escapeHtml(folder.title)}</span>` : ''}
      <span class="group-date-text">created ${formatTimeAgo(group.createdAt)} (${dateStr})</span>
    </div>

    <div class="group-links-row">
      <button class="group-link-action btn-restore-group">Restore all</button>
      <span class="sep">|</span>
      <button class="group-link-action btn-copy-group-links">Copy links</button>
      <span class="sep">|</span>
      <button class="group-link-action btn-delete-group danger">Delete all</button>
      <span class="sep">|</span>
      <button class="group-link-action btn-lock-group">${group.locked ? 'Unlock' : 'Lock'}</button>
      <span class="sep">|</span>
      <select class="clean-mini-select btn-move-folder" title="Move to folder">
        <option value="">📁 Move to...</option>
        <option value="root">📁 Root (All)</option>
        ${folderOptionsHtml}
      </select>
    </div>

    <div class="group-tabs-vertical-list" data-group-id="${escapeHtml(group.id)}">
    </div>
  `;

  const listEl = groupEl.querySelector('.group-tabs-vertical-list');
  (group.tabs || []).forEach((tab) => {
    const tabEntry = createTabEntryElement(group.id, tab);
    listEl.appendChild(tabEntry);
  });

  const titleInput = groupEl.querySelector('.group-title-text');
  titleInput.addEventListener('change', async (e) => {
    const newTitle = e.target.value.trim();
    await PinfoldStorage.updateGroup(group.id, { title: newTitle });
    await refreshData();
    showToast('Group renamed');
  });
  titleInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') e.target.blur();
  });

  const moveSelect = groupEl.querySelector('.btn-move-folder');
  moveSelect.addEventListener('change', async (e) => {
    const val = e.target.value;
    if (!val) return;
    const targetFolderId = val === 'root' ? null : val;
    await PinfoldStorage.assignGroupToFolder(group.id, targetFolderId);
    await refreshData();
    showToast('Group moved');
  });

  groupEl.querySelector('.btn-restore-group').addEventListener('click', async () => {
    await handleRestoreGroup(group);
  });

  groupEl.querySelector('.btn-copy-group-links').addEventListener('click', async () => {
    await handleCopyGroupLinks(group);
  });

  groupEl.querySelector('.btn-delete-group').addEventListener('click', async () => {
    if (group.locked) {
      showToast('Unlock this group before deleting');
      return;
    }
    if (state.settings?.confirmGroupDelete) {
      const storedGroup = state.groups.find(g => g.id === group.id) || group;
      if (!confirm(`Delete this group of ${storedGroup.tabs.length} ${pluralize(storedGroup.tabs.length, 'tab')}?`)) return;
    }
    await PinfoldStorage.deleteGroup(group.id);
    await refreshData();
    showToast('Group deleted');
  });

  groupEl.querySelector('.btn-lock-group').addEventListener('click', async () => {
    await PinfoldStorage.updateGroup(group.id, { locked: !group.locked });
    await refreshData();
    showToast(group.locked ? 'Group unlocked' : 'Group locked 🔒');
  });

  groupEl.querySelector('.btn-star-group').addEventListener('click', async (e) => {
    e.stopPropagation();
    await PinfoldStorage.updateGroup(group.id, { starred: !group.starred });
    await refreshData();
    showToast(group.starred ? 'Removed from favorites' : 'Added to favorites ⭐');
  });

  setupGroupDragDrop(listEl, group.id);
  return groupEl;
}

function createTabCardElement(group, tab) {
  const card = document.createElement('div');
  card.className = 'tab-card-entry';
  card.dataset.tabId = tab.id;
  card.dataset.groupId = group.id;
  card.draggable = true;

  const domain = extractHostname(tab.url);
  const cleanTitle = tab.title || tab.url || 'Untitled Tab';
  const folder = state.folders.find(f => f.id === group.folderId);
  const dateStr = formatFullDate(group.createdAt);

  const folderOptionsHtml = state.folders.map(f =>
    `<option value="${escapeHtml(f.id)}" ${f.id === group.folderId ? 'selected' : ''}>📁 ${escapeHtml(f.title)}</option>`
  ).join('');

  let cleanPath = '';
  try {
    const parsed = new URL(tab.url);
    if (parsed.pathname && parsed.pathname !== '/') {
      cleanPath = parsed.pathname + (parsed.search ? parsed.search.slice(0, 25) + '...' : '');
    }
  } catch (e) {
    cleanPath = '';
  }

  let thumbnailHtml = '';
  if (tab.previewImage) {
    thumbnailHtml = `<img src="${escapeHtml(tab.previewImage)}" alt="${escapeHtml(cleanTitle)}" loading="lazy" />`;
  } else {
    thumbnailHtml = `
      <div class="tab-card-placeholder">
        <div class="placeholder-top-bar">
          <span class="placeholder-dot"></span>
          <span class="placeholder-dot"></span>
          <span class="placeholder-dot"></span>
          <span class="placeholder-domain-tag">${escapeHtml(domain)}</span>
        </div>
        <div class="placeholder-body">
          ${createDomainFallbackBadge(domain)}
          ${cleanPath ? `<span class="placeholder-path-pill" title="${escapeHtml(tab.url)}">${escapeHtml(cleanPath)}</span>` : `<span class="placeholder-domain-title">${escapeHtml(domain)}</span>`}
        </div>
      </div>
    `;
  }

  const faviconHtml = buildFaviconHtml(tab, domain);

  card.innerHTML = `
    <div class="tab-card-preview-wrap">
      ${thumbnailHtml}
      ${tab.previewImage ? `<button class="card-expand-btn btn-expand-preview" title="View larger preview" aria-label="View larger preview">${SVG_ICONS.expand}</button>` : ''}
    </div>
    <div class="tab-card-info">
      <div class="tab-card-header">
        <span class="tab-icon-box">${faviconHtml}</span>
        <span class="tab-card-title" title="${escapeHtml(cleanTitle)}">${escapeHtml(cleanTitle)}</span>
        <button class="card-pencil-btn btn-edit-card-title" title="Edit tab name">${SVG_ICONS.edit}</button>
      </div>
      <div class="tab-card-domain-row">
        <span class="tab-card-domain" title="${escapeHtml(tab.url)}">${escapeHtml(domain)}</span>
        <button class="card-copy-btn btn-copy-card-url" title="Copy URL" aria-label="Copy URL">${SVG_ICONS.copy}</button>
      </div>
    </div>
    <div class="tab-card-footer">
      <div class="tab-card-footer-meta">
        <div class="tab-card-meta-left">
          <button class="star-icon-btn btn-card-star ${group.starred ? 'starred' : ''}" title="${group.starred ? 'Remove from favorites' : 'Add to favorites'}" aria-label="${group.starred ? 'Remove from favorites' : 'Add to favorites'}" aria-pressed="${group.starred}"><span aria-hidden="true">${group.starred ? '⭐' : '☆'}</span></button>
          <span title="${dateStr}">${formatTimeAgo(group.createdAt)}</span>
        </div>
        ${folder ? `<span class="group-folder-pill" style="font-size:10px; padding:1px 4px;">📁 ${escapeHtml(folder.title)}</span>` : ''}
      </div>
      <div class="tab-card-footer-actions">
        <button class="card-action-btn btn-card-restore">Restore</button>
        <span class="sep">|</span>
        <button class="card-action-btn btn-card-delete danger">Delete</button>
        <span class="sep">|</span>
        <button class="card-action-btn btn-card-lock">${group.locked ? 'Unlock' : 'Lock'}</button>
        <span class="sep">|</span>
        <select class="clean-mini-select btn-card-move" title="Move to folder">
          <option value="">📁 Move to...</option>
          <option value="root">📁 Root (All)</option>
          ${folderOptionsHtml}
        </select>
      </div>
    </div>
  `;

  attachFaviconErrorHandlers(card);

  const editCardBtn = card.querySelector('.btn-edit-card-title');
  if (editCardBtn) {
    editCardBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const newTitle = prompt('Edit tab name:', cleanTitle);
      if (newTitle !== null && newTitle.trim()) {
        await PinfoldStorage.updateTabTitle(group.id, tab.id, newTitle.trim());
        await refreshData();
        showToast('Tab name updated');
      }
    });
  }

  const copyCardBtn = card.querySelector('.btn-copy-card-url');
  if (copyCardBtn) {
    copyCardBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      e.preventDefault();
      await copyUrlWithFeedback(copyCardBtn, tab.url);
    });
  }

  const previewWrap = card.querySelector('.tab-card-preview-wrap');
  previewWrap.addEventListener('click', async () => {
    hideHoverCard();
    await handleOpenTab(group.id, tab, !state.settings?.keepTabOnRestore);
  });

  const expandBtn = card.querySelector('.btn-expand-preview');
  if (expandBtn) {
    expandBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      hideHoverCard();
      openPreviewModal(tab, expandBtn);
    });

    // A bigger floating preview while the pointer rests on the thumbnail
    let hoverTimer = null;
    previewWrap.addEventListener('mouseenter', (e) => {
      hoverTimer = setTimeout(() => showHoverCard(tab, e), 300);
    });
    previewWrap.addEventListener('mousemove', (e) => {
      updateHoverCardPosition(e);
    });
    previewWrap.addEventListener('mouseleave', () => {
      if (hoverTimer) clearTimeout(hoverTimer);
      hideHoverCard();
    });
    expandBtn.addEventListener('mouseenter', () => {
      if (hoverTimer) clearTimeout(hoverTimer);
      hideHoverCard();
    });
    card.addEventListener('dragstart', () => {
      if (hoverTimer) clearTimeout(hoverTimer);
      hideHoverCard();
    });
  }
  card.querySelector('.tab-card-info').addEventListener('click', async () => {
    await handleOpenTab(group.id, tab, !state.settings?.keepTabOnRestore);
  });

  card.querySelector('.btn-card-restore').addEventListener('click', async (e) => {
    e.stopPropagation();
    await handleOpenTab(group.id, tab, !state.settings?.keepTabOnRestore);
  });

  card.querySelector('.btn-card-delete').addEventListener('click', async (e) => {
    e.stopPropagation();
    if (group.locked) {
      showToast('Unlock this group before deleting');
      return;
    }
    if (state.settings?.confirmTabDelete !== false) {
      if (!confirm('Delete this tab?')) return;
    }
    await PinfoldStorage.removeTabFromGroup(group.id, tab.id);
    await refreshData();
    showToast('Tab deleted');
  });

  card.querySelector('.btn-card-move').addEventListener('change', async (e) => {
    e.stopPropagation();
    const val = e.target.value;
    if (!val) return;
    const targetFolderId = val === 'root' ? null : val;
    await PinfoldStorage.assignGroupToFolder(group.id, targetFolderId);
    await refreshData();
    showToast('Card moved');
  });

  card.querySelector('.btn-card-lock').addEventListener('click', async (e) => {
    e.stopPropagation();
    await PinfoldStorage.updateGroup(group.id, { locked: !group.locked });
    await refreshData();
    showToast(group.locked ? 'Card unlocked' : 'Card locked 🔒');
  });


  card.querySelector('.btn-card-star').addEventListener('click', async (e) => {
    e.stopPropagation();
    await PinfoldStorage.updateGroup(group.id, { starred: !group.starred });
    await refreshData();
    showToast(group.starred ? 'Removed from favorites' : 'Added to favorites ⭐');
  });

  card.addEventListener('dragstart', (e) => {
    state.draggedGroupInfo = { groupId: group.id };
    state.draggedTabInfo = { sourceGroupId: group.id, tabId: tab.id };
    card.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', tab.url);
  });

  card.addEventListener('dragend', () => {
    card.classList.remove('dragging');
    state.draggedGroupInfo = null;
    state.draggedTabInfo = null;
    document.querySelectorAll('.tab-card-entry').forEach(c => c.classList.remove('drag-target'));
  });

  return card;
}

function createTabEntryElement(groupId, tab) {
  const row = document.createElement('div');
  row.className = 'tab-entry-row';
  row.dataset.tabId = tab.id;
  row.dataset.groupId = groupId;
  row.draggable = true;

  const domain = extractHostname(tab.url);
  const cleanTitle = tab.title || tab.url || 'Untitled Tab';
  const faviconHtml = buildFaviconHtml(tab, domain);

  row.innerHTML = `
    <span class="tab-drag-dot" title="Drag to reorder">⋮⋮</span>
    <span class="tab-icon-box">${faviconHtml}</span>
    <a href="${escapeHtml(tab.url)}" class="tab-title-link" title="${escapeHtml(tab.url)}">
      ${escapeHtml(cleanTitle)}
    </a>
    <button class="row-pencil-btn btn-edit-entry-title" title="Edit tab name" aria-label="Edit tab name">${SVG_ICONS.edit}</button>
    <button class="row-copy-btn btn-copy-entry-url" title="Copy URL" aria-label="Copy URL">${SVG_ICONS.copy}</button>
    <div class="tab-actions-hover">
      <button class="tab-mini-action delete-btn" title="Delete tab" aria-label="Delete tab"><span aria-hidden="true">✕</span></button>
    </div>
  `;

  attachFaviconErrorHandlers(row);

  const editEntryBtn = row.querySelector('.btn-edit-entry-title');
  if (editEntryBtn) {
    editEntryBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      e.preventDefault();
      const newTitle = prompt('Edit tab name:', cleanTitle);
      if (newTitle !== null && newTitle.trim()) {
        await PinfoldStorage.updateTabTitle(groupId, tab.id, newTitle.trim());
        await refreshData();
        showToast('Tab name updated');
      }
    });
  }

  const copyEntryBtn = row.querySelector('.btn-copy-entry-url');
  if (copyEntryBtn) {
    copyEntryBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      e.preventDefault();
      await copyUrlWithFeedback(copyEntryBtn, tab.url);
    });
  }

  const titleLink = row.querySelector('.tab-title-link');
  titleLink.addEventListener('click', async (e) => {
    e.preventDefault();
    await handleOpenTab(groupId, tab, !state.settings?.keepTabOnRestore);
  });

  row.querySelector('.delete-btn').addEventListener('click', async (e) => {
    e.stopPropagation();
    if (state.settings?.confirmTabDelete !== false) {
      if (!confirm('Delete this tab?')) return;
    }
    hideHoverCard();
    const removed = await PinfoldStorage.removeTabFromGroup(groupId, tab.id);
    await refreshData();
    showToast(removed ? 'Tab deleted' : 'Unlock this group before deleting');
  });



  let hoverTimer = null;
  row.addEventListener('mouseenter', (e) => {
    hoverTimer = setTimeout(() => {
      showHoverCard(tab, e);
    }, 150);
  });

  row.addEventListener('mousemove', (e) => {
    updateHoverCardPosition(e);
  });

  row.addEventListener('mouseleave', () => {
    if (hoverTimer) clearTimeout(hoverTimer);
    hideHoverCard();
  });

  row.addEventListener('dragstart', (e) => {
    hideHoverCard();
    state.draggedTabInfo = { sourceGroupId: groupId, tabId: tab.id };
    row.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', tab.url);
  });

  row.addEventListener('dragend', () => {
    row.classList.remove('dragging');
    state.draggedTabInfo = null;
    document.querySelectorAll('.tab-entry-row').forEach(r => {
      r.classList.remove('drag-over-top', 'drag-over-bottom');
    });
  });

  return row;
}

function setupGroupDragDrop(listEl, targetGroupId) {
  listEl.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';

    const targetRow = e.target.closest('.tab-entry-row');
    if (!targetRow) return;

    const rect = targetRow.getBoundingClientRect();
    const midY = rect.top + rect.height / 2;

    if (e.clientY < midY) {
      targetRow.classList.add('drag-over-top');
      targetRow.classList.remove('drag-over-bottom');
    } else {
      targetRow.classList.add('drag-over-bottom');
      targetRow.classList.remove('drag-over-top');
    }
  });

  listEl.addEventListener('dragleave', (e) => {
    const targetRow = e.target.closest('.tab-entry-row');
    if (targetRow) {
      targetRow.classList.remove('drag-over-top', 'drag-over-bottom');
    }
  });

  listEl.addEventListener('drop', async (e) => {
    e.preventDefault();
    if (!state.draggedTabInfo) return;

    const { sourceGroupId, tabId } = state.draggedTabInfo;
    const targetRow = e.target.closest('.tab-entry-row');

    const anchorTabId = targetRow ? targetRow.dataset.tabId : null;
    const placeAfter = targetRow ? targetRow.classList.contains('drag-over-bottom') : false;

    document.querySelectorAll('.tab-entry-row').forEach(r => {
      r.classList.remove('drag-over-top', 'drag-over-bottom');
    });

    // Dropping onto the starting row cancels the drag, not a failed move.
    if (sourceGroupId === targetGroupId && anchorTabId === tabId) return;

    const moved = await PinfoldStorage.moveTab(sourceGroupId, targetGroupId, tabId, anchorTabId, placeAfter);
    if (!moved) {
      const sourceGroup = state.groups.find(g => g.id === sourceGroupId);
      if (sourceGroup && sourceGroup.locked && sourceGroupId !== targetGroupId) {
        showToast('Unlock this group before moving its tabs');
      } else {
        showToast('Could not move tab');
      }
      return;
    }

    await refreshData();
    showToast('Tab moved');
  });
}

async function handleOpenTab(groupId, tab, removeFromList = false) {
  if (!isSafeTabUrl(tab.url)) {
    showToast('This link type cannot be opened');
    return;
  }

  try {
    await chrome.tabs.create({ url: tab.url, active: true, pinned: !!tab.pinned });
  } catch (err) {
    showToast('Could not open this tab');
    return;
  }

  if (removeFromList) {
    await PinfoldStorage.removeTabFromGroup(groupId, tab.id);
    await refreshData();
  }
}

// The rendered group may be a search-filtered copy, so always restore the stored
// group (or only onlyTabId from it), and only remove the tabs the background confirms it opened.
async function handleRestoreGroup(renderedGroup, onlyTabId = null) {
  const group = state.groups.find(g => g.id === renderedGroup.id) || renderedGroup;
  const tabs = (group.tabs || []).filter(t => !onlyTabId || t.id === onlyTabId);
  if (tabs.length === 0) return;

  let response;
  try {
    response = await chrome.runtime.sendMessage({
      action: 'RESTORE_TABS',
      tabs: tabs.map(t => ({ id: t.id, url: t.url, pinned: !!t.pinned })),
      options: { newWindow: state.settings?.restoreInNewWindow }
    });
  } catch (err) {
    response = null;
  }

  if (!response || !response.success) {
    showToast('Restore failed. Your tabs are still saved.');
    return;
  }

  const openedIds = response.openedIds || [];
  if (!state.settings?.keepTabOnRestore && !group.locked && openedIds.length > 0) {
    await PinfoldStorage.removeTabsFromGroup(group.id, openedIds);
  }

  await refreshData();
  const failedCount = (response.failedIds || []).length;
  showToast(failedCount > 0
    ? `Restored ${openedIds.length} ${pluralize(openedIds.length, 'tab')}. ${failedCount} ${pluralize(failedCount, 'tab')} could not be opened and ${failedCount === 1 ? 'was' : 'were'} kept.`
    : `Restored ${openedIds.length} ${pluralize(openedIds.length, 'tab')}`);
}

async function handleCopyGroupLinks(group) {
  const urls = (group.tabs || []).map(tab => tab.url).filter(Boolean);
  if (urls.length === 0) {
    showToast('No links to copy');
    return;
  }
  try {
    await navigator.clipboard.writeText(urls.join('\n'));
    showToast(`Copied ${urls.length} ${pluralize(urls.length, 'link')}`);
  } catch (err) {
    showToast('Failed to copy links');
  }
}

async function handleRestoreAll() {
  const allTabs = state.groups.flatMap(g => (g.tabs || []).map(t => ({ id: t.id, url: t.url, pinned: !!t.pinned })));
  if (allTabs.length === 0) return;
  const isFiltered = state.activeFilter !== 'all' || Boolean(state.searchQuery);
  const scope = isFiltered ? ' in every folder, not just the ones shown here' : '';
  if (!confirm(`Restore all ${allTabs.length} ${pluralize(allTabs.length, 'tab')}${scope}?`)) return;

  let response;
  try {
    response = await chrome.runtime.sendMessage({
      action: 'RESTORE_TABS',
      tabs: allTabs,
      options: { newWindow: state.settings?.restoreInNewWindow }
    });
  } catch (err) {
    response = null;
  }

  if (!response || !response.success) {
    showToast('Restore failed. Your tabs are still saved.');
    return;
  }

  const openedIds = new Set(Array.isArray(response.openedIds) ? response.openedIds : []);
  if (!state.settings?.keepTabOnRestore && openedIds.size > 0) {
    await PinfoldStorage.removeRestoredTabs([...openedIds]);
  }

  await refreshData();
  const failedCount = Array.isArray(response.failedIds) ? response.failedIds.length : 0;
  showToast(
    failedCount > 0
     ? `Restored ${openedIds.size} ${pluralize(openedIds.size, 'tab')}. ${failedCount} ${pluralize(failedCount, 'tab')} could not be opened and ${failedCount === 1 ? 'was' : 'were'} kept.`
     : `Restored ${openedIds.size} ${pluralize(openedIds.size, 'tab')}`
  );
}

async function copyExportText(text, successMessage) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    showToast('Failed to copy');
    return;
  }
  showToast(successMessage);
}

function bindEventListeners() {
  // The quick nav items are plain divs, so give them the tree items' keyboard
  // activation; tabindex="0" in dashboard.html makes them reachable with Tab.
  for (const navId of ['navAllTabs', 'navFavorites']) {
    const navItem = document.getElementById(navId);
    if (navItem) setupTreeItemKeyboard(navItem);
  }

  document.getElementById('navAllTabs')?.addEventListener('click', () => {
    state.activeFilter = 'all';
    document.getElementById('currentViewTitle').textContent = 'All Tabs';
    renderDashboard();
  });

  document.getElementById('navFavorites')?.addEventListener('click', () => {
    state.activeFilter = 'favorites';
    document.getElementById('currentViewTitle').textContent = '⭐ Favorites';
    renderDashboard();
  });

  document.getElementById('btnNewRootFolder').addEventListener('click', async () => {
    const title = cleanFolderTitle(prompt('Enter folder name (e.g. Work, Reference, Projects):'));
    if (!title) return;
    await addRootFolder(title);
  });

  const searchInput = document.getElementById('searchInput');
  const btnClearSearch = document.getElementById('btnClearSearch');

  searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value.trim();
    btnClearSearch.classList.toggle('hidden', state.searchQuery.length === 0);
    renderDashboard();
  });

  btnClearSearch.addEventListener('click', () => {
    searchInput.value = '';
    state.searchQuery = '';
    btnClearSearch.classList.add('hidden');
    renderDashboard();
    searchInput.focus();
  });

  document.getElementById('btnResetSearch').addEventListener('click', () => {
    searchInput.value = '';
    state.searchQuery = '';
    btnClearSearch.classList.add('hidden');
    renderDashboard();
  });

  window.addEventListener('keydown', (e) => {
    const previewModal = document.getElementById('previewModal');
    const exportImportModal = document.getElementById('exportImportModal');
    const openModal = [previewModal, exportImportModal].find(modal => !modal.classList.contains('hidden'));
    if (e.key === 'Tab' && openModal) {
      keepFocusInModal(e, openModal);
      return;
    }
    const typingInField = e.target.closest && e.target.closest('input, textarea, select, [contenteditable]');
    if (!openModal && ((e.key === '/' && !typingInField) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) && document.activeElement !== searchInput) {
      e.preventDefault();
      searchInput.focus();
    } else if ((e.key === 'Delete' || (e.key === 'Backspace' && /Mac/i.test(navigator.platform))) &&
               !openModal && !typingInField && !e.repeat && getDeleteTargetGroupId()) {
      // Delete (or the Mac delete key) removes the sidebar item with focus, else the selected one
      e.preventDefault();
      deleteGroupFromSidebar(getDeleteTargetGroupId());
    } else if (e.key === 'Escape') {
      if (openModal === previewModal) {
        closePreviewModal();
      } else if (openModal === exportImportModal) {
        closeExportImportModal();
      } else if (searchInput === document.activeElement) {
        searchInput.blur();
      }
    }
  });

  document.getElementById('btnHeaderCollapseWindow').addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: 'COLLAPSE_TABS', options: { scope: 'ALL_IN_WINDOW' } });
  });

  document.getElementById('btnEmptyCollapseWindow').addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: 'COLLAPSE_TABS', options: { scope: 'ALL_IN_WINDOW' } });
  });

  document.getElementById('btnEmptyImport').addEventListener('click', () => {
    openExportImportModal('import-tab');
  });

  document.getElementById('themeToggleBtn').addEventListener('click', async () => {
    const current = document.body.dataset.theme;
    const nextTheme = current === 'dark' ? 'light' : 'dark';
    state.settings = await PinfoldStorage.updateSettings({ theme: nextTheme });
    applyTheme(nextTheme);
    showToast(`Theme: ${nextTheme === 'dark' ? 'Dark' : 'Light'}`);
  });

  document.getElementById('btnHeaderSettings').addEventListener('click', () => {
    if (chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else {
      window.open(chrome.runtime.getURL('options/options.html'));
    }
  });

  document.getElementById('btnViewList')?.addEventListener('click', async () => {
    if (state.viewMode === 'list') return;
    state.viewMode = 'list';
    updateViewModeButtons();
    state.settings = await PinfoldStorage.updateSettings({ viewMode: 'list' });
    renderGroupsList();
    markJustSavedRows();
    showToast('Switched to List view');
  });

  document.getElementById('btnViewCards')?.addEventListener('click', async () => {
    if (state.viewMode === 'cards') return;
    state.viewMode = 'cards';
    updateViewModeButtons();
    state.settings = await PinfoldStorage.updateSettings({ viewMode: 'cards' });
    renderGroupsList();
    markJustSavedRows();
    showToast('Switched to Cards view');
  });

  document.getElementById('sortSelect').addEventListener('change', async (e) => {
    const sortBy = VALID_SORT_ORDERS.has(e.target.value) ? e.target.value : 'newest';
    state.sortBy = sortBy;
    e.target.value = sortBy;
    renderDashboard();
    state.settings = await PinfoldStorage.updateSettings({ sortBy });
  });

  document.getElementById('btnRestoreAllEverywhere').addEventListener('click', handleRestoreAll);

  document.getElementById('btnDeleteAllUnlocked').addEventListener('click', async () => {
    const unlocked = state.groups.filter(g => !g.locked);
    if (unlocked.length === 0) {
      showToast('All groups are locked');
      return;
    }
    const isFiltered = state.activeFilter !== 'all' || Boolean(state.searchQuery);
    const scope = isFiltered ? ' in every folder, not just the ones shown here' : '';
    if (!confirm(`Delete all ${unlocked.length} unlocked ${pluralize(unlocked.length, 'group')}${scope}?`)) return;
    // Recomputed from storage inside the lock, so tabs saved while the dialog was open survive.
    const deletedCount = await PinfoldStorage.deleteUnlockedGroups();
    await refreshData();
    showToast(`${deletedCount} unlocked ${pluralize(deletedCount, 'group')} deleted`);
  });

  document.getElementById('btnOpenExportImport').addEventListener('click', () => {
    openExportImportModal('export-onetab');
  });
  document.getElementById('btnCloseModal').addEventListener('click', closeExportImportModal);
  document.getElementById('exportImportModal').addEventListener('click', (e) => {
    if (e.target.id === 'exportImportModal') closeExportImportModal();
  });

  document.getElementById('justSavedMoveSelect').addEventListener('change', async (e) => {
    const folder = state.folders.find(f => f.id === e.target.value);
    if (folder) await fileJustSavedGroups(folder.id, folder.title || 'Untitled folder');
  });
  document.getElementById('btnJustSavedNewFolder').addEventListener('click', async () => {
    const title = cleanFolderTitle(prompt('New folder name:', defaultFolderName('Tabs')));
    if (!title) return;
    const folder = await PinfoldStorage.addFolder(title);
    await fileJustSavedGroups(folder.id, folder.title);
  });
  document.getElementById('btnJustSavedDismiss').addEventListener('click', async () => {
    await PinfoldStorage.clearLastSave();
    state.lastSave = null;
    renderJustSavedBanner();
    document.querySelectorAll('#groupsContainer .just-saved').forEach(el => el.classList.remove('just-saved'));
  });

  document.getElementById('btnClosePreviewModal').addEventListener('click', closePreviewModal);
  document.getElementById('previewModal').addEventListener('click', (e) => {
    if (e.target.id === 'previewModal') closePreviewModal();
  });

  document.querySelectorAll('.modal-nav-tab').forEach(tabBtn => {
    tabBtn.addEventListener('click', () => {
      switchModalTab(tabBtn.dataset.tab);
    });
  });

  document.getElementById('btnCopyOneTab').addEventListener('click', async () => {
    const text = document.getElementById('exportOneTabTextarea').value;
    await copyExportText(text, 'Copied OneTab text');
  });

  document.getElementById('btnDownloadOneTab').addEventListener('click', () => {
    const text = document.getElementById('exportOneTabTextarea').value;
    ExportImport.downloadFile(`pinfold-export-${localDateStamp()}.txt`, text, 'text/plain');
  });

  document.getElementById('btnCopyMd').addEventListener('click', async () => {
    const text = document.getElementById('exportMdTextarea').value;
    await copyExportText(text, 'Copied Markdown');
  });

  document.getElementById('btnDownloadMd').addEventListener('click', () => {
    const text = document.getElementById('exportMdTextarea').value;
    ExportImport.downloadFile(`pinfold-export-${localDateStamp()}.md`, text, 'text/markdown');
  });

  document.getElementById('btnCopyJson').addEventListener('click', async () => {
    const text = document.getElementById('exportJsonTextarea').value;
    await copyExportText(text, 'Copied JSON');
  });

  document.getElementById('btnDownloadJson').addEventListener('click', () => {
    const text = document.getElementById('exportJsonTextarea').value;
    ExportImport.downloadFile(`pinfold-backup-${localDateStamp()}.json`, text, 'application/json');
  });

  document.getElementById('btnExecuteImport').addEventListener('click', async () => {
    const raw = document.getElementById('importInputTextarea').value;
    if (!raw.trim()) {
      showToast('Please paste content to import');
      return;
    }

    try {
      const result = ExportImport.parseImport(raw);
      const mode = document.querySelector('input[name="importMode"]:checked').value;

      if (mode === 'replace' && !confirm('Replace all current tabs?')) return;
      const { keptLocked } = await PinfoldStorage.importGroups(result.groups, mode);
      if (Array.isArray(result.folders) && result.folders.length > 0) {
        // Restored folders carry fresh ids: merge keeps the tree that is already there and
        // replace drops it, the same way importGroups treats the groups. A backup without
        // folders leaves the existing folders alone.
        await PinfoldStorage.importFolders(result.folders, mode);
      }

      await refreshData();
      closeExportImportModal();
      document.getElementById('importInputTextarea').value = '';
      const keptNote = keptLocked > 0
        ? ` ${keptLocked} locked ${pluralize(keptLocked, 'group was', 'groups were')} kept.`
        : '';
      showToast(`Imported ${result.totalTabs} ${pluralize(result.totalTabs, 'tab')}!${keptNote}`);
    } catch (err) {
      alert('Failed to import: ' + err.message);
    }
  });
  document.getElementById('btnChooseImportFile').addEventListener('click', () => {
    document.getElementById('importFileInput').click();
  });

  document.getElementById('importFileInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      showToast('That file is too large to import (max 20 MB)');
      return;
    }
    try {
      const contents = await file.text();
      document.getElementById('importInputTextarea').value = contents;
    } catch {
      showToast("Couldn't read that file. Try choosing it again.");
    }
  });
}

let modalReturnFocus = null;

function openExportImportModal(defaultTab = 'export-onetab') {
  modalReturnFocus = document.activeElement;
  const modal = document.getElementById('exportImportModal');
  modal.classList.remove('hidden');

  document.getElementById('exportOneTabTextarea').value = ExportImport.exportToOneTabFormat(state.groups);
  document.getElementById('exportMdTextarea').value = ExportImport.exportToMarkdown(state.groups);
  document.getElementById('exportJsonTextarea').value = ExportImport.exportToJSON(state.groups, state.folders);

  switchModalTab(defaultTab);

  if (defaultTab === 'import-tab') {
    document.getElementById('importInputTextarea').focus();
  } else {
    const activeTabBtn = document.querySelector('.modal-nav-tab.active');
    if (activeTabBtn) activeTabBtn.focus();
  }
}
function closeExportImportModal() {
  document.getElementById('exportImportModal').classList.add('hidden');
  if (modalReturnFocus && document.contains(modalReturnFocus)) {
    modalReturnFocus.focus();
  }
  modalReturnFocus = null;
}

// The elements of a container that can take keyboard focus, skipping disabled
// controls, hidden inputs and anything on an inactive modal panel.
function getFocusableElements(container) {
  return [...container.querySelectorAll('button, input, select, textarea, [tabindex]')].filter(el => {
    if (el.disabled || el.hidden) return false;
    const panel = el.closest ? el.closest('.modal-panel') : null;
    return !panel || panel.classList.contains('active');
  });
}

// Keeps Tab and Shift+Tab cycling inside the open dialog.
function keepFocusInModal(e, container) {
  const focusable = getFocusableElements(container);
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  if (e.shiftKey && (active === first || !container.contains(active))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (active === last || !container.contains(active))) {
    e.preventDefault();
    first.focus();
  }
}

function switchModalTab(targetTab) {
  document.querySelectorAll('.modal-nav-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === targetTab));
  document.getElementById('panelExportOneTab').classList.toggle('active', targetTab === 'export-onetab');
  document.getElementById('panelExportMd').classList.toggle('active', targetTab === 'export-md');
  document.getElementById('panelExportJson').classList.toggle('active', targetTab === 'export-json');
  document.getElementById('panelImport').classList.toggle('active', targetTab === 'import-tab');
}

function setupStorageListener() {
  let pendingTitleInput = null;
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local') return;
    if (changes[STORAGE_KEYS.SETTINGS]) {
      await loadSettingsAndApplyTheme();
      renderDashboard();
    }
    if (changes[STORAGE_KEYS.GROUPS] || changes[STORAGE_KEYS.FOLDERS] || changes[STORAGE_KEYS.LAST_SAVE]) {
      const titleInput = document.activeElement;
      if (titleInput?.classList.contains('group-title-text')) {
        if (pendingTitleInput !== titleInput) {
          pendingTitleInput = titleInput;
          titleInput.addEventListener('blur', () => {
            pendingTitleInput = null;
            refreshData();
          }, { once: true });
        }
        return;
      }
      refreshData();
    }
  });
}

function showToast(message) {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;

  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.2s ease';
    setTimeout(() => toast.remove(), 200);
  }, 2000);
}

function showHoverCard(tab, event) {
  const card = document.getElementById('tabHoverCard');
  if (!card) return;

  const domain = extractHostname(tab.url) || tab.url;
  const title = tab.title || tab.url || 'Untitled Tab';

  document.getElementById('hoverCardTitle').textContent = title;
  document.getElementById('hoverCardDomain').textContent = domain;

  const bodyEl = document.getElementById('hoverCardBody');
  card.classList.toggle('has-preview', !!tab.previewImage);
  if (tab.previewImage) {
    bodyEl.innerHTML = `<img src="${escapeHtml(tab.previewImage)}" alt="Tab preview" />`;
  } else {
    bodyEl.innerHTML = `
      <div class="hover-card-placeholder">
        ${createDomainFallbackBadge(domain)}
        <span class="hover-card-placeholder-domain">${escapeHtml(domain)}</span>
      </div>
    `;
  }

  card.classList.remove('hidden');
  updateHoverCardPosition(event);
}

function updateHoverCardPosition(e) {
  const card = document.getElementById('tabHoverCard');
  if (!card || card.classList.contains('hidden')) return;

  const cardWidth = card.offsetWidth || 270;
  const cardHeight = card.offsetHeight || 220;
  const offset = 14;

  let left = e.clientX + offset;
  let top = e.clientY + offset;

  if (left + cardWidth > window.innerWidth - 10) {
    left = e.clientX - cardWidth - offset;
  }

  if (top + cardHeight > window.innerHeight - 10) {
    top = e.clientY - cardHeight - offset;
  }

  card.style.left = `${Math.max(10, left)}px`;
  card.style.top = `${Math.max(10, top)}px`;
}

let previewModalOpener = null;

function openPreviewModal(tab, opener) {
  if (!tab.previewImage) return;
  const domain = extractHostname(tab.url) || tab.url;
  const title = tab.title || tab.url || 'Untitled Tab';
  document.getElementById('previewModalTitle').textContent = title;
  document.getElementById('previewModalDomain').textContent = domain;
  const img = document.getElementById('previewModalImage');
  img.src = tab.previewImage;
  img.alt = `Preview of ${title}`;
  previewModalOpener = opener || null;
  document.getElementById('previewModal').classList.remove('hidden');
  document.getElementById('btnClosePreviewModal').focus();
}

function closePreviewModal() {
  const modal = document.getElementById('previewModal');
  if (modal.classList.contains('hidden')) return;
  modal.classList.add('hidden');
  document.getElementById('previewModalImage').removeAttribute('src');
  if (previewModalOpener && previewModalOpener.isConnected) previewModalOpener.focus();
  previewModalOpener = null;
}

function hideHoverCard() {
  const card = document.getElementById('tabHoverCard');
  if (card) {
    card.classList.add('hidden');
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
