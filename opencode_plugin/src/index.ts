/**
 * QMK-Agent-Indicator — OpenCode server plugin.
 *
 * Maps OpenCode session events to keyboard states and applies them through
 * the pure-TypeScript VIA transport (node-hid). No Python process involved.
 *
 *   error   -> red breathing    (model retry / step failure / MCP failure)
 *   waiting -> orange breathing (permission prompt or question form)
 *   busy    -> blue Knight 1    (any session running)
 *   done    -> green breathing  (no session running)
 *
 * Priority: error > waiting > busy > done.
 */

import { Plugin } from "@opencode/plugin"
import { execFile } from "node:child_process"
import { appendFileSync, mkdirSync, watch, type FSWatcher } from "node:fs"
import { join } from "node:path"

import { ViaKeyboard } from "qmk-agent-indicator-ts/via"
import { loadState, type StateName } from "qmk-agent-indicator-ts/config"

const ERROR_TTL_MS = 30_000

const activeSessions = new Set<string>()
const pendingPermissions = new Map<string, string>()
const pendingForms = new Map<string, string>()
const errorSessions = new Map<string, number>()
let mcpError = false

let applied: StateName | undefined
let running = false

function debug(message: string): void {
  try {
    const path =
      process.env.QMK_AGENT_INDICATOR_DEBUG_LOG ?? "/tmp/qmk-agent-indicator.log"
    appendFileSync(path, `${new Date().toISOString()} ${message}\n`)
  } catch {
    // never break the plugin for logging
  }
}

function purgeExpiredErrors(): void {
  const cutoff = Date.now() - ERROR_TTL_MS
  for (const [id, at] of errorSessions) {
    if (at < cutoff) errorSessions.delete(id)
  }
}

function hasError(): boolean {
  purgeExpiredErrors()
  return errorSessions.size > 0 || mcpError
}

function desiredState(): StateName {
  if (hasError()) return "error"
  if (pendingPermissions.size > 0 || pendingForms.size > 0) return "waiting"
  if (activeSessions.size > 0) return "busy"
  return "done"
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

async function applyState(directory: string, state: StateName): Promise<void> {
  if (running) return
  running = true
  try {
    const cfg = loadState(directory, state)
    const keyboard = await ViaKeyboard.open(cfg.device)
    try {
      await keyboard.apply({
        effect: cfg.effect,
        hue: cfg.hue,
        sat: cfg.sat,
        brightness: cfg.brightness,
        speed: cfg.speed,
      })
      debug(`applied ${state} to ${keyboard.name}`)
    } finally {
      await keyboard.close()
    }
  } catch (error) {
    debug(`apply ${state} failed: ${String(error)}`)
  } finally {
    running = false
    applied = state
  }
}

/**
 * Re-evaluate the state and apply it only when it changed, or when asked to
 * force (initial sync, config/refresh file changes, error expiry). Avoiding
 * redundant applies keeps animations from restarting on every event.
 */
function refresh(directory: string, forceRun = false): void {
  const state = desiredState()
  if (forceRun || state !== applied) {
    void applyState(directory, state)
  }
}

// --- OpenCode CLI helpers (initial sync + MCP status) -----------------------

function opencodeJson(path: string, directory: string): Promise<any> {
  const opencode = process.env.QMK_AGENT_INDICATOR_OPENCODE ?? "opencode"
  const separator = path.includes("?") ? "&" : "?"
  const url = `${path}${separator}location%5Bdirectory%5D=${encodeURIComponent(directory)}`
  return new Promise((resolve) => {
    execFile(opencode, ["api", "get", url], { timeout: 3000 }, (error, stdout) => {
      if (error) return resolve(undefined)
      try {
        resolve(JSON.parse(String(stdout)))
      } catch {
        resolve(undefined)
      }
    })
  })
}

async function initialSessions(ctx: any, directory: string): Promise<string[]> {
  try {
    if (typeof ctx.session?.active === "function") {
      const result = await ctx.session.active()
      const data = result?.data ?? result
      if (data && typeof data === "object" && !Array.isArray(data)) {
        return Object.keys(data).filter((key) => key.startsWith("ses"))
      }
    }
  } catch {
    // fall through to CLI
  }
  const payload = await opencodeJson("/api/session/active", directory)
  return Object.keys(payload?.data ?? {}).filter((key) => key.startsWith("ses"))
}

async function mcpHasError(directory: string): Promise<boolean> {
  const payload = await opencodeJson("/api/mcp", directory)
  for (const server of payload?.data ?? []) {
    const status = server?.status
    const name = typeof status === "string" ? status : status?.status
    if (name === "failed" || name === "needs_auth") return true
  }
  return false
}

export default Plugin.define({
  id: "qmk-agent-indicator",
  async setup(ctx) {
    const directory = ctx?.location?.directory ?? process.cwd()
    const stateDir = join(directory, ".opencode")

    debug(`setup start directory=${directory}`)

    for (const id of await initialSessions(ctx, directory)) activeSessions.add(id)

    const forms = (await opencodeJson("/api/form", directory))?.data ?? []
    for (const form of forms) {
      if (form?.id && form?.sessionID) pendingForms.set(form.id, form.sessionID)
    }
    const permissions =
      (await opencodeJson("/api/permission/request", directory))?.data ?? []
    for (const request of permissions) {
      if (request?.id && request?.sessionID) {
        pendingPermissions.set(request.id, request.sessionID)
      }
    }

    mcpError = await mcpHasError(directory)
    refresh(directory, true)

    const errorTimer = setInterval(() => {
      const before = hasError()
      purgeExpiredErrors()
      if (before !== hasError()) refresh(directory, true)
    }, 5000)

    let watcher: FSWatcher | undefined
    try {
      mkdirSync(stateDir, { recursive: true })
      watcher = watch(stateDir, (_event, filename) => {
        if (
          filename === "qmk-agent-indicator.json" ||
          filename === "qmk-agent-indicator.refresh"
        ) {
          debug(`config changed: ${filename}`)
          refresh(directory, true)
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
        for await (const event of ctx.event.subscribe({
          types: [...types] as any,
          signal: controller.signal,
        })) {
          const type = (event as any).type as string
          const data = ((event as any).data ?? {}) as any
          const sessionID = data.sessionID as string | undefined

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
              if (sessionID) clearError(sessionID)
              break

            case "mcp.status.changed":
              mcpError = await mcpHasError(directory)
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

          refresh(directory)
        }
        debug("subscription ended")
      } catch (error) {
        debug(`event stream error ${String(error)}`)
      }
    })()

    return () => {
      controller.abort()
      clearInterval(errorTimer)
      watcher?.close()
    }
  },
})
