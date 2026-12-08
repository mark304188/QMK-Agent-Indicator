import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

import { mergeManaged, stripManaged } from "../src/install/util.ts"
import { codexHookHash } from "../src/install/codex.ts"

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))

function tempHome() {
  const home = mkdtempSync(join(tmpdir(), "qmk-indicator-home-"))
  return { home, cleanup: () => rmSync(home, { recursive: true, force: true }) }
}

function run(args, env = {}) {
  const result = spawnSync(process.execPath, ["--experimental-strip-types", cli, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  })
  return result
}

test("merge keeps foreign hooks and replaces ours", () => {
  const foreign = {
    hooks: [{ type: "command", command: "/usr/bin/true" }],
  }
  const ours = { type: "command", statusMessage: "QMK Agent Indicator" }
  const merged = mergeManaged([foreign, { hooks: [ours] }], ours)
  assert.equal(merged.length, 2)
  assert.equal(merged[0].hooks.length, 1)
  assert.equal(merged[0].hooks[0].command, "/usr/bin/true")
  assert.equal(merged[1].hooks.length, 1)
  assert.equal(merged[1].hooks[0], ours)
  assert.deepEqual(stripManaged(merged), [foreign])
})

test("claude-code install writes hooks and is idempotent", () => {
  const { home, cleanup } = tempHome()
  try {
    const first = run(["install", "claude-code"], { HOME: home })
    assert.equal(first.status, 0, first.stderr)
    assert.match(first.stdout, /installed/)

    const settings = join(home, ".claude", "settings.json")
    const config = JSON.parse(readFileSync(settings, "utf8"))
    assert.ok(Array.isArray(config.hooks.UserPromptSubmit))
    assert.equal(
      config.hooks.UserPromptSubmit.at(-1).hooks[0].statusMessage,
      "QMK Agent Indicator",
    )

    const second = run(["install", "claude-code"], { HOME: home })
    assert.equal(second.status, 0, second.stderr)
    const again = JSON.parse(readFileSync(settings, "utf8"))
    assert.equal(again.hooks.UserPromptSubmit.length, 1)

    const removed = run(["uninstall", "claude-code"], { HOME: home })
    assert.equal(removed.status, 0, removed.stderr)
    const after = JSON.parse(readFileSync(settings, "utf8"))
    assert.equal(after.hooks, undefined)
  } finally {
    cleanup()
  }
})

test("codex install writes hooks.json and trusted hashes", () => {
  const { home, cleanup } = tempHome()
  try {
    const codexHome = join(home, "codex-home")
    const hooksPath = join(codexHome, "hooks.json")
    const configPath = join(codexHome, "config.toml")
    const result = run(["install", "codex"], { HOME: home, CODEX_HOME: codexHome })
    assert.equal(result.status, 0, result.stderr)

    const config = JSON.parse(readFileSync(hooksPath, "utf8"))
    assert.ok(config.hooks.Stop)
    assert.match(config.hooks.Stop[0].hooks[0].command, /hook codex/)
    // Events Codex 0.145 does not dispatch should not be installed.
    assert.equal(config.hooks.PreModelRequest, undefined)
    assert.equal(config.hooks.PostModelRequest, undefined)
    assert.equal(config.hooks.Interrupt, undefined)

    const trust = readFileSync(configPath, "utf8")
    assert.ok(trust.includes("[hooks.state]"))
    assert.ok(trust.includes(`[hooks.state."${hooksPath}:stop:0:0"]`))
    assert.equal((trust.match(/trusted_hash = "sha256:[0-9a-f]{64}"/g) ?? []).length, 11)

    // Re-running replaces the entries instead of appending duplicates.
    const second = run(["install", "codex"], { HOME: home, CODEX_HOME: codexHome })
    assert.equal(second.status, 0, second.stderr)
    const again = readFileSync(configPath, "utf8")
    assert.equal((again.match(/trusted_hash = "sha256:[0-9a-f]{64}"/g) ?? []).length, 11)
    assert.equal((again.match(/^\[hooks\.state\]$/gm) ?? []).length, 1)

    const removed = run(["uninstall", "codex"], { HOME: home, CODEX_HOME: codexHome })
    assert.equal(removed.status, 0, removed.stderr)
    const after = readFileSync(configPath, "utf8")
    assert.doesNotMatch(after, /trusted_hash/)
    assert.doesNotMatch(after, /hooks\.state\./)
  } finally {
    cleanup()
  }
})

test("codex hook hash matches Codex's normalized identity", () => {
  const hash = codexHookHash("Stop", {
    type: "command",
    command: "echo hi",
    commandWindows: "echo hi",
    timeout: 10,
    statusMessage: "QMK Agent Indicator",
  })
  assert.equal(hash, "c53b8d23ca21be0a3c1e47a6835e71917054c76c2901556a63865d726886feb8")
})

