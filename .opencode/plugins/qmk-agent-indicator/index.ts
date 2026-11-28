import { Plugin } from "@opencode/plugin"
import { execFile, spawn } from "node:child_process"
import { appendFileSync, mkdirSync, watch, type FSWatcher } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

/**
 * QMK-Agent-Indicator: OpenCode -> keyboard state light.
 *
 * The actual USB/VIA work lives in qmk_agent_indicator.py. This plugin only maps
 * OpenCode session execution events to:
 *
 *   any session running -> qmk_agent_indicator.py error/waiting/busy/done
 *
 *   error   -> red breathing    (model retry / step failure / MCP failure)
 *   waiting -> orange breathing (permission prompt or question form)
 *   busy    -> blue Knight 1    (any session running)
 *   done    -> green breathing  (no session running)
 *
 * Priority is error > waiting > busy > done. Errors are per-session with a
 * TTL, and clear as soon as the model produces output or a new step starts.
 *
 * Child sessions (subagents) are tracked too, so a subagent finishing does
 * not turn the keyboard green while the parent is still working.
 */

type IndicatorState = "error" | "waiting" | "busy" | "done"

const PYTHON = process.env.QMK_AGENT_INDICATOR_PYTHON ?? "python3"
const SCRIPT =
  process.env.QMK_AGENT_INDICATOR_SCRIPT ??
  fileURLToPath(new URL("../../../qmk_agent_indicator.py", import.meta.url))

const activeSessions = new Set<string>()

// Prompts that are waiting for the user: permission approvals and question
// forms. Keyed by request/form ID so reply/cancel can remove the right one.
const pendingPermissions = new Map<string, string>()
const pendingForms = new Map<string, string>()

// Recent per-session API errors (model retries, failed steps). The timestamp
// is used both as a TTL safety net and to keep the red state visible while a
// retry is in progress.
const errorSessions = new Map<string, number>()
let mcpError = false

const ERROR_TTL_MS = 30_000

function debug(message: string): void {
  try {
    appendFileSync(
      process.env.QMK_AGENT_INDICATOR_DEBUG_LOG ?? "/tmp/qmk_agent_indicator_plugin.log",
      `${new Date().toISOString()} ${message}\n`,
    )
  } catch {
    // Debug logging must never break the plugin.
  }
}

let applied: IndicatorState | undefined
let pending: IndicatorState | undefined
let running = false
let force = false
let lastRunAt = 0

function runPython(state: IndicatorState): Promise<void> {
  debug(`run ${state}`)
  return new Promise((resolve) => {
    const child = spawn(PYTHON, [SCRIPT, "state", state], {
      stdio: "ignore",
      env: { ...process.env, QMK_AGENT_INDICATOR_PLUGIN: "1" },
    })
    child.once("error", (error) => {
      console.error("[qmk-agent-indicator] failed to run", PYTHON, SCRIPT, error)
      debug(`spawn error ${String(error)}`)
      resolve()
    })
    child.once("close", (code) => {
      debug(`run ${state} exited ${code}`)
      resolve()
    })
  })
}

function request(state: IndicatorState, forceRun = false): void {
  pending = state
  if (forceRun) force = true
  void pump()
}

function purgeExpiredErrors(): void {
  const cutoff = Date.now() - ERROR_TTL_MS
  for (const [sessionID, at] of errorSessions) {
    if (at < cutoff) errorSessions.delete(sessionID)
  }
}

function hasError(): boolean {
  purgeExpiredErrors()
  return errorSessions.size > 0 || mcpError
}

function desiredState(): IndicatorState {
  if (hasError()) return "error"
  if (pendingPermissions.size > 0 || pendingForms.size > 0) return "waiting"
  if (activeSessions.size > 0) return "busy"
  return "done"
}

// Re-evaluate and re-apply. A periodic forced run makes the keyboard
// self-correct after external changes (TUI preview, manual CLI runs) without
// spawning Python for every rapid subagent event.
const STALE_MS = 1500

function refresh(): void {
  const state = desiredState()
  request(state, Date.now() - lastRunAt > STALE_MS)
}

