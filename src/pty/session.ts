// @xterm/headless ships a webpack-bundled CJS module whose named exports
// Node's ESM lexer can't see. Default import + destructure works at runtime;
// the type alias below recovers the class type.
import { closeSync, constants, openSync, readSync } from "node:fs";
import type { Socket } from "node:net";
import type { IMarker } from "@xterm/headless";
import xtermPkg from "@xterm/headless";
import { type IPty, spawn } from "node-pty";

const { Terminal } = xtermPkg;
type Terminal = InstanceType<typeof Terminal>;

import { scrollbackLines } from "../security/limits.js";
import type { ExitInfo } from "../types.js";
import { makeHelperRunnable } from "./mac-helper.js";

makeHelperRunnable();

export interface SessionOptions {
  id: string;
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  cols: number;
  rows: number;
  maxOutputBytes: number;
  promptRegex?: string | undefined;
}

export type ExitListener = (info: ExitInfo) => void;
export type DataListener = (data: string) => void;

// The rows on screen at a snapshot, and where the first of them is now.
interface SeenScreen {
  top: IMarker | undefined;
  rows: string[];
}

export class Session {
  readonly id: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  cols: number;
  rows: number;
  readonly startedAt: string;
  readonly promptRegex: string | undefined;
  // The terminal's name on this machine, like /dev/pts/3. Windows has none.
  readonly tty: string | undefined;

  private readonly ptyProcess: IPty;
  private readonly terminal: Terminal;
  private exitInfo: ExitInfo | null = null;
  private lastInputAtTime: Date | null = null;
  private lastDataAtTime: Date | null = null;
  private answered = true;
  private bytesEmitted = 0;
  private linesEmitted = 0;
  private bytesSnapshotMark = 0;
  private linesSnapshotMark = 0;
  private readonly seen = new Map<"normal" | "alternate", SeenScreen>();
  private readonly exitListeners: ExitListener[] = [];
  private readonly dataListeners = new Set<DataListener>();

  constructor(opts: SessionOptions) {
    this.id = opts.id;
    this.command = opts.command;
    this.args = [...opts.args];
    this.cwd = opts.cwd;
    this.cols = opts.cols;
    this.rows = opts.rows;
    this.startedAt = new Date().toISOString();
    this.promptRegex = opts.promptRegex;

    this.terminal = new Terminal({
      cols: opts.cols,
      rows: opts.rows,
      scrollback: scrollbackLines(opts.maxOutputBytes),
      allowProposedApi: true,
    });

    this.ptyProcess = spawn(opts.command, [...opts.args], {
      name: "xterm-256color",
      cols: opts.cols,
      rows: opts.rows,
      cwd: opts.cwd,
      env: opts.env,
    });

    // Node stops reading a terminal once the last program on it exits, even with
    // output still waiting. One more open handle lets it finish.
    this.tty = (this.ptyProcess as { ptsName?: string }).ptsName;
    const hold = this.tty ? openSync(this.tty, constants.O_RDWR | constants.O_NOCTTY) : null;
    if (hold !== null) readRestBeforeClosing(this.ptyProcess);

    this.ptyProcess.onData((data) => {
      this.bytesEmitted += data.length;
      this.linesEmitted += countNewlines(data);
      // The screen only has the data once this callback runs.
      this.terminal.write(data, () => {
        this.lastDataAtTime = new Date();
        this.answered = true;
        for (const listener of this.dataListeners) listener(data);
      });
    });

    this.ptyProcess.onExit(({ exitCode, signal }) => {
      if (hold !== null) closeSync(hold);
      const finalExit: ExitInfo = {
        code: exitCode,
        signal: signal !== undefined ? String(signal) : null,
      };
      // xterm-headless processes writes off the main stack. Flush with an
      // empty write before notifying exit listeners so consumers that read
      // the buffer in their listener see the final state, not a partial one.
      this.terminal.write("", () => {
        this.exitInfo = finalExit;
        for (const listener of this.exitListeners) {
          listener(finalExit);
        }
      });
    });
  }

  get pid(): number {
    return this.ptyProcess.pid;
  }

  get exit(): ExitInfo | null {
    return this.exitInfo;
  }

  get hasExited(): boolean {
    return this.exitInfo !== null;
  }

