// Shared helpers for claude-meters. No dependencies; Node 18 or newer.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const HOME = os.homedir();
// Where the readings live: one folder for every account on this machine.
export const METERS_DIR = process.env.CLAUDE_METERS_DIR || path.join(HOME, '.claude-meters');
export const SESS_DIR = path.join(METERS_DIR, 'sessions');
export const WINDOWS_FILE = path.join(METERS_DIR, 'windows.json');

export const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
export const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
export const round1 = (n) => Math.round(n * 10) / 10;
export const kTok = (n) => (n >= 1e6 ? `${round1(n / 1e6)}M` : `${Math.round(n / 1000)}k`);
export const fmt = (n) => n.toLocaleString('en-US');

export function writeAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}

const TIME = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' };
export const localTime = (iso) => new Date(iso).toLocaleString('en-US', TIME);
export const ago = (iso) => {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${round1(s / 3600)} h ago`;
};

export function readStdin(waitMs = 1500) {
  if (process.stdin.isTTY) return Promise.resolve('');
  return new Promise((resolve) => {
    let s = '';
    const t = setTimeout(() => resolve(s), waitMs);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (d) => { s += d; });
    process.stdin.on('end', () => { clearTimeout(t); resolve(s); });
    process.stdin.on('error', () => { clearTimeout(t); resolve(s); });
  });
}

// ---- Accounts ---------------------------------------------------------------
// A Claude Code account on this machine is a config folder: CLAUDE_CONFIG_DIR, or
// ~/.claude when it is unset. Two accounts never share a reading.
export const DEFAULT_CONFIG_DIR = path.join(HOME, '.claude');
export const ownConfigDir = () => path.resolve(process.env.CLAUDE_CONFIG_DIR || DEFAULT_CONFIG_DIR);
export const isDefaultDir = (dir) => path.resolve(dir).toLowerCase() === path.resolve(DEFAULT_CONFIG_DIR).toLowerCase();
export const accountKey = (dir) => path.basename(path.resolve(dir)).replace(/[^\w.-]/g, '_');

// A transcript lives at <config>/projects/<folder>/<session>.jsonl.
export function configDirFromTranscript(tx) {
  if (!tx) return null;
  const projects = path.dirname(path.dirname(tx));
  return path.basename(projects) === 'projects' ? path.dirname(projects) : null;
}

// Every account to show: the caller's own; each ~/.claude* folder that holds a
// projects/ folder; and any listed in <meters dir>/accounts.json:
//   { "accounts": [ { "dir": "~/.claude-work", "label": "work" } ] }
export function accounts() {
  const list = new Map();
  const add = (dir, label) => {
    const d = path.resolve(dir);
    const k = accountKey(d);
    if (!list.has(k)) list.set(k, { key: k, dir: d, label: label || null });
    else if (label) list.get(k).label = label;
  };
  const own = ownConfigDir();
  add(own);
  try {
    for (const e of fs.readdirSync(HOME, { withFileTypes: true })) {
      if (e.isDirectory() && /^\.claude([-_.][\w.-]+)?$/.test(e.name) && fs.existsSync(path.join(HOME, e.name, 'projects'))) {
        add(path.join(HOME, e.name));
      }
    }
  } catch {}
  const cfg = readJson(path.join(METERS_DIR, 'accounts.json'));
  for (const a of (cfg && cfg.accounts) || []) {
    if (a && a.dir) add(String(a.dir).replace(/^~(?=$|[\\/])/, HOME), a.label);
  }
  const ownKey = accountKey(own);
  const all = [...list.values()];
  return { ownKey, list: [all.find((a) => a.key === ownKey), ...all.filter((a) => a.key !== ownKey)] };
}
export const labelOf = (a) => (a.label ? `${a.label}` : a.key);
export const weeklyFile = (key) => path.join(METERS_DIR, `weekly-${key}.json`);

// ---- Transcript ---------------------------------------------------------------
// The last main-thread API response in a transcript: its time and the tokens it
// sent (input + cache reads + cache writes = what is in the window). Reads at most
// the last 64 MB (long sessions pass 1 GB). A compaction met first is reported as
// such: the last response before it describes the OLD conversation.
export function scanTranscript(file) {
  let size;
  try { size = fs.statSync(file).size; } catch { return null; }
  for (const span of [4 << 20, 64 << 20]) {
    const start = Math.max(0, size - span);
    let text;
    try {
      const fd = fs.openSync(file, 'r');
      const buf = Buffer.alloc(size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      fs.closeSync(fd);
      text = buf.toString('utf8');
    } catch { return null; }
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= (start > 0 ? 1 : 0); i--) {
      const l = lines[i];
      if (l.includes('"subtype":"compact_boundary"')) {
        let b; try { b = JSON.parse(l); } catch { continue; }
        if (b.isSidechain) continue;
        return { compacted: true, at: b.timestamp || null, pre_tokens: b.compactMetadata?.preTokens ?? null };
      }
      if (!l.includes('"type":"assistant"')) continue;
      let o; try { o = JSON.parse(l); } catch { continue; }
      if (o.type !== 'assistant' || o.isSidechain || !o.timestamp) continue;
      const u = o.message?.usage;
      const used = u ? (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) : 0;
      if (!used) continue;
      return { at: new Date(o.timestamp).toISOString(), used_tokens: used, model: o.message?.model || null };
    }
    if (start === 0) break;
  }
  return null;
}

// ---- Where auto-compact fires ---------------------------------------------------
// A session compacts at its auto-compact size, which can be far below the model's
// window: a meter that counts to the window alone never warns. Best source first:
//   0. CLAUDE_CODE_AUTO_COMPACT_WINDOW, which overrides the saved size;
//   1. the size saved for this model (what /autocompact writes): modelSettings in the
//      account's settings.json, else that file's top-level autoCompactWindow;
//   2. the last automatic compaction in the transcript that this same model ran.
// With neither, the model's window is all there is to count to.
const canonicalModel = (m) => String(m || '').toLowerCase().replace(/^.*?(?=claude-)/, '')
  .replace(/\[[^\]]*\]$/, '').replace(/@.*$/, '').replace(/-v\d+(:\d+)?$/, '').replace(/-\d{8}$/, '');

export function savedCompactSize(configDir, model) {
  const s = readJson(path.join(configDir, 'settings.json'));
  const want = canonicalModel(model);
  if (!s || !want) return null;
  const entry = (Object.entries(s.modelSettings || {}).find(([k]) => canonicalModel(k) === want) || [])[1];
  const v = entry?.autoCompactWindow ?? s.autoCompactWindow;
  return Number.isInteger(v) && v > 0 ? v : null; // "auto" is not a saved size
}

// The whole line of a transcript around a byte offset, parsed, and where it starts.
function lineAt(buf, i) {
  const from = buf.lastIndexOf(10, i) + 1;
  const nl = buf.indexOf(10, i);
  let o = null;
  try { o = JSON.parse(buf.toString('utf8', from, nl < 0 ? buf.length : nl)); } catch {}
  return { from, o };
}
function* linesBack(buf, needle, end) {
  for (let at = end; at > 0;) {
    const hit = buf.lastIndexOf(needle, at - 1);
    if (hit < 0) return;
    const l = lineAt(buf, hit);
    yield l;
    at = l.from;
  }
}
export function lastAutoCompact(file, model) {
  const want = canonicalModel(model);
  let buf;
  try {
    const size = fs.statSync(file).size;
    const start = Math.max(0, size - (64 << 20));
    const fd = fs.openSync(file, 'r');
    try { buf = Buffer.alloc(size - start); fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
  } catch { return null; }
  for (const { from, o } of linesBack(buf, '"subtype":"compact_boundary"', buf.length)) {
    const m = o?.type === 'system' && !o.isSidechain ? o.compactMetadata : null;
    if (m?.trigger !== 'auto' || !(m.preTokens > 0)) continue;
    // The record does not name its model; the last response before it does.
    for (const { o: r } of linesBack(buf, '"type":"assistant"', from)) {
      if (r?.type !== 'assistant' || r.isSidechain || !/claude-/.test(r.message?.model || '')) continue;
      if (canonicalModel(r.message.model) === want) return m.preTokens;
      break;
    }
  }
  return null;
}

// What the meter counts to: the smaller of the model's window and the auto-compact size.
export function countTo(windowTokens, model, transcript, configDir) {
  const forced = Number(process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW) || null;
  const saved = forced ? null : savedCompactSize(configDir, model);
  const size = forced || saved || (transcript ? lastAutoCompact(transcript, model) : null);
  if (size && (!windowTokens || size <= windowTokens)) {
    return { limit_tokens: size, limit_from: forced ? 'CLAUDE_CODE_AUTO_COMPACT_WINDOW' : saved ? 'the saved auto-compact size' : 'where auto-compact last fired' };
  }
  return { limit_tokens: windowTokens || null, limit_from: windowTokens ? 'the full window' : null };
}
export const pctOf = (used, limit) => {
  const pct = limit ? (used / limit) * 100 : null;
  return { used_pct: pct == null ? null : round1(pct), free_pct: pct == null ? null : round1(Math.max(0, 100 - pct)) };
};

// ---- Limit windows -------------------------------------------------------------
export function windowRecord(usedPct, resetsAtSec, observedAt, source, status) {
  if (typeof usedPct !== 'number') return null;
  const resetsMs = typeof resetsAtSec === 'number' ? resetsAtSec * 1000 : null;
  return {
    used_pct: round1(usedPct),
    free_pct: round1(100 - usedPct),
    resets_at: resetsMs ? new Date(resetsMs).toISOString() : null,
    observed_at: observedAt,
    source,
    status: status || null,
  };
}
// The newer of two readings; an older one never replaces a newer one.
export const newer = (a, b) => (a && (!b || Date.parse(a.observed_at) >= Date.parse(b.observed_at)) ? a : b);
// Drop a reading once its window has reset: it described the previous window.
export const live = (w) => (w && (!w.resets_at || Date.parse(w.resets_at) > Date.now()) ? w : null);
export const limitReached = (w) => !!w && (w.status === 'rejected' || w.used_pct >= 100);
