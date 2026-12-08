#!/usr/bin/env node
/**
 * qmk-agent-indicator CLI.
 *
 * One entry point for every integration:
 *
 *   qmk-agent-indicator install claude-code|codex|pi|omp|opencode|dsh
 *   qmk-agent-indicator hook claude-code|codex|pi|omp|dsh (reads JSON on stdin)
 *   qmk-agent-indicator state busy|waiting|done|error
 *   qmk-agent-indicator list | status | preview | doctor
 */

import { spawn } from "node:child_process"
import { existsSync, readFileSync, rmSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import { mapClaudeEvent } from "./adapters/claude-code.ts"
import { mapCodexEvent } from "./adapters/codex.ts"
import { mapDshEvent } from "./adapters/dsh.ts"
import { mapOmpEvent, mapPiEvent } from "./adapters/pi.ts"
import { eventOf, sessionOf, type HookAction } from "./adapters/types.ts"
import { applyState, listViaDevices } from "./core/indicator.ts"
import { debug } from "./core/log.ts"
import { STATE_NAMES, StateStore, type StateName } from "./core/store.ts"
import {
  installClaudeCode,
  uninstallClaudeCode,
} from "./install/claude-code.ts"
import { installCodex, uninstallCodex } from "./install/codex.ts"
import { dshHostPluginDir, installDsh, uninstallDsh } from "./install/dsh.ts"
import { installOmp, ompExtensionPath } from "./install/omp.ts"
import { installPi, piExtensionPath } from "./install/pi.ts"
import { readJson, writeJson } from "./install/util.ts"

type Flags = Record<string, string | boolean>

interface Parsed {
  command: string
  args: string[]
  flags: Flags
}

function parse(argv: string[]): Parsed {
  const flags: Flags = {}
  const positional: string[] = []

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith("--")) {
      positional.push(arg)
      continue
    }

    const [key, inline] = arg.slice(2).split("=", 2)
    if (inline !== undefined) {
      flags[key] = inline
      continue
    }

    const next = argv[index + 1]
    if (next !== undefined && !next.startsWith("--")) {
      flags[key] = next
      index += 1
    } else {
      flags[key] = true
    }
  }

  return {
    command: positional[0] ?? "help",
    args: positional.slice(1),
    flags,
  }
}

function directoryFlag(flags: Flags): string {
  return typeof flags.dir === "string" ? flags.dir : process.cwd()
}

function deviceFlag(flags: Flags): string | undefined {
  return typeof flags.device === "string" ? flags.device : undefined
}

function globalOpencodePluginDir(): string {
  return join(homedir(), ".config", "opencode", "local-plugins", "qmk-agent-indicator")
}

function localOpencodePluginDir(): string {
  return join(process.cwd(), ".opencode", "plugins", "qmk-agent-indicator")
}

function globalOpencodeConfigPath(): string {
  return join(homedir(), ".config", "opencode", "opencode.json")
}

function isState(value: string): value is StateName {
  return (STATE_NAMES as string[]).includes(value)
}

/**
 * Error states decay after ERROR_TTL_MS, but hook processes exit immediately.
 * A detached child watches the deadline and restores the real state.
 */
function ensureExpiryTimer(store: StateStore): void {
  const now = Date.now()
  const scheduled = store.update((data) => {
    if (
      data.expiryTimerAt !== undefined &&
      now - data.expiryTimerAt < store.errorTtlMs * 4
    ) {
      return false
    }
    data.expiryTimerAt = now
    return true
  })
  if (!scheduled) return

  const entry = process.argv[1]
  if (!entry) return

  try {
    const child = spawn(process.execPath, [entry, "expire"], {
      detached: true,
      stdio: "ignore",
    })
    child.unref()
  } catch (error) {
    debug(`expiry timer failed to start: ${String(error)}`)
  }
}

