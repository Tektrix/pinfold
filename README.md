# Pinfold

A private, local-first tab manager for Chromium browsers. Free and open source.

[![Get Pinfold for Chrome](https://img.shields.io/badge/Chrome%20Web%20Store-Add%20to%20Chrome-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/pinfold-private-tab-manag/jicdahcnjncmdcblfmceljcobkgckope)
[![Get Pinfold for Edge](https://img.shields.io/badge/Edge%20Add--ons-Get%20it%20for%20Edge-0078D7?style=for-the-badge&logo=microsoftedge&logoColor=white)](https://microsoftedge.microsoft.com/addons/detail/pinfold-private-tab-man/bhmddgchhmnnckoifdapdlfdimegnnej)

Pinfold closes the tabs you are not using and keeps them in a searchable, folder-organized list, so you can reopen them later. Everything is stored in your browser on your device. Nothing is sent anywhere.

- **Private by design.** No servers, no account, no analytics. Pinfold makes no network requests.
- **Organized.** Save tabs straight into folders and subfolders, then search, sort, star and lock them.
- **Lighter browser.** Close tabs you aren't using, or put them to sleep without closing them.
- **Yours to keep.** Export and import OneTab-style text, Markdown or JSON at any time.

Works in Chrome, Edge, Brave and other Chromium-based browsers. *(A pinfold is a pen for rounding up strays.)*

**Website:** [pinfold.page](https://pinfold.page) · **Privacy policy:** [pinfold.page/privacy](https://pinfold.page/privacy) · **Latest version:** [release notes](https://github.com/Tektrix/pinfold/releases/latest) · [changelog](CHANGELOG.md) · **Contact:** [info@pinfold.page](mailto:info@pinfold.page)

[![Latest release](https://img.shields.io/github/v/release/Tektrix/pinfold?label=release)](https://github.com/Tektrix/pinfold/releases/latest)
[![Manifest V3](https://img.shields.io/badge/Chrome%20Extension-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/assets/cards-dark.png">
  <img src="site/assets/cards-light.png" alt="The Pinfold dashboard in cards view: saved tabs organized in nested folders, each shown as a card with a preview of the page.">
</picture>

---

## Features

**Saving tabs**
- Save tabs from the toolbar popup, the right-click menu, or keyboard shortcuts.
- Choose what to save: all tabs in the window, the current tab, tabs to the left, tabs to the right, or all tabs except the active one.
- Choose where to save from the popup: a recent folder, a new folder, or any other folder. Tabs saved without a folder can be filed from the dashboard right after saving, and an optional setting puts each Collapse All into its own new folder.
- Pinned tabs are left open by default (configurable).
- Excluded domains are never saved by the multi-tab actions. An entry like `example.com` matches that domain and its subdomains; an entry with a port, like `localhost:3000`, matches that host and port exactly.
- Incognito tabs are never saved.
- Sleep other tabs: free their memory without closing them. Chrome reloads a tab when you click it.
- "Skip Duplicate Tabs When Saving" (off by default, in Options) saves a page only once when the same URL is open in several tabs. The duplicate tabs are still closed.
- The toolbar icon shows a badge with the number of saved tabs.

**Dashboard**
- Nested folders and subfolders in a sidebar tree.
- List view and cards view.
- Search across tab titles, URLs and domains (case-insensitive substring match). Press <kbd>/</kbd> or <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>K</kbd> to focus the search box.
- Drag and drop to reorder tabs within a group, move tabs between groups, and move groups into folders.
- Star items to add them to the **Favorites** filter.
- Lock items to prevent them from being deleted.
- Rename tabs and folders with the pencil buttons; group titles can be edited inline.
- Sort by newest, oldest, most tabs, or name; the selected order is remembered across reloads.
- Restore one item, a group, or everything. By default, restored tabs are removed from the list; you can choose to keep them instead. Locked items are always kept.
- Dark, light, or system theme.

**Page previews (optional, off by default)**
- Turn on "Capture Page Previews" in Options to show thumbnails in cards view.
- Turning it on asks Chrome for the optional "access all sites" permission, which screenshot capture requires.
- While it is on, saving tabs briefly switches to each tab to capture a low-quality JPEG thumbnail. Thumbnails are stored locally only.
- Previews are never included in exports or backups. Options has a button to delete all stored previews.
- In cards view, hovering a card shows a larger preview. An expand button opens the full screenshot in a dialog. `Tab` and `Shift+Tab` keep focus inside it. Close it with `Esc`, the close button, or a click outside it.

**Memory estimate**
- The sidebar shows a rough estimate of memory freed, based on about 50 MB per saved tab. Extensions cannot measure the real memory a tab used, so treat this number as a ballpark, not a measurement.

---

## Privacy

- No analytics, telemetry, or tracking.
- No remote scripts, fonts, or CDNs. All code ships inside the extension.
- Saved tabs, folders and settings are stored only in `chrome.storage.local` on your device.
- Favicons are read from the browser's local favicon cache. Pinfold does not request anything from the websites you saved.

See [PRIVACY.md](PRIVACY.md) for the full privacy policy.

---

## Permissions

| Permission | Why it is needed |
|---|---|
| `tabs` | Read the titles and URLs of open tabs so they can be saved, and close or reopen tabs. |
| `storage` | Store saved tabs, folders and settings locally in `chrome.storage.local`. |
| `unlimitedStorage` | Lift the default local storage quota so large collections of saved tabs (and optional previews) fit. |
| `contextMenus` | Add the Pinfold entries to the right-click menu. |
| `favicon` | Show site icons from the browser's local favicon cache, without contacting websites. |
| `<all_urls>` (optional host permission) | Only requested if you turn on page previews. Chrome requires it for `captureVisibleTab`, the API that takes the thumbnail screenshot. Not granted at install. |

---

## Install

- **Microsoft Edge:** [Get Pinfold from Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/pinfold-private-tab-man/bhmddgchhmnnckoifdapdlfdimegnnej)
- **Chrome, Brave and other Chromium browsers:** [Get Pinfold from the Chrome Web Store](https://chromewebstore.google.com/detail/pinfold-private-tab-manag/jicdahcnjncmdcblfmceljcobkgckope)

**Load unpacked (for development):**

1. Clone the repository:
   ```bash
   git clone https://github.com/Tektrix/pinfold.git
   ```
2. Open the extensions page: `chrome://extensions` (Chrome, Brave) or `edge://extensions` (Edge).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the cloned folder (the one containing `manifest.json`).
5. Optionally pin the extension to the toolbar.

---

## Keyboard shortcuts

| Windows / Linux | macOS | Action |
|---|---|---|
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd> | <kbd>Command</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd> | Save all tabs in the current window |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> | <kbd>Command</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> | Save the current tab |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd> | <kbd>Command</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd> | Open the dashboard |

In the dashboard: <kbd>/</kbd> or <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>K</kbd> focuses search, <kbd>Esc</kbd> leaves the search box, closes the import/export dialog, or closes the page preview. Select a sidebar item and press <kbd>Delete</kbd> (the Delete key on Mac) to delete it.

The browser may not assign a suggested shortcut if another extension already uses it. You can change shortcuts at `chrome://extensions/shortcuts` (or `edge://extensions/shortcuts`).

---

## Import and export

Open **Import / Export** in the dashboard.

| Format | Export | Import | Notes |
|---|---|---|---|
| OneTab text | Yes | Yes | One `URL \| Title` per line; blank lines separate groups. Compatible with OneTab's import/export. |
| Markdown | Yes | Yes | `## Group` headings with `- [Title](URL)` links. Imports also accept a URL on its own line, optionally preceded by a `-` or `*` bullet. |
| JSON backup | Yes | Yes | Groups and tabs with their titles, URLs, dates and starred/locked/pinned flags. Also saves the folder tree, group placement, collapsed folders, and when each folder was created and last used. |

Options also has a **Download Full Backup (JSON)** button.

Imports can be merged with your existing tabs or replace them. Imported items get fresh ids, and only `http`, `https`, `ftp`, `file`, `chrome`, `edge` and `brave` URLs are accepted.

---

## Known limitations

- **Older JSON backups** without a folder tree put imported groups at the root. Folders saved without a collapse setting open expanded.
- **The memory number is an estimate** (about 50 MB per saved tab), not a measurement.
- **Previews slow down saving.** Chrome limits screenshots to about two per second, so saving many tabs with previews on takes a while, and you will see the tabs switch.
- **Search is substring matching**, not fuzzy search.
- **No sync.** Data stays in one browser profile on one device. Use export/import to move it.
- Excluded domains and the pinned-tab setting apply to the multi-tab actions. "Save the current tab" always saves the tab you asked for.
- Some browser-internal pages may refuse to reopen. Tabs that fail to open stay in your list.

---

## Development

There is no build step and no dependencies: plain JavaScript, HTML and CSS. Edit the files and click the reload icon in `chrome://extensions`.

```
manifest.json
background/service_worker.js   Context menus, shortcuts, saving and restoring tabs, preview capture, badge
dashboard/                     Dashboard page: folders, views, search, drag and drop, import/export dialog
popup/                         Toolbar popup with the save actions
options/                       Settings page
utils/storage.js               chrome.storage.local wrapper, settings defaults, URL safety checks
utils/export_import.js         OneTab, Markdown and JSON export and import parsing
utils/groups.js                Group display name and sorting helpers (getGroupDisplayName, compareGroups)
utils/icons.js                 Inline SVG icons and small helpers
icons/                         Extension icons (16, 32, 48, 128 px)
generate_icons.js              Script that regenerates the PNG icons
scripts/package.js             Builds dist/pinfold-<version>.zip for the Chrome Web Store and Edge Add-ons
scripts/build-privacy-page.js  Builds site/privacy.html from PRIVACY.md
site/                          Static landing and privacy site (served at pinfold.page)
store/                         Chrome Web Store and Edge Add-ons listing text, promo tiles, and screenshots
test_pinfold.js                Validation script (manifest, icons, network isolation, parsers)
tests/                         Unit tests (node:test)
```

Run the test suite with Node.js:

```bash
npm test
```

This runs both the validation script and the unit test suite:

```bash
node test_pinfold.js
node --test "tests/*.test.js"
```

`npm run package` builds the store zip in `dist/`.

The website in `site/` is static and is served at [pinfold.page](https://pinfold.page) by Cloudflare (`wrangler.jsonc`). After changing `PRIVACY.md`, run `npm run build:site` to regenerate `site/privacy.html`. Maintainers deploy the site with `npx wrangler deploy`.

---

## Contributing

If Pinfold is useful to you, a ⭐ on this repository helps other people find it.

Issues and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) for setup, tests and the rules the code follows.

- New here? Pick an issue labeled [good first issue](https://github.com/Tektrix/pinfold/labels/good%20first%20issue).
- Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
- Found a security problem? Report it privately as described in [SECURITY.md](SECURITY.md), not in a public issue.

---

## License

[MIT](LICENSE)
