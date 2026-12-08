/**
 * Install the Codex hooks.
 *
 * Codex reads ~/.codex/hooks.json (or $CODEX_HOME/hooks.json) and also
 * <repo>/.codex/hooks.json. Hooks are commands; Codex passes one JSON object
 * on stdin.
 *
 * Codex only runs user hooks whose definition hash is trusted. The hash is
 * sha256 over a canonical JSON form of the normalized hook identity (event,
 * matcher group and command handler). The interactive `/hooks` UI writes the
 * same `[hooks.state."<path>:<event>:<group>:<handler>"]` entries, so the
 * installer writes them too and a fresh install works without manual review.
 */

import { createHash } from "node:crypto"
import { homedir } from "node:os"
import { join } from "node:path"

import {
  MANAGED_BY,
  cliPath,
  mergeManaged,
  readJson,
  readText,
  shellQuote,
  stripManaged,
  writeJson,
  writeText,
} from "./util.ts"

/**
 * Events Codex 0.145 dispatches. Older installs also wrote PreModelRequest /
 * PostModelRequest / Interrupt, which this version silently ignores.
 */
const EVENTS = [
  "PreToolUse",
  "PermissionRequest",
  "PostToolUse",
  "PreCompact",
  "PostCompact",
  "SessionStart",
  "SessionEnd",
  "UserPromptSubmit",
  "SubagentStart",
  "SubagentStop",
  "Stop",
]

const EVENT_KEYS: Record<string, string> = {
  PreToolUse: "pre_tool_use",
  PermissionRequest: "permission_request",
  PostToolUse: "post_tool_use",
  PreCompact: "pre_compact",
  PostCompact: "post_compact",
  SessionStart: "session_start",
  SessionEnd: "session_end",
  UserPromptSubmit: "user_prompt_submit",
  SubagentStart: "subagent_start",
  SubagentStop: "subagent_stop",
  Stop: "stop",
}

const TRUST_BEGIN = "# BEGIN QMK Agent Indicator hook trust"
const TRUST_END = "# END QMK Agent Indicator hook trust"
const CCR_MARKER = "# BEGIN CCR managed"

export interface InstallCodexOptions {
  project?: boolean
  dryRun?: boolean
}

export interface CodexTrustEntry {
  key: string
  hash: string
}

export function codexHome(): string {
  return process.env.CODEX_HOME ?? join(homedir(), ".codex")
}

export function codexHooksPath(project = false): string {
  return project
    ? join(process.cwd(), ".codex", "hooks.json")
    : join(codexHome(), "hooks.json")
}

export function codexConfigPath(project = false): string {
  return project
    ? join(process.cwd(), ".codex", "config.toml")
    : join(codexHome(), "config.toml")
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

function codexEventKey(event: string): string {
  return EVENT_KEYS[event] ?? event.toLowerCase()
}

function canonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalJson)
  if (value && typeof value === "object") {
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(value).sort()) {
      sorted[key] = canonicalJson((value as Record<string, unknown>)[key])
    }
    return sorted
  }
  return value
}

/**
 * Reproduce Codex's `hook_hash`:
 *   sha256(canonical_json(toml(NormalizedHookIdentity)))
 *
 * The normalized handler drops `commandWindows`, keeps the event, matcher,
 * command, timeout, async flag and status message.
 */
export function codexHookHash(
  event: string,
  handler: Record<string, unknown>,
): string {
  const rawTimeout = Number(handler.timeout ?? (event === "SessionEnd" ? 1 : 600))
  const timeout =
    event === "SessionEnd"
      ? Math.min(3, Math.max(1, rawTimeout))
      : Math.max(1, rawTimeout)
  const normalized: Record<string, unknown> = {
    type: "command",
    command: String(handler.command ?? ""),
    timeout,
    async: false,
  }
  if (typeof handler.statusMessage === "string") {
    normalized.statusMessage = handler.statusMessage
  }
  const identity = {
    event_name: codexEventKey(event),
    hooks: [normalized],
  }
  return createHash("sha256")
    .update(JSON.stringify(canonicalJson(identity)))
    .digest("hex")
}

function codexTrustKey(hooksPath: string, event: string): string {
  return `${hooksPath}:${codexEventKey(event)}:0:0`
}

