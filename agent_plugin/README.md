# qmk-agent-indicator

One QMK/VIA keyboard status light for **Claude Code**, **Codex**, **Pi**,
**omp (Oh My Pi)**, **DSH** and **OpenCode**.

**GitHub: <https://github.com/mark304188/QMK-Agent-Indicator>**

The keyboard shows four states, with the same defaults and priority
(`error > waiting > busy > done`) everywhere:

| State | Default light | Meaning |
| --- | --- | --- |
| `busy` | blue Knight 1 | the agent is working |
| `waiting` | orange breathing | a permission prompt / question is open |
| `error` | red breathing | model or MCP error (30 s TTL) |
| `done` | green breathing | nothing is running |

## Install

```bash
npm install -g qmk-agent-indicator
```

Then install the adapter for each agent you use:

```bash
qmk-agent-indicator install claude-code
qmk-agent-indicator install codex
qmk-agent-indicator install pi
qmk-agent-indicator install omp
qmk-agent-indicator install opencode
qmk-agent-indicator install dsh
```

Add `--project` to write project-local config (`./.claude`, `./.codex`,
`./.pi`, `./.omp`) instead of the user config. Add `--dry-run` to see the
target without writing.

## How it works

- **Claude Code** — merges command hooks into `~/.claude/settings.json`.
  Each hook sends its JSON payload to `qmk-agent-indicator hook claude-code`.
- **Codex** — merges command hooks into `~/.codex/hooks.json` and writes the
  matching `[hooks.state]` trust hashes to `~/.codex/config.toml`, so a fresh
  install runs without the `/hooks` review. Restart Codex after installing.
- **Pi** — writes `~/.pi/agent/extensions/qmk-agent-indicator.ts`, which
  forwards Pi lifecycle events to the shared state store.
- **omp** — writes `~/.omp/agent/extensions/qmk-agent-indicator.ts`; the
  extension API is the same as Pi, but omp settles on `session_stop`,
  `tool_approval_requested` / `plan_review_requested` show `waiting`, and
  `auto_retry_start` shows `error` until the retry succeeds.
- **OpenCode** — copies the vendored OpenCode server + TUI plugin to
  `~/.config/opencode/local-plugins/qmk-agent-indicator` and adds it to the
  global `opencode.json`. This is the supported distribution; the
  repository's `opencode_plugin/` directory is retained as the source and is
  deprecated as a standalone package.
- **DSH** — generates a Harness Host plugin at
  `~/.qmk-agent-indicator/dsh-plugin` (add it in the DSH plugin manager, or
  use `--link`). It watches `api-session/status`, `api-session/error`,
  approvals and `ask_user_question`, then calls
  `qmk-agent-indicator hook dsh`. The keyboard is driven from the Host with
  node-hid; the standalone browser-only WebHID package lives in the
  repository's `dsh_plugin/` and is not installed by this command.

Claude Code, Codex, Pi, omp and the DSH Host plugin share one on-disk state
file (`~/.qmk-agent-indicator/state.json`), so the light aggregates sessions
from all of them. OpenCode keeps its own in-process state; the standalone DSH
web plugin keeps its state in the browser.

The `error` state carries a timestamp and decays after 30 seconds even if no
further hook fires: the first error starts a detached timer that restores the
real state. Set `QMK_AGENT_INDICATOR_ERROR_TTL_MS` to change the TTL.

## Commands

```bash
qmk-agent-indicator list                 # compatible VIA keyboards
qmk-agent-indicator status               # desired/applied state + store path
qmk-agent-indicator state busy           # force one state
qmk-agent-indicator preview              # cycle through the four states
qmk-agent-indicator doctor               # devices, state file, detected agents
```

Hook commands are normally called by the agent:

```bash
echo '{"hook_event_name":"Stop","session_id":"s"}' | qmk-agent-indicator hook claude-code
```

## Configuration

The per-project file is shared with the OpenCode plugin:

```text
<project>/.opencode/qmk-agent-indicator.json
```

```json
{
  "version": 1,
  "device": "1209:5525",
  "states": {
    "busy":    { "effect": 20, "hue": 170, "sat": 255, "brightness": 128, "speed": 64 },
    "waiting": { "effect": 2,  "hue": 21,  "sat": 255, "brightness": 128, "speed": 64 },
    "done":    { "effect": 2,  "hue": 85,  "sat": 255, "brightness": 128, "speed": 64 },
    "error":   { "effect": 2,  "hue": 0,   "sat": 255, "brightness": 128, "speed": 64 }
  }
}
```

`device` is optional (`VID:PID`); omit it to use the first compatible VIA
keyboard. Edit the file directly, or use the OpenCode `/indicator` menu.

## DSH WebHID note (standalone web plugin only)

The integrated `install dsh` Host plugin uses node-hid and is not affected by
browser security rules. The standalone `dsh_plugin/` package runs in the
browser and only works in a secure context: `https://` or `http://localhost` /
`http://127.0.0.1`. A plain `http://` page opened through a LAN IP does not
expose `navigator.hid`, so the web plugin cannot connect to the keyboard.

## Linux permissions

```bash
sudo ./install_udev.sh   # from the repository, or copy 99-qmk-agent-indicator.rules
```

Then replug the keyboard.

## Development

The repository is the single source of truth:

- `ts/src/{via,config}.ts` — VIA transport and config protocol
- `opencode_plugin/` — OpenCode plugin
- `dsh_plugin/` — standalone DSH browser plugin (WebHID); not vendored here

`scripts/sync-vendor.mjs` copies the shared control layer and the OpenCode
plugin into this package; the generated copies are gitignored. The DSH Host
plugin is generated by `install dsh`, with the current Node and CLI paths
baked in. `npm run build` compiles `src/` to `dist/` (published packages ship
JavaScript, because Node cannot strip types from files inside `node_modules`).

```bash
cd agent_plugin
npm install     # syncs vendor copies and builds dist/
npm test
npm run build   # recompile after editing src/
```

## License

MIT
