import { marked } from '../vendor/marked.js';
import DOMPurify from '../vendor/purify.js';
import { Repo } from './sync.js';
import { openStorage } from './storage.js';
import { sample } from './sample.js';
import { toggle, taskLines, hideComments, parseSections, headlines, parsePapers, parseTodo, shortLabel, addTodo, taskProblems, parseConferences, parseConcerts, noteName } from './md.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const link = (...parts) => '#/' + parts.map(encodeURIComponent).join('/');
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const asDate = s => new Date(s + 'T12:00');
const say = (s, o) => asDate(s).toLocaleDateString('en-GB', o);
const LONG = { weekday: 'long', day: 'numeric', month: 'long' };
// Finds a note by its path or, if it was moved to another folder, by its name.
const findNote = name => {
  const path = `notes/${name}.md`;
  if (repo.text(path) !== null) return path;
  const found = repo.paths('notes/').filter(p => p.toLowerCase().endsWith(`/${name}.md`.toLowerCase()));
  return found.length === 1 ? found[0] : path;
};
const readingList = () => findNote('Paper reading list');
const PLACES = { portugal: 'Portugal', czech: 'Czech Republic' };
const place = k => PLACES[k] ?? k[0].toUpperCase() + k.slice(1).replace(/-/g, ' ');
const ICONS = {
  today: 'M4 5h16v15H4zM4 10h16M8 3v4M16 3v4', news: 'M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-2 2h-1M7 9h7M7 12h7M7 15h4', papers: 'M6 3h9l4 4v14H6zM9 11h7M9 15h7', todo: 'M4 6l2 2 3-4M4 17l2 2 3-4M13 7h7M13 18h7',
  conferences: 'M4 4h16v10H4zM12 14v3M8 20l4-3 4 3M8 8h8M8 11h5', concerts: 'M9 18V6l10-2v12M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M19 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0', notes: 'M5 4h14v11l-5 5H5zM14 20v-5h5', settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
};

DOMPurify.addHook('afterSanitizeAttributes', n => {
  if (n.tagName === 'A' && /^https?:/.test(n.getAttribute('href') ?? '')) { n.target = '_blank'; n.rel = 'noopener noreferrer'; }
});
function clean(html) { return DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'form', 'iframe'], FORBID_ATTR: ['style', 'id', 'data-act'] }); }
const wiki = t => t.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_, to, as) => `[${as ?? to}](${link('note', findNote(to.trim())).replace(/[()]/g, c => c === '(' ? '%28' : '%29')})`);
const md = t => clean(marked.parse(wiki(hideComments(t))));
const inline = t => clean(marked.parseInline(wiki(t)));

// --- State ---

let config = JSON.parse(localStorage.getItem('dashboard-config') ?? 'null');
let repo, status = { kind: 'idle' }, timer, editing = null, lastEvent = 0;
const tabs = 'BroadcastChannel' in window ? new BroadcastChannel('dashboard') : null;

async function start() {
  const real = config && !config.demo;
  const storage = real ? await openStorage(`dashboard ${config.owner}/${config.repo}/${config.branch}`) : { all: async () => [], put() {}, delete() {}, get: async () => null };
  repo = new Repo({ config, storage, fetch: (...a) => fetch(...a), onChange: changed });
  await repo.load();
  if (config?.demo) for (const [p, t] of Object.entries(sample())) repo.files.set(p, { path: p, base: t, text: t, sha: 'sample', conflict: null });
  if (tabs) tabs.onmessage = e => real && e.data.store === storeName() && repo.reload(e.data.path);
  render();
  if (real) sync();
}
const storeName = () => `${config.owner}/${config.repo}/${config.branch}`;

function changed(path, source) {
  if (source !== 'tab') tabs?.postMessage({ store: storeName(), path });
  if (editing?.path === path && source !== 'user') {
    const box = $('#editor'), text = repo.text(path);
    if (box && text !== null && box.value !== text) {
      const { selectionStart: a, selectionEnd: b } = box;
      box.value = text; box.setSelectionRange(a, b);
    }
  }
  if (source === 'user') { clearTimeout(timer); timer = setTimeout(sync, 2500); }
  scheduleRender();
}
let queued = false;
function scheduleRender() {
  if (queued) return; queued = true;
  queueMicrotask(() => { queued = false; editing ? renderChrome() : render(true); });
}