  get lastInputAt(): string | null {
    return this.lastInputAtTime ? this.lastInputAtTime.toISOString() : null;
  }

  get lastDataAt(): string | null {
    return this.lastDataAtTime ? this.lastDataAtTime.toISOString() : null;
  }

  // Whether anything was printed since the last input.
  get hasAnswered(): boolean {
    return this.answered;
  }

  // The first row that isn't what it was at the last snapshot. Full-screen programs draw on a
  // screen of their own, so each screen is remembered separately.
  get firstChangedRow(): number {
    const buffer = this.terminal.buffer.active;
    const seen = this.seen.get(buffer.type);
    if (!seen) return 0;
    const top = seen.top?.line ?? 0;
    if (top < 0) return 0; // scrolled out of the history
    let i = 0;
    while (i < seen.rows.length && this.rowText(top + i) === seen.rows[i]) i++;
    return top + i;
  }

  get bytesSinceMark(): number {
    return this.bytesEmitted - this.bytesSnapshotMark;
  }

  get linesSinceMark(): number {
    return this.linesEmitted - this.linesSnapshotMark;
  }

  get buffer(): Terminal["buffer"] {
    return this.terminal.buffer;
  }

  get terminalState(): Terminal {
    return this.terminal;
  }

  write(data: string): void {
    if (this.exitInfo !== null) {
      throw new Error(`session ${this.id} exited; cannot write`);
    }
    this.lastInputAtTime = new Date();
    this.answered = false;
    this.ptyProcess.write(data);
  }

  resize(cols: number, rows: number): void {
    if (this.exitInfo !== null) return;
    this.ptyProcess.resize(cols, rows);
    this.terminal.resize(cols, rows);
    this.cols = cols;
    this.rows = rows;
  }

  kill(signal?: string): void {
    if (this.exitInfo !== null) return;
    this.ptyProcess.kill(signal);
  }

  onExit(callback: ExitListener): void {
    if (this.exitInfo !== null) {
      callback(this.exitInfo);
      return;
    }
    this.exitListeners.push(callback);
  }

  // Returns a function that stops listening.
  onData(callback: DataListener): () => void {
    this.dataListeners.add(callback);
    return () => this.dataListeners.delete(callback);
  }

  private rowText(row: number): string {
    return this.terminal.buffer.active.getLine(row)?.translateToString(true) ?? "";
  }

  markSnapshot(): { newBytes: number; newLines: number } {
    const newBytes = this.bytesEmitted - this.bytesSnapshotMark;
    const newLines = this.linesEmitted - this.linesSnapshotMark;
    this.bytesSnapshotMark = this.bytesEmitted;
    this.linesSnapshotMark = this.linesEmitted;
    const { type, baseY, cursorY } = this.terminal.buffer.active;
    this.seen.set(type, {
      top: this.terminal.registerMarker(-cursorY),
      rows: Array.from({ length: cursorY + 1 }, (_, i) => this.rowText(baseY + i)),
    });
    return { newBytes, newLines };
  }
}

// node-pty closes the terminal 200 ms after the program ends, whether or not all of the output has
// been read. On a busy computer that's too soon, so what's left is read right before.
function readRestBeforeClosing(ptyProcess: IPty): void {
  const { _socket: socket, fd } = ptyProcess as unknown as { _socket: Socket; fd: number };
  const destroy = socket.destroy.bind(socket);
  socket.destroy = (error) => {
    const chunk = Buffer.alloc(65_536);
    // Nothing there can also mean that the kernel hasn't passed it on yet, so ask three times.
    for (let empty = 0; empty < 3; ) {
      const size = readNow(fd, chunk);
      if (size > 0) {
        socket.push(Buffer.from(chunk.subarray(0, size)));
        empty = 0;
      } else {
        empty++;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      }
    }
    return destroy(error);
  };
}

// A terminal nobody holds open is an error on Linux and a read of nothing on a Mac.
function readNow(fd: number, chunk: Buffer): number {
  try {
    return readSync(fd, chunk);
  } catch {
    return 0;
  }
}

function countNewlines(data: string): number {
  let count = 0;
  for (let i = 0; i < data.length; i++) {
    if (data.charCodeAt(i) === 10) count++;
  }
  return count;
}