function clearSession(sessionID: string, keepError = false): void {
  activeSessions.delete(sessionID)
  for (const [id, owner] of pendingPermissions) {
    if (owner === sessionID) pendingPermissions.delete(id)
  }
  for (const [id, owner] of pendingForms) {
    if (owner === sessionID) pendingForms.delete(id)
  }
  if (!keepError) errorSessions.delete(sessionID)
}

function markError(sessionID: string): void {
  errorSessions.set(sessionID, Date.now())
}

function clearError(sessionID: string): void {
  errorSessions.delete(sessionID)
}

function sessionIDs(data: any): string[] {
  if (!data || typeof data !== "object" || Array.isArray(data)) return []
  return Object.keys(data).filter((key) => key.startsWith("ses"))
}

function withLocation(path: string, directory?: string): string {
  if (!directory) return path
  const separator = path.includes("?") ? "&" : "?"
  return `${path}${separator}location%5Bdirectory%5D=${encodeURIComponent(directory)}`
}

function execOpenCodeJson(path: string, directory?: string): Promise<any> {
  const opencode = process.env.QMK_AGENT_INDICATOR_OPENCODE ?? "opencode"
  return new Promise((resolve) => {
    execFile(
      opencode,
      ["api", "get", withLocation(path, directory)],
      { timeout: 3000 },
      (error, stdout) => {
        if (error) {
          resolve(undefined)
          return
        }
        try {
          resolve(JSON.parse(String(stdout)))
        } catch {
          resolve(undefined)
        }
      },
    )
  })
}

async function readActiveSessionsFromCli(directory?: string): Promise<string[]> {
  const payload = await execOpenCodeJson("/api/session/active", directory)
  return sessionIDs(payload?.data)
}

async function readPendingFromCli(directory?: string): Promise<void> {
  const [forms, permissions] = await Promise.all([
    execOpenCodeJson("/api/form", directory),
    execOpenCodeJson("/api/permission/request", directory),
  ])

  for (const form of forms?.data ?? []) {
    if (form?.id && form?.sessionID) {
      pendingForms.set(String(form.id), String(form.sessionID))
    }
  }
  for (const request of permissions?.data ?? []) {
    if (request?.id && request?.sessionID) {
      pendingPermissions.set(String(request.id), String(request.sessionID))
    }
  }
}

async function readMcpErrorFromCli(directory?: string): Promise<boolean> {
  const payload = await execOpenCodeJson("/api/mcp", directory)
  for (const server of payload?.data ?? []) {
    const status = server?.status
    const name = typeof status === "string" ? status : status?.status
    if (name === "failed" || name === "needs_auth") return true
  }
  return false
}

async function readActiveSessions(ctx: any): Promise<string[]> {
  try {
    if (typeof ctx.session?.active === "function") {
      const result = await ctx.session.active()
      const data = result?.data ?? result
      if (data && typeof data === "object" && !Array.isArray(data)) {
        return sessionIDs(data)
      }
    }
  } catch {
    // Fall through to the CLI.
  }
  return readActiveSessionsFromCli(ctx?.location?.directory)
}

async function pump(): Promise<void> {
  if (running) return
  running = true
  try {
    while (pending) {
      const state = pending
      const run = force || state !== applied
      pending = undefined
      force = false
      if (!run) continue
      await runPython(state)
      applied = state
      lastRunAt = Date.now()
    }
  } finally {
    running = false
    if (pending) void pump()
  }
}

