// Keeps a local copy of the Markdown files and exchanges changes with GitHub.
//
// Every file has a record:
//   base  the text as GitHub last had it (null: not on GitHub)
//   sha   GitHub's version id for `base` (null: not on GitHub)
//   text  the text on this device (null: deleted here)
//   conflict  { text, sha } if the same lines changed here and on GitHub
// A record with text !== base has unsent changes.

import { diff3Merge } from '../vendor/diff3.js';

const LAG_MS = 2 * 60 * 1000; // GitHub's file list can trail a save by a moment
const WANTED = /^(todo\.md|status\.md|conferences\.md|concerts\.md|(news|papers|notes)\/.+\.md)$/;

export class SyncError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

export function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(b64) {
  return new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0)));
}

// Merges line by line. Returns null if both sides changed the same place.
export function merge(mine, base, theirs) {
  const parts = diff3Merge(mine.split('\n'), (base ?? '').split('\n'), theirs.split('\n'), { excludeFalseConflicts: true });
  if (parts.some(p => p.conflict)) return null;
  return parts.flatMap(p => p.ok).join('\n');
}

export const isDirty = r => r.text !== r.base;

export class Repo {
  constructor({ config, storage, fetch, now = Date.now, onChange = () => {} }) {
    Object.assign(this, { config, storage, now, onChange });
    this.fetch = fetch;
    this.files = new Map();
    this.running = null;
  }

  async load() {
    for (const r of await this.storage.all()) this.files.set(r.path, r);
  }

  async reload(path) { // another tab changed this file
    const r = await this.storage.get(path);
    if (r) this.files.set(path, r); else this.files.delete(path);
    this.onChange(path, 'tab');
  }

  text(path) { return this.files.get(path)?.text ?? null; }
  paths(prefix = '') {
    return [...this.files.values()].filter(r => r.text !== null && r.path.startsWith(prefix)).map(r => r.path).sort();
  }
  pending() { return [...this.files.values()].filter(r => isDirty(r) && !r.conflict).length; }
  conflicts() { return [...this.files.values()].filter(r => r.conflict).map(r => r.path); }

  put(r, source) {
    if (r.text === null && r.base === null) { this.files.delete(r.path); this.storage.delete(r.path); }
    else { this.files.set(r.path, r); this.storage.put(r); }
    this.onChange(r.path, source);
  }

  write(path, text, source = 'user') {
    const old = this.files.get(path);
    if (old?.text === text) return;
    this.put({ path, base: null, sha: null, conflict: null, ...old, text }, source);
  }
  remove(path) { this.write(path, null); }

  resolve(path, choice) {
    const r = this.files.get(path);
    if (!r?.conflict) return null;
    const { text, sha } = r.conflict;
    let copy = null;
    if (choice === 'both' && r.text !== null) {
      const stamp = new Date(this.now()).toISOString().slice(0, 16).replace('T', ' ').replace(':', '');
      const name = path.split('/').pop().replace(/\.md$/, '');
      copy = `notes/${name} (my version ${stamp}).md`;
      this.write(copy, r.text);
    }
    this.put({ ...r, base: text, sha, conflict: null, text: choice === 'mine' ? r.text : text }, 'sync');
    return copy;
  }

  // --- GitHub ---

  async api(method, path, body) {
    const { owner, repo, token } = this.config;
    let res;
    try {
      res = await this.fetch(`https://api.github.com/repos/${owner}/${repo}/${path}`, {
        method, cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' },
        body: body && JSON.stringify(body),
      });
    } catch { throw new SyncError('offline', 'No connection'); }
    if (res.ok) return res.status === 204 ? null : res.json();
    if (method !== 'GET' && (res.status === 409 || res.status === 422)) throw new SyncError('stale', 'File changed on GitHub');
    if (res.status === 401) throw new SyncError('auth', 'GitHub did not accept the access key. It may have expired.');
    if (res.status === 403 || res.status === 429) throw new SyncError('denied', 'GitHub refused the request. The access key may lack write permission, or too many requests were sent.');
    if (res.status === 404) throw new SyncError('missing', `GitHub shows no repository ${owner}/${repo} for this access key.`);
    if (res.status >= 500) throw new SyncError('offline', 'GitHub is not responding');
    throw new SyncError('other', `GitHub answered with error ${res.status}`);
  }

  sync() {
    this.running ??= this.run().finally(() => { this.running = null; });
    return this.running;
  }

  async run() {
    for (let round = 0; ; round++) {
      await this.pull();
      try { await this.push(); return; }
      catch (e) { if (e.kind !== 'stale' || round >= 3) throw e; }
    }
  }

  async pull() {
    const tree = await this.api('GET', `git/trees/${encodeURIComponent(this.config.branch)}?recursive=1`);
    if (tree.truncated) throw new SyncError('other', 'The repository is too large for this app.');
    const remote = new Map(tree.tree.filter(t => t.type === 'blob' && WANTED.test(t.path)).map(t => [t.path, t.sha]));
    const lagging = r => r?.pushedAt && this.now() - r.pushedAt < LAG_MS;

    const fetchList = [...remote].filter(([path, sha]) => {
      const r = this.files.get(path);
      if (!r) return true;
      if (r.sha === sha || r.conflict?.sha === sha) return false;
      return !(lagging(r) && r.oldSha === sha);
    });
    let next = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < fetchList.length) {
        const [path, sha] = fetchList[next++];
        const blob = await this.api('GET', `git/blobs/${sha}`);
        this.receive(path, fromBase64(blob.content), sha);
      }
    }));

    for (const r of [...this.files.values()]) {
      if (remote.has(r.path) || r.sha === null || (lagging(r) && r.oldSha === null)) continue;
      // Deleted on GitHub. Keep the file here if it has unsent changes.
      this.put(isDirty(r) ? { ...r, base: null, sha: null, conflict: null } : { ...r, base: null, text: null }, 'sync');
    }
  }

  receive(path, text, sha) {
    const r = this.files.get(path);
    const fresh = { path, base: text, sha, text, conflict: null };
    if (!r || !isDirty(r) || r.text === text || r.text === null) return this.put(fresh, 'sync');
    const merged = merge(r.text, r.base, text);
    if (merged !== null) this.put({ ...fresh, text: merged }, 'sync');
    else this.put({ ...r, conflict: { text, sha } }, 'sync');
  }

  async push() {
    // Deletions go last, so that a moved note is on GitHub before its old copy is removed.
    const unsent = [...this.files.values()].filter(r => isDirty(r) && !r.conflict).sort((a, b) => (a.text === null) - (b.text === null));
    for (const { path } of unsent) {
      const r = this.files.get(path);
      if (!r || !isDirty(r) || r.conflict) continue;
      const sent = r.text;
      const url = `contents/${path.split('/').map(encodeURIComponent).join('/')}`;
      const body = { branch: this.config.branch, ...(r.sha && { sha: r.sha }) };
      let sha = null;
      if (sent === null) await this.api('DELETE', url, { ...body, message: `Delete ${path}` });
      else sha = (await this.api('PUT', url, { ...body, message: `Update ${path}`, content: toBase64(sent) })).content.sha;
      // The text may have changed again while it was being sent.
      const cur = this.files.get(path) ?? { path, text: null };
      this.put({ ...cur, base: sent, sha, oldSha: r.sha, pushedAt: this.now(), conflict: null }, 'sent');
    }
  }
}
