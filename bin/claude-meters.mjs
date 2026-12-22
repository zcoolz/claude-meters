#!/usr/bin/env node
// claude-meters: your Claude Code agent's context window and plan limits, as numbers.
//
//   claude-meters                      this session's context + every account's limits
//   claude-meters --all                every session seen in the last day, every account
//   claude-meters --json               the same, for code
//   claude-meters --probe-if-older 30  refresh any account's limits older than 30 min first
//   claude-meters --probe              refresh every account's limits now
//   claude-meters --card               one line, for a UserPromptSubmit / SessionStart hook
//   claude-meters --session <id>       a given session instead of this one
//
// Context comes from the session's own transcript (exact). Limits come from the
// status line (terminal sessions) or from a probe: one tiny headless Haiku call
// whose output carries the account's rate-limit state. The VS Code panel never runs
// a status line, so for a panel session the probe is the only source.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  HOME, METERS_DIR, SESS_DIR, WINDOWS_FILE, readJson, mtime, kTok, fmt, writeAtomic,
  localTime, ago, readStdin, ownConfigDir, isDefaultDir, accountKey, configDirFromTranscript,
  accounts, labelOf, weeklyFile, scanTranscript, windowRecord, newer, live, limitReached, countTo, pctOf,
} from '../lib/common.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };

const HELP = `claude-meters: your Claude Code context window and plan limits, as numbers.

  claude-meters                      this session's context + every account's limits
  claude-meters --all                every session seen in the last day, every account
  claude-meters --json               machine-readable
  claude-meters --probe-if-older 30  refresh limits older than 30 minutes first
  claude-meters --probe              refresh every account's limits now
  claude-meters --card               one line for a Claude Code hook
  claude-meters --session <id>       a given session

Readings live in ${METERS_DIR}. See the README for setup.`;

// ---- Context -------------------------------------------------------------------
function findTranscript(id, hint) {
  if (hint && fs.existsSync(hint)) return hint;
  for (const a of accounts().list) {
    try {
      for (const d of fs.readdirSync(path.join(a.dir, 'projects'))) {
        const f = path.join(a.dir, 'projects', d, `${id}.jsonl`);
        if (fs.existsSync(f)) return f;
      }
    } catch {}
  }
  return null;
}

function windowFor(rec, model) {
  return rec?.context?.window_tokens
    || Number(process.env.CLAUDE_METERS_WINDOW) || null
    || (model && (readJson(WINDOWS_FILE) || {})[model]) || null;
}

function contextFor(id, hint) {
  const rec = readJson(path.join(SESS_DIR, `${id}.json`));
  const tx = findTranscript(id, hint || rec?.transcript_path);
  const scan = tx ? scanTranscript(tx) : null;
  const dir = configDirFromTranscript(tx) || ownConfigDir();
  const account = rec?.account || accountKey(dir);
  if (scan?.compacted) return { account, compacted: true, pre_tokens: scan.pre_tokens, observed_at: scan.at, source: 'transcript' };
  if (rec?.context && (!scan || Date.parse(rec.context.observed_at) >= Date.parse(scan.at))) {
    const to = countTo(rec.context.window_tokens, rec.model || scan?.model, tx, dir);
    return { account, ...rec.context, ...to, ...(to.limit_tokens ? pctOf(rec.context.used_tokens, to.limit_tokens) : {}), source: 'status line' };
  }
  if (!scan) return { account, none: true };
  const win = windowFor(rec, scan.model);
  const to = countTo(win, scan.model, tx, dir);
  return {
    account, used_tokens: scan.used_tokens, window_tokens: win, ...to, ...pctOf(scan.used_tokens, to.limit_tokens),
    observed_at: scan.at, source: 'transcript',
  };
}

function contextText(c) {
  if (!c || c.none) return 'no response yet';
  if (c.compacted) return `just compacted${c.pre_tokens ? ` (was ${kTok(c.pre_tokens)})` : ''}; the next response gives the new figure`;
  if (!c.limit_tokens) return `${fmt(c.used_tokens)} tokens (window size unknown: set CLAUDE_METERS_WINDOW, or run one terminal session with the status line)`;
  return `${fmt(c.used_tokens)} of ${fmt(c.limit_tokens)} tokens (${c.limit_from}) = ${c.used_pct}% used, ${c.free_pct}% free`;
}

// ---- Limits --------------------------------------------------------------------
function limitsOf(a) {
  const w = readJson(weeklyFile(a.key)) || {};
  return { weekly: live(w.seven_day), five_hour: live(w.five_hour) };
}

function limitText(w) {
  return `${w.used_pct}% used, ${w.free_pct}% free${limitReached(w) ? ', LIMIT REACHED' : ''}${w.resets_at ? `, resets ${localTime(w.resets_at)}` : ''}`;
}

