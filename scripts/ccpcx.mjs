#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const VALUE_OPTIONS = new Set([
  "add-dir",
  "agent",
  "append-system-prompt",
  "cwd",
  "effort",
  "max-budget-usd",
  "model",
  "name",
  "permission-mode",
  "resume",
  "session-id",
  "system-prompt",
  "tools"
]);

const BOOLEAN_OPTIONS = new Set([
  "bare",
  "continue",
  "json",
  "safe-mode",
  "verbose"
]);

const PASSTHROUGH_VALUE_OPTIONS = new Map([
  ["add-dir", "--add-dir"],
  ["agent", "--agent"],
  ["append-system-prompt", "--append-system-prompt"],
  ["effort", "--effort"],
  ["max-budget-usd", "--max-budget-usd"],
  ["model", "--model"],
  ["name", "--name"],
  ["permission-mode", "--permission-mode"],
  ["resume", "--resume"],
  ["session-id", "--session-id"],
  ["system-prompt", "--system-prompt"],
  ["tools", "--tools"]
]);

const PASSTHROUGH_BOOLEAN_OPTIONS = new Map([
  ["bare", "--bare"],
  ["continue", "--continue"],
  ["safe-mode", "--safe-mode"],
  ["verbose", "--verbose"]
]);

const SECRET_PATTERNS = [
  /gho_[A-Za-z0-9_]+/g,
  /ghp_[A-Za-z0-9_]+/g,
  /github_pat_[A-Za-z0-9_]+/g,
  /ghu_[A-Za-z0-9_]+/g,
  /ghs_[A-Za-z0-9_]+/g,
  /ghr_[A-Za-z0-9_]+/g,
  /Authorization:\s*Bearer\s+\S+/gi,
  /x-access-token:\s*\S+/gi,
  /BEGIN [A-Z ]*PRIVATE KEY[\s\S]*?END [A-Z ]*PRIVATE KEY/g
];

function printUsage() {
  console.log(
    [
      "Usage:",
      "  node scripts/ccpcx.mjs setup [--json] [--cwd <path>]",
      "  node scripts/ccpcx.mjs task [options] -- <prompt>",
      "",
      "Common task options:",
      "  --cwd <path>",
      "  --model <model>",
      "  --effort <low|medium|high|xhigh|max>",
      "  --permission-mode <default|acceptEdits|auto|bypassPermissions|dontAsk|plan>",
      "  --resume <session-id>",
      "  --continue",
      "  --add-dir <path>",
      "  --system-prompt <prompt>",
      "  --append-system-prompt <prompt>",
      "  --bare",
      "  --safe-mode",
      "  --json"
    ].join("\n")
  );
}

function redactSecrets(text) {
  let redacted = String(text ?? "");
  for (const pattern of SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, "<redacted>");
  }
  return redacted;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    encoding: "utf8",
    input: options.input,
    maxBuffer: 50 * 1024 * 1024,
    shell: process.platform === "win32" ? (process.env.SHELL || true) : false,
    stdio: options.stdio ?? "pipe",
    windowsHide: true
  });

  return {
    command,
    args,
    status: result.status ?? 0,
    signal: result.signal ?? null,
    stdout: redactSecrets(result.stdout ?? ""),
    stderr: redactSecrets(result.stderr ?? ""),
    error: result.error ?? null
  };
}

function binaryAvailable(command, cwd) {
  const result = run(command, ["--version"], { cwd });
  if (result.error?.code === "ENOENT") {
    return { available: false, detail: "not found" };
  }
  if (result.error) {
    return { available: false, detail: result.error.message };
  }
  if (result.status !== 0) {
    return {
      available: false,
      detail: result.stderr.trim() || result.stdout.trim() || `exit ${result.status}`
    };
  }
  return { available: true, detail: result.stdout.trim() || result.stderr.trim() || "ok" };
}

function parseArgs(argv) {
  const options = {};
  const positionals = [];
  let passthrough = false;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];

    if (passthrough) {
      positionals.push(token);
      continue;
    }

    if (token === "--") {
      passthrough = true;
      continue;
    }

    if (!token.startsWith("-") || token === "-") {
      positionals.push(token);
      continue;
    }

    const rawKey = token.startsWith("--") ? token.slice(2) : token.slice(1);
    const [key, inlineValue] = rawKey.split("=", 2);

    if (BOOLEAN_OPTIONS.has(key)) {
      options[key] = inlineValue === undefined ? true : inlineValue !== "false";
      continue;
    }

    if (VALUE_OPTIONS.has(key)) {
      const value = inlineValue ?? argv[index + 1];
      if (value === undefined) {
        throw new Error(`Missing value for --${key}`);
      }
      options[key] = options[key] === undefined ? value : [].concat(options[key], value);
      if (inlineValue === undefined) {
        index += 1;
      }
      continue;
    }

    throw new Error(`Unsupported option: --${key}`);
  }

  return { options, positionals };
}