export default Plugin.define({
  id: "qmk-agent-indicator",
  async setup(ctx) {
    console.log("[qmk-agent-indicator] loaded; script =", SCRIPT)
    debug(`setup start script=${SCRIPT}`)

    // If the plugin is reloaded while a session is already running, recover
    // the active set instead of waiting for the next session.execution.started.
    const initialSessions = await readActiveSessions(ctx)
    debug(`initial sessions: ${initialSessions.join(",") || "(none)"}`)
    for (const sessionID of initialSessions) activeSessions.add(sessionID)
    await readPendingFromCli(ctx?.location?.directory)
    mcpError = await readMcpErrorFromCli(ctx?.location?.directory)
    debug(
      `initial pending: permissions=${pendingPermissions.size} ` +
        `forms=${pendingForms.size} mcpError=${mcpError}`,
    )
    refresh()

    // Safety net: clear the red state after ERROR_TTL_MS when no success
    // event arrives (for example a failed execution the user never retries).
    const errorTimer = setInterval(() => {
      const before = hasError()
      purgeExpiredErrors()
      const after = hasError()
      if (before !== after) refresh()
    }, 5000)

    // The TUI writes the config and touches qmk-agent-indicator.refresh after a
    // preview. Watch that directory so the real state is restored at once.
    const directory = ctx?.location?.directory ?? process.cwd()
    const stateDir = join(directory, ".opencode")
    let watcher: FSWatcher | undefined
    try {
      mkdirSync(stateDir, { recursive: true })
      watcher = watch(stateDir, (_event, filename) => {
        if (filename === "qmk-agent-indicator.json" || filename === "qmk-agent-indicator.refresh") {
          debug(`config changed: ${filename}`)
          request(desiredState(), true)
        }
      })
    } catch (error) {
      debug(`watch error ${String(error)}`)
    }

    const controller = new AbortController()
    const types = [
      "session.execution.started",
      "session.execution.succeeded",
      "session.execution.failed",
      "session.execution.interrupted",
      "session.deleted",
      "session.retry.scheduled",
      "session.step.started",
      "session.step.failed",
      "session.step.ended",
      "session.text.started",
      "session.compaction.failed",
      "mcp.status.changed",
      "permission.asked",
      "permission.replied",
      "form.created",
      "form.replied",
      "form.cancelled",
    ] as const

    void (async () => {
      try {
        debug("subscribing")
        for await (const event of ctx.event.subscribe({
          types: [...types] as any,
          signal: controller.signal,
        })) {
          const type = (event as any).type as string
          const data = ((event as any).data ?? {}) as any
          const sessionID = data.sessionID as string | undefined
          debug(
            `event ${type} ${sessionID ?? ""} ` +
              `pending=${pendingPermissions.size}/${pendingForms.size} ` +
              `errors=${errorSessions.size} mcpError=${mcpError}`,
          )

          switch (type) {
            case "session.execution.started":
              if (sessionID) {
                activeSessions.add(sessionID)
                clearError(sessionID)
              }
              break

            case "session.execution.succeeded":
            case "session.execution.interrupted":
            case "session.deleted":
              if (sessionID) clearSession(sessionID)
              break

            case "session.execution.failed":
              // Keep the red error after the run ends so a failed execution
              // is visible; it expires through ERROR_TTL_MS.
              if (sessionID) {
                clearSession(sessionID, true)
                markError(sessionID)
              }
              break

            case "session.retry.scheduled":
            case "session.step.failed":
            case "session.compaction.failed":
              if (sessionID) markError(sessionID)
              break

            case "session.step.started":
            case "session.text.started":
            case "session.step.ended":
              // A new step / model output means the previous failure or
              // retry resolved.
              if (sessionID) clearError(sessionID)
              break

            case "mcp.status.changed":
              mcpError = await readMcpErrorFromCli(ctx?.location?.directory)
              break

            case "permission.asked":
              if (data.id && sessionID) {
                pendingPermissions.set(String(data.id), sessionID)
              }
              break

            case "permission.replied":
              if (data.requestID) {
                pendingPermissions.delete(String(data.requestID))
              }
              break

            case "form.created": {
              const form = data.form
              if (form?.id && form?.sessionID) {
                pendingForms.set(String(form.id), String(form.sessionID))
              }
              break
            }

            case "form.replied":
            case "form.cancelled":
              if (data.id) pendingForms.delete(String(data.id))
              break
          }

          refresh()
        }
        debug("subscription ended")
      } catch (error) {
        debug(`event stream error ${String(error)}`)
        if (!controller.signal.aborted) {
          console.error("[qmk-agent-indicator] event stream error", error)
        }
      }
    })()

    return () => {
      controller.abort()
      clearInterval(errorTimer)
      watcher?.close()
    }
  },
})
