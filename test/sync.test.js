import test from 'node:test';
import assert from 'node:assert/strict';
import { Repo, merge, toBase64, fromBase64 } from '../js/sync.js';
import { toggle, addTodo, parsePapers, parseTodo, shortLabel, headlines, taskLines } from '../js/md.js';

function github(files) {
  let n = 0; const blobs = new Map();
  const g = { files: new Map(), online: true, before: null, log: [],
    set(p, t) { const sha = 's' + ++n; blobs.set(sha, t); g.files.set(p, sha); return sha; },
    text: p => blobs.get(g.files.get(p)),
    async fetch(url, { method, body }) {
      if (!g.online) throw new TypeError('offline');
      const path = decodeURIComponent(url.split('/repos/o/r/')[1]);
      const ok = (d, status = 200) => ({ ok: status < 300, status, json: async () => structuredClone(d) });
      g.log.push(method + ' ' + path);
      if (path.startsWith('git/trees/')) return ok({ tree: [...g.files].map(([path, sha]) => ({ path, sha, type: 'blob' })) });
      if (path.startsWith('git/blobs/')) return ok({ content: toBase64(blobs.get(path.slice(10))) });
      if (g.before) { const f = g.before; g.before = null; f(); }
      const p = path.slice(9), b = JSON.parse(body), cur = g.files.get(p);
      if ((cur ?? undefined) !== b.sha) return ok({}, cur && !b.sha ? 422 : 409);
      if (method === 'DELETE') { g.files.delete(p); return ok({}); }
      return ok({ content: { sha: g.set(p, fromBase64(b.content)) } });
    } };
  for (const [p, t] of Object.entries(files)) g.set(p, t);
  return g;
}
const memory = () => { const m = new Map(); return { all: async () => [...m.values()], get: async p => m.get(p), put: async r => m.set(r.path, structuredClone(r)), delete: async p => m.delete(p) }; };
const make = (g, storage = memory()) => {
  const r = new Repo({ config: { owner: 'o', repo: 'r', branch: 'main', token: 't' }, storage, fetch: g.fetch, now: () => r.t ?? 1e12 });
  r.t = 1e12; return r;
};

test('base64 keeps accents', () => assert.equal(fromBase64(toBase64('Évora, Šárka €')), 'Évora, Šárka €'));

test('loads only the data files and sends a change', async () => {
  const g = github({ 'todo.md': 'a\n', 'tasks/x.md': 'no', 'README.md': 'no', 'news/pt/1.md': 'n' });
  const r = make(g); await r.sync();
  assert.deepEqual(r.paths(), ['news/pt/1.md', 'todo.md']);
  r.write('todo.md', 'b\n'); await r.sync();
  assert.equal(g.text('todo.md'), 'b\n'); assert.equal(r.pending(), 0);
});

test('changes made offline survive a restart and are sent later', async () => {
  const g = github({ 'todo.md': 'a\n' }), s = memory();
  const r = make(g, s); await r.sync(); g.online = false;
  r.write('todo.md', 'offline\n'); r.write('notes/new.md', 'x');
  await assert.rejects(r.sync(), { kind: 'offline' });
  const again = make(g, s); await again.load();
  assert.equal(again.pending(), 2); g.online = true; await again.sync();
  assert.equal(g.text('todo.md'), 'offline\n'); assert.equal(g.text('notes/new.md'), 'x');
});

test('changes in different places are combined', async () => {
  const g = github({ 'todo.md': '- [ ] a\nb\nc\nd\n- [ ] e\n' });
  const r = make(g); await r.sync();
  r.write('todo.md', '- [x] a\nb\nc\nd\n- [ ] e\n'); g.set('todo.md', '- [ ] a\nb\nc\nd\n- [x] e\n');
  await r.sync();
  assert.equal(g.text('todo.md'), '- [x] a\nb\nc\nd\n- [x] e\n');
});

test('the same line changed twice waits for a choice', async () => {
  for (const choice of ['mine', 'theirs', 'both']) {
    const g = github({ 'notes/n.md': 'old' }); const r = make(g); await r.sync();
    r.write('notes/n.md', 'mine'); g.set('notes/n.md', 'theirs'); await r.sync();
    assert.deepEqual(r.conflicts(), ['notes/n.md']);
    assert.equal(g.text('notes/n.md'), 'theirs'); assert.equal(r.text('notes/n.md'), 'mine');
    const copy = r.resolve('notes/n.md', choice); await r.sync();
    assert.equal(g.text('notes/n.md'), choice === 'mine' ? 'mine' : 'theirs');
    if (choice === 'both') assert.equal(g.text(copy), 'mine');
    assert.equal(r.conflicts().length, 0);
  }
});