// ---- Probe ---------------------------------------------------------------------
function claudeCommand() {
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  for (const b of [process.env.CLAUDE_METERS_CLAUDE_BIN, process.env.CLAUDE_CODE_EXECPATH, path.join(HOME, '.local', 'bin', exe)]) {
    if (b && fs.existsSync(b)) return { bin: b, shell: false };
  }
  return { bin: 'claude', shell: process.platform === 'win32' }; // npm's claude.cmd needs a shell on Windows
}

// One headless Haiku call, "ok", no MCP servers, no hooks, not saved. Claude Code's
// stream reports the account's rate-limit state in a rate_limit_event (an
// undocumented message; if an update removes it, the probe reports that plainly).
// A capped account's call is refused, which costs nothing and still reports.
function probe(acct) {
  const { bin, shell } = claudeCommand();
  const cwd = path.join(os.tmpdir(), 'claude-meters-probe');
  fs.mkdirSync(cwd, { recursive: true });
  const settings = path.join(cwd, 'probe-settings.json');
  fs.writeFileSync(settings, JSON.stringify({ disableAllHooks: true }));
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([k]) => !/^(CLAUDE_CODE_|CLAUDECODE$|CLAUDE_AGENT_SDK|CLAUDE_PID$|CLAUDE_EFFORT$)/.test(k)));
  env.CLAUDE_METERS_NO_CARD = '1';
  // The default account is reached by UNSETTING CLAUDE_CONFIG_DIR: its main config
  // file is ~/.claude.json, which a CLAUDE_CONFIG_DIR of ~/.claude would not read.
  if (isDefaultDir(acct.dir)) delete env.CLAUDE_CONFIG_DIR; else env.CLAUDE_CONFIG_DIR = acct.dir;
  const argv = ['-p', 'ok', '--model', 'haiku', '--output-format', 'stream-json', '--verbose', '--max-turns', '1',
    '--strict-mcp-config', '--setting-sources', 'user', '--settings', settings, '--no-session-persistence'];
  const q = (s) => (/[\s"&|<>^]/.test(s) ? `"${s}"` : s);
  const r = shell
    ? spawnSync([q(bin), ...argv.map(q)].join(' '), { cwd, env, shell: true, encoding: 'utf8', timeout: 120000, windowsHide: true })
    : spawnSync(bin, argv, { cwd, env, encoding: 'utf8', timeout: 120000, windowsHide: true });
  const events = String(r.stdout || '').split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const ev = events.filter((o) => o.type === 'rate_limit_event').pop();
  if (!ev) {
    const res = events.find((o) => o.type === 'result');
    return { error: `no rate-limit report (exit ${r.status}${r.error ? `, ${r.error.message}` : ''}${res?.is_error ? `, ${String(res.result).slice(0, 120)}` : ''})` };
  }
  const info = ev.rate_limit_info || {};
  const wins = { ...(info.unifiedWindows || {}) };
  for (const k of ['seven_day', 'five_hour']) {
    if (wins[k] || info.rateLimitType !== k) continue;
    const u = typeof info.utilization === 'number' ? info.utilization : (info.status === 'rejected' ? 1 : undefined);
    if (u !== undefined) wins[k] = { utilization: u, resetsAt: info.resetsAt, status: info.status };
  }
  const now = new Date().toISOString();
  const rec = (w) => (w && typeof w.utilization === 'number'
    ? windowRecord(w.utilization * 100, w.resetsAt, now, 'probe', w.status || info.status) : null);
  const file = weeklyFile(acct.key);
  const prev = readJson(file) || {};
  writeAtomic(file, { account: acct.key, seven_day: newer(rec(wins.seven_day), prev.seven_day) || null, five_hour: newer(rec(wins.five_hour), prev.five_hour) || null });
  return { ok: true };
}

const probeMinutes = () => {
  const v = process.env.CLAUDE_METERS_PROBE_MIN;
  return v === 'off' ? null : Number(v ?? 30);
};
const stale = (a, maxMin) => {
  const w = limitsOf(a).weekly;
  return !w || Date.now() - Date.parse(w.observed_at) >= maxMin * 60000;
};
const probeable = (a) => {
  const cfg = readJson(path.join(METERS_DIR, 'accounts.json'));
  const entry = (cfg?.accounts || []).find((x) => x?.dir && accountKey(String(x.dir).replace(/^~(?=$|[\\/])/, HOME)) === a.key);
  return !(entry && entry.probe === false);
};

function maybeProbe() {
  const always = flag('--probe');
  const olderMin = opt('--probe-if-older');
  if (!always && olderMin === undefined) return;
  for (const a of accounts().list.filter(probeable)) {
    if (!always && !stale(a, Number(olderMin))) continue;
    const p = probe(a);
    if (p.error && !flag('--quiet')) console.log(`probe ${labelOf(a)}: ${p.error}`);
  }
}

// The card never waits on a probe: a stale account is refreshed by ONE detached
// child, kept to one per 3 minutes by a lock.
function backgroundProbe() {
  const maxMin = probeMinutes();
  if (maxMin == null) return;
  if (!accounts().list.filter(probeable).some((a) => stale(a, maxMin))) return;
  const lock = path.join(METERS_DIR, 'probe.lock');
  if (Date.now() - mtime(lock) < 3 * 60000) return;
  fs.mkdirSync(METERS_DIR, { recursive: true });
  fs.writeFileSync(lock, String(process.pid));
  spawn(process.execPath, [fileURLToPath(import.meta.url), '--probe-if-older', String(maxMin), '--quiet'],
    { detached: true, stdio: 'ignore', windowsHide: true, env: process.env }).unref();
}

// ---- Card ------------------------------------------------------------------------
async function card() {
  if (process.env.CLAUDE_METERS_NO_CARD) return;
  let hook = null;
  try { hook = JSON.parse((await readStdin()) || 'null'); } catch {}
  const id = hook?.session_id || process.env.CLAUDE_CODE_SESSION_ID;
  const c = id ? contextFor(id, hook?.transcript_path) : null;
  try { backgroundProbe(); } catch {}
  const { list } = accounts();
  const own = c?.account || accountKey(ownConfigDir());
  const ordered = [...list.filter((a) => a.key === own), ...list.filter((a) => a.key !== own)];
  const parts = [];
  if (c?.compacted || c?.none || !c) parts.push(`context ${contextText(c)}`);
  else if (c.limit_tokens) parts.push(`context ${kTok(c.used_tokens)} of ${kTok(c.limit_tokens)} (${c.limit_from}) = ${c.used_pct}% used, ${c.free_pct}% free`);
  else parts.push(`context ${kTok(c.used_tokens)} tokens (window unknown)`);
  for (const a of ordered) {
    const { weekly, five_hour: fh } = limitsOf(a);
    const name = `${labelOf(a)}${a.key === own ? ', this session' : ''}`;
    if (!weekly) {
      const auto = probeMinutes() != null && probeable(a);
      parts.push(`weekly (${name}): ${auto ? 'refreshing in the background' : 'no reading yet (claude-meters --probe)'}`);
      continue;
    }
    let s = `weekly (${name}) ${limitText(weekly)} (as of ${ago(weekly.observed_at)})`;
    if (fh && (limitReached(fh) || fh.used_pct >= 90)) s += `; 5-hour ${limitText(fh)}`;
    parts.push(s);
  }
  console.log(`📊 METERS: ${parts.join(' · ')}. Details: claude-meters --all.`);
}

// ---- Main ------------------------------------------------------------------------
function sessionsToShow(all) {
  const me = process.env.CLAUDE_CODE_SESSION_ID;
  const pick = opt('--session');
  if (pick) return [pick];
  if (!all) return me ? [me] : [];
  let ids = [];
  try {
    ids = fs.readdirSync(SESS_DIR).filter((f) => f.endsWith('.json'))
      .map((f) => ({ id: f.slice(0, -5), m: mtime(path.join(SESS_DIR, f)) }))
      .filter((x) => Date.now() - x.m < 24 * 3600 * 1000)
      .sort((a, b) => b.m - a.m).map((x) => x.id);
  } catch {}
  if (me && !ids.includes(me)) ids.unshift(me);
  return ids;
}

try {
  if (flag('--help') || flag('-h')) { console.log(HELP); process.exit(0); }
  if (flag('--card')) { await card(); process.exit(0); }
  maybeProbe();
  if (flag('--quiet')) process.exit(0);
  const me = process.env.CLAUDE_CODE_SESSION_ID;
  const sessions = sessionsToShow(flag('--all')).map((id) => ({ session_id: id, ...contextFor(id) }));
  const accts = accounts().list.map((a) => ({ account: a.key, label: a.label, dir: a.dir, ...limitsOf(a) }));
  if (flag('--json')) { console.log(JSON.stringify({ sessions, accounts: accts }, null, 2)); process.exit(0); }
  if (!sessions.length) console.log('no session: run inside Claude Code, or pass --session <id> or --all');
  for (const s of sessions) {
    console.log(`session ${s.session_id} [${s.account}]${s.session_id === me ? ' (this session)' : ''}`);
    console.log(`  context: ${contextText(s)}${s.observed_at ? `  [${s.source}, ${ago(s.observed_at)}]` : ''}`);
  }
  for (const a of accts) {
    const name = a.label ? `${a.label} (${a.account})` : a.account;
    if (a.weekly) console.log(`weekly limit [${name}]: ${limitText(a.weekly)}  [${a.weekly.source}, ${ago(a.weekly.observed_at)}]`);
    else console.log(`weekly limit [${name}]: no reading yet (run claude-meters --probe-if-older 30)`);
    if (a.five_hour) console.log(`5-hour limit [${name}]: ${limitText(a.five_hour)}  [${a.five_hour.source}, ${ago(a.five_hour.observed_at)}]`);
  }
} catch (e) {
  console.log(`claude-meters: ${(e && e.message) || e}`);
  process.exit(1);
}