async function sync() {
  if (!config || config.demo) return;
  clearTimeout(timer);
  status = { kind: 'busy' }; renderChrome();
  try {
    // Only one tab talks to GitHub at a time.
    const go = () => repo.sync();
    await (navigator.locks ? navigator.locks.request('dashboard-sync', go) : go());
    status = { kind: 'ok', at: new Date() };
  } catch (e) {
    status = { kind: e.kind === 'offline' ? 'offline' : 'error', text: e.message };
    if (!e.kind) console.error(e);
    if (e.kind === 'offline') timer = setTimeout(sync, 60000);
  }
  if (status.kind === 'ok' && repo.pending()) timer = setTimeout(sync, 2500);
  editing ? renderChrome() : render(true);
}

// --- Frame ---

const route = () => location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
const TABS = [['today', 'Today'], ['news', 'News'], ['papers', 'Papers'], ['todo', 'To-dos'], ['conferences', 'Conferences'], ['concerts', 'Concerts'], ['notes', 'Notes'], ['settings', 'Settings']];

function syncText() {
  if (config?.demo) return 'Sample data';
  const n = repo?.pending() ?? 0, waiting = n ? `, ${n} unsent` : '';
  if (status.kind === 'busy') return 'Syncing…';
  if (status.kind === 'offline') return 'Offline' + waiting;
  if (status.kind === 'error') return 'Sync problem' + waiting;
  if (n) return 'Saving soon';
  return status.at ? `Synced ${status.at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : '';
}

function renderChrome() {
  const [page] = route(); const active = { note: 'notes', '': 'today' }[page] ?? page;
  $('#nav').hidden = !config;
  $('#nav').innerHTML = TABS.map(([k, label]) => `<a class="to-${k}" href="#/${k}" ${k === active ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[k]}"/></svg><span>${label}</span></a>`).join('')
    + `<button class="sync" data-act="sync" title="Sync now">${esc(syncText())}</button>`;
  const s = $('#sync-small'); if (s) s.textContent = syncText();
  const open = route()[1], clash = config ? repo.conflicts() : [];
  $('#notice').innerHTML = (status.kind === 'error' ? `<div class="notice">${esc(status.text)} Your changes are safe on this device. <a href="#/settings">Open settings</a></div>` : '')
    + clash.map(p => `<div class="notice"><p><strong>${esc(noteName(p))}</strong> was changed here and somewhere else, in the same place.</p>
      ${open === p ? '' : `<a href="${link('note', p)}">Show my version</a>`}
      <details><summary>Show the other version</summary><pre>${esc(repo.files.get(p).conflict.text)}</pre></details>
      <div class="row"><button data-act="resolve" data-path="${esc(p)}" data-choice="mine">Keep mine</button><button data-act="resolve" data-path="${esc(p)}" data-choice="theirs">Keep the other</button><button data-act="resolve" data-path="${esc(p)}" data-choice="both">Keep both</button></div></div>`).join('');
}

function render(keep = false) {
  const [page = '', a, b, c] = route();
  editing = null;
  const typing = keep && document.activeElement?.matches?.('#view input, #view textarea') ? { id: document.activeElement.id, value: document.activeElement.value, at: document.activeElement.selectionStart } : null;
  const opened = keep ? [...document.querySelectorAll('#view details[open]')].map(d => d.dataset.key) : [];
  if (keep && page === 'settings') return renderChrome();
  const view = !config ? setup : { '': today, today, news, papers, todo, conferences, concerts, notes, note, settings: setup }[page] ?? today;
  const y = scrollY;
  $('#view').innerHTML = view(a, b, c);
  $('#view').className = view.name;
  for (const d of document.querySelectorAll('#view details')) if (opened.includes(d.dataset.key)) d.open = true;
  renderChrome();
  if (view === note) afterNote(a);
  if (typing?.id) { const el = document.getElementById(typing.id); if (el) { el.value = typing.value; el.focus(); el.setSelectionRange?.(typing.at, typing.at); if (el.id === 'search') filterNotes(el.value); } }
  if (keep) scrollTo(0, y);
}

const top = (title, extra = '') => `<header class="top"><h1>${title}</h1>${extra}<button id="sync-small" data-act="sync">${esc(syncText())}</button><a class="gear" href="#/settings" aria-label="Settings"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS.settings}"/></svg></a></header>`;

// --- Today ---

