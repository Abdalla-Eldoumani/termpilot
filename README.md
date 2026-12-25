# termpilot

termpilot gives an AI assistant a terminal. It can start a program, type into it, wait for something to appear, and read the screen the way you'd see it, as text or as a picture. It keeps up with programs that redraw the whole screen, like `less`, or the Snake game I wrote in ARM assembly.

![The menu of a Snake game in a terminal, with a big green title, seven coloured modes and a table of high scores.](docs/snake.png)

That's what `terminal_screenshot` gives back for the game's menu.

## Install

```bash
npx -y github:Abdalla-Eldoumani/termpilot --version
```

That builds it from this repo, which takes under a minute, and keeps it for next time. You need Node 20 or newer. On Linux, npm also has to compile [node-pty](https://github.com/microsoft/node-pty), which takes `build-essential` and `python3`. npm has an older version, called `termpilot-mcp`. The name `termpilot` there belongs to somebody else's program.

Then add it to your MCP client. Claude Desktop and Cursor take this in their config file.

```json
{
  "mcpServers": {
    "termpilot": {
      "command": "npx",
      "args": ["-y", "github:Abdalla-Eldoumani/termpilot"],
      "env": { "TERMPILOT_WORKSPACE_ROOT": "/path/to/your/project" }
    }
  }
}
```

In Claude Code it's `claude mcp add termpilot -- npx -y github:Abdalla-Eldoumani/termpilot`, and it uses the folder you're in. [Getting started](docs/getting-started.md) covers the other clients.

Try asking for something small first.

> Use termpilot to start `python3 -i`, work out 2**100 in it, and tell me what the screen says.

## Does it get the screen right?

It didn't always. The last lines of a program's output used to go missing, and waiting for a prompt often came back on the prompt that was already there. So there's a script that tries the awkward cases 40 times each. `npm run reliability` runs it from a clone in a few minutes. These are the counts it printed on a busy two-core Linux machine, for this version and for the one before it.

```
                                             now        0.1.0-alpha.0
the last line of a 152-line report           40 of 40   40 of 40
the last of 3,000 lines                      39 of 40    0 of 40
a prompt wait sent right after sleep 1       40 of 40    0 of 40
the same, with a line ending in > above it   40 of 40    1 of 40
the size after a resize                      40 of 40    0 of 40
```

The one it missed is a last line that got lost because the machine was too busy to read it in time.

## How it works

Every session is a real terminal (a pty) with [xterm.js](https://github.com/xtermjs/xterm.js) reading what the program prints, the same code that draws the terminal in VS Code. A snapshot is the text on that screen, with a name like `l12` for each row. The name stays with the row as it scrolls up.

The [tool reference](docs/tool-reference.md) goes through the ten tools. The ones to know are `terminal_run` for a command that ends by itself, and `terminal_open`, `terminal_type`, `terminal_wait_for` and `terminal_snapshot` for one you talk to. [Recipes](docs/recipes.md) has a Python session, a build, gdb and a kernel under QEMU, and the [FAQ](docs/faq.md) has the rest.

## What it can touch on your machine

It runs programs as you. Anything it starts can read and change your files and use your network, exactly like a command you type yourself.

It checks the command that starts a session, and refuses the obvious disasters, like `rm -rf` or `sudo`. It doesn't see what gets typed into a shell after that. Text on the screen can also try to talk your assistant into something, so read what your client asks you to approve, and use a container or a virtual machine for anything you don't trust.

Sessions end with everything in them when they're closed or when the server stops. [SECURITY.md](SECURITY.md) has the settings that make it stricter, and how to report a problem.

## What it doesn't do yet

- This version hasn't been run on a Mac. node-pty's helper program comes without permission to run there, so the server sets it at startup.
- It can't limit how much memory or CPU a program uses.
- It doesn't record sessions.
- One client gets one server. Two assistants can't share a session.

## Settings

All of them are environment variables, and all are optional.

| Variable | Default | What it does |
|---|---|---|
| `TERMPILOT_WORKSPACE_ROOT` | `process.cwd()` | Sessions have to start inside this folder. |
| `TERMPILOT_POLICY` | `warn` | One of `unrestricted`, `warn`, `allowlist`, `denylist`. [SECURITY.md](SECURITY.md) says what they do. |
| `TERMPILOT_ALLOWED_COMMANDS` | (empty) | Comma-separated allowlist. Only used when `TERMPILOT_POLICY=allowlist`. |
| `TERMPILOT_DENIED_COMMANDS` | (empty) | Comma-separated commands to refuse. Only used when `TERMPILOT_POLICY=denylist`, on top of the built-in patterns. |
| `TERMPILOT_MAX_SESSIONS` | `16` | How many sessions can run together. |
| `TERMPILOT_MAX_OUTPUT_BYTES` | `1048576` (1 MiB) | How much history each session keeps, roughly. The oldest rows go first. |
| `TERMPILOT_SESSION_TIMEOUT_MS` | `1800000` (30 min) | A session closes when nothing was typed into it for this long. One you never typed into stays open. |
| `TERMPILOT_AUDIT_LOG` | (disabled) | Write every command to this file, one JSON object per line. |
| `TERMPILOT_LOG_LEVEL` | `warn` | One of `debug`, `info`, `warn`, `error`. Logs go to stderr only. |
| `TERMPILOT_ALLOW_PRIVILEGED` | `false` | Set it to `true` to allow `sudo`, `doas`, `su`, `pkexec` and `runuser`. |
| `TERMPILOT_ENV_ALLOWLIST` | `PATH,HOME,USER,LANG,LC_ALL,TERM,SHELL` | Which of your environment variables a session gets. |
| `TERMPILOT_DEFAULT_PROMPT_REGEX` | `[$%>#]\s*$` | What counts as a prompt when a session doesn't say. |

MIT licensed.
