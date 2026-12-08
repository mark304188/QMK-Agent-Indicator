import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))

function tempState() {
  const dir = mkdtempSync(join(tmpdir(), "qmk-indicator-hook-"))
  return {
    dir,
    path: join(dir, "state.json"),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

function hook(agent, payload, statePath) {
  const result = spawnSync(
    process.execPath,
    ["--experimental-strip-types", cli, "hook", agent],
    {
      input: JSON.stringify(payload),
      encoding: "utf8",
      env: { ...process.env, QMK_AGENT_INDICATOR_STATE: statePath },
    },
  )
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(readFileSync(statePath, "utf8"))
}

test("claude hook end-to-end: busy -> waiting -> done", () => {
  const { path, cleanup } = tempState()
  try {
    hook("claude-code", { hook_event_name: "UserPromptSubmit", session_id: "s" }, path)
    let data = JSON.parse(readFileSync(path, "utf8"))
    assert.equal(data.sessions["claude-code:s"].active, true)

    hook("claude-code", { hook_event_name: "PermissionRequest", session_id: "s", id: "p1" }, path)
    data = JSON.parse(readFileSync(path, "utf8"))
    assert.deepEqual(data.sessions["claude-code:s"].waiting, ["p1"])

    hook("claude-code", { hook_event_name: "Stop", session_id: "s" }, path)
    data = JSON.parse(readFileSync(path, "utf8"))
    assert.equal(data.sessions["claude-code:s"], undefined)
  } finally {
    cleanup()
  }
})

test("claude hook records an error until the next action", () => {
  const { path, cleanup } = tempState()
  try {
    hook("claude-code", { hook_event_name: "StopFailure", session_id: "s" }, path)
    let data = JSON.parse(readFileSync(path, "utf8"))
    assert.equal(typeof data.sessions["claude-code:s"].errorAt, "number")

    hook("claude-code", { hook_event_name: "UserPromptSubmit", session_id: "s" }, path)
    data = JSON.parse(readFileSync(path, "utf8"))
    assert.equal(data.sessions["claude-code:s"].errorAt, undefined)
  } finally {
    cleanup()
  }
})

test("pi hook accepts --event without stdin", () => {
  const { path, cleanup } = tempState()
  try {
    const result = spawnSync(
      process.execPath,
      [
        "--experimental-strip-types",
        cli,
        "hook",
        "pi",
        "--event",
        "agent_start",
        "--session",
        "p",
      ],
      {
        encoding: "utf8",
        env: { ...process.env, QMK_AGENT_INDICATOR_STATE: path },
      },
    )
    assert.equal(result.status, 0, result.stderr)

    const data = JSON.parse(readFileSync(path, "utf8"))
    assert.equal(data.sessions["pi:p"].active, true)
  } finally {
    cleanup()
  }
})
