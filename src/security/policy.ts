import { realpath, stat } from "node:fs/promises";
import { basename, resolve, sep } from "node:path";

import type { Config } from "../config/env.js";
import type { PolicyDecision } from "../types.js";

export interface DecideArgs {
  command: string;
  args: string[];
  env?: Record<string, string> | undefined;
  config: Config;
}

const PRIVILEGED_COMMANDS = new Set(["sudo", "doas", "su", "pkexec", "runuser"]);

// Where a shell takes the next word as a command, so that `grep -rn reboot kernel` is just a search.
const COMMAND_START = String.raw`(?:^|[;&|(]\s*|\s-c\s+["']?)(?:\S*/)?`;

const PRIVILEGED_IN_ARGS = new RegExp(
  `${COMMAND_START}(?:${[...PRIVILEGED_COMMANDS].join("|")})(?:\\s|$)`,
);

const IS_CASE_INSENSITIVE_FS = process.platform === "darwin" || process.platform === "win32";

interface DangerousPattern {
  regex: RegExp;
  reason: string;
}

// Documented per pattern. Catches honest mistakes and casual injection.
// Determined adversaries can encode payloads to evade it; docs/security.md
// covers that limit.
const DANGEROUS_PATTERNS: DangerousPattern[] = [
  // rm -rf, rm -fr, rm -Rf, rm -fR. Single combined-flag form.
  {
    regex: /\brm\s+(?:-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r)\b/i,
    reason: "recursive force-delete (rm -rf)",
  },
  // rm --recursive --force in either order.
  {
    regex: /\brm\s+(?:--recursive\s+--force|--force\s+--recursive)\b/i,
    reason: "recursive force-delete (rm --recursive --force)",
  },
  // Canonical fork bomb: ":(){ :|:& };:".
  {
    regex: /:\s*\(\s*\)\s*\{[^}]*\|\s*:[^}]*\}\s*;\s*:/,
    reason: "fork bomb",
  },
  // dd reading from /dev/(zero|random|urandom) or writing to a block device.
  {
    regex: /\bdd\s+(?:if=\/dev\/(?:zero|random|urandom)|of=\/dev\/(?:sd|hd|nvme|disk))/i,
    reason: "disk-wipe via dd to block device",
  },
  // mkfs against any /dev/* path.
  {
    regex: /\bmkfs(?:\.\w+)?\s+\/dev\//i,
    reason: "format block device with mkfs",
  },
  // Recursive chmod with all-zero modes from root: `chmod -R 000 /`.
  {
    regex: /\bchmod\s+-R\s+0+\s+\/(?:\s|$)/,
    reason: "recursive chmod 000 from root",
  },
  // Pipe-to-shell from network. `curl ... | sh`, `wget ... | bash`, etc.
  {
    regex: /\b(?:curl|wget|fetch)\s+[^|]*\|\s*(?:sh|bash|zsh|fish)\b/i,
    reason: "pipe-to-shell from network",
  },
  // Redirect output to a block device file.
  {
    regex: />\s*\/dev\/(?:sd|hd|nvme|disk)/i,
    reason: "redirect to block device",
  },
  // Power-off and reboot commands.
  {
    regex: new RegExp(
      `${COMMAND_START}(?:systemctl\\s+)?(?:shutdown|reboot|halt|poweroff)\\b`,
      "i",
    ),
    reason: "system power off",
  },
];

function stripQuotes(value: string): string {
  if (value.length < 2) return value;
  const first = value[0];
  const last = value[value.length - 1];
  if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
    return value.slice(1, -1);
  }
  return value;
}

function normalizeToken(value: string): string {
  let token = value.trim();
  token = token.replace(/^\\+/, "");
  token = stripQuotes(token);
  if (IS_CASE_INSENSITIVE_FS) {
    token = token.toLowerCase();
  }
  return token;
}

function firstToken(command: string): string {
  const trimmed = command.trim();
  if (trimmed === "") return "";
  const match = trimmed.match(/^\S+/);
  return match ? match[0] : "";
}

