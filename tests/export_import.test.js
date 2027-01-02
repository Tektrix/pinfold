const test = require('node:test');
const assert = require('node:assert');
const { ExportImport } = require('../utils/export_import.js');
const { compareGroups } = require('../utils/groups.js');
const { sortFoldersByRecentUse } = require('../utils/storage.js');

const backup = (groups, app = 'Pinfold') => JSON.stringify({ app, version: 1, groups });

const sampleGroups = () => [
  {
    id: 'grp_1', title: 'Docs', createdAt: 1720000000000, locked: true, starred: true,
    tags: ['react'], folderId: 'f1', secret: 'x',
    tabs: [
      {
        id: 't1', title: 'React', url: 'https://react.dev/blog', pinned: true, createdAt: 1720000000000,
        favIconUrl: 'https://evil.example/fav.png', previewImage: 'data:image/jpeg;base64,AAAA', memoryBytes: 123456
      },
      { id: 't2', title: 'Wiki', url: 'https://en.wikipedia.org/wiki/Foo_(bar)', pinned: false, createdAt: 1720000000000 }
    ]
  },
  {
    id: 'grp_2', title: 'Pipes', createdAt: 1720000100000, tags: [],
    tabs: [{ id: 't3', title: 'Pipe URL', url: 'https://example.com/a|b?q=1|2', createdAt: 1720000100000 }]
  }
];

const allTabs = (groups) => groups.flatMap(g => g.tabs);

test('malicious ids are replaced with fresh ids', () => {
  const evil = 'x"></div><iframe src=javascript:alert(1)>';
  const res = ExportImport.parseImport(backup([{ id: evil, title: 'G', tabs: [{ id: evil, title: 'T', url: 'https://a.com' }] }]));
  assert.strictEqual(res.groups.length, 1);
  assert.notStrictEqual(res.groups[0].id, evil);
  assert.notStrictEqual(res.groups[0].tabs[0].id, evil);
  assert.match(res.groups[0].id, /^[\w-]+$/);
  assert.match(res.groups[0].tabs[0].id, /^[\w-]+$/);
});

test('duplicate ids become unique', () => {
  const g = { id: 'same', title: 'G', tabs: [{ id: 'dup', url: 'https://a.com' }, { id: 'dup', url: 'https://b.com' }] };
  const res = ExportImport.parseImport(backup([g, { ...g }]));
  const groupIds = res.groups.map(x => x.id);
  const tabIds = allTabs(res.groups).map(t => t.id);
  assert.strictEqual(new Set(groupIds).size, 2);
  assert.strictEqual(new Set(tabIds).size, 4);
});

test('dangerous URL schemes are dropped from JSON imports', () => {
  const res = ExportImport.parseImport(backup([
    {
      title: 'Mixed', tabs: [
        { title: 'ok', url: 'https://ok.com' },
        { title: 'js', url: 'javascript:alert(1)' },
        { title: 'data', url: 'data:text/html,<script>alert(1)</script>' },
        { title: 'blob', url: 'blob:https://x.com/123' },
        { title: 'junk', url: 'not a url' }
      ]
    },
    { title: 'AllBad', tabs: [{ url: 'JavaScript:alert(1)' }] }
  ]));
  assert.strictEqual(res.groups.length, 1, 'group with only bad URLs is dropped');
  assert.deepStrictEqual(allTabs(res.groups).map(t => t.url), ['https://ok.com']);
  assert.strictEqual(res.totalTabs, 1);
});

test('dangerous URL schemes are dropped from Markdown imports', () => {
  const md = '## Group (3 tabs)\n\n- [ok](https://ok.com)\n- [js](javascript:alert(1))\n- [data](data:text/html,hi)\n- [blob](blob:https://x.com/1)';
  const res = ExportImport.parseImport(md);
  assert.strictEqual(res.format, 'markdown');
  assert.deepStrictEqual(allTabs(res.groups).map(t => t.url), ['https://ok.com']);
});