function escapeTomlKey(key: string): string {
  return key.replace(/\\/g, "\\\\").replace(/"/g, '\\"')
}

function removeTrustBlock(text: string): string {
  const start = text.indexOf(TRUST_BEGIN)
  if (start < 0) return text
  const end = text.indexOf(TRUST_END, start)
  if (end < 0) return text
  let stop = end + TRUST_END.length
  if (text[stop] === "\n") stop++
  return text.slice(0, start) + text.slice(stop)
}

function removeHookStateSections(text: string, keys: Set<string>): string {
  const lines = text.split("\n")
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const match = lines[i].match(/^\[hooks\.state\."((?:\\.|[^"\\])*)"\]\s*$/)
    if (match) {
      const key = match[1].replace(/\\(["\\])/g, "$1")
      let end = i + 1
      while (end < lines.length && !/^\s*\[/.test(lines[end])) end++
      if (!keys.has(key)) out.push(...lines.slice(i, end))
      i = end
      continue
    }
    out.push(lines[i])
    i++
  }
  return out.join("\n")
}

function insertTrustBlock(text: string, entries: CodexTrustEntry[]): string {
  const entryLines = entries.flatMap((entry) => [
    `[hooks.state."${escapeTomlKey(entry.key)}"]`,
    `trusted_hash = "sha256:${entry.hash}"`,
    "",
  ])
  const blockLines = [TRUST_BEGIN, ...entryLines, TRUST_END]

  const lines = text.split("\n")
  const parent = lines.findIndex((line) => /^\[hooks\.state\]\s*$/.test(line))
  if (parent >= 0) {
    lines.splice(parent + 1, 0, "", ...blockLines)
    return lines.join("\n")
  }

  const block = ["[hooks.state]", ...blockLines].join("\n")
  const marker = text.indexOf(CCR_MARKER)
  if (marker >= 0) {
    const before = text.slice(0, marker).replace(/\n+$/, "")
    return `${before}${before ? "\n\n" : ""}${block}\n${text.slice(marker)}`
  }
  const base = text.replace(/\n+$/, "")
  return `${base}${base ? "\n\n" : ""}${block}\n`
}

/** Replace our trust entries while preserving the rest of config.toml. */
export function upsertCodexTrust(
  text: string,
  entries: CodexTrustEntry[],
): string {
  const keys = new Set(entries.map((entry) => entry.key))
  const cleaned = removeHookStateSections(removeTrustBlock(text), keys)
  return insertTrustBlock(cleaned, entries)
}

/** Remove our trust entries; used by uninstall. */
export function removeCodexTrust(text: string, keys: string[]): string {
  return removeHookStateSections(removeTrustBlock(text), new Set(keys))
}

export function installCodex(options: InstallCodexOptions = {}): {
  path: string
  backup?: string
  trustPath: string
  trustBackup?: string
} {
  const path = codexHooksPath(options.project)
  const config = readJson(path)
  config.hooks =
    config.hooks && typeof config.hooks === "object" ? config.hooks : {}

  // Drop managed handlers from every event first so stale events disappear.
  for (const event of Object.keys(config.hooks)) {
    const remaining = stripManaged(config.hooks[event])
    if (remaining.length > 0) config.hooks[event] = remaining
    else delete config.hooks[event]
  }

  const handlers: Record<string, Record<string, unknown>> = {}
  for (const event of EVENTS) {
    const handler = codexHookHandler(event)
    handlers[event] = handler
    config.hooks[event] = mergeManaged(config.hooks[event], handler)
  }

  const trustPath = codexConfigPath(options.project)
  const entries = EVENTS.map((event) => ({
    key: codexTrustKey(path, event),
    hash: codexHookHash(event, handlers[event]),
  }))

  if (options.dryRun) return { path, trustPath }

  const backup = writeJson(path, config)
  const current = readText(trustPath)
  const next = upsertCodexTrust(current, entries)
  const trustBackup = next === current ? undefined : writeText(trustPath, next)
  return { path, backup, trustPath, trustBackup }
}

export function uninstallCodex(options: InstallCodexOptions = {}): {
  path: string
  backup?: string
  trustPath: string
  trustBackup?: string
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

  const trustPath = codexConfigPath(options.project)
  const keys = EVENTS.map((event) => codexTrustKey(path, event))

  if (options.dryRun) return { path, trustPath }

  const backup = writeJson(path, config)
  const current = readText(trustPath)
  const next = removeCodexTrust(current, keys)
  const trustBackup = next === current ? undefined : writeText(trustPath, next)
  return { path, backup, trustPath, trustBackup }
}
