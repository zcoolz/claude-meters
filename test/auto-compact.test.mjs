// What the card counts to: the smaller of the model's window and the size where auto-compact fires.
// Every case runs the real programs in a made-up home folder; nothing of yours is read and nothing is probed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.CLAUDE_METERS_TEST_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ID = '00000000-0000-4000-8000-000000000001';
const at = (n) => new Date(Date.UTC(2026, 11, 22, 12, 0, n)).toISOString();
const answer = (model, tokens, n, more = {}) => ({ type: 'assistant', timestamp: at(n), message: { role: 'assistant', model, usage: { input_tokens: 10, cache_read_input_tokens: tokens - 10 } }, ...more });
const compaction = (trigger, preTokens, n) => ({ type: 'system', subtype: 'compact_boundary', timestamp: at(n), compactMetadata: { trigger, preTokens } });

function home({ settings, lines, record, forced }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meters-test-'));
  const config = path.join(dir, '.claude'), folder = path.join(config, 'projects', 'garden'), file = path.join(folder, `${ID}.jsonl`);
  fs.mkdirSync(folder, { recursive: true });
  if (settings) fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify(settings));
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const env = { ...process.env, HOME: dir, USERPROFILE: dir, CLAUDE_CONFIG_DIR: config, CLAUDE_METERS_DIR: path.join(dir, 'readings'), CLAUDE_METERS_WINDOW: '1000000', CLAUDE_METERS_PROBE_MIN: 'off', CLAUDE_CODE_SESSION_ID: ID };
  delete env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
  if (forced) env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = forced;
  if (record) {
    fs.mkdirSync(path.join(dir, 'readings', 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'readings', 'sessions', `${ID}.json`), JSON.stringify({ session_id: ID, account: '.claude', transcript_path: file, ...record }));
  }
  const run = (bin, args, input) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', bin), ...args], { env, input: JSON.stringify(input), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  return {
    card: () => run('claude-meters.mjs', ['--card'], { session_id: ID, transcript_path: file }).split(' · ')[0],
    json: () => JSON.parse(run('claude-meters.mjs', ['--json'], {})).sessions[0],
    statusLine: (size) => run('claude-meters-statusline.mjs', [], { session_id: ID, transcript_path: file, model: { id: 'claude-opus-5-6' }, context_window: { total_input_tokens: 366000, context_window_size: size, used_percentage: 36.6 } }),
    done: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}
const check = (name, setup, fn) => test(name, () => { const h = home(setup); try { fn(h); } finally { h.done(); } });
const OPUS = 'claude-opus-5-6', SONNET = 'claude-sonnet-5-6';