test('Markdown keeps plain URLs and titled links in the same group in file order', () => {
  const md = [
    '## Work',
    '- [Docs](https://docs.example.com)',
    '- https://example.com/report',
    '* https://example.com/wiki_(draft)',
    'https://example.com/notes'
  ].join('\n');
  const res = ExportImport.parseImport(md);
  assert.strictEqual(res.format, 'markdown');
  assert.strictEqual(res.groups.length, 1);
  assert.strictEqual(res.groups[0].title, 'Work');
  assert.strictEqual(res.totalTabs, 4);
  const tabs = res.groups[0].tabs;
  assert.deepStrictEqual(tabs.map(t => t.url), [
    'https://docs.example.com',
    'https://example.com/report',
    'https://example.com/wiki_(draft)',
    'https://example.com/notes'
  ]);
  assert.strictEqual(tabs[0].title, 'Docs');
  assert.strictEqual(tabs[1].title, tabs[1].url);
});

test('Markdown ignores prose, annotated URLs and unsafe plain links', () => {
  const md = [
    '- [Docs](https://docs.example.com)',
    'See https://example.com for details',
    '* https://example.com/report is still a draft',
    '- javascript:alert(1)',
    'blob://example.com/unsafe',
    '- https://example.com/keep'
  ].join('\n');
  const res = ExportImport.parseImport(md);
  assert.deepStrictEqual(allTabs(res.groups).map(t => t.url), [
    'https://docs.example.com', 'https://example.com/keep'
  ]);
});

test('Markdown lists using * bullets without a heading import cleanly', () => {
  const md = '* [Example](https://example.com)\n* [MDN](https://developer.mozilla.org/docs)';
  const res = ExportImport.parseImport(md);
  assert.strictEqual(res.format, 'markdown');
  assert.deepStrictEqual(allTabs(res.groups).map(t => t.title), ['Example', 'MDN']);
  assert.deepStrictEqual(allTabs(res.groups).map(t => t.url), [
    'https://example.com',
    'https://developer.mozilla.org/docs'
  ]);
});

test('dangerous URL schemes are dropped from OneTab imports', () => {
  const text = 'https://ok.com | OK\njavascript:alert(1) | JS\ndata:text/html,hi | Data\nblob:https://x.com/1 | Blob\n\njavascript:alert(2) | only bad';
  const res = ExportImport.parseImport(text);
  assert.strictEqual(res.format, 'onetab_text');
  assert.strictEqual(res.groups.length, 1);
  assert.deepStrictEqual(allTabs(res.groups).map(t => t.url), ['https://ok.com']);
});

test('OneTab blocks with one tab import untitled, blocks with several tabs keep a name', () => {
  const text = 'https://a.com | A\n\nhttps://b.com | B\n\nhttps://c.com | C\nhttps://d.com | D';
  const res = ExportImport.parseImport(text);
  assert.strictEqual(res.format, 'onetab_text');
  assert.deepStrictEqual(res.groups.map(g => g.title), ['', '', 'Imported Group 3']);
  assert.deepStrictEqual(allTabs(res.groups).map(t => t.title), ['A', 'B', 'C', 'D']);
});

test('a single OneTab block keeps its name only when it has several tabs', () => {
  assert.strictEqual(ExportImport.parseImport('https://a.com | A').groups[0].title, '');
  assert.strictEqual(ExportImport.parseImport('https://a.com | A\nhttps://b.com | B').groups[0].title, 'Imported Tabs');
});

test('single saved tabs survive a OneTab export and import without a group name', () => {
  const saved = [
    { id: 'g1', title: '', createdAt: 1720000000000, tabs: [{ id: 't1', title: 'React', url: 'https://react.dev/', createdAt: 1720000000000 }] },
    { id: 'g2', title: '', createdAt: 1720000000000, tabs: [{ id: 't2', title: 'Wiki', url: 'https://en.wikipedia.org/', createdAt: 1720000000000 }] }
  ];
  const res = ExportImport.parseImport(ExportImport.exportToOneTabFormat(saved));
  assert.deepStrictEqual(res.groups.map(g => g.title), ['', '']);
});

test('non-string fields are coerced or dropped without throwing', () => {
  const res = ExportImport.parseImport(backup([
    {
      title: { evil: true }, createdAt: 'yesterday', locked: 'false', starred: 1, tags: ['ok', 5, null, { a: 1 }],
      tabs: [
        { title: 12345, url: 'https://num-title.com', createdAt: NaN },
        { title: ['arr'], url: 'https://arr-title.com' },
        { title: 'obj url', url: { href: 'https://x.com' } },
        { title: 'num url', url: 42 },
        null,
        'string-tab'
      ]
    },
    null,
    { title: 'no tabs' }
  ]));
  assert.strictEqual(res.groups.length, 1);
  const g = res.groups[0];
  assert.strictEqual(typeof g.title, 'string');
  assert.ok(Number.isFinite(g.createdAt));
  assert.strictEqual(g.locked, false);
  assert.strictEqual(g.starred, false);
  assert.deepStrictEqual(g.tags, ['ok']);
  assert.strictEqual(g.tabs.length, 2);
  assert.strictEqual(g.tabs[0].title, '12345');
  assert.strictEqual(g.tabs[1].title, 'https://arr-title.com');
  g.tabs.forEach(t => {
    assert.strictEqual(typeof t.title, 'string');
    assert.strictEqual(typeof t.url, 'string');
    assert.ok(Number.isFinite(t.createdAt));
  });
});