function usage(): void {
  console.log(`QMK-Agent-Indicator

Usage:
  qmk-agent-indicator install <agent> [options]
  qmk-agent-indicator uninstall <agent> [options]
  qmk-agent-indicator hook <agent> [--event <name>] [--session <id>]
  qmk-agent-indicator state <busy|waiting|done|error>
  qmk-agent-indicator list
  qmk-agent-indicator status
  qmk-agent-indicator preview
  qmk-agent-indicator doctor
  qmk-agent-indicator expire               (internal: error TTL timer)

Agents:
  claude-code   Claude Code lifecycle hooks (~/.claude/settings.json)
  codex         Codex lifecycle hooks (~/.codex/hooks.json)
  pi            Pi extension (~/.pi/agent/extensions/)
  omp           omp (Oh My Pi) extension (~/.omp/agent/extensions/)
  opencode      OpenCode server + TUI plugin
  dsh           DeepSeek Harness Host plugin (node-hid)

Install options:
  --project     install into the current project instead of the user config
  --local       OpenCode only: install into ./.opencode/plugins
  --dry-run     print the target without writing
  --skip-deps   OpenCode only: do not run npm install
  --link <dir>  DSH only: symlink into a DSH plugin directory

Examples:
  qmk-agent-indicator install claude-code
  qmk-agent-indicator install codex
  qmk-agent-indicator install pi
  qmk-agent-indicator install omp
  qmk-agent-indicator install opencode
  qmk-agent-indicator state busy
`)
}

async function runHook(agent: string, flags: Flags): Promise<void> {
  try {
    let payload: any

    if (typeof flags.event === "string") {
      payload = {
        hook_event_name: flags.event,
        session_id: typeof flags.session === "string" ? flags.session : "default",
        error: Boolean(flags.error),
        id: typeof flags.id === "string" ? flags.id : undefined,
        cwd: typeof flags.dir === "string" ? flags.dir : undefined,
        device: typeof flags.device === "string" ? flags.device : undefined,
      }
    } else {
      if (process.stdin.isTTY) return
      const raw = readFileSync(0, "utf8").trim()
      payload = raw ? JSON.parse(raw) : {}
    }

    const action = mapHook(agent, payload)
    if (action.kind === "none") return

    const store = new StateStore()
    const session =
      "session" in action && action.session ? action.session : sessionOf(payload)

    switch (action.kind) {
      case "begin":
        store.begin(agent, session)
        break
      case "end":
        store.end(agent, session)
        break
      case "wait":
        store.wait(agent, action.id, session)
        break
      case "resolve":
        store.resolve(agent, action.id)
        break
      case "fail":
        store.fail(agent, session)
        break
      case "recover":
        store.recover(agent, session)
        break
    }

    const event = eventOf(payload)
    const force =
      Boolean(flags.force) || event === "SessionStart" || event === "session_start"
    const state = store.desired()
    if (state === "error") ensureExpiryTimer(store)
    if (!force && state === store.applied()) return

    try {
      const applied = await applyState(state, {
        directory: typeof payload.cwd === "string" ? payload.cwd : process.cwd(),
        device:
          typeof payload.device === "string" ? payload.device : deviceFlag(flags),
      })
      store.setApplied(state)
      debug(`hook ${agent} ${action.kind} -> ${state} on ${applied.keyboard}`)
    } catch (error) {
      // Leave `applied` untouched so the next event retries.
      debug(`hook ${agent} apply ${state} failed: ${String(error)}`)
    }
  } catch (error) {
    debug(`hook ${agent} failed: ${String(error)}`)
  }
}

function mapHook(agent: string, payload: any): HookAction {
  switch (agent) {
    case "claude-code":
      return mapClaudeEvent(payload)
    case "codex":
      return mapCodexEvent(payload)
    case "pi":
      return mapPiEvent(payload)
    case "omp":
      return mapOmpEvent(payload)
    case "dsh":
      return mapDshEvent(payload)
    default:
      throw new Error(`unknown hook agent: ${agent}`)
  }
}

async function runState(name: string, flags: Flags): Promise<void> {
  if (!isState(name)) {
    throw new Error(`unknown state "${name}" (use ${STATE_NAMES.join(", ")})`)
  }

  const applied = await applyState(name, {
    directory: directoryFlag(flags),
    device: deviceFlag(flags),
  })
  const store = new StateStore()
  store.setApplied(name)
  if (name === "error") ensureExpiryTimer(store)
  console.log(`applied ${name} to ${applied.keyboard}`)
}

function runList(): void {
  const devices = listViaDevices()
  if (devices.length === 0) {
    console.log("no VIA raw HID keyboard found (usage page 0xFF60 / usage 0x61)")
    return
  }

  for (const device of devices) {
    const id =
      `${device.vendorId.toString(16).padStart(4, "0")}:` +
      `${device.productId.toString(16).padStart(4, "0")}`
    console.log(`${id}  ${device.product ?? "(unknown)"}  ${device.path}`)
  }
}

