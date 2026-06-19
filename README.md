# ccpcx

CCPCX is a small Codex plugin for delegating focused work from Codex to the
local Claude Code CLI.

It is intentionally thin:

- `skills/claude-code/SKILL.md` tells Codex when and how to delegate.
- `scripts/ccpcx.mjs` wraps `claude --print` with a small, whitelisted CLI.
- `.codex-plugin/plugin.json` exposes the plugin metadata and skill directory.

## Requirements

- Node.js 18.18 or newer
- Claude Code installed on `PATH` as `claude`
- Claude Code authenticated for the local user

Check readiness:

```bash
node scripts/ccpcx.mjs setup
```

## Usage

Run a read-only investigation:

```bash
node scripts/ccpcx.mjs task --cwd "$PWD" -- "Review the current git diff and return only actionable findings."
```

Run with explicit Claude Code options:

```bash
node scripts/ccpcx.mjs task --cwd "$PWD" --model sonnet --effort high -- "Investigate the failing test and propose the minimal fix."
```

Allow Claude Code to use its normal edit permission flow:

```bash
node scripts/ccpcx.mjs task --cwd "$PWD" --permission-mode acceptEdits -- "Implement the narrow fix, then report changed files and verification."
```

## Notes

CCPCX redacts common token shapes from its own command output, but prompts are
still caller-controlled. Do not include secrets, cookies, private keys, or
authorization headers in delegated prompts.