const datesOf = prefix => repo.paths(prefix).map(p => p.slice(prefix.length, -3)).filter(d => DAY.test(d));
function today() {
  const todos = parseTodo(repo.text('todo.md') ?? '').flatMap(g => g.items).filter(t => !t.done);
  const papers = datesOf('papers/').reverse().flatMap(d => parsePapers(repo.text(`papers/${d}.md`)).slice(0, 1).flatMap(g => g.items.filter(i => !i.done).map(i => ({ ...i, path: `papers/${d}.md` }))));
  const problems = taskProblems(repo.text('status.md'));
  return top(say(iso(new Date()), LONG))
    + (problems.length ? `<div class="notice"><strong>Problem with the scheduled tasks</strong>${problems.map(p => `<p>${esc(p)}</p>`).join('')}</div>` : '')
    + `<div class="pair"><section><h2><a href="#/todo">To-dos</a></h2>${todos.length ? `<ul class="tasks">${todos.slice(0, 6).map(t => taskItem({ ...t, label: shortLabel(t.label), notes: [] }, 'todo.md')).join('')}</ul>${todos.length > 6 ? `<p class="more"><a href="#/todo">${todos.length - 6} more</a></p>` : ''}` : '<p class="empty">Nothing open.</p>'}</section>
      <section><h2><a href="#/papers">Papers to look at</a></h2>${papers.length ? `<ul class="tasks">${papers.slice(0, 5).map(i => `<li>${tick(i, i.path, i.title)}<span><a href="${esc(safeUrl(i.url))}" target="_blank" rel="noopener noreferrer">${esc(i.title)}</a></span></li>`).join('')}</ul>${papers.length > 5 ? `<p class="more"><a href="#/papers">${papers.length - 5} more</a></p>` : ''}` : '<p class="empty">All seen.</p>'}</section></div>`;
}

const safeUrl = u => /^https?:\/\//.test(u) ? u : '#/papers';
const tick = (t, path, label) => `<input type="checkbox" ${t.done ? 'checked' : ''} data-act="tick" data-path="${esc(path)}" data-line="${t.line}" data-raw="${esc(t.raw)}" aria-label="${esc(label)}">`;
const taskItem = (t, path) => `<li class="${t.done ? 'done' : ''}" style="--depth:${t.depth}">${tick(t, path, t.label)}<span>${inline(t.label)}${t.done ? '' : t.notes.map(n => `<small class="tip">${inline(n)}</small>`).join('')}</span></li>`;

// --- News ---

const DAY = /^\d{4}-\d\d-\d\d$/;
const places = () => [...new Set([...Object.keys(PLACES), ...repo.paths('news/').map(p => p.split('/')).filter(p => p.length === 3).map(p => p[1])])];

function newsDay(day) {
  const now = iso(new Date());
  if (!DAY.test(day ?? '')) day = now;
  const week = Array.from({ length: 7 }, (_, i) => { const d = asDate(now); d.setDate(d.getDate() - 6 + i); return iso(d); });
  const all = places();
  const strip = week.map(d => `<a href="#/news/${d}" ${d === day ? 'aria-current="date"' : ''} aria-label="${say(d, LONG)}"><span>${say(d, { weekday: 'short' })}</span><b>${+d.slice(8)}</b><i>${all.filter(p => repo.text(`news/${p}/${d}.md`) !== null).map(p => `<em class="c-${esc(p)}"></em>`).join('')}</i></a>`).join('');

  const panels = all.map(p => {
    const date = datesOf(`news/${p}/`).filter(d => d <= day).at(-1);
    if (!date) return `<section class="panel c-${esc(p)}"><h2>${esc(place(p))}</h2><p>No edition yet.</p></section>`;
    const [lead, ...rest] = headlines(repo.text(`news/${p}/${date}.md`));
    return `<section class="panel c-${esc(p)}"><h2><a href="${link('news', p, date)}">${esc(place(p))}</a>${date === day ? '' : `<small>from ${say(date, LONG)}</small>`}</h2>
      ${lead ? `<a class="lead" href="${link('news', p, date, lead.i)}">${inline(lead.title)}</a>` : `<a class="lead" href="${link('news', p, date)}">Read the edition</a>`}
      ${rest.length ? `<ul>${rest.map(h => `<li><a href="${link('news', p, date, h.i)}">${inline(h.title)}</a></li>`).join('')}</ul>` : ''}</section>`;
  }).join('');
  return top('News') + `<div class="week">${strip}</div><div class="panels">${panels}</div>`;
}

