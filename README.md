# claude-meters

**Your Claude Code agent is flying blind. This gives it instruments.**

![License: MIT](https://img.shields.io/badge/license-MIT-blue) ![Node 18+](https://img.shields.io/badge/node-%3E%3D18-brightgreen) ![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen) ![Works in the VS Code panel](https://img.shields.io/badge/VS%20Code%20panel-works-purple)

![claude-meters: the card your agent sees on every prompt, the claude-meters command, and the terminal status line](docs/meters.svg)

Before it starts the big job, your agent now knows how much room it has left.

## The gap

| | You | Your agent, without this | Your agent, with this |
| --- | :---: | :---: | :---: |
| Context used, as a number | `/context`, the ring | nothing | every prompt |
| Weekly limit, % left | `/usage`, a banner at 75% | nothing | every prompt |
| Several accounts side by side | one at a time | nothing | every prompt |
| How old each reading is | no | no | yes |

Claude Code shows you the numbers. It doesn't show them to the one doing the work.

## Why it matters

- **The two-hour refactor that starts at 92% context.** It gets compacted halfway through and loses the thread. With the card, the agent saves its plan first, or splits the job.
- **The job handed to an account that's already capped.** With the card, it sees `LIMIT REACHED` and the reset time before it sends anything.
- **The long unattended run that hits the weekly wall at 3 AM.** With the card, it can see the wall coming and land the work cleanly.

## Quick start

**1. Install** (Node 18+, no dependencies):

```
npm install -g github:zcoolz/claude-meters
```

**2. Add this to `~/.claude/settings.json`** (merge it into your existing `hooks` if you have some):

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

Your next prompt carries the card.

**The card goes to your agent, not your screen.** Claude Code adds hook output to the agent's context, and the VS Code panel doesn't show it in the chat, so seeing nothing there is normal. To check it's working, ask your agent "what does your METERS line say?". To see the numbers yourself, run `claude-meters`, or use the status line in a terminal session.

Then give your agent the habits below.

## How to use it

The numbers only help if your agent acts on them. These are the habits we run every day. Paste the block at the end of this section into your `CLAUDE.md`, and adjust the numbers to taste.

**The context window**
- **Bank a handoff before the window fills.** At about 85% used, the agent writes a short "where everything is" note to a file: what's running, what's open, the very next step. After the compaction it reads that note first and picks up where it left off.
- **Don't start a crucial step near the end.** Before a deploy, a migration or any multi-step live change, the agent checks the card. If there isn't room to finish, it banks the handoff first, or splits the job.
- **Don't quit early either.** A window at 70% still holds a lot of work. Keep going; the card says when it's time to bank.
- **Plan in window-sized batches.** One checkpoint per window, landed before it fills, beats one giant task cut in half by a compaction.
- **Check the size when you change models.** Claude Code saves the auto-compact size per model, and a model you have never set runs on "auto". On December 22, 2026, "auto" for Opus 5.6 was 400k of its 1M window. `/autocompact` shows yours; `/autocompact 1m` sets it.

**The plan limits**
- **Check before a long unattended run.** A run that hits the weekly wall at 3 AM stops mid-task. If the week won't last, land the work cleanly first.
- **Route work by account.** Never hand a job to an account showing LIMIT REACHED. The card gives the reset time, so the agent can schedule the job or send it to an account with room.
- **Pace the week.** Compare the % used with how much of the week is left; the reset time tells you. Running ahead on a heavy day is fine. Running ahead every day isn't.

**Every reading**
- **Mind the age.** Each figure says how old it is. If it's stale before a big decision, run `claude-meters --probe-if-older 5`.
- **Report it at every recap.** When the agent stops to report status, it includes the card's numbers, so you see them too. The panel doesn't show you the card.

**A real night.** On the night we published this, our main agent was in the middle of an incident when its card read 91.9% used. It wrote its handoff: what was running, the open queue, the next step. The window compacted four minutes later. Five minutes after that, the agent was back: it read the handoff first and restarted the stopped job as its first move. Nothing in flight was lost. Before the card, the same job meant a screenshot of the context ring every 30 minutes, and a guess from how full it looked.

**Paste into your `CLAUDE.md`:**

```markdown
## Context and plan limits (claude-meters)
Every prompt carries a 📊 METERS line: this session's context and each account's
weekly limit, with each reading's age. Act on it:
- At about 85% context used, write a handoff to HANDOFF.md: what is running, what is
  open, the next step. After a compaction, read it first and resume from it.
- Do not start a deploy, migration or other multi-step live change unless the context
  left can finish it. Bank the handoff first, or split the work.
- Below the handoff point, keep working. Do not stop early.
- Before a long unattended run, check the weekly limit. If it will not last, land the
  work cleanly before the limit hits.
- Never hand work to an account showing LIMIT REACHED. Use its reset time, or an
  account with room.
- Trust a figure only with its age. If it is old before a decision, run
  `claude-meters --probe-if-older 5`.
- At every status recap, include the METERS numbers.
```

## What you get

- **The card,** on every prompt, session start and compaction. It takes about 0.1 s and never makes a prompt wait.
- **`claude-meters`**, a command any agent or script can run at any time:

  ```
  claude-meters                       this session's context + every account's limits
  claude-meters --all                 every session seen in the last day, every account
  claude-meters --json                for code
  claude-meters --probe-if-older 30   refresh any account's limits older than 30 minutes first
  claude-meters --probe               refresh every account's limits now
  claude-meters --session <id>        a given session
  ```

- **A status line** for terminal sessions: `ctx 330k/1M (33% used) · week 76% free · resets Tue, Dec 22, 3:00 AM CST`.
- **Every account at once.** Each Claude Code config folder (`~/.claude`, or any `CLAUDE_CONFIG_DIR`) is its own account, read and refreshed on its own.
- **Readings you can trust.** Every figure carries its source and its age. An old reading never overwrites a newer one. Right after a compaction, the card says "just compacted" instead of reporting the old size.

## Several accounts

claude-meters finds your own account (`CLAUDE_CONFIG_DIR`, or `~/.claude`) and every `~/.claude*` folder that holds sessions. To name them, add others, or stop automatic refreshes for one, create `~/.claude-meters/accounts.json`:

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

- **Context** comes from the session's own transcript: the last response's input and cache tokens, which is exactly what sits in the window. The window size is learned per model from the status line. If no terminal session has run the status line yet, set `CLAUDE_METERS_WINDOW` (for example `1000000`).
- **What the % counts to** is the point where your agent really loses its context: the auto-compact size, when that is smaller than the window. The card names its source: `CLAUDE_CODE_AUTO_COMPACT_WINDOW` if it is set, else the size saved for this model (`/autocompact`), else the last automatic compaction this model ran in this conversation, else the full window.
- **Plan limits** come from two places:
  - **The status line:** in a terminal session, Claude Code hands it the account's rate limits after each response.
  - **A probe:** one tiny headless Haiku call (`claude -p ok`, no MCP servers, no hooks, not saved), whose stream reports the account's rate-limit state. In our testing the VS Code panel does not run the status line, so in the panel the probe is the only source.
- **When the card refreshes:** if an account's reading is more than 30 minutes old, it starts one probe in the background, with a lock so only one runs at a time. The card shows the reading it has in the meantime, with its age.
- **Where readings live:** `~/.claude-meters/` (or `CLAUDE_METERS_DIR`), one small JSON file per account and per session.

## The fine print, plainly

- **A probe uses a sliver of that account's plan:** one Haiku call with a one-word answer. At most one per account per 30 minutes, and only while you're sending prompts. On an account that's capped, the call is refused, which costs nothing and still reports the limit. Set `CLAUDE_METERS_PROBE_MIN=off` to stop automatic probes, or `"probe": false` for one account.
- **The probe depends on an undocumented message** (`rate_limit_event` in Claude Code's stream-json output). It was tested on Claude Code 2.1.332 and 2.1.333. If an update removes it, the probe says "no rate-limit report" rather than guessing.
- **Status lines pass on the session's last response's numbers,** which can be days old in a reopened session. claude-meters stamps every reading with that response's time, so you always see its age.
- **Auto-compact fires a little before its size.** In our sessions it fired about 30k tokens early: near 368k for a size of 400k, near 970k for 1M. A handoff at 85% leaves room for that.
- **Tested on Windows 11** (VS Code panel and CLI) **and Linux** (Node 18). macOS is untested; reports are welcome.
- **It reads only local files and never touches your credentials.** The probe signs in the way Claude Code always does, from the account's own config folder.

## Settings

| Variable | Default | What it does |
| --- | --- | --- |
| `CLAUDE_METERS_DIR` | `~/.claude-meters` | where readings are kept |
| `CLAUDE_METERS_WINDOW` | learned per model | context window size, in tokens |
| `CLAUDE_METERS_PROBE_MIN` | `30` | refresh limits older than this many minutes; `off` to stop |
| `CLAUDE_METERS_CLAUDE_BIN` | found automatically | the `claude` executable the probe runs |

## License

MIT. Free to use, change and share.
