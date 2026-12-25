import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { Config } from "../config/env.js";
import { auditLog } from "../security/audit.js";
import { checkSessionCap } from "../security/limits.js";
import { decide, resolveCwd } from "../security/policy.js";
import * as logger from "../util/logger.js";
import { Session } from "./session.js";

export interface OpenOptions {
  command: string;
  args?: string[] | undefined;
  cwd?: string | undefined;
  env?: Record<string, string> | undefined;
  cols?: number | undefined;
  rows?: number | undefined;
  name?: string | undefined;
  promptRegex?: string | undefined;
}

const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 24;
const IDLE_CHECK_MS = 60_000;
const KILL_ESCALATION_MS = 2_000;
const LEFTOVER_GRACE_MS = 500;

// Every process on a terminal. A shell's background jobs outlive the shell, so they have to be
// looked up while it's still there.
async function processesOn(tty: string | undefined): Promise<number[]> {
  if (tty === undefined) return [];
  try {
    const { stdout } = await promisify(execFile)("ps", [
      "-t",
      tty.replace("/dev/", ""),
      "-o",
      "pid=",
    ]);
    return stdout.split("\n").map(Number).filter(Boolean);
  } catch {
    return [];
  }
}

function signalAll(pids: number[], signal: NodeJS.Signals): void {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {
      // already gone
    }
  }
}

export class SessionManager {
  private readonly sessions = new Map<string, Session>();
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: Config,
    private readonly newId: () => string,
  ) {}

  start(): void {
    if (this.idleTimer !== null) return;
    this.idleTimer = setInterval(() => this.closeIdleSessions(), IDLE_CHECK_MS);
    this.idleTimer.unref();
  }

  stop(): void {
    if (this.idleTimer === null) return;
    clearInterval(this.idleTimer);
    this.idleTimer = null;
  }

  async open(opts: OpenOptions): Promise<Session> {
    const args = opts.args ?? [];
    const cols = opts.cols ?? DEFAULT_COLS;
    const rows = opts.rows ?? DEFAULT_ROWS;
    const userEnv = opts.env ?? {};

    let cwd = opts.cwd ?? this.config.workspaceRoot;
    try {
      cwd = await resolveCwd(cwd, this.config.workspaceRoot);
    } catch (err) {
      this.logRefusal(opts, args, cwd, (err as Error).message);
      throw err;
    }

    const decision = await decide({
      command: opts.command,
      args,
      env: opts.env,
      config: this.config,
    });
    if (!decision.allowed) {
      this.logRefusal(opts, args, cwd, decision.reason);
      throw new Error(decision.reason);
    }

    const finished = this.list().filter((session) => session.hasExited);
    const cap = checkSessionCap(this.sessions.size - finished.length, this.config.maxSessions);
    if (!cap.ok) {
      this.logRefusal(opts, args, cwd, cap.reason);
      throw new Error(cap.reason);
    }

    const id = opts.name ?? this.newId();
    if (this.sessions.has(id)) {
      const reason = `session id already in use: ${id}`;
      this.logRefusal(opts, args, cwd, reason);
      throw new Error(reason);
    }

    // Finished sessions stay readable until their place is needed.
    const oldest = finished[0];
    if (this.sessions.size >= this.config.maxSessions && oldest) this.sessions.delete(oldest.id);

    const env = this.mergeEnv(userEnv);

    const session = new Session({
      id,
      command: opts.command,
      args,
      cwd,
      env,
      cols,
      rows,
      maxOutputBytes: this.config.maxOutputBytes,
      promptRegex: opts.promptRegex,
    });

    const startTime = Date.now();
    session.onExit((exit) => {
      auditLog({
        ts: new Date().toISOString(),
        sessionId: id,
        command: opts.command,
        args: [...args],
        cwd,
        policy: this.config.policy,
        decision: "allowed",
        reason: null,
        exitCode: exit.code,
        durationMs: Date.now() - startTime,
      });
    });

    this.sessions.set(id, session);
    return session;
  }

  private logRefusal(opts: OpenOptions, args: string[], cwd: string, reason: string): void {
    auditLog({
      ts: new Date().toISOString(),
      sessionId: opts.name ?? "(refused)",
      command: opts.command,
      args: [...args],
      cwd,
      policy: this.config.policy,
      decision: "refused",
      reason,
      exitCode: null,
      durationMs: null,
    });
  }

  get(id: string): Session | undefined {
    return this.sessions.get(id);
  }

  list(): Session[] {
    return [...this.sessions.values()];
  }

  has(id: string): boolean {
    return this.sessions.has(id);
  }

  size(): number {
    return this.sessions.size;
  }

  async close(id: string, signal?: string): Promise<Session | undefined> {
    const session = this.sessions.get(id);
    if (!session) return undefined;
    const others = (await processesOn(session.tty)).filter((pid) => pid !== session.pid);
    await this.killWithEscalation(session, signal);
    this.sessions.delete(id);
    if (others.length > 0) {
      signalAll(others, "SIGHUP");
      await new Promise((done) => setTimeout(done, LEFTOVER_GRACE_MS));
      signalAll(others, "SIGKILL");
    }
    return session;
  }

  async closeAll(): Promise<void> {
    const ids = [...this.sessions.keys()];
    await Promise.all(ids.map((id) => this.close(id)));
  }

  private async killWithEscalation(session: Session, signal: string | undefined): Promise<void> {
    if (session.hasExited) return;
    return new Promise((resolve) => {
      let resolved = false;
      const escalation = setTimeout(() => {
        if (!session.hasExited) {
          try {
            session.kill("SIGKILL");
          } catch {
            // Ignore: process may have died between checks
          }
        }
      }, KILL_ESCALATION_MS);
      escalation.unref();

      session.onExit(() => {
        if (resolved) return;
        resolved = true;
        clearTimeout(escalation);
        resolve();
      });

      try {
        session.kill(signal ?? "SIGTERM");
      } catch (err) {
        clearTimeout(escalation);
        const message = err instanceof Error ? err.message : String(err);
        logger.warn("session kill failed", { id: session.id, message });
        if (!resolved) {
          resolved = true;
          resolve();
        }
      }
    });
  }

  private closeIdleSessions(): void {
    const now = Date.now();
    const timeoutMs = this.config.sessionTimeoutMs;
    for (const [id, session] of this.sessions) {
      const lastInput = session.lastInputAt;
      if (lastInput === null) continue;
      const lastTime = Date.parse(lastInput);
      if (lastTime + timeoutMs < now) {
        logger.info("closing idle session", { id, lastInput });
        void this.close(id);
      }
    }
  }

  private mergeEnv(userEnv: Record<string, string>): Record<string, string> {
    const allowlist = new Set(this.config.envAllowlist);
    const filtered: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (allowlist.has(key) && value !== undefined) {
        filtered[key] = value;
      }
    }
    return { ...filtered, ...userEnv };
  }
}