function news(p, date) {
  if (!p || DAY.test(p)) return newsDay(p);
  const text = repo.text(`news/${p}/${date}.md`);
  if (text === null) return top(esc(place(p ?? 'news'))) + '<p class="empty">This edition is not on this device. <a href="#/news">Back to the news</a></p>';
  const dates = datesOf(`news/${p}/`), i = dates.indexOf(date);
  return `<article class="edition c-${esc(p)}"><header><a class="back" href="${link('news', date)}">News</a><h1>${esc(place(p))}</h1><p>${say(date, { ...LONG, year: 'numeric' })}</p></header><div class="prose">
    ${parseSections(text).sections.map((s, n) => `<section data-n="${n}"><h2>${inline(s.title)}</h2>${md(s.body)}</section>`).join('')}</div>
    <footer class="row">${dates[i - 1] ? `<a href="${link('news', p, dates[i - 1])}">Previous edition</a>` : ''}${dates[i + 1] ? `<a href="${link('news', p, dates[i + 1])}">Next edition</a>` : ''}</footer></article>`;
}

// --- Papers ---

function papers() {
  const list = repo.text(readingList()) ?? '';
  const days = datesOf('papers/').reverse();
  if (!days.length) return top('Papers') + '<p class="empty">No papers yet. They appear here once the papers task has saved a list.</p>';
  return top('Papers') + days.map((d, n) => {
    const path = `papers/${d}.md`, groups = parsePapers(repo.text(path));
    const items = groups.flatMap(g => g.items), open = items.filter(i => !i.done).length;
    return `<details class="day" data-key="${d}" ${open && n < 3 ? 'open' : ''}><summary><h2>${say(d, LONG)}</h2><span>${open ? `${open} unseen` : 'All seen'}</span></summary>
      ${groups.map(g => `<section><h3>${esc(g.title)}</h3>${g.items.map(i => {
        const extra = i.body.filter(l => !/^\[[^\]]+\]\(obsidian:/.test(l));
        const saved = i.url && list.includes(`](${i.url})`);
        return `<article class="paper ${i.done ? 'done' : ''}">${tick(i, path, `Seen: ${i.title}`)}<div><h4><a href="${esc(safeUrl(i.url))}" target="_blank" rel="noopener noreferrer">${esc(i.title)}</a></h4>
          <p class="who">${esc(i.authors)}${i.authors && i.source ? '. ' : ''}<cite>${esc(i.source)}</cite></p>
          ${extra.map(l => `<p>${inline(l)}</p>`).join('')}
          ${saved ? '<p class="saved">On your reading list</p>' : `<button class="quiet" data-act="save-paper" data-entry="${esc(i.entry)}">Save to reading list</button>`}</div></article>`;
      }).join('')}${g.notes.map(t => `<p class="aside">${inline(t)}</p>`).join('')}</section>`).join('')}</details>`;
  }).join('');
}

// --- To-dos ---