function normalizeCwd(options) {
  return path.resolve(process.cwd(), options.cwd ?? ".");
}

function ensureDirectory(cwd) {
  const stat = fs.statSync(cwd, { throwIfNoEntry: false });
  if (!stat?.isDirectory()) {
    throw new Error(`Working directory does not exist: ${cwd}`);
  }
}

function buildClaudeArgs(options, prompt, outputJson) {
  const args = ["--print"];

  for (const [key, flag] of PASSTHROUGH_BOOLEAN_OPTIONS) {
    if (options[key]) {
      args.push(flag);
    }
  }

  for (const [key, flag] of PASSTHROUGH_VALUE_OPTIONS) {
    const value = options[key];
    if (value === undefined) {
      continue;
    }
    for (const item of [].concat(value)) {
      args.push(flag, String(item));
    }
  }

  args.push("--output-format", outputJson ? "json" : "text");
  args.push(prompt);
  return args;
}

function output(value, asJson) {
  if (asJson) {
    console.log(JSON.stringify(value, null, 2));
  } else {
    process.stdout.write(value);
  }
}

function summarizeAuthStatus(auth) {
  const raw = (auth.stdout || auth.stderr).trim();
  if (!raw) {
    return "";
  }

  try {
    const parsed = JSON.parse(raw);
    const fields = [];
    if (typeof parsed.loggedIn === "boolean") {
      fields.push(`loggedIn=${parsed.loggedIn}`);
    }
    if (parsed.authMethod) {
      fields.push(`authMethod=${parsed.authMethod}`);
    }
    if (parsed.apiProvider) {
      fields.push(`apiProvider=${parsed.apiProvider}`);
    }
    if (parsed.subscriptionType) {
      fields.push(`subscriptionType=${parsed.subscriptionType}`);
    }
    return fields.join(", ");
  } catch {
    return raw
      .split(/\r?\n/)
      .filter((line) => !/email|orgId|orgName/i.test(line))
      .join("\n")
      .trim();
  }
}

function handleSetup(argv) {
  const { options } = parseArgs(argv);
  const cwd = normalizeCwd(options);
  ensureDirectory(cwd);

  const claude = binaryAvailable("claude", cwd);
  const auth = claude.available
    ? run("claude", ["auth", "status"], { cwd })
    : { status: null, stdout: "", stderr: "", error: null };

  const payload = {
    ready: claude.available && auth.status === 0,
    claude,
    auth: {
      ok: auth.status === 0,
      status: auth.status,
      detail: summarizeAuthStatus(auth)
    },
    nextSteps: []
  };

  if (!claude.available) {
    payload.nextSteps.push("Install Claude Code and ensure `claude` is on PATH.");
  } else if (auth.status !== 0) {
    payload.nextSteps.push("Run `claude auth login` or resolve `claude auth status` before delegating work.");
  }

  output(
    options.json
      ? payload
      : [
          `Claude Code: ${payload.claude.available ? "available" : "unavailable"} (${payload.claude.detail})`,
          `Auth: ${payload.auth.ok ? "ok" : "not ready"}${payload.auth.detail ? ` (${payload.auth.detail})` : ""}`,
          payload.nextSteps.length ? `Next: ${payload.nextSteps.join(" ")}` : "Ready."
        ].join("\n") + "\n",
    Boolean(options.json)
  );
}

function handleTask(argv) {
  const { options, positionals } = parseArgs(argv);
  const cwd = normalizeCwd(options);
  ensureDirectory(cwd);

  const argumentPrompt = positionals.join(" ").trim();
  const stdinPrompt = (argumentPrompt || process.stdin.isTTY) ? "" : fs.readFileSync(0, "utf8").trim();
  const prompt = argumentPrompt || stdinPrompt;
  if (!prompt) {
    throw new Error("Provide a prompt as arguments after `--` or via stdin.");
  }

  const availability = binaryAvailable("claude", cwd);
  if (!availability.available) {
    throw new Error(`Claude Code is unavailable: ${availability.detail}`);
  }

  const result = run("claude", buildClaudeArgs(options, prompt, Boolean(options.json)), { cwd });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim() || `exit ${result.status}`;
    throw new Error(`claude failed: ${detail}`);
  }

  process.stdout.write(result.stdout);
  if (result.stderr.trim()) {
    process.stderr.write(result.stderr);
  }
}

function main() {
  const [command, ...argv] = process.argv.slice(2);

  if (!command || command === "help" || command === "--help" || command === "-h") {
    printUsage();
    return;
  }

  if (command === "setup" || command === "status") {
    handleSetup(argv);
    return;
  }

  if (command === "task" || command === "run") {
    handleTask(argv);
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

try {
  main();
} catch (error) {
  console.error(redactSecrets(error?.message ?? String(error)));
  process.exitCode = 1;
}
