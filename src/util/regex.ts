import vm from "node:vm";

// Wall-clock time, so on a busy computer an ordinary pattern needs some room too.
const TIME_LIMIT_MS = 2_000;

const context = vm.createContext({});
const script = new vm.Script("texts.map((text) => new RegExp(pattern, flags).test(text))");

// Patterns come from the client. One like (a+)+$ can run for years on the wrong text, and
// nothing inside this process can interrupt it, so it runs in a context with a time limit.
export function testAll(pattern: string, flags: string | undefined, texts: string[]): boolean[] {
  Object.assign(context, { pattern, flags, texts });
  try {
    return script.runInContext(context, { timeout: TIME_LIMIT_MS }) as boolean[];
  } catch (err) {
    const { code, message } = err as NodeJS.ErrnoException;
    if (code === "ERR_SCRIPT_EXECUTION_TIMEOUT") {
      throw new Error(`regex takes too long to match: ${pattern}`);
    }
    throw new Error(`invalid regex: ${message}`);
  }
}