function todo() {
  const groups = parseTodo(repo.text('todo.md') ?? '');
  const names = groups.map(g => g.title).filter(n => n && n !== 'Completed');
  const done = groups.flatMap(g => g.items).filter(t => t.done);
  return top('To-dos', `<a class="edit" href="${link('note', 'todo.md', 'edit')}">Edit as text</a>`)
    + `<div class="add"><label for="new-todo">New to-do</label><input id="new-todo" autocomplete="off" enterkeyhint="done">
      ${names.length ? `<label for="new-group">List</label><select id="new-group">${names.map(n => `<option ${n === sessionStorage.group ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>` : ''}<button class="main" data-act="add-todo">Add</button></div>`
    + groups.map(g => { const open = g.items.filter(t => !t.done); if (g.title === 'Completed' && !open.length) return ''; return `<section>${g.title ? `<h2>${esc(g.title)}</h2>` : ''}${open.length ? `<ul class="tasks">${open.map(t => taskItem(t, 'todo.md')).join('')}</ul>` : '<p class="empty">Nothing open.</p>'}</section>`; }).join('')
    + (done.length ? `<details data-key="done"><summary>${done.length} done</summary><ul class="tasks">${done.map(t => taskItem(t, 'todo.md')).join('')}</ul></details>` : '');
}

// --- Conferences ---

const span = dates => {
  const [a, b = a] = dates.split(' to '), end = { day: 'numeric', month: 'long', year: 'numeric' };
  if (a === b) return say(a, end);
  return `${say(a, a.slice(0, 7) === b.slice(0, 7) ? { day: 'numeric' } : a.slice(0, 4) === b.slice(0, 4) ? { day: 'numeric', month: 'long' } : end)} – ${say(b, end)}`;
};
function conferences() {
  const now = iso(new Date()), text = repo.text('conferences.md');
  if (text === null) return top('Conferences') + '<p class="empty">No list yet. It appears here once the conferences task has saved one.</p>';
  const { checked, open, waiting, closed } = parseConferences(text, now);
  const left = d => { const n = Math.round((asDate(d) - asDate(now)) / 864e5); return n === 0 ? 'today' : n === 1 ? 'tomorrow' : `${n} days left`; };
  const item = i => {
    const source = /^\[(.+)\]\((\S+)\)$/.exec(i.source ?? ''), days = i.deadline >= now ? left(i.deadline) : '';
    const doubt = !i.deadline ? '' : [source?.[1] === 'other site' ? `Deadline from <a href="${esc(safeUrl(source[2]))}" target="_blank" rel="noopener noreferrer">another site</a>, not the organiser.` : '',
      days && i.checked && i.checked < checked ? `Deadline last confirmed on ${say(i.checked, { day: 'numeric', month: 'long' })}.` : ''].filter(Boolean).join(' ');
    return `<li><p class="due ${days && i.deadline <= soon ? 'soon' : ''}">${i.deadline ? `<b>${say(i.deadline, { day: 'numeric', month: 'short', ...(i.deadline.slice(0, 4) !== now.slice(0, 4) && !days && { year: 'numeric' }) })}</b><span>${days || 'closed'}</span>` : '<span>Not announced</span>'}</p>
      <div><h3><a href="${esc(safeUrl(i.url))}" target="_blank" rel="noopener noreferrer">${esc(i.name)}</a></h3><p>${esc([i.place, i.dates && span(i.dates)].filter(Boolean).join(', '))}</p>
      ${i.fit ? `<p class="fit">${esc(i.fit)}</p>` : ''}${i.note ? `<p class="fit">${esc(i.note)}</p>` : ''}${doubt ? `<p class="fit">${doubt}</p>` : ''}</div></li>`;
  };
  const soonDay = asDate(now); soonDay.setDate(soonDay.getDate() + 14); const soon = iso(soonDay);
  const list = l => `<ul class="calls">${l.map(item).join('')}</ul>`;
  return top('Conferences') + (checked ? `<p class="hint">Submission deadlines, checked on ${say(checked, LONG)}. Look at the call itself before you submit.</p>` : '')
    + `<section><h2>Open calls</h2>${open.length ? list(open) : '<p class="empty">No open calls.</p>'}</section>`
    + (waiting.length ? `<section><h2>No deadline yet</h2>${list(waiting)}</section>` : '')
    + (closed.length ? `<details data-key="closed"><summary>${closed.length} closed</summary>${list(closed)}</details>` : '');
}

// --- Concerts ---

function concerts() {
  const now = iso(new Date()), text = repo.text('concerts.md');
  if (text === null) return top('Concerts') + '<p class="empty">No list yet. It appears here once the concerts task has saved one.</p>';
  const { checked, cities } = parseConcerts(text, now);
  const item = i => `<li><p class="due"><b>${say(i.date, { day: 'numeric', month: 'short' })}</b><span>${say(i.date, { weekday: 'short' })}${i.date.slice(0, 4) === now.slice(0, 4) ? '' : ` ${i.date.slice(0, 4)}`}</span></p>
    <div><h3><a href="${esc(safeUrl(i.url))}" target="_blank" rel="noopener noreferrer">${esc(i.name)}</a>${i.fresh ? ' <mark>New</mark>' : ''}</h3>${i.venue ? `<p>${esc(i.venue)}</p>` : ''}${i.note ? `<p class="fit">${esc(i.note)}</p>` : ''}
    ${i.checked && i.checked < checked ? `<p class="fit">Last confirmed on ${say(i.checked, { day: 'numeric', month: 'long' })}.</p>` : ''}</div></li>`;
  return top('Concerts') + (checked ? `<p class="hint">Artists from your Spotify playlist, checked on ${say(checked, LONG)}.</p>` : '')
    + (cities.map(([city, list]) => `<section><h2>${esc(city)}</h2><ul class="calls">${list.map(item).join('')}</ul></section>`).join('') || '<p class="empty">No upcoming concerts found.</p>');
}

// --- Notes ---

const folderOf = path => noteName(path).split('/').slice(0, -1).join('/');
const folders = () => [...new Set(repo.paths('notes/').map(folderOf))].filter(Boolean).sort((a, b) => a.localeCompare(b));
const openFolders = () => JSON.parse(sessionStorage.folders ?? '[]');

function noteItem(p) {
  const text = hideComments(repo.text(p)).replace(/^# .*\n/, '');
  const teaser = text.replace(/\]\([^)]*\)/g, '').replace(/[#*_`>[\]|]|^\s*-( x?)?/gm, ' ').replace(/\s+/g, ' ').trim().slice(0, 110);
  return `<li data-path="${esc(p)}"><a href="${link('note', p)}"><b>${esc(noteName(p).split('/').pop())}</b><span>${esc(teaser)}</span></a></li>`;
}
function notes() {
  const all = repo.paths('notes/'), list = f => all.filter(p => folderOf(p) === f), loose = list('');
  return top('Notes', '<button class="main" data-act="new-note">New note</button>')
    + `<label class="hide" for="search">Search notes</label><input id="search" type="search" placeholder="Search notes">
    ${folders().map(f => `<details class="folder" data-key="${esc(f)}" ${openFolders().includes(f) ? 'open' : ''}><summary><h2>${esc(f)}</h2><span>${list(f).length}</span></summary><ul class="notelist">${list(f).map(noteItem).join('')}</ul></details>`).join('')}
    ${loose.length ? `<section class="folder"><h2>Not in a folder</h2><ul class="notelist">${loose.map(noteItem).join('')}</ul></section>` : ''}
    <p class="empty" id="none" ${all.length ? 'hidden' : ''}>${all.length ? 'No note contains this.' : 'No notes yet. Choose New note to write one.'}</p>`;
}
function filterNotes(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean); let n = 0;
  for (const li of document.querySelectorAll('.notelist li')) {
    const hay = (li.dataset.path + ' ' + repo.text(li.dataset.path)).toLowerCase();
    li.hidden = !words.every(w => hay.includes(w)); n += !li.hidden;
  }
  // Open the folders with matches while searching, then go back to how they were.
  for (const f of document.querySelectorAll('.folder')) {
    f.hidden = !f.querySelector('li:not([hidden])');
    if (f.dataset.key) f.open = words.length > 0 || openFolders().includes(f.dataset.key);
  }
  $('#none').hidden = n > 0;
}