function commandToken(command: string): string {
  return normalizeToken(firstToken(command));
}

function isPrivileged(command: string, args: readonly string[]): boolean {
  // PRIVILEGED_COMMANDS are stored lowercase. On case-insensitive platforms the
  // token has already been lowercased; on case-sensitive platforms only an
  // exact lowercase first token matches the privileged binary's real name.
  if (PRIVILEGED_COMMANDS.has(basename(commandToken(command)))) return true;
  return PRIVILEGED_IN_ARGS.test(joinForPatternCheck(command, args));
}

function listIncludesToken(list: readonly string[], token: string): boolean {
  if (IS_CASE_INSENSITIVE_FS) {
    const lower = token.toLowerCase();
    return list.some((entry) => entry.toLowerCase() === lower);
  }
  return list.includes(token);
}

function joinForPatternCheck(command: string, args: readonly string[]): string {
  return [command, ...args].join(" ");
}

function matchDangerousPattern(text: string): DangerousPattern | undefined {
  for (const pattern of DANGEROUS_PATTERNS) {
    if (pattern.regex.test(text)) return pattern;
  }
  return undefined;
}

function trimSep(p: string): string {
  return p.endsWith(sep) ? p.slice(0, -1) : p;
}

/**
 * The real path of the folder a session may start in. Throws when there is none.
 */
export async function resolveCwd(cwd: string, workspaceRoot: string): Promise<string> {
  const root = trimSep(await realpath(workspaceRoot));
  const wanted = resolve(root, cwd);
  const real = await realpath(wanted).catch(() => {
    throw new Error(`cwd: no such folder: ${wanted}`);
  });
  if (real !== root && !real.startsWith(root + sep)) throw new Error("cwd: outside workspace");
  if (!(await stat(real)).isDirectory()) throw new Error(`cwd: not a folder: ${wanted}`);
  return real;
}

export async function decide(input: DecideArgs): Promise<PolicyDecision> {
  const { command, args, config } = input;

  if (!config.allowPrivileged && isPrivileged(command, args)) {
    return { allowed: false, reason: "policy: refused (privileged command)" };
  }

  switch (config.policy) {
    case "unrestricted":
      return { allowed: true, reason: "policy: unrestricted" };
    case "warn": {
      const text = joinForPatternCheck(command, args);
      const danger = matchDangerousPattern(text);
      if (danger) {
        return { allowed: false, reason: `policy: refused (${danger.reason})` };
      }
      return { allowed: true, reason: "policy: warn (no dangerous pattern matched)" };
    }
    case "denylist": {
      const token = commandToken(command);
      if (
        listIncludesToken(config.deniedCommands, token) ||
        listIncludesToken(config.deniedCommands, basename(token))
      ) {
        return { allowed: false, reason: "policy: refused (in denylist)" };
      }
      const text = joinForPatternCheck(command, args);
      const danger = matchDangerousPattern(text);
      if (danger) {
        return { allowed: false, reason: `policy: refused (${danger.reason})` };
      }
      return { allowed: true, reason: "policy: denylist (not in list)" };
    }
    case "allowlist": {
      // The string that gets started has to be on the list as it is, since that's what runs.
      if (!listIncludesToken(config.allowedCommands, command)) {
        return { allowed: false, reason: "policy: refused (not in allowlist)" };
      }
      // PATH decides which program a name means, and others like LD_PRELOAD can load code into it.
      const extra = Object.keys(input.env ?? {}).find(
        (name) => name === "PATH" || !config.envAllowlist.includes(name),
      );
      if (extra !== undefined) {
        return { allowed: false, reason: `policy: refused (allowlist mode can't set ${extra})` };
      }
      return { allowed: true, reason: "policy: allowlist (in list)" };
    }
    default: {
      const exhaustive: never = config.policy;
      throw new Error(`unhandled policy mode: ${String(exhaustive)}`);
    }
  }
}