test('long titles are capped and overlong URLs dropped', () => {
  const res = ExportImport.parseImport(backup([{
    title: 'G', tabs: [
      { title: 'a'.repeat(5000), url: 'https://ok.com' },
      { title: 'long', url: 'https://x.com/' + 'a'.repeat(9000) }
    ]
  }]));
  assert.strictEqual(res.totalTabs, 1);
  assert.strictEqual(res.groups[0].tabs[0].title.length, 1000);
});

test('previewImage, memoryBytes and favIconUrl are not exported', () => {
  const json = ExportImport.exportToJSON(sampleGroups());
  assert.ok(!json.includes('previewImage'));
  assert.ok(!json.includes('memoryBytes'));
  assert.ok(!json.includes('favIconUrl'));
  assert.ok(!json.includes('secret'));
  const parsed = JSON.parse(json);
  assert.strictEqual(parsed.app, 'Pinfold');
  assert.deepStrictEqual(Object.keys(parsed.groups[0]).sort(), ['createdAt', 'folderId', 'id', 'locked', 'starred', 'tabs', 'tags', 'title']);
  assert.deepStrictEqual(Object.keys(parsed.groups[0].tabs[0]).sort(), ['createdAt', 'id', 'pinned', 'title', 'url']);
});

test('previewImage, memoryBytes and favIconUrl are not imported', () => {
  const res = ExportImport.parseImport(backup(sampleGroups()));
  allTabs(res.groups).forEach(t => {
    assert.ok(!('previewImage' in t));
    assert.ok(!('memoryBytes' in t));
    assert.ok(!('favIconUrl' in t));
  });
});

test('JSON export -> import round trip keeps titles, urls and flags', () => {
  const src = sampleGroups();
  const res = ExportImport.parseImport(ExportImport.exportToJSON(src));
  assert.strictEqual(res.format, 'pinfold_json');
  assert.deepStrictEqual(res.groups.map(g => g.title), src.map(g => g.title));
  assert.deepStrictEqual(allTabs(res.groups).map(t => [t.title, t.url]), allTabs(src).map(t => [t.title, t.url]));
  assert.strictEqual(res.groups[0].locked, true);
  assert.strictEqual(res.groups[0].starred, true);
  assert.strictEqual(res.groups[0].tabs[0].pinned, true);
  assert.strictEqual(res.groups[0].createdAt, 1720000000000);
});

test('untitled groups stay untitled after a JSON round trip', () => {
  const src = [
    { id: 'g1', title: '', tabs: [{ id: 't1', title: 'React', url: 'https://react.dev/' }] },
    { id: 'g2', tabs: [{ id: 't2', title: 'Wiki', url: 'https://en.wikipedia.org/' }] }
  ];
  const res = ExportImport.parseImport(ExportImport.exportToJSON(src));
  assert.deepStrictEqual(res.groups.map(g => g.title), ['', '']);
});

test('Pinfold-branded backups are accepted', () => {
  const res = ExportImport.parseImport(backup([{ title: 'G', tabs: [{ url: 'https://a.com' }] }], 'Pinfold'));
  assert.strictEqual(res.format, 'pinfold_json');
  assert.strictEqual(res.totalTabs, 1);
});

test('Markdown export -> import keeps square brackets and backslashes in tab titles', () => {
  const src = [{
    id: 'g1',
    title: 'Work',
    createdAt: 1720000000000,
    tabs: [
      { id: 't1', title: '[Draft] Q4 [v2] plan', url: 'https://example.com/q4' },
      { id: 't2', title: 'Path C:\\temp\\', url: 'https://example.com/path' },
      { id: 't3', title: 'Back\\[slash] mix', url: 'https://example.com/mix' }
    ]
  }];
  const markdown = ExportImport.exportToMarkdown(src);
  assert.ok(markdown.includes('- [\\[Draft\\] Q4 \\[v2\\] plan](https://example.com/q4)'));
  const res = ExportImport.parseImport(markdown);
  assert.deepStrictEqual(
    res.groups[0].tabs.map(t => t.title),
    ['[Draft] Q4 [v2] plan', 'Path C:\\temp\\', 'Back\\[slash] mix']
  );
});

