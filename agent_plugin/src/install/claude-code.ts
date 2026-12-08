/**
 * Install the Claude Code hooks.
 *
 * Hooks live in ~/.claude/settings.json (all projects) or
 * .claude/settings.json (this project). We merge into the existing file and
 * leave every other hook alone.
 */

import { homedir } from "node:os"
import { join } from "node:path"

import {
  MANAGED_BY,
  cliPath,
  mergeManaged,
  readJson,
  stripManaged,
  writeJson,
} from "./util.ts"

const EVENTS = [
  "SessionStart",
  "UserPromptSubmit",
  "UserPromptExpansion",
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "PostToolBatch",
  "PermissionRequest",
  "PermissionDenied",
  "Notification",
  "Stop",
  "StopFailure",
  "SubagentStart",
  "SubagentStop",
  "PreCompact",
  "PostCompact",
  "Elicitation",
  "ElicitationResult",
  "SessionEnd",
]

export interface InstallClaudeOptions {
  project?: boolean
  dryRun?: boolean
}

export function claudeSettingsPath(project = false): string {
  return project
    ? join(process.cwd(), ".claude", "settings.json")
    : join(homedir(), ".claude", "settings.json")
}

export function claudeHookHandler(): Record<string, unknown> {
  return {
    type: "command",
    command: process.execPath,
    args: [cliPath(), "hook", "claude-code"],
    timeout: 10,
    statusMessage: MANAGED_BY,
  }
}

export function installClaudeCode(options: InstallClaudeOptions = {}): {
  path: string
  backup?: string
} {
  const path = claudeSettingsPath(options.project)
  const config = readJson(path)
  config.hooks =
    config.hooks && typeof config.hooks === "object" ? config.hooks : {}

  for (const event of EVENTS) {
    config.hooks[event] = mergeManaged(config.hooks[event], claudeHookHandler())
  }

  if (options.dryRun) return { path }
  return { path, backup: writeJson(path, config) }
}

export function uninstallClaudeCode(options: InstallClaudeOptions = {}): {
  path: string
  backup?: string
} {
  const path = claudeSettingsPath(options.project)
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