check('1. a size saved for the model is what the card counts to', { settings: { modelSettings: { [OPUS]: { autoCompactWindow: 400000 } } }, lines: [answer(OPUS, 366000, 1)] }, (h) => {
  assert.match(h.card(), /context 366k of 400k \(the saved auto-compact size\) = 91\.5% used, 8\.5% free/);
  const j = h.json();
  assert.equal(j.limit_tokens, 400000); assert.equal(j.window_tokens, 1000000); assert.equal(j.used_pct, 91.5);
});
check('2. nothing saved: the last automatic compaction shows where it fires', { settings: { modelSettings: { [OPUS]: {} } }, lines: [answer(OPUS, 360000, 1), compaction('auto', 367974, 2), answer(OPUS, 331177, 3)] }, (h) => {
  assert.match(h.card(), /context 331k of 368k \(where auto-compact last fired\) = 90% used, 10% free/);
});
check('3. nothing saved and nothing on record: the full window', { lines: [answer(OPUS, 366000, 1)] }, (h) => {
  assert.match(h.card(), /context 366k of 1M \(the full window\) = 36\.6% used, 63\.4% free/);
});
check('4. the conversation changed its model: the other model\'s compaction says nothing', { lines: [answer(OPUS, 360000, 1), compaction('auto', 367974, 2), answer(SONNET, 366000, 3)] }, (h) => {
  assert.match(h.card(), /of 1M \(the full window\)/);
});
check('5. back on the first model: its own older compaction counts, not the newer one of the other', { lines: [answer(OPUS, 360000, 1), compaction('auto', 367974, 2), answer(SONNET, 960000, 3), compaction('auto', 968261, 4), answer(OPUS, 200000, 5)] }, (h) => {
  assert.match(h.card(), /of 368k \(where auto-compact last fired\)/);
});
check('6. a compaction someone asked for by hand does not count', { lines: [answer(OPUS, 200000, 1), compaction('manual', 210000, 2), answer(OPUS, 150000, 3)] }, (h) => {
  assert.match(h.card(), /of 1M \(the full window\)/);
});
check('7. a saved size above the model\'s window cannot raise the limit', { settings: { modelSettings: { [OPUS]: { autoCompactWindow: 3000000 } } }, lines: [answer(OPUS, 366000, 1)] }, (h) => {
  assert.match(h.card(), /of 1M \(the full window\)/);
});
check('8. "auto" saved for the model beats a size at the top of the file', { settings: { autoCompactWindow: 700000, modelSettings: { [OPUS]: { autoCompactWindow: 'auto' } } }, lines: [answer(OPUS, 366000, 1)] }, (h) => {
  assert.match(h.card(), /of 1M \(the full window\)/);
});
check('9. a size at the top of the file counts for a model with no entry', { settings: { autoCompactWindow: 700000 }, lines: [answer(OPUS, 350000, 1)] }, (h) => {
  assert.match(h.card(), /context 350k of 700k \(the saved auto-compact size\) = 50% used/);
});
check('10. a dated or [1m] spelling is the same model', { settings: { modelSettings: { [OPUS]: { autoCompactWindow: 400000 } } }, lines: [answer(`${OPUS}-20261201`, 200000, 1)] }, (h) => {
  assert.match(h.card(), /of 400k \(the saved auto-compact size\)/);
});
check('11. a terminal session\'s stored reading counts to the same limit', { settings: { modelSettings: { [OPUS]: { autoCompactWindow: 400000 } } }, lines: [answer(OPUS, 366000, 1)], record: { model: OPUS, context: { used_tokens: 366000, window_tokens: 1000000, used_pct: 36.6, free_pct: 63.4, observed_at: at(5) } } }, (h) => {
  assert.match(h.card(), /context 366k of 400k \(the saved auto-compact size\) = 91\.5% used/);
});
check('12. the status line shows the same figure as the card', { settings: { modelSettings: { [OPUS]: { autoCompactWindow: 400000 } } }, lines: [answer(OPUS, 366000, 1)] }, (h) => {
  assert.match(h.statusLine(1000000), /^ctx 366k\/400k \(91\.5% used\)/);
});
check('13. right after a compaction the card says so, as before', { lines: [answer(OPUS, 360000, 1), compaction('auto', 367974, 2)] }, (h) => {
  assert.match(h.card(), /just compacted \(was 368k\)/);
});
check('14. text in a conversation that looks like a compaction record is not one', { lines: [answer(OPUS, 300000, 1), { type: 'user', timestamp: at(2), message: { role: 'user', content: '"subtype":"compact_boundary" {"trigger":"auto","preTokens":5}' } }, answer(OPUS, 366000, 3)] }, (h) => {
  assert.match(h.card(), /of 1M \(the full window\)/);
});
check('15. CLAUDE_CODE_AUTO_COMPACT_WINDOW overrides the saved size', { forced: '500000', settings: { modelSettings: { [OPUS]: { autoCompactWindow: 400000 } } }, lines: [answer(OPUS, 350000, 1)] }, (h) => {
  assert.match(h.card(), /context 350k of 500k \(CLAUDE_CODE_AUTO_COMPACT_WINDOW\) = 70% used/);
});
check('16. a word in that variable is no size: the saved one counts', { forced: 'auto', settings: { modelSettings: { [OPUS]: { autoCompactWindow: 400000 } } }, lines: [answer(OPUS, 350000, 1)] }, (h) => {
  assert.match(h.card(), /of 400k \(the saved auto-compact size\)/);
});