test("dsh install writes a Host plugin, not the WebHID bundle", () => {
  const { home, cleanup } = tempHome()
  try {
    const dir = join(home, ".qmk-agent-indicator", "dsh-plugin")
    const result = run(["install", "dsh"], { HOME: home })
    assert.equal(result.status, 0, result.stderr)

    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))
    assert.equal(pkg.dsh.client, undefined)
    const host = readFileSync(join(dir, "index.js"), "utf8")
    assert.match(host, /hook.*dsh/s)
    assert.match(host, /api-session\/status/)
    assert.match(host, /api-session\/error/)
    assert.match(host, /session\/event/)
    assert.match(host, /ask_user_question/)
    assert.doesNotMatch(host, /navigator\.hid/)
    assert.ok(existsSync(join(dir, "cordis.patch.yml")))
    assert.equal(existsSync(join(dir, "client.js")), false)

    const second = run(["install", "dsh"], { HOME: home })
    assert.equal(second.status, 0, second.stderr)

    const removed = run(["uninstall", "dsh"], { HOME: home })
    assert.equal(removed.status, 0, removed.stderr)
    assert.equal(existsSync(dir), false)
  } finally {
    cleanup()
  }
})

test("dsh --link creates and removes a plugin directory symlink", () => {
  const { home, cleanup } = tempHome()
  try {
    const plugins = join(home, "dsh-plugins")
    const linked = join(plugins, "qmk-agent-indicator-dsh")
    const result = run(["install", "dsh", "--link", plugins], { HOME: home })
    assert.equal(result.status, 0, result.stderr)
    assert.ok(existsSync(linked))
    assert.match(readFileSync(join(linked, "index.js"), "utf8"), /hook.*dsh/s)

    const removed = run(["uninstall", "dsh", "--link", plugins], { HOME: home })
    assert.equal(removed.status, 0, removed.stderr)
    assert.equal(existsSync(linked), false)
  } finally {
    cleanup()
  }
})

test("pi install writes an extension that forwards events", () => {
  const { home, cleanup } = tempHome()
  try {
    const result = run(["install", "pi"], { HOME: home })
    assert.equal(result.status, 0, result.stderr)

    const file = join(home, ".pi", "agent", "extensions", "qmk-agent-indicator.ts")
    const source = readFileSync(file, "utf8")
    assert.match(source, /agent_settled/)
    assert.match(source, /hook.*pi/s)
  } finally {
    cleanup()
  }
})

test("omp install uses the omp directory and its own event set", () => {
  const { home, cleanup } = tempHome()
  try {
    const result = run(["install", "omp"], { HOME: home })
    assert.equal(result.status, 0, result.stderr)

    const file = join(home, ".omp", "agent", "extensions", "qmk-agent-indicator.ts")
    const source = readFileSync(file, "utf8")
    assert.match(source, /session_stop/)
    assert.match(source, /tool_approval_requested/)
    assert.match(source, /auto_retry_start/)
    assert.doesNotMatch(source, /agent_settled/)
    assert.match(source, /hook.*omp/s)
  } finally {
    cleanup()
  }
})

test("pi install does not register omp-only events", () => {
  const { home, cleanup } = tempHome()
  try {
    const result = run(["install", "pi"], { HOME: home })
    assert.equal(result.status, 0, result.stderr)

    const file = join(home, ".pi", "agent", "extensions", "qmk-agent-indicator.ts")
    const source = readFileSync(file, "utf8")
    assert.doesNotMatch(source, /session_stop|tool_approval_requested/)
  } finally {
    cleanup()
  }
})

test("dry-run does not write", () => {
  const { home, cleanup } = tempHome()
  try {
    const result = run(["install", "claude-code", "--dry-run"], { HOME: home })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(existsSync(join(home, ".claude", "settings.json")), false)
  } finally {
    cleanup()
  }
})

test("opencode install copies the vendored plugin and updates config", () => {
  const { home, cleanup } = tempHome()
  try {
    const result = spawnSync(
      process.execPath,
      ["--experimental-strip-types", cli, "install", "opencode", "--skip-deps"],
      { encoding: "utf8", env: { ...process.env, HOME: home } },
    )
    assert.equal(result.status, 0, result.stderr)

    const plugin = join(home, ".config", "opencode", "local-plugins", "qmk-agent-indicator")
    assert.equal(existsSync(join(plugin, "src", "index.ts")), true)

    const config = JSON.parse(
      readFileSync(join(home, ".config", "opencode", "opencode.json"), "utf8"),
    )
    assert.deepEqual(config.plugins, ["./local-plugins/qmk-agent-indicator"])
  } finally {
    cleanup()
  }
})
