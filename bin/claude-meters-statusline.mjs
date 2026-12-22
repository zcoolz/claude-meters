#!/usr/bin/env node
// claude-meters-statusline: Claude Code's statusLine command.
//
// Claude Code pipes its session JSON on stdin after each response (and every
// refreshInterval seconds). That JSON carries both meters:
//   context_window.{total_input_tokens, context_window_size, used_percentage}
//   rate_limits.{seven_day, five_hour}.{used_percentage, resets_at}  (subscribers)
// This writes them to ~/.claude-meters so any agent can read them later
// (claude-meters), and prints one short line for the status bar.
//
// Every reading is stamped with the session's LAST API RESPONSE (from its
// transcript), never with the time this script runs: a reopened session hands
// over its last response's numbers, which can be days old.
// It never throws: a status line that errors shows nothing useful.

import path from 'node:path';
import {
  SESS_DIR, WINDOWS_FILE, readJson, writeAtomic, readStdin, round1, kTok, localTime,
  ownConfigDir, accountKey, configDirFromTranscript, scanTranscript, weeklyFile,
  windowRecord, newer, live, limitReached, countTo, pctOf,
} from '../lib/common.mjs';

try {
  const j = JSON.parse(await readStdin(3000));
  const scan = scanTranscript(j.transcript_path);
  if (!scan) { process.stdout.write('meters: no response yet'); process.exit(0); }
  const asOf = scan.at || new Date().toISOString();
  const key = accountKey(configDirFromTranscript(j.transcript_path) || ownConfigDir());

  // Context: Claude Code's own numbers.
  const cw = j.context_window || {};
  const u = cw.current_usage;
  const used = typeof cw.total_input_tokens === 'number' && cw.total_input_tokens > 0
    ? cw.total_input_tokens
    : (u ? (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) : null);
  const size = typeof cw.context_window_size === 'number' ? cw.context_window_size : null;
  const pct = typeof cw.used_percentage === 'number' ? cw.used_percentage : (used != null && size ? (used / size) * 100 : null);
  const context = used == null ? null : {
    used_tokens: used, window_tokens: size,
    used_pct: pct == null ? null : round1(pct), free_pct: pct == null ? null : round1(100 - pct),
    observed_at: asOf,
  };

  // Learn each model's window size, for sessions where no status line runs.
  const model = j.model?.id || scan.model;
  if (size && model) {
    const w = readJson(WINDOWS_FILE) || {};
    if (w[model] !== size) { w[model] = size; writeAtomic(WINDOWS_FILE, w); }
  }

  // Limits: per account; a reading replaces the stored one only if it is newer.
  const rl = j.rate_limits || {};
  const wk = windowRecord(rl.seven_day?.used_percentage, rl.seven_day?.resets_at, asOf, 'status line');
  const fh = windowRecord(rl.five_hour?.used_percentage, rl.five_hour?.resets_at, asOf, 'status line');
  const file = weeklyFile(key);
  const prev = readJson(file) || {};
  if (wk || fh) {
    writeAtomic(file, { account: key, seven_day: newer(wk, prev.seven_day) || null, five_hour: newer(fh, prev.five_hour) || null });
  }
  const stored = readJson(file) || {};
  const weekly = newer(wk, live(stored.seven_day));

  if (j.session_id) {
    writeAtomic(path.join(SESS_DIR, `${j.session_id}.json`), {
      session_id: j.session_id, account: key, model: model || null,
      transcript_path: j.transcript_path || null, context,
    });
  }

  const parts = [];
  if (context) {
    // The same end point as the card: auto-compact when its size is known, else the window.
    const { limit_tokens: limit } = countTo(size, model, j.transcript_path, configDirFromTranscript(j.transcript_path) || ownConfigDir());
    const p = limit ? pctOf(context.used_tokens, limit).used_pct : context.used_pct;
    parts.push(`ctx ${kTok(context.used_tokens)}${limit ? `/${kTok(limit)}` : ''}${p != null ? ` (${p}% used)` : ''}`);
  }
  if (weekly) {
    const old = Date.now() - Date.parse(weekly.observed_at) > 3600000 ? ` (OLD: as of ${localTime(weekly.observed_at)})` : '';
    const hit = limitReached(weekly) ? ' LIMIT REACHED' : '';
    parts.push(`week ${weekly.free_pct}% free${hit}${old}${weekly.resets_at ? ` · resets ${localTime(weekly.resets_at)}` : ''}`);
  }
  process.stdout.write(parts.join(' · ') || 'meters: no reading yet');
} catch (e) {
  process.stdout.write(`meters: ${String((e && e.message) || e).slice(0, 60)}`);
}
