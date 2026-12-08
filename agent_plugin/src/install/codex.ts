/**
 * Install the Codex hooks.
 *
 * Codex reads ~/.codex/hooks.json (or $CODEX_HOME/hooks.json) and also
 * <repo>/.codex/hooks.json. Hooks are commands; Codex passes one JSON object
 * on stdin. New or changed hooks must be trusted once in Codex's /hooks UI.
 */

import { homedir } from "node:os"
import { join } from "node:path"

import {
  MANAGED_BY,
  cliPath,
  mergeManaged,
  readJson,
  shellQuote,
  stripManaged,
  writeJson,
} from "./util.ts"

const EVENTS = [
  "SessionStart",
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "PermissionRequest",
  "PreModelRequest",
  "PostModelRequest",
  "PreCompact",
  "PostCompact",
  "Stop",
  "SubagentStart",
  "SubagentStop",
  "Interrupt",
  "SessionEnd",
]

export interface InstallCodexOptions {
  project?: boolean
  dryRun?: boolean
}

export function codexHome(): string {
  return process.env.CODEX_HOME ?? join(homedir(), ".codex")
}

export function codexHooksPath(project = false): string {
  return project
    ? join(process.cwd(), ".codex", "hooks.json")
    : join(codexHome(), "hooks.json")
}

export function codexHookHandler(event: string): Record<string, unknown> {
  const command = `${shellQuote(process.execPath)} ${shellQuote(cliPath())} hook codex`
  // Codex limits SessionEnd and Interrupt to three seconds.
  const timeout = event === "SessionEnd" || event === "Interrupt" ? 3 : 10
  return {
    type: "command",
    command,
    // Codex on Windows uses PowerShell; keep a best-effort equivalent.
    commandWindows: `"${process.execPath}" "${cliPath()}" hook codex`,
    timeout,
    statusMessage: MANAGED_BY,
  }
}

export function installCodex(options: InstallCodexOptions = {}): {
  path: string
  backup?: string
} {
  const path = codexHooksPath(options.project)
  const config = readJson(path)
  config.hooks =
    config.hooks && typeof config.hooks === "object" ? config.hooks : {}

  for (const event of EVENTS) {
    config.hooks[event] = mergeManaged(config.hooks[event], codexHookHandler(event))
  }

  if (options.dryRun) return { path }
  return { path, backup: writeJson(path, config) }
}

export function uninstallCodex(options: InstallCodexOptions = {}): {
  path: string
  backup?: string
} {
  const path = codexHooksPath(options.project)
  const config = readJson(path)
  if (config.hooks && typeof config.hooks === "object") {
    for (const event of Object.keys(config.hooks)) {
      const remaining = stripManaged(config.hooks[event])
      if (remaining.length > 0) config.hooks[event] = remaining
      else delete config.hooks[event]
    }
    if (Object.keys(config.hooks).length === 0) delete config.hooks
  }

  if (options.dryRun) return { path }
  return { path, backup: writeJson(path, config) }
}