// The form for a new note, and for moving or renaming one.
function noteForm({ title, name, folder, act, button, back, path = '' }) {
  $('#view').innerHTML = `<header class="top"><h1>${title}</h1></header><label for="name">Name</label><input id="name" value="${esc(name)}" autocomplete="off">
    <label for="folder">Folder</label><input id="folder" value="${esc(folder)}" list="folders" autocomplete="off" placeholder="Choose one or type a new name"><datalist id="folders">${folders().map(f => `<option value="${esc(f)}"></option>`).join('')}</datalist>
    <p id="problem" class="problem" role="alert"></p><div class="row"><button class="main" id="note-ok" data-act="${act}" data-path="${esc(path)}">${button}</button><a href="${back}" data-act="cancel">Cancel</a></div>`;
  editing = { path: null };
}
// Reads the form. Returns the new path, or null after showing what is wrong.
function formPath(current) {
  const parts = s => s.trim().split('/').map(x => x.trim());
  const folder = $('#folder').value.trim(), name = [...(folder ? parts(folder) : []), ...parts($('#name').value.trim().replace(/\.md$/, ''))].join('/');
  const problem = /[\\:*?"<>|#^[\]]/.test(name) ? 'Leave out these characters: \\ : * ? " < > | # ^ [ ]' : name.split('/').some(s => !s || s.startsWith('.')) ? 'Enter a name that does not start with a dot.'
    : repo.paths('notes/').some(p => p !== current && p.toLowerCase() === `notes/${name}.md`.toLowerCase()) ? 'A note with this name exists already in this folder.' : '';
  $('#problem').textContent = problem;
  return problem ? null : `notes/${name}.md`;
}

function note(path, mode) {
  const text = repo.text(path ?? '');
  const isTodo = path === 'todo.md', name = isTodo ? 'To-dos' : noteName(path ?? '');
  const back = isTodo ? '#/todo' : '#/notes';
  if (text === null && !isTodo) return top(esc(name)) + `<p class="empty">This note does not exist yet.</p><button class="main" data-act="create" data-path="${esc(path)}">Create it</button>`;
  if (mode === 'edit') {
    editing = { path };
    return `<header class="bar"><a class="back" href="${isTodo ? back : link('note', path)}">Done</a><b>${esc(name)}</b><button id="sync-small" data-act="sync">${esc(syncText())}</button></header>
      <label class="hide" for="editor">Text of ${esc(name)}</label><textarea id="editor" spellcheck="true"></textarea>`;
  }
  const own = text.trimStart().startsWith('# ');
  return `<header class="bar"><a class="back" href="${back}">Notes</a><button id="sync-small" data-act="sync">${esc(syncText())}</button><a class="main" href="${link('note', path, 'edit')}">Edit</a></header>
    <article class="prose">${own ? '' : `<h1>${esc(name)}</h1>`}${md(text)}</article>
    ${isTodo ? '' : `<p class="row"><button data-act="move-note" data-path="${esc(path)}">Move or rename</button></p><details class="danger" data-key="delete"><summary>Delete this note</summary><p>It disappears from all your devices. Older versions stay in the Git history.</p><button data-act="delete" data-path="${esc(path)}">Delete note</button></details>`}`;
}
function afterNote(path) {
  if (editing) { const box = $('#editor'); box.value = repo.text(path) ?? ''; if (!box.value.trim() || route()[3]) box.focus(); return; }
  // Make tick boxes work, if every box can be matched to its line.
  const text = repo.text(path); if (text === null) return;
  const lines = taskLines(text), boxes = document.querySelectorAll('.prose input[type=checkbox]'), src = text.split('\n');
  if (!hideComments(text).includes('%%') && lines.length === boxes.length) boxes.forEach((b, i) => {
    b.disabled = false; Object.assign(b.dataset, { act: 'tick', path, line: lines[i], raw: src[lines[i]] });
    b.closest('li')?.classList.add('box');
  });
}

// --- Settings ---

const local = ['localhost', '127.0.0.1'].includes(location.hostname);

// Before connecting, the page is public, so it says as little as possible.
function login() {
  return `<header class="top"><h1>My Dashboard</h1></header><section>
    <label for="owner">Account</label><input id="owner" autocapitalize="off" autocomplete="off">
    <label for="repo">Repository</label><input id="repo" autocapitalize="off" autocomplete="off">
    <label for="token">Key</label><input id="token" type="password" autocomplete="off">
    <button class="main" data-act="connect">Connect</button><p id="problem" class="problem" role="alert"></p></section>
    ${local ? '<section><button data-act="demo">Open with sample data</button></section>' : ''}`;
}

function setup() {
  if (!config) return login();
  const c = config.demo ? { owner: '', repo: '', branch: 'main' } : config;
  return `${top('Settings')}
    <section><h2>${config.demo ? 'Connect to GitHub' : 'Connection'}</h2>
    <label for="owner">GitHub account</label><input id="owner" value="${esc(c.owner)}" autocapitalize="off" autocomplete="off">
    <label for="repo">Data repository</label><input id="repo" value="${esc(c.repo)}" autocapitalize="off" autocomplete="off">
    <label for="branch">Branch</label><input id="branch" value="${esc(c.branch)}" autocapitalize="off" autocomplete="off">
    <label for="token">Access key</label><input id="token" type="password" autocomplete="off" placeholder="${c.token ? 'Saved on this device. Fill in to replace it.' : 'github_pat_…'}">
    <p class="hint">Create the key on GitHub as a <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">fine-grained personal access token</a>. Select only the data repository, and give “Contents” the permission “Read and write”. The key is stored in this browser and sent only to GitHub.</p>
    <button class="main" data-act="connect">${c.token ? 'Save connection' : 'Connect'}</button><p id="problem" class="problem" role="alert"></p></section>
    <section><h2>${config.demo ? 'Sample data' : 'This device'}</h2><p>${config.demo ? 'You are looking at invented content.' : 'Disconnecting removes the access key and the local copy from this browser. Your repository is not changed.'}</p>
      ${!config.demo && repo.pending() + repo.conflicts().length ? `<p class="problem">${repo.pending() + repo.conflicts().length} changed files have not been sent. Disconnecting deletes these changes.</p>` : ''}<button data-act="disconnect">${config.demo ? 'Close sample data' : 'Disconnect this device'}</button></section>`;
}

async function connect() {
  const next = Object.fromEntries(['owner', 'repo', 'branch', 'token'].map(k => [k, $('#' + k)?.value.trim() ?? 'main']));
  if (!next.token) next.token = config?.token ?? '';
  const problem = $('#problem');
  if (Object.values(next).some(v => !v)) return problem.textContent = 'Fill in all fields.';
  problem.textContent = 'Checking the connection…';
  try {
    await new Repo({ config: next, storage: null, fetch: (...a) => fetch(...a) }).api('GET', `git/trees/${encodeURIComponent(next.branch)}`);
  } catch (e) { return problem.textContent = e.message; }
  config = next; localStorage.setItem('dashboard-config', JSON.stringify(config));
  navigator.storage?.persist?.();
  status = { kind: 'idle' }; location.hash = '#/today'; await start();
}

// --- Actions ---

let toastTimer;
function toast(text) { $('#toast').textContent = text; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').textContent = ''; }, 3000); }

const actions = {
  sync, connect,
  demo() { config = { demo: true }; localStorage.setItem('dashboard-config', JSON.stringify(config)); location.hash = '#/today'; start(); },
  async disconnect() {
    clearTimeout(timer);
    if (!config.demo) { await repo.running?.catch(() => {}); await repo.storage.clear(); }
    localStorage.removeItem('dashboard-config'); config = null; status = { kind: 'idle' }; location.hash = '#/'; start();
  },
  tick(el) { const { path, line, raw } = el.dataset; repo.write(path, toggle(repo.text(path) ?? '', +line, raw)); },
  'add-todo'() {
    const box = $('#new-todo'), label = box.value.replace(/\s+/g, ' ').trim(); if (!label) return box.focus();
    const group = $('#new-group')?.value; if (group) sessionStorage.group = group;
    box.value = ''; repo.write('todo.md', addTodo(repo.text('todo.md') ?? '', label, group));
    queueMicrotask(() => $('#new-todo')?.focus());
  },
  'save-paper'(el) {
    const path = readingList(), old = repo.text(path) ?? '# Paper reading list\n';
    repo.write(path, `${old.replace(/\n+$/, '')}\n${/^- \[/m.test(old) ? '' : '\n'}- [ ] ${el.dataset.entry} added ${iso(new Date())}\n`);
    toast('Saved to Paper reading list');
  },
  'new-note'() {
    let n = 1, name; do name = `notes/Note ${iso(new Date())}${n > 1 ? ` (${n})` : ''}.md`; while (n++ && repo.text(name) !== null);
    noteForm({ title: 'New note', name: noteName(name), folder: '', act: 'name-note', button: 'Start writing', back: '#/notes' });
    $('#name').select();
  },
  'name-note'() {
    const path = formPath(); if (path) actions.create({ dataset: { path } });
  },
  'move-note'(el) {
    const { path } = el.dataset;
    if (repo.conflicts().includes(path)) return toast('First choose which version to keep');
    noteForm({ title: 'Move or rename', name: noteName(path).split('/').pop(), folder: folderOf(path), act: 'move-ok', button: 'Save', back: link('note', path), path });
    $('#folder').focus();
  },
  'move-ok'(el) {
    const old = el.dataset.path, path = formPath(old); if (!path) return;
    if (path !== old) { repo.write(path, repo.text(old)); repo.remove(old); toast('Note moved'); }
    editing = null; const to = link('note', path);
    if (location.hash === to) render(); else location.hash = to;
  },
  create(el) { const p = el.dataset.path; repo.write(p, `# ${noteName(p).split('/').pop()}\n\n`); location.hash = link('note', p, 'edit', 'new'); },
  cancel() { editing = null; render(); },
  delete(el) { repo.remove(el.dataset.path); location.hash = '#/notes'; toast('Note deleted'); },
  resolve(el) { repo.resolve(el.dataset.path, el.dataset.choice); toast('Resolved'); sync(); },
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el || el.dataset.act === 'tick') return;
  actions[el.dataset.act]?.(el);
});
document.addEventListener('change', e => { if (e.target.dataset.act === 'tick') actions.tick(e.target); });
document.addEventListener('input', e => {
  if (e.target.id === 'editor') repo.write(editing.path, e.target.value);
  if (e.target.id === 'search') filterNotes(e.target.value);
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing) return;
  if (['name', 'folder'].includes(e.target.id)) { e.preventDefault(); return $('#note-ok').click(); }
  const act = { 'new-todo': 'add-todo', token: 'connect' }[e.target.id];
  if (act) { e.preventDefault(); actions[act](); }
});
document.addEventListener('toggle', e => { // remember which folders are open
  const f = e.target; if (!f.matches?.('details.folder') || $('#search')?.value.trim()) return;
  sessionStorage.folders = JSON.stringify([...openFolders().filter(k => k !== f.dataset.key), ...(f.open ? [f.dataset.key] : [])]);
}, true);
addEventListener('hashchange', () => {
  render(); scrollTo(0, 0);
  const [page, , , n] = route();
  if (page === 'news' && n) document.querySelector(`[data-n="${CSS.escape(n)}"]`)?.scrollIntoView();
  if (page !== 'note') $('#view').focus({ preventScroll: true });
});
addEventListener('online', sync);
addEventListener('offline', () => { if (config && !config.demo) { status = { kind: 'offline' }; renderChrome(); } });
document.addEventListener('visibilitychange', () => {
  if (!config || config.demo) return;
  // Send changes when leaving the app, and look for new ones when returning.
  if (document.hidden ? repo.pending() : Date.now() - lastEvent > 60000) sync();
  lastEvent = Date.now();
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.warn('Offline mode is unavailable', e));
start();