test('Markdown exports written before brackets were escaped still import', () => {
  const res = ExportImport.parseImport([
    '## Old (2 tabs) - 1/1/2024',
    '',
    '- [Draft Q4 plan](https://example.com/q4)',
    '- [Ends in a backslash\\](https://example.com/bs)'
  ].join('\n'));
  assert.deepStrictEqual(
    res.groups[0].tabs.map(t => [t.title, t.url]),
    [['Draft Q4 plan', 'https://example.com/q4'], ['Ends in a backslash\\', 'https://example.com/bs']]
  );
});

test('Markdown URL with parentheses round-trips', () => {
  const md = ExportImport.exportToMarkdown(sampleGroups());
  assert.ok(md.includes('(https://en.wikipedia.org/wiki/Foo_%28bar%29)'));
  const res = ExportImport.parseImport(md);
  assert.ok(allTabs(res.groups).some(t => t.url === 'https://en.wikipedia.org/wiki/Foo_(bar)' && t.title === 'Wiki'));
});

test('Markdown export -> import round trip preserves group titles with singular and plural tab counts', () => {
  const src = [
    {
      id: 'grp_research',
      title: 'Research',
      createdAt: 1720000000000,
      tabs: [
        { id: 't1', title: 'Google', url: 'https://www.google.com/' }
      ]
    },
    {
      id: 'grp_development',
      title: 'Development',
      createdAt: 1720000100000,
      tabs: [
        { id: 't2', title: 'Github', url: 'https://github.com' },
        { id: 't3', title: 'x', url: 'https://x.com' }
      ]
    }
  ];
  const markdown = ExportImport.exportToMarkdown(src);
  assert.match(markdown, /## Research \(1 tab\)/);
  assert.match(markdown, /## Development \(2 tabs\)/);

  const res = ExportImport.parseImport(markdown);
  assert.strictEqual(res.format, 'markdown');
  assert.deepStrictEqual(
    res.groups.map(group => group.title),
    ['Research', 'Development']
  );
  res.groups.forEach(group => {
    assert.doesNotMatch(group.title, /\(\d+\s+tabs?\)/i);
  });
});

test('Markdown parser handles raw balanced parentheses', () => {
  const res = ExportImport.parseImport('- [Wiki](https://en.wikipedia.org/wiki/Foo_(bar))');
  assert.strictEqual(res.groups[0].tabs[0].url, 'https://en.wikipedia.org/wiki/Foo_(bar)');
});

test('OneTab URL containing | round-trips', () => {
  const text = ExportImport.exportToOneTabFormat(sampleGroups());
  const res = ExportImport.parseImport(text);
  const tab = allTabs(res.groups).find(t => t.title === 'Pipe URL');
  assert.ok(tab);
  assert.strictEqual(tab.url, 'https://example.com/a|b?q=1|2');
});

test('OneTab bare URL with | and no title is kept whole', () => {
  const res = ExportImport.parseImport('https://example.com/a|b');
  assert.strictEqual(res.groups[0].tabs[0].url, 'https://example.com/a|b');
});

test('oversized input is rejected', () => {
  const huge = 'https://a.com\n'.repeat(Math.ceil((20 * 1024 * 1024 + 10) / 14));
  assert.throws(() => ExportImport.parseImport(huge), /too large/);
});

test('too many tabs is rejected', () => {
  const tabs = Array.from({ length: 100001 }, (_, i) => ({ url: 'https://a.com/' + i }));
  assert.throws(() => ExportImport.parseImport(backup([{ title: 'G', tabs }])), /too many tabs/);
});

test('empty and non-string input is rejected', () => {
  assert.throws(() => ExportImport.parseImport('   '), /empty/);
  assert.throws(() => ExportImport.parseImport(null), /empty/);
});

test('pre-release backups still import', () => {
  const res = ExportImport.parseImport(backup([{ title: 'Old', tabs: [{ url: 'https://old.example' }] }], 'Tabi'));
  assert.strictEqual(res.format, 'pinfold_json');
  assert.strictEqual(res.totalTabs, 1);
  assert.strictEqual(res.groups[0].tabs[0].url, 'https://old.example');
});

test('imports with no valid tabs are rejected instead of returning an empty result', () => {
  assert.throws(() => ExportImport.parseImport('hello world, no links here'), /No valid tabs/);
  assert.throws(() => ExportImport.parseImport('javascript:alert(1)\ndata:text/html,hi'), /No valid tabs/);
  assert.throws(() => ExportImport.parseImport(backup([{ title: 'G', tabs: [{ url: 'javascript:alert(1)' }] }])), /No valid tabs/);
});

test('a cut-off JSON backup is rejected, not read as text', () => {
  const full = backup([{ title: 'G', tabs: [{ url: 'https://react.dev/blog', title: 'Blog' }, { url: 'https://a.example' }] }]);
  const truncated = full.slice(0, full.indexOf('https://a.example'));
  assert.throws(() => ExportImport.parseImport(truncated), /could not be read/);
});

test('JSON that is not a Pinfold backup is rejected', () => {
  assert.throws(() => ExportImport.parseImport('{"bookmarks": ["https://example.com"]}'), /not a Pinfold backup/);
});

test('Markdown export -> import keeps tags and leaves untitled groups untitled', () => {
  const src = [
    {
      id: 'grp_tagged', title: 'Reading', createdAt: 1720000000000, tags: ['work', 'reading'],
      tabs: [{ id: 't1', title: 'Example', url: 'https://example.com/' }]
    },
    {
      id: 'grp_untitled', title: '', createdAt: 1720000100000, tags: [],
      tabs: [{ id: 't2', title: 'Wiki', url: 'https://en.wikipedia.org/' }]
    }
  ];
  const markdown = ExportImport.exportToMarkdown(src);
  assert.match(markdown, /## Untitled \(1 tab\)/);
  assert.match(markdown, /\*Tags: #work, #reading\*/);

  const res = ExportImport.parseImport(markdown);
  assert.strictEqual(res.format, 'markdown');
  assert.deepStrictEqual(res.groups.map(g => g.title), ['Reading', '']);
  assert.deepStrictEqual(res.groups[0].tags, ['work', 'reading']);
  assert.strictEqual(res.totalTabs, 2);
});

test('Markdown exports written before the Untitled heading still import', () => {
  const md = '## Tab Group 1 (1 tab) - 11/8/2026\n\n- [Example](https://example.com/)';
  const res = ExportImport.parseImport(md);
  assert.deepStrictEqual(res.groups.map(g => g.title), ['Tab Group 1']);
});

test('Markdown round trip keeps a group title containing "(N tabs)"', () => {
  const src = [{ id: 'g1', title: 'Reading (2 tabs) for later', createdAt: 1720000000000, tabs: [{ id: 't1', title: 'A', url: 'https://a.com/' }] }];
  const res = ExportImport.parseImport(ExportImport.exportToMarkdown(src));
  assert.strictEqual(res.groups[0].title, 'Reading (2 tabs) for later');
});

test('Markdown round trip keeps URLs with literal parentheses and with %28 %29', () => {
  const urls = [
    'https://en.wikipedia.org/wiki/Mercury_(planet)',
    'https://en.wikipedia.org/wiki/Mercury_%28planet%29',
    'https://example.com/a%2528b%2529',
    'https://example.com/x_(y)_%29'
  ];
  const src = [{ id: 'g1', title: 'G', createdAt: 1720000000000, tabs: urls.map((url, i) => ({ id: 't' + i, title: 'T' + i, url })) }];
  const res = ExportImport.parseImport(ExportImport.exportToMarkdown(src));
  assert.deepStrictEqual(res.groups[0].tabs.map(t => t.url), urls);
});

test('a JSON backup carries folders and restores the tree', () => {
  const folders = [
    { id: 'f1', title: 'Work', parentId: null, collapsed: true, createdAt: 1720000000000 },
    { id: 'f2', title: 'Docs', parentId: 'f1', collapsed: false, createdAt: 1720000001000 }
  ];
  const groups = [
    { id: 'g1', title: 'A', createdAt: 1720000000000, folderId: 'f1', tabs: [{ id: 't1', title: 'A', url: 'https://a.com', createdAt: 1 }] },
    { id: 'g2', title: 'B', createdAt: 1720000000000, folderId: 'f2', tabs: [{ id: 't2', title: 'B', url: 'https://b.com', createdAt: 1 }] },
    { id: 'g3', title: 'C', createdAt: 1720000000000, folderId: 'gone', tabs: [{ id: 't3', title: 'C', url: 'https://c.com', createdAt: 1 }] }
  ];
  const json = ExportImport.exportToJSON(groups, folders);
  const payload = JSON.parse(json);
  assert.deepStrictEqual(payload.folders.map(f => f.title), ['Work', 'Docs']);
  assert.deepStrictEqual(payload.folders.map(f => f.collapsed), [true, false]);
  assert.strictEqual(payload.groups[0].folderId, 'f1');

  const res = ExportImport.parseImport(json);
  assert.strictEqual(res.folders.length, 2);
  const work = res.folders.find(f => f.title === 'Work');
  const docs = res.folders.find(f => f.title === 'Docs');
  assert.notStrictEqual(work.id, 'f1');
  assert.strictEqual(docs.parentId, work.id);
  assert.strictEqual(work.collapsed, true);
  assert.strictEqual(docs.collapsed, false);
  const byTitle = (t) => res.groups.find(g => g.title === t);
  assert.strictEqual(byTitle('A').folderId, work.id);
  assert.strictEqual(byTitle('B').folderId, docs.id);
  assert.strictEqual(byTitle('C').folderId, null);
});

test('a JSON round trip preserves the recent folder order used by the popup', () => {
  const folders = [
    { id: 'f1', title: 'Archive', createdAt: 100 },
    { id: 'f2', title: 'Work', createdAt: 200, lastUsedAt: 600 },
    { id: 'f3', title: 'Books', createdAt: 300 },
    { id: 'f4', title: 'Notes', createdAt: 400 },
    { id: 'f5', title: 'Travel', createdAt: 500, lastUsedAt: 700 }
  ];
  const json = ExportImport.exportToJSON(sampleGroups(), folders);
  const restored = ExportImport.parseImport(json).folders;
  const recent = list => sortFoldersByRecentUse(list).map(f => f.title);
  assert.deepStrictEqual(recent(restored), recent(folders));
  assert.strictEqual(restored[1].lastUsedAt, 600);
  assert.strictEqual(restored[3].createdAt, 400);
  assert.ok(!('lastUsedAt' in restored[3]));
});

test('older backups and invalid last-use values do not invent folder activity', () => {
  const json = JSON.stringify({
    app: 'Pinfold', version: 1, groups: sampleGroups(),
    folders: [
      { id: 'old', title: 'Older backup' },
      { id: 'text', title: 'Text', createdAt: 100, lastUsedAt: '900' },
      { id: 'zero', title: 'Zero', createdAt: 200, lastUsedAt: 0 }
    ]
  });
  const [old, text, zero] = ExportImport.parseImport(json).folders;
  assert.ok(Number.isFinite(old.createdAt));
  assert.ok(!('lastUsedAt' in old));
  assert.ok(!('lastUsedAt' in text));
  assert.strictEqual(zero.lastUsedAt, 0);
});

test('folders whose parents form a cycle are rooted instead of disappearing', () => {
  const json = JSON.stringify({
    app: 'Pinfold', version: 1,
    folders: [
      { id: 'a', title: 'A', parentId: 'b' },
      { id: 'b', title: 'B', parentId: 'a' },
      { id: 'c', title: 'C', parentId: 'a' }
    ],
    groups: [{ id: 'g1', title: 'G', folderId: 'a', tabs: [{ id: 't1', title: 'A', url: 'https://a.com' }] }]
  });
  const res = ExportImport.parseImport(json);
  assert.strictEqual(res.folders.length, 3);
  // Every folder must be reachable from a root, or the dashboard tree never shows it.
  const byId = new Map(res.folders.map(f => [f.id, f]));
  for (const folder of res.folders) {
    const seen = new Set();
    let current = folder;
    while (current.parentId) {
      assert.ok(!seen.has(current.id), `cycle through ${current.title}`);
      seen.add(current.id);
      current = byId.get(current.parentId);
      assert.ok(current, 'parent is an imported folder');
    }
  }
  assert.strictEqual(res.folders.filter(f => !f.parentId).length, 1);
});

test('a backup without folders still imports and files nothing', () => {
  const res = ExportImport.parseImport(backup(sampleGroups()));
  assert.deepStrictEqual(res.folders, []);
  assert.ok(res.groups.every(g => g.folderId === null));
});

test('Markdown import assigns strictly decreasing createdAt in file order and reverses by sort', () => {
  const md = [
    '## A (1 tab) - 1/1/2024',
    '',
    '- [A1](https://a.example/)',
    '',
    '---',
    '',
    '## B (1 tab) - 1/1/2024',
    '',
    '- [B1](https://b.example/)',
    '',
    '---',
    '',
    '## C (1 tab) - 1/1/2024',
    '',
    '- [C1](https://c.example/)'
  ].join('\n');
  const res = ExportImport.parseImport(md);
  assert.strictEqual(res.format, 'markdown');
  assert.deepStrictEqual(res.groups.map(g => g.title), ['A', 'B', 'C']);
  assert.ok(res.groups[0].createdAt > res.groups[1].createdAt);
  assert.ok(res.groups[1].createdAt > res.groups[2].createdAt);

  const byNewest = res.groups.slice().sort((a, b) => compareGroups(a, b, 'newest')).map(g => g.title);
  const byOldest = res.groups.slice().sort((a, b) => compareGroups(a, b, 'oldest')).map(g => g.title);
  assert.deepStrictEqual(byNewest, ['A', 'B', 'C']);
  assert.deepStrictEqual(byOldest, ['C', 'B', 'A']);
});

test('OneTab import assigns strictly decreasing createdAt in file order and reverses by sort', () => {
  const text = [
    'https://a.example/ | A',
    '',
    'https://b.example/ | B',
    '',
    'https://c.example/ | C'
  ].join('\n');
  const res = ExportImport.parseImport(text);
  assert.strictEqual(res.format, 'onetab_text');
  assert.deepStrictEqual(res.groups.map(g => g.title), ['', '', '']);
  assert.deepStrictEqual(res.groups.map(g => g.tabs[0].title), ['A', 'B', 'C']);
  assert.ok(res.groups[0].createdAt > res.groups[1].createdAt);
  assert.ok(res.groups[1].createdAt > res.groups[2].createdAt);

  const byNewest = res.groups.slice().sort((a, b) => compareGroups(a, b, 'newest')).map(g => g.tabs[0].title);
  const byOldest = res.groups.slice().sort((a, b) => compareGroups(a, b, 'oldest')).map(g => g.tabs[0].title);
  assert.deepStrictEqual(byNewest, ['A', 'B', 'C']);
  assert.deepStrictEqual(byOldest, ['C', 'B', 'A']);
});

test('JSON backup import preserves explicit createdAt timestamps', () => {
  const src = [
    { id: 'g1', title: 'Oldest', createdAt: 100, tabs: [{ id: 't1', title: 'A', url: 'https://a.example/', createdAt: 10 }] },
    { id: 'g2', title: 'Middle', createdAt: 200, tabs: [{ id: 't2', title: 'B', url: 'https://b.example/', createdAt: 20 }] },
    { id: 'g3', title: 'Newest', createdAt: 300, tabs: [{ id: 't3', title: 'C', url: 'https://c.example/', createdAt: 30 }] }
  ];
  const json = ExportImport.exportToJSON(src);
  const res = ExportImport.parseImport(json);
  assert.strictEqual(res.format, 'pinfold_json');
  assert.deepStrictEqual(res.groups.map(g => [g.title, g.createdAt]), [
    ['Oldest', 100],
    ['Middle', 200],
    ['Newest', 300]
  ]);
  assert.deepStrictEqual(res.groups.map(g => g.tabs[0].createdAt), [10, 20, 30]);
});

test('Markdown links without bullets import with titles', () => {
  const res = ExportImport.parseImport('[Example](https://example.com)\n[Other](https://example.org)');
  assert.strictEqual(res.format, 'markdown');
  assert.deepStrictEqual(allTabs(res.groups).map(t => [t.title, t.url]), [
    ['Example', 'https://example.com'],
    ['Other', 'https://example.org']
  ]);
});

test('a truncated JSON backup still reports a JSON error', () => {
  assert.throws(() => ExportImport.parseImport('[{"title":"Example"'), /JSON backup/);
});

test('numbered Markdown lists import with clean titles and URLs', () => {
  const res = ExportImport.parseImport('1. [Example](https://example.com)\n2. [Other](https://example.org)');
  assert.deepStrictEqual(res.groups[0].tabs.map(t => [t.title, t.url]), [
    ['Example', 'https://example.com'],
    ['Other', 'https://example.org']
  ]);
});