function runStatus(): void {
  const store = new StateStore()
  const devices = listViaDevices()
  console.log(`desired:    ${store.desired()}`)
  console.log(`applied:    ${store.applied() ?? "(never)"}`)
  console.log(`state file: ${store.path}`)
  console.log(`keyboards:  ${devices.length}`)
}

async function runExpire(flags: Flags): Promise<void> {
  const store = new StateStore()
  const directory = directoryFlag(flags)
  const device = deviceFlag(flags)
  const started = Date.now()

  try {
    while (Date.now() - started < 10 * 60_000) {
      const state = store.desired()
      if (state !== "error") {
        if (state !== store.applied()) {
          try {
            const applied = await applyState(state, { directory, device })
            store.setApplied(state)
            debug(`expire -> ${state} on ${applied.keyboard}`)
          } catch (error) {
            debug(`expire apply ${state} failed: ${String(error)}`)
          }
        }
        return
      }

      const latest = Math.max(
        0,
        ...Object.values(store.read().sessions).map(
          (record) => record.errorAt ?? 0,
        ),
      )
      const wait = latest + store.errorTtlMs - Date.now()
      await sleep(Math.max(250, Math.min(wait, 2000)))
    }
  } finally {
    store.update((data) => {
      delete data.expiryTimerAt
    })
  }
}

async function runPreview(flags: Flags): Promise<void> {
  const directory = directoryFlag(flags)
  const device = deviceFlag(flags)

  for (const state of STATE_NAMES) {
    try {
      const applied = await applyState(state, { directory, device })
      console.log(`preview ${state} -> ${applied.keyboard}`)
    } catch (error) {
      console.log(`preview ${state} failed: ${String(error)}`)
    }
    await sleep(1200)
  }

  const store = new StateStore()
  const state = store.desired()
  try {
    await applyState(state, { directory, device })
    store.setApplied(state)
    console.log(`restored ${state}`)
  } catch (error) {
    console.log(`restore ${state} failed: ${String(error)}`)
  }
}

async function runInstall(agent: string, flags: Flags): Promise<void> {
  const project = Boolean(flags.project)
  const dryRun = Boolean(flags["dry-run"])

  switch (agent) {
    case "claude-code": {
      const result = installClaudeCode({ project, dryRun })
      reportInstall("Claude Code hooks", result.path, dryRun, result.backup)
      break
    }
    case "codex": {
      const result = installCodex({ project, dryRun })
      reportInstall("Codex hooks", result.path, dryRun, result.backup)
      reportInstall("Codex hook trust", result.trustPath, dryRun, result.trustBackup)
      if (!dryRun) console.log("  Restart Codex if it is already running.")
      break
    }
    case "pi": {
      const result = installPi({ project, dryRun })
      reportInstall("Pi extension", result.path, dryRun, result.backup)
      break
    }
    case "omp": {
      const result = installOmp({ project, dryRun })
      reportInstall("omp extension", result.path, dryRun, result.backup)
      break
    }
    case "opencode": {
      const { installOpencode } = await import("./install/opencode.ts")
      const result = installOpencode({
        local: Boolean(flags.local),
        dryRun,
        skipDeps: Boolean(flags["skip-deps"]),
      })
      reportInstall("OpenCode plugin", result.path, dryRun)
      if (result.config) console.log(`  config: ${result.config}`)
      break
    }
    case "dsh": {
      const result = installDsh({
        link: typeof flags.link === "string" ? flags.link : undefined,
        dryRun,
      })
      reportInstall("DSH host plugin", result.path, dryRun)
      if (typeof flags.link !== "string") {
        console.log("  add this directory in the DSH plugin manager,")
        console.log("  or re-run with --link <dsh-plugin-dir> to symlink it.")
      }
      break
    }
    default:
      throw new Error(`unknown agent "${agent}" (claude-code, codex, pi, omp, opencode, dsh)`)
  }
}

