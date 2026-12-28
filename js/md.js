// Reads the simple Markdown formats used in the data repository.

export const TASK = /^(\s*)[-*+] \[([ xX])\] (.*)$/;

// Line numbers of tick boxes, ignoring code blocks.
export function taskLines(text) {
  const out = []; let fence = false;
  text.split('\n').forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    else if (!fence && TASK.test(line)) out.push(i);
  });
  return out;
}

// Ticks or unticks a line. The file may have changed since it was shown,
// so the line is matched by content, starting at the expected position.
export function toggle(text, index, raw) {
  const lines = text.split('\n');
  if (lines[index] !== raw) index = lines.indexOf(raw);
  if (index < 0) return text;
  lines[index] = lines[index].replace(/\[([ xX])\]/, (_, c) => c === ' ' ? '[x]' : '[ ]');
  return lines.join('\n');
}

export const hideComments = text => text.replace(/%%[\s\S]*?%%/g, '');

export function parseSections(text) {
  const sections = []; let cur = null, title = '';
  for (const line of hideComments(text).split('\n')) {
    if (line.startsWith('# ')) title = line.slice(2).trim();
    else if (line.startsWith('## ')) sections.push(cur = { title: line.slice(3).trim(), body: '' });
    else if (cur) cur.body += line + '\n';
  }
  return { title, sections };
}

const REGULAR = new Set(['in brief', 'figure of the day', 'and finally']);
export const headlines = text =>
  parseSections(text).sections.map((s, i) => ({ ...s, i })).filter(s => !REGULAR.has(s.title.toLowerCase()));

export function parsePapers(text) {
  const groups = []; let group = null, item = null;
  text.split('\n').forEach((line, i) => {
    const t = TASK.exec(line);
    if (line.startsWith('## ')) { groups.push(group = { title: line.slice(3).trim(), items: [], notes: [] }); item = null; }
    else if (!group) return;
    else if (t) {
      const body = t[3];
      const m = /^(?:\*\*)?\[(.*)\]\((\S+?)\)(?:\*\*)?(?: \((.*)\))?\s*$/.exec(body);
      const meta = m?.[3] ?? '', cut = meta.lastIndexOf(', ');
      item = { line: i, raw: line, done: t[2] !== ' ', body: [], entry: body,
        title: (m ? m[1] : body).replace(/\\\$/g, '$'), url: m?.[2] ?? '',
        authors: cut < 0 ? '' : meta.slice(0, cut), source: cut < 0 ? meta : meta.slice(cut + 2) };
      group.items.push(item);
    }
    else if (item && /^\s+\S/.test(line)) item.body.push(line.trim());
    else if (line.trim() && !line.startsWith('%%')) { item = null; group.notes.push(line.trim()); }
  });
  return groups;
}

export function parseTodo(text) {
  const groups = [{ title: '', level: 1, items: [] }]; const tasks = new Set(taskLines(text));
  text.split('\n').forEach((line, i) => {
    const h = /^(##+) (.*)/.exec(line), items = groups.at(-1).items;
    if (h) groups.push({ title: h[2].trim(), level: h[1].length, items: [] });
    else if (tasks.has(i)) {
      const [, indent, mark, label] = TASK.exec(line);
      items.push({ line: i, raw: line, done: mark !== ' ', label, notes: [], depth: Math.min(3, Math.floor(indent.replace(/\t/g, '  ').length / 2)) });
    }
    else if (items.length && /^\s+\S/.test(line)) items.at(-1).notes.push(line.trim().replace(/^[-*+] /, ''));
  });
  // Leave out headings that only hold other headings, such as "Open".
  return groups.filter((g, i) => g.items.length || (g.title && !(groups[i + 1]?.level > g.level)));
}

// The action itself, without source, link and time stamps.
export const shortLabel = label => /<small>added /.test(label) ? label.split(' — ')[0] : label;

export function addTodo(text, label, heading) {
  const lines = (text || '# To-dos\n').replace(/\n+$/, '').split('\n');
  const entry = `- [ ] ${label}`;
  let start = heading ? lines.findIndex(l => /^##+ /.test(l) && l.replace(/^##+ /, '').trim() === heading) : 0;
  if (start < 0) { lines.push('', `## ${heading}`); start = lines.length - 1; }
  let end = lines.findIndex((l, i) => i > start && /^##+ /.test(l));
  if (end < 0) end = lines.length;
  while (end > start + 1 && !lines[end - 1].trim()) end--;
  const gap = /^#/.test(lines[end - 1]) ? ['', entry] : [entry];
  lines.splice(end, 0, ...gap);
  return lines.join('\n') + '\n';
}

// Problems of the scheduled tasks, from status.md. The tasks run several times a day,
// so a last run more than a day ago means that they have stopped.
export function taskProblems(text, now = new Date()) {
  if (!text) return [];
  const out = [...text.matchAll(/^- PROBLEM: (.*)$/gm)].map(m => m[1]);
  const last = /^_Last run: (\d{4}-\d\d-\d\d) (\d\d:\d\d)_$/m.exec(text);
  if (last && now - new Date(`${last[1]}T${last[2]}`) > 24 * 3600e3) out.unshift(`No task has run since ${last[1]}, ${last[2]}.`);
  return out;
}

// Entries of conferences.md and concerts.md: a linked name, followed by lines such as "Date: 2027-02-16".
function parseEntries(text) {
  const items = [];
  for (const line of (text ?? '').split('\n')) {
    const head = /^- \*\*\[(.*)\]\((\S+)\)\*\*$/.exec(line), field = /^\t- (\w+): (.+)$/.exec(line);
    if (head) items.push({ name: head[1], url: head[2] });
    else if (field && items.length) items.at(-1)[field[1].toLowerCase()] = field[2];
  }
  return items;
}
const checkedOn = text => /^_Last checked: (\d{4}-\d\d-\d\d)_$/m.exec(text ?? '')?.[1] ?? '';

// Groups by today's date, because the file is only written once a week.
export function parseConferences(text, today) {
  const items = parseEntries(text);
  const ahead = items.filter(i => !i.dates || i.dates.slice(-10) >= today);
  const by = (list, key) => list.sort((a, b) => (a[key] ?? '9999').localeCompare(b[key] ?? '9999'));
  return {
    checked: checkedOn(text),
    open: by(ahead.filter(i => i.deadline >= today), 'deadline'),
    waiting: by(ahead.filter(i => !i.deadline), 'dates'),
    closed: by(ahead.filter(i => i.deadline < today), 'dates'),
  };
}

// Concerts from today on, by city. "fresh" marks those that the last check added to an older list.
export function parseConcerts(text, today) {
  const all = parseEntries(text), checked = checkedOn(text), cities = new Map();
  const older = all.some(i => i.added && i.added < checked);
  for (const i of all.filter(i => i.date >= today).sort((a, b) => a.date.localeCompare(b.date))) {
    if (!cities.has(i.city)) cities.set(i.city, []);
    cities.get(i.city).push({ ...i, fresh: older && i.added === checked });
  }
  return { checked, cities: [...cities].sort((a, b) => a[0].localeCompare(b[0])) };
}

export const noteName = path => path.replace(/^notes\//, '').replace(/\.md$/, '');
