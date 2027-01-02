const ExportImport = {
  _pluralize(count, singular, plural = singular + 's') {
    const fn = typeof pluralize === 'function'
      ? pluralize
      : require('./storage.js').pluralize;
    return fn(count, singular, plural);
  },

  MAX_IMPORT_CHARS: 20 * 1024 * 1024,
  MAX_IMPORT_TABS: 100000,
  MAX_TITLE_LENGTH: 1000,
  MAX_URL_LENGTH: 8192,
  MAX_TAGS: 50,
  MAX_TAG_LENGTH: 100,

  exportToJSON(groups, folders = []) {
    const payload = {
      app: 'Pinfold',
      version: 1,
      exportedAt: new Date().toISOString(),
      groupCount: groups.length,
      tabCount: groups.reduce((acc, g) => acc + (g.tabs ? g.tabs.length : 0), 0),
      // Folders travel with the backup: without them a restore drops the tree and files every group at the root.
      folders: (folders || []).map(f => ({
        id: f.id,
        title: f.title,
        parentId: f.parentId || null,
        collapsed: !!f.collapsed,
        createdAt: f.createdAt,
        lastUsedAt: f.lastUsedAt
      })),
      // Explicit field lists: stored tabs may carry previewImage screenshots that must not leak into backups
      groups: groups.map(g => ({
        id: g.id,
        title: g.title,
        folderId: g.folderId || null,
        createdAt: g.createdAt,
        locked: !!g.locked,
        starred: !!g.starred,
        tags: Array.isArray(g.tags) ? g.tags : [],
        tabs: (g.tabs || []).map(t => ({
          id: t.id,
          title: t.title,
          url: t.url,
          pinned: !!t.pinned,
          createdAt: t.createdAt
        }))
      }))
    };
    return JSON.stringify(payload, null, 2);
  },

  exportToMarkdown(groups) {
    let md = `# Pinfold Saved Tabs Export\n*Exported on ${new Date().toLocaleString()}*\n\n`;

    groups.forEach((group) => {
      // "Untitled" is what the importer turns back into an empty title, so a round trip
      // restores the group's unset name instead of baking in a number.
      const groupName = group.title ? String(group.title).replace(/[\r\n]+/g, ' ') : 'Untitled';
      const dateStr = new Date(group.createdAt).toLocaleDateString();
      const tabCount = group.tabs ? group.tabs.length : 0;

      md += `## ${groupName} (${tabCount} ${this._pluralize(tabCount, 'tab')}) - ${dateStr}\n`;
      if (group.tags && group.tags.length > 0) {
        md += `*Tags: ${group.tags.map(t => `#${t}`).join(', ')}*\n`;
      }
      md += `\n`;

      (group.tabs || []).forEach((tab) => {
        // Backslashes and brackets are escaped so a bracket can't end the link text early; the importer undoes it.
        const title = String(tab.title || 'Untitled Tab').replace(/[\r\n]+/g, ' ').replace(/[\\\[\]]/g, '\\$&');
        // A %28/%29 already in the URL gets one extra "25" so the importer can tell it from the escapes added here.
        const url = String(tab.url || '#').replace(/%((?:25)*)(2[89])/gi, '%$125$2').replace(/\(/g, '%28').replace(/\)/g, '%29');
        md += `- [${title}](${url})\n`;
      });

      md += `\n---\n\n`;
    });

    return md.trim();
  },

  exportToOneTabFormat(groups) {
    const groupBlocks = groups.map((group) => {
      const lines = (group.tabs || []).map((tab) => {
        const title = tab.title ? ` | ${String(tab.title).replace(/[\r\n]+/g, ' ')}` : '';
        return `${tab.url}${title}`;
      });
      return lines.join('\n');
    });

    return groupBlocks.filter(b => b.trim().length > 0).join('\n\n');
  },

  parseImport(rawContent) {
    if (typeof rawContent !== 'string' || !rawContent.trim()) {
      throw new Error('Import content cannot be empty.');
    }
    if (rawContent.length > this.MAX_IMPORT_CHARS) {
      throw new Error('Import content is too large (maximum 20 MB).');
    }

    const result = this._parseByFormat(rawContent.trim());
    // An import that yields nothing must never reach storage: in Replace mode it would
    // wipe every saved tab.
    if (result.totalTabs === 0) {
      throw new Error('No valid tabs were found to import. Nothing was changed.');
    }
    return result;
  },

  _parseByFormat(trimmed) {
    // A Markdown link may start with '[' too. Other JSON-shaped input must
    // stay on the JSON path so a damaged backup cannot import as text.
    const firstLine = trimmed.split(/\r?\n/, 1)[0];
    const startsWithMarkdownLink = firstLine.startsWith('[') && this._extractMarkdownLink(firstLine);
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch (e) {
        if (!startsWithMarkdownLink) {
          throw new Error('This looks like a JSON backup, but it could not be read. It may be incomplete or damaged. Nothing was changed.');
        }
      }
      if (parsed && (parsed.app === 'Tabi' || parsed.app === 'Pinfold') && Array.isArray(parsed.groups)) {
        const { folders, map } = this._sanitizeImportedFolders(parsed.folders);
        const groups = this._sanitizeImportedGroups(parsed.groups, map);
        return { groups, folders, format: 'pinfold_json', totalTabs: this._countTabs(groups) };
      }
      if (Array.isArray(parsed)) {
        const groups = this._sanitizeImportedGroups(parsed);
        return { groups, folders: [], format: 'json_array', totalTabs: this._countTabs(groups) };
      }
      if (parsed !== undefined) throw new Error('This JSON is not a Pinfold backup. Nothing was changed.');
    }

    const hasMarkdownLink = /^\s*(?:(?:[-*]|\d+\.)\s*)?\[/m.test(trimmed) && trimmed.includes('](');
    if (trimmed.includes('## ') || hasMarkdownLink) {
      const mdGroups = this._parseMarkdown(trimmed);
      if (mdGroups.length > 0) {
        return {
          groups: mdGroups,
          folders: [],
          format: 'markdown',
          totalTabs: this._countTabs(mdGroups)
        };
      }
    }

    const textGroups = this._parseOneTabText(trimmed);
    return {
      groups: textGroups,
      folders: [],
      format: 'onetab_text',
      totalTabs: this._countTabs(textGroups)
    };
  },

  _newId(prefix) {
    const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
    if (c && typeof c.randomUUID === 'function') {
      return prefix + c.randomUUID();
    }
    return prefix + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 11) + Math.random().toString(36).slice(2, 11);
  },

  _isSafeUrl(url) {
    if (!this._safeUrlFn) {
      this._safeUrlFn = typeof isSafeTabUrl === 'function' ? isSafeTabUrl : require('./storage.js').isSafeTabUrl;
    }
    return this._safeUrlFn(url);
  },

  _cleanTitle(value) {
    let s = '';
    if (typeof value === 'string') s = value;
    else if (typeof value === 'number' && Number.isFinite(value)) s = String(value);
    return s.trim().slice(0, this.MAX_TITLE_LENGTH);
  },

  _cleanUrl(value) {
    if (typeof value !== 'string') return null;
    const url = value.trim();
    if (!url || url.length > this.MAX_URL_LENGTH || !this._isSafeUrl(url)) return null;
    return url;
  },

  _cleanTimestamp(value) {
    return (typeof value === 'number' && Number.isFinite(value)) ? value : Date.now();
  },

  _cleanTags(value) {
    if (!Array.isArray(value)) return ['imported'];
    return value
      .filter(t => typeof t === 'string' && t.trim().length > 0)
      .map(t => t.trim().slice(0, this.MAX_TAG_LENGTH))
      .slice(0, this.MAX_TAGS);
  },

  // Every tab from every format passes through here; returns null for tabs that must be dropped
  _buildTab(title, url, pinned, createdAt) {
    const cleanUrl = this._cleanUrl(url);
    if (!cleanUrl) return null;
    return {
      id: this._newId('tab_'),
      title: this._cleanTitle(title) || cleanUrl.slice(0, this.MAX_TITLE_LENGTH),
      url: cleanUrl,
      pinned: pinned === true,
      createdAt: this._cleanTimestamp(createdAt)
    };
  },

  _buildGroup(title, fallbackTitle, extra) {
    return {
      id: this._newId('import_'),
      title: this._cleanTitle(title) || fallbackTitle,
      createdAt: this._cleanTimestamp(extra && extra.createdAt),
      locked: !!(extra && extra.locked === true),
      starred: !!(extra && extra.starred === true),
      tags: extra && 'tags' in extra ? this._cleanTags(extra.tags) : ['imported'],
      tabs: []
    };
  },

  _checkTabLimit(count) {
    if (count > this.MAX_IMPORT_TABS) {
      throw new Error(`Import contains too many tabs (maximum ${this.MAX_IMPORT_TABS}).`);
    }
  },

  _assignGroupOrderTimestamps(groups) {
    const now = Date.now();
    groups.forEach((group, idx) => {
      group.createdAt = now - idx;
    });
  },

  _extractMarkdownLink(line) {
    // Titles may hold backslash escapes (\[ \] \\). A line the escape-aware pattern can't read, such as
    // an older export whose title ends in a lone backslash, falls back to the plain pattern.
    const m = line.match(/^(?:(?:[-*]|\d+\.)\s*)?\[((?:\\.|[^\]\\])*)\]\(/) || line.match(/^(?:(?:[-*]|\d+\.)\s*)?\[([^\]]*)\]\(/);
    if (!m) {
      const plain = line.match(/^(?:(?:[-*]|\d+\.)\s+)?([a-z][a-z0-9+.-]*:\/\/\S+)$/i);
      return plain ? { title: '', url: plain[1] } : null;
    }
    let depth = 0;
    let end = -1;
    for (let i = m[0].length; i < line.length; i++) {
      const ch = line[i];
      if (ch === '(') depth++;
      else if (ch === ')') {
        if (depth === 0) { end = i; break; }
        depth--;
      }
    }
    if (end === -1) return null;
    const url = line.slice(m[0].length, end).trim().replace(/%((?:25)*)(2[89])/gi, (m, p, d) => (p ? '%' + p.slice(2) + d : (d === '28' ? '(' : ')')));
    return { title: m[1].replace(/\\([\\\[\]])/g, '$1').trim(), url };
  },

  _parseTagsLine(line) {
    const m = line.match(/^\*Tags:\s*(.*)\*$/);
    if (!m) return null;
    const tags = m[1].split(',')
      .map(t => t.trim().replace(/^#/, ''))
      .filter(t => t.length > 0);
    return tags.length > 0 ? this._cleanTags(tags) : null;
  },

  _parseMarkdown(mdText) {
    const groups = [];
    const lines = mdText.split(/\r?\n/);
    let currentGroup = null;
    let tabCount = 0;

    const finalizeGroup = () => {
      if (currentGroup && currentGroup.tabs.length > 0) {
        groups.push(currentGroup);
      }
      currentGroup = null;
    };

    lines.forEach((line) => {
      const trimmed = line.trim();

      if (trimmed.startsWith('## ') || trimmed.startsWith('### ')) {
        finalizeGroup();
        const rawHeader = trimmed.replace(/^#+\s*/, '');
        // Strip only the exporter's own trailing "(N tabs) - date"; a "(N tabs)" inside the title stays.
        const ownSuffix = /\s*\(\d+\s*tabs?\)\s*-\s*[^()]*$/i;
        const headerText = (ownSuffix.test(rawHeader)
          ? rawHeader.replace(ownSuffix, '')
          : rawHeader.replace(/\s*\(\d+\s*tabs?\).*$/i, '')).trim();
        // Exports write "Untitled" for a group whose name was never set; keep that group
        // untitled rather than naming it after the placeholder.
        currentGroup = headerText === 'Untitled'
          ? this._buildGroup('', '')
          : this._buildGroup(headerText, 'Imported Group');
        return;
      }

      if (currentGroup) {
        const tags = this._parseTagsLine(trimmed);
        if (tags) {
          currentGroup.tags = tags;
          return;
        }
      }

      const link = this._extractMarkdownLink(trimmed);
      if (link) {
        const tab = this._buildTab(link.title, link.url);
        if (!tab) return;
        this._checkTabLimit(++tabCount);
        if (!currentGroup) {
          currentGroup = this._buildGroup('Imported Markdown Tabs', 'Imported Markdown Tabs');
        }
        currentGroup.tabs.push(tab);
      }
    });

    finalizeGroup();
    this._assignGroupOrderTimestamps(groups);
    return groups;
  },

  _parseOneTabText(text) {
    const blocks = text.split(/\n\s*\n+/);
    const groups = [];
    let tabCount = 0;

    blocks.forEach((block, bIdx) => {
      const lines = block.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
      if (lines.length === 0) return;

      const tabs = [];
      lines.forEach((line) => {
        let url = '';
        let title = '';

        // OneTab writes "URL | Title"; split on the first " | " so URLs containing '|' survive
        const sep = line.indexOf(' | ');
        if (sep !== -1) {
          url = line.slice(0, sep).trim();
          title = line.slice(sep + 3).trim();
        } else if (!/\s/.test(line) && this._isSafeUrl(line)) {
          url = line;
        } else if (line.includes('|')) {
          const pipe = line.indexOf('|');
          url = line.slice(0, pipe).trim();
          title = line.slice(pipe + 1).trim();
        } else {
          const urlMatch = line.match(/([a-z][a-z0-9+.-]*:\/\/\S+)/i);
          if (urlMatch) {
            url = urlMatch[1];
            title = line.replace(url, '').trim();
          }
        }

        const tab = this._buildTab(title, url);
        if (tab) {
          this._checkTabLimit(++tabCount);
          tabs.push(tab);
        }
      });

      if (tabs.length > 0) {
        // A one-tab block is a single saved tab: leave it untitled so the dashboard shows the page
        // title, the same as JSON import does (see _sanitizeImportedGroups).
        const group = tabs.length === 1
          ? this._buildGroup('', '')
          : this._buildGroup(blocks.length > 1 ? `Imported Group ${bIdx + 1}` : 'Imported Tabs', 'Imported Tabs');
        group.tabs = tabs;
        groups.push(group);
      }
    });

    this._assignGroupOrderTimestamps(groups);
    return groups;
  },

  // Folders are re-created with fresh ids so an import can never collide with a folder that
  // already exists; the returned map translates the backup's ids to the new ones, and a folder
  // whose parent is missing from the backup lands at the root.
  _sanitizeImportedFolders(folders) {
    const list = Array.isArray(folders) ? folders : [];
    const map = new Map();
    list.forEach((f) => {
      if (!f || typeof f !== 'object') return;
      if (typeof f.id !== 'string' || f.id.length === 0 || map.has(f.id)) return;
      map.set(f.id, this._newId('import_folder_'));
    });
    const result = [];
    const seen = new Set();
    list.forEach((f) => {
      if (!f || typeof f !== 'object') return;
      if (typeof f.id !== 'string' || !map.has(f.id)) return;
      const id = map.get(f.id);
      if (seen.has(id)) return;
      seen.add(id);
      const parentId = (typeof f.parentId === 'string' && f.parentId !== f.id && map.has(f.parentId))
        ? map.get(f.parentId)
        : null;
      const folder = {
        id,
        title: this._cleanTitle(f.title) || 'Imported folder',
        parentId,
        collapsed: f.collapsed === true,
        createdAt: this._cleanTimestamp(f.createdAt)
      };
      if (Number.isFinite(f.lastUsedAt)) folder.lastUsedAt = f.lastUsedAt;
      result.push(folder);
    });
    // A parent cycle (A under B, B under A) has no root, so the dashboard tree
    // would never show those folders. Root one folder in each cycle instead.
    const byId = new Map(result.map(f => [f.id, f]));
    result.forEach((folder) => {
      const seen = new Set();
      let current = folder;
      while (current.parentId && byId.has(current.parentId)) {
        if (seen.has(current.id)) {
          current.parentId = null;
          break;
        }
        seen.add(current.id);
        current = byId.get(current.parentId);
      }
    });
    return { folders: result, map };
  },

  _sanitizeImportedGroups(groups, folderMap) {
    const result = [];
    let tabCount = 0;
    groups.forEach((g) => {
      if (!g || typeof g !== 'object' || !Array.isArray(g.tabs)) return;
      // Groups saved from the browser have no title; the dashboard names them after
      // their tab, so keep them untitled instead of baking in "Imported Group N".
      const group = this._buildGroup(g.title, '', g);
      // A group whose folder is not in the backup comes back at the root.
      group.folderId = (folderMap && typeof g.folderId === 'string') ? (folderMap.get(g.folderId) || null) : null;
      g.tabs.forEach((t) => {
        if (!t || typeof t !== 'object') return;
        const tab = this._buildTab(t.title, t.url, t.pinned, t.createdAt);
        if (!tab) return;
        this._checkTabLimit(++tabCount);
        group.tabs.push(tab);
      });
      if (group.tabs.length > 0) result.push(group);
    });
    return result;
  },

  _countTabs(groups) {
    return groups.reduce((acc, g) => acc + (g.tabs ? g.tabs.length : 0), 0);
  },

  downloadFile(filename, content, mimeType = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 200);
  }
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { ExportImport };
} else {
  globalThis.ExportImport = ExportImport;
}