test('a change on GitHub during sending is merged, not overwritten', async () => {
  const g = github({ 'todo.md': 'a\nb\nc\nd\ne\n' }); const r = make(g); await r.sync();
  r.write('todo.md', 'A\nb\nc\nd\ne\n'); g.before = () => g.set('todo.md', 'a\nb\nc\nd\nE\n');
  await r.sync(); assert.equal(g.text('todo.md'), 'A\nb\nc\nd\nE\n');
});

test('typing while a save is under way is kept', async () => {
  const g = github({ 'notes/n.md': '1' }); const r = make(g); await r.sync();
  r.write('notes/n.md', '12'); g.before = () => r.write('notes/n.md', '123');
  await r.sync(); assert.equal(r.text('notes/n.md'), '123'); await r.sync();
  assert.equal(g.text('notes/n.md'), '123');
});

test('deleting works, but not over a newer version', async () => {
  const g = github({ 'notes/a.md': 'a', 'notes/b.md': 'b' }); const r = make(g); await r.sync();
  r.remove('notes/a.md'); r.remove('notes/b.md'); g.set('notes/b.md', 'newer'); await r.sync();
  assert.equal(g.files.has('notes/a.md'), false); assert.equal(r.text('notes/b.md'), 'newer');
});

test('a file deleted on GitHub disappears, unless it was edited here', async () => {
  const g = github({ 'notes/a.md': 'a', 'notes/b.md': 'b' }); const r = make(g); await r.sync();
  r.write('notes/b.md', 'edited'); g.files.clear(); await r.sync();
  assert.deepEqual(r.paths(), ['notes/b.md']); assert.equal(g.text('notes/b.md'), 'edited');
});

test('an outdated file list does not undo a fresh save', async () => {
  const g = github({ 'todo.md': 'a' }); const r = make(g); await r.sync();
  const old = g.files.get('todo.md'); r.write('todo.md', 'b'); await r.sync();
  const cur = g.files.get('todo.md'); g.files.set('todo.md', old); await r.sync();
  assert.equal(r.text('todo.md'), 'b'); g.files.set('todo.md', cur);
});

test('merge refuses overlapping edits', () => assert.equal(merge('x', 'o', 'y'), null));

test('ticking follows the line if it moved', () => {
  assert.equal(toggle('new\n- [ ] a', 0, '- [ ] a'), 'new\n- [x] a');
  assert.equal(toggle('- [x] a', 0, '- [x] a'), '- [ ] a');
  assert.equal(toggle('b', 0, '- [ ] a'), 'b');
  assert.deepEqual(taskLines('```\n- [ ] no\n```\n- [ ] yes'), [3]);
});

test('new to-dos go to the end of their section', () => {
  assert.equal(addTodo('# T\n\n## A\n\n- [ ] 1\n\n## B\n', '2', 'A'), '# T\n\n## A\n\n- [ ] 1\n- [ ] 2\n\n## B\n');
  assert.equal(addTodo('# T\n\n## A\n\n- [ ] 1\n\n## B\n', '2', 'B'), '# T\n\n## A\n\n- [ ] 1\n\n## B\n\n- [ ] 2\n');
  assert.equal(addTodo('', '1'), '# To-dos\n\n- [ ] 1\n');
  assert.equal(parseTodo('# T\n- [ ] x\n## A\n  - [x] y').length, 2);
});

test('papers and headlines are read', () => {
  const [g] = parsePapers('# P\n\n## Highly relevant\n\n- [ ] **[A [b] c](https://x.y/1)** (Ann B, Cy D, NBER Working Paper 1)\n\tText.\n\t**Relevant for X:** y\n\n_3 others._\n');
  assert.equal(g.items[0].title, 'A [b] c'); assert.equal(g.items[0].authors, 'Ann B, Cy D');
  assert.equal(g.items[0].source, 'NBER Working Paper 1'); assert.equal(g.items[0].body.length, 2); assert.deepEqual(g.notes, ['_3 others._']);
  assert.deepEqual(headlines('# x\n## In brief\na\n## Big\nb').map(h => h.title), ['Big']);
});

