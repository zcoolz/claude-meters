# claude-meters

Your Claude Code agent can see its own context window and plan limits, as numbers, on every prompt.

```
📊 METERS: context 330k of 1M = 33% used, 67% free · weekly (.claude, this session) 24% used, 76% free, resets Tue, Dec 22, 3:00 AM CST (as of 2 min ago) · weekly (.claude-work) 100% used, 0% free, LIMIT REACHED, resets Wed, Dec 16, 8:00 AM CST (as of 5 min ago). Details: claude-meters --all. The context ring counts to auto-compact, not to the full window.
```

Claude Code shows these numbers to you: `/usage`, `/context`, the context ring, the weekly banner. It does not show them to the agent. With claude-meters, the agent knows how much room it has before a long task, before a risky step, and before handing work to another account. It works in the VS Code panel, where no status line runs, and it keeps several accounts side by side.

## What you get

- **A one-line card on every prompt, session start and compaction** (a Claude Code hook). It gives this session's context (tokens used of the window, % used, % free) and every account's weekly limit (% used, % free, LIMIT REACHED, the reset time, and how old the reading is). It runs in about 0.1 s.
- **`claude-meters`**, a command any agent or script can run at any time. `--all` lists every session and account; `--json` is for code.
- **A status line** for terminal sessions: `ctx 330k/1M (33% used) · week 76% free · resets Tue, Dec 22, 3:00 AM CST`.
- **Several accounts.** Each Claude Code config folder (`~/.claude`, or any `CLAUDE_CONFIG_DIR`) is its own account, read and refreshed on its own.
- **Honest readings.** Every figure carries its source and its age. An old reading never overwrites a newer one. Right after a compaction, the card says so instead of reporting the old size.

## Install

Node 18 or newer.

```
npm install -g github:zcoolz/claude-meters
```

This gives two commands: `claude-meters` and `claude-meters-statusline`. To run from a clone instead, use `node /path/to/claude-meters/bin/claude-meters.mjs` wherever the examples say `claude-meters`.

## Set up

Add this to `~/.claude/settings.json` for every project, or to a project's `.claude/settings.json` for just that one:

```json
{
  "statusLine": { "type": "command", "command": "claude-meters-statusline", "refreshInterval": 60 },
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [ { "type": "command", "command": "claude-meters --card", "timeout": 10 } ] }
    ],
    "SessionStart": [
      { "hooks": [ { "type": "command", "command": "claude-meters --card", "timeout": 10 } ] }
    ]
  }
}
```

If you already have a `hooks` section, add these entries to it rather than replacing it. Then, so the agent knows what the card is for, add a line like this to your `CLAUDE.md`:

> Every prompt carries a `📊 METERS` line: this session's context and each account's weekly limit. Read it before long tasks and risky steps; run `claude-meters --all --probe-if-older 30` for detail.

## Use

```
claude-meters                       this session's context + every account's limits
claude-meters --all                 every session seen in the last day, every account
claude-meters --json                machine-readable
claude-meters --probe-if-older 30   refresh any account's limits older than 30 minutes first
claude-meters --probe               refresh every account's limits now
claude-meters --session <id>        a given session
```

Inside Claude Code, "this session" comes from `CLAUDE_CODE_SESSION_ID`, which Claude Code sets for the agent's shell.

## Several accounts

An account is a Claude Code config folder. claude-meters finds your own (`CLAUDE_CONFIG_DIR`, or `~/.claude`) and every `~/.claude*` folder that holds sessions. To name them, add others, or turn off automatic refreshes for one, create `~/.claude-meters/accounts.json`:

```json
{
  "accounts": [
    { "dir": "~/.claude", "label": "personal" },
    { "dir": "~/.claude-work", "label": "work" },
    { "dir": "D:/claude-configs/team", "label": "team", "probe": false }
  ]
}
```

## How it works

- **Context** comes from the session's own transcript: the last response's input and cache tokens, which is what sits in the window. The window size comes from the status line, which learns it per model. If no terminal session has run the status line yet, set `CLAUDE_METERS_WINDOW` (for example `1000000`).
- **Plan limits** come from two places:
  - **The status line:** in a terminal session, Claude Code hands it `rate_limits` after each response.
  - **A probe:** one tiny headless Haiku call (`claude -p ok`, no MCP servers, no hooks, not saved), whose stream reports the account's rate-limit state. In our testing the VS Code panel does not run the status line, so a panel session's limits come from the probe.
- **When the card refreshes:** if an account's reading is more than 30 minutes old, it starts one probe in the background, with a lock so only one runs at a time, and shows the reading it has in the meantime. No prompt waits.
- **Where readings live:** `~/.claude-meters/` (or `CLAUDE_METERS_DIR`), one file per account and one per session.

## Costs and limits, plainly

- **Each probe uses a small amount of that account's plan:** one Haiku call with a one-word answer. At most one per account per 30 minutes, and only while you are sending prompts. On an account that has hit its limit, the call is refused, which costs nothing and still reports the limit. Set `CLAUDE_METERS_PROBE_MIN=off` to stop automatic probes, or another number of minutes, or `"probe": false` for one account.
- **The probe depends on an undocumented message** (`rate_limit_event` in Claude Code's stream-json output). It was tested on Claude Code 2.1.332 and 2.1.333. If an update removes it, the probe says "no rate-limit report" rather than guessing.
- **A status line passes on the session's last response's numbers,** which can be days old in a reopened session. claude-meters stamps every reading with that response's time and shows its age, so check the age before trusting a figure.
- **The panel's context ring counts down to auto-compact,** which fires before the window is full. The card's % is of the full window.
- **Tested on Windows 11** (VS Code panel and CLI) **and Linux** (Node 18). macOS is untested; reports are welcome.
- **It reads only local files and never reads your credentials.** The probe signs in the way Claude Code always does, from the account's own config folder.

## Settings

| Variable | Default | What it does |
| --- | --- | --- |
| `CLAUDE_METERS_DIR` | `~/.claude-meters` | where readings are kept |
| `CLAUDE_METERS_WINDOW` | learned per model | context window size, in tokens |
| `CLAUDE_METERS_PROBE_MIN` | `30` | refresh limits older than this many minutes; `off` to stop |
| `CLAUDE_METERS_CLAUDE_BIN` | found automatically | the `claude` executable the probe runs |

## License

MIT
