# Security

## Reporting a problem

Please report it privately through [GitHub's security reporting](https://github.com/Abdalla-Eldoumani/termpilot/security/advisories/new), and not in a public issue. Say what goes wrong, how to make it happen, and which version you have (`termpilot-mcp --version`).

## What it can touch on your machine

termpilot starts programs as you. A program it starts can read your files, change them and use your network, the same as if you had typed the command yourself. termpilot isn't a sandbox.

The danger is text. Something in a web page, a log or a repo can be written to talk your assistant into running a command, and the assistant has a terminal. So read what your client asks you to approve. If the assistant is going to work on its own, or on files you don't trust, run termpilot inside a container or a virtual machine.

These settings catch mistakes. They won't stop somebody who's trying.

- Sessions start inside `TERMPILOT_WORKSPACE_ROOT`. A program can still open files anywhere else.
- The policy looks at the command that starts a session. It never sees what gets typed into a shell afterwards, so allowing `bash` allows everything.
- With `TERMPILOT_POLICY=warn`, the default, it refuses a short list of commands like `rm -rf`, `mkfs` on a disk, and `curl ... | sh`. There are many ways to write the same thing that it won't recognize.
- With `TERMPILOT_POLICY=allowlist`, only the exact commands in `TERMPILOT_ALLOWED_COMMANDS` start, and a call can't change `PATH` or any variable that isn't in `TERMPILOT_ENV_ALLOWLIST`. An allowed program can still do anything its arguments let it do.
- `sudo`, `su`, `doas`, `pkexec` and `runuser` are refused unless `TERMPILOT_ALLOW_PRIVILEGED=true`.
- A session gets `PATH`, `HOME`, `USER`, `LANG`, `LC_ALL`, `TERM` and `SHELL` from your environment. Tokens in other variables aren't passed on. A program can still read the ones you keep in files.
- Everything a session started ends when the session is closed, and when the server stops.
- `TERMPILOT_AUDIT_LOG` writes each command with its arguments to a file that only you can read. If you put a password in an argument, it's in there too.

The server talks to its client over a pipe and doesn't listen on the network.