test('the format of the to-do task is read', () => {
  const g = parseTodo("# L\n\n## Open\n\n### CERGE\n\n- [ ] Do it (due 2027-01-05) — Gmail: x ([link](https://a.b)) <small>added 2026-12-01 10:00</small>\n\t- Suggestion: call\n- [ ] taxes\n\t- [ ] sub\n\n### Empty\n\n## Completed\n\n- [x] old\n");
  assert.deepEqual(g.map(x => x.title), ['CERGE', 'Empty', 'Completed']);
  assert.deepEqual(g[0].items[0].notes, ['Suggestion: call']); assert.equal(g[0].items[2].depth, 1);
  assert.equal(shortLabel(g[0].items[0].label), 'Do it (due 2027-01-05)'); assert.equal(shortLabel('a — b'), 'a — b');
});

test('a moved note is saved in its new place before the old copy is deleted', async () => {
  const g = github({ 'notes/A.md': 'text\n' }), r = make(g); await r.sync();
  r.write('notes/Topic/A.md', r.text('notes/A.md')); r.remove('notes/A.md'); await r.sync();
  assert.deepEqual(g.log.filter(l => !l.startsWith('GET')), ['PUT contents/notes/Topic/A.md', 'DELETE contents/notes/A.md']);
  assert.deepEqual([...g.files.keys()], ['notes/Topic/A.md']); assert.equal(r.pending(), 0);
});

test('problems of the scheduled tasks are read', async () => {
  const { taskProblems } = await import('../js/md.js');
  const text = '# Task status\n\n_Last run: 2026-12-27 12:00_\n\n- PROBLEM: Czech news, 2026-12-27 07:37: Failed.\n- OK: To-do list, 2026-12-27 12:00: Saved.\n';
  assert.deepEqual(taskProblems(text, new Date('2026-12-27T18:00')), ['Czech news, 2026-12-27 07:37: Failed.']);
  assert.equal(taskProblems(text, new Date('2026-12-29T18:00')).length, 2);
  assert.deepEqual(taskProblems(null), []);
});

test('conferences are grouped by the current date', async () => {
  const { parseConferences } = await import('../js/md.js');
  const c = (n, d, dates) => `- **[${n}](https://a.b/${n})**\n${d ? `\t- Deadline: ${d}\n` : ''}\t- Dates: ${dates}\n\t- Fit: x: y\n`;
  const text = '# Conference deadlines\n\n_Last checked: 2026-12-28_\n\n## Open calls\n\n' + c('late', '2027-02-01', '2027-06-01 to 2027-06-02') + c('first', '2027-01-10', '2027-04-01')
    + c('none', '', '2027-07-01') + c('gone', '2026-12-29', '2027-05-01') + c('over', '2026-12-01', '2026-12-30 to 2026-12-31');
  const r = parseConferences(text, '2027-01-10');
  assert.deepEqual([r.open, r.waiting, r.closed].map(l => l.map(i => i.name)), [['first', 'late'], ['none'], ['gone']]);
  assert.equal(r.checked, '2026-12-28'); assert.equal(r.open[0].fit, 'x: y'); assert.equal(r.open[0].url, 'https://a.b/first');
  assert.deepEqual(parseConferences(null, '2027-01-10').open, []);
  const g = github({ 'conferences.md': text }), repo = make(g); await repo.sync();
  assert.deepEqual(repo.paths(), ['conferences.md']);
});

test('concerts are grouped by city, without past ones', async () => {
  const { parseConcerts } = await import('../js/md.js');
  const c = (n, city, date, added) => `- **[${n}](https://a.b/${n})**\n\t- Date: ${date}\n\t- City: ${city}\n\t- Added: ${added}\n`;
  const text = '# Concerts\n\n_Last checked: 2027-01-04_\n\n' + c('late', 'Prague', '2027-03-01', '2026-12-28') + c('new', 'Prague', '2027-02-01', '2027-01-04') + c('past', 'Lisbon', '2027-01-05', '2026-12-28') + c('ham', 'Hamburg', '2027-01-06', '2026-12-28');
  const r = parseConcerts(text, '2027-01-06');
  assert.deepEqual(r.cities.map(([k, l]) => [k, l.map(i => i.name)]), [['Hamburg', ['ham']], ['Prague', ['new', 'late']]]);
  assert.deepEqual(r.cities[1][1].map(i => i.fresh), [true, false]);
  assert.equal(parseConcerts(text.replaceAll('2026-12-28', '2027-01-04'), '2027-01-06').cities[1][1][0].fresh, false);
  assert.deepEqual(parseConcerts(null, '2027-01-06').cities, []);
  const g = github({ 'concerts.md': text }), repo = make(g); await repo.sync();
  assert.deepEqual(repo.paths(), ['concerts.md']);
});