function runUninstall(agent: string, flags: Flags): void {
  const project = Boolean(flags.project)
  const dryRun = Boolean(flags["dry-run"])

  switch (agent) {
    case "claude-code": {
      const result = uninstallClaudeCode({ project, dryRun })
      reportInstall("Claude Code hooks", result.path, dryRun, result.backup, "removed")
      break
    }
    case "codex": {
      const result = uninstallCodex({ project, dryRun })
      reportInstall("Codex hooks", result.path, dryRun, result.backup, "removed")
      reportInstall("Codex hook trust", result.trustPath, dryRun, result.trustBackup, "removed")
      break
    }
    case "pi": {
      const path = piExtensionPath(project)
      if (!dryRun && existsSync(path)) rmSync(path, { force: true })
      reportInstall("Pi extension", path, dryRun, undefined, "removed")
      break
    }
    case "omp": {
      const path = ompExtensionPath(project)
      if (!dryRun && existsSync(path)) rmSync(path, { force: true })
      reportInstall("omp extension", path, dryRun, undefined, "removed")
      break
    }
    case "opencode": {
      const plugin = flags.local ? localOpencodePluginDir() : globalOpencodePluginDir()
      if (!dryRun) rmSync(plugin, { recursive: true, force: true })
      reportInstall("OpenCode plugin", plugin, dryRun, undefined, "removed")
      if (!flags.local && !dryRun) {
        const configPath = globalOpencodeConfigPath()
        const config = readJson(configPath)
        if (Array.isArray(config.plugins)) {
          config.plugins = config.plugins.filter(
            (item: unknown) =>
              (typeof item === "string" ? item : (item as any)?.package) !==
              "./local-plugins/qmk-agent-indicator",
          )
          writeJson(configPath, config)
          console.log(`  config: ${configPath}`)
        }
      }
      break
    }
    case "dsh": {
      const result = uninstallDsh({
        link: typeof flags.link === "string" ? flags.link : undefined,
        dryRun,
      })
      reportInstall("DSH host plugin", result.path, dryRun, undefined, "removed")
      break
    }
    default:
      throw new Error(`unknown agent "${agent}"`)
  }
}

function reportInstall(
  label: string,
  path: string,
  dryRun: boolean,
  backup?: string,
  verb: "installed" | "removed" = "installed",
): void {
  const action = dryRun
    ? verb === "removed"
      ? "would remove"
      : "would write"
    : verb
  console.log(`${label}: ${action} ${path}`)
  if (backup) console.log(`  backup: ${backup}`)
}

function runDoctor(): void {
  console.log(`node:       ${process.version}`)
  console.log(`platform:   ${process.platform} ${process.arch}`)

  const devices = listViaDevices()
  console.log(`keyboards:  ${devices.length}`)
  for (const device of devices) {
    const id =
      `${device.vendorId.toString(16).padStart(4, "0")}:` +
      `${device.productId.toString(16).padStart(4, "0")}`
    console.log(`  ${id}  ${device.product ?? "(unknown)"}  ${device.path}`)
  }

  const store = new StateStore()
  console.log(`desired:    ${store.desired()}`)
  console.log(`applied:    ${store.applied() ?? "(never)"}`)
  console.log(`state file: ${store.path}`)

  const agents: [string, string][] = [
    ["claude-code", join(homedir(), ".claude", "settings.json")],
    ["codex", join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "hooks.json")],
    ["pi", join(homedir(), ".pi", "agent", "extensions", "qmk-agent-indicator.ts")],
    ["omp", join(homedir(), ".omp", "agent", "extensions", "qmk-agent-indicator.ts")],
    ["opencode", globalOpencodePluginDir()],
    ["dsh", dshHostPluginDir()],
  ]
  console.log("agents:")
  for (const [name, path] of agents) {
    console.log(`  ${existsSync(path) ? "found" : "     "} ${name}  ${path}`)
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function main(): Promise<void> {
  const { command, args, flags } = parse(process.argv.slice(2))

  switch (command) {
    case "help":
    case "-h":
    case "--help":
      usage()
      break

    case "install":
      await runInstall(args[0] ?? "", flags)
      break

    case "uninstall":
      runUninstall(args[0] ?? "", flags)
      break

    case "hook":
      await runHook(args[0] ?? "", flags)
      break

    case "state":
      await runState(args[0] ?? "", flags)
      break

    case "list":
      runList()
      break

    case "status":
      runStatus()
      break

    case "preview":
      await runPreview(flags)
      break

    case "doctor":
      runDoctor()
      break

    case "expire":
      await runExpire(flags)
      break

    default:
      usage()
      process.exitCode = 2
  }
}

main().catch((error) => {
  console.error(`qmk-agent-indicator: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
