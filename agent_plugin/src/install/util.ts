/**
 * Small helpers shared by the per-agent installers.
 *
 * Every writer is atomic (temp file + rename) and backs up the original file
 * before changing it, because these are the user's real agent settings.
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

/** Marker written into hook handlers so we can replace our own entries. */
export const MANAGED_BY = "QMK Agent Indicator"

export function expandHome(path: string): string {
  if (path === "~") return homedir()
  if (path.startsWith("~/")) return join(homedir(), path.slice(2))
  return path
}

export function readJson(path: string): any {
  try {
    return JSON.parse(readFileSync(path, "utf8"))
  } catch {
    return {}
  }
}

export function readText(path: string): string {
  try {
    return readFileSync(path, "utf8")
  } catch {
    return ""
  }
}

export function backupFile(path: string): string | undefined {
  if (!existsSync(path)) return undefined
  const backup = `${path}.bak-${Date.now()}`
  copyFileSync(path, backup)
  return backup
}

export function writeJson(path: string, value: unknown): string | undefined {
  mkdirSync(dirname(path), { recursive: true })
  const backup = backupFile(path)
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8")
  renameSync(tmp, path)
  return backup
}

export function writeText(path: string, value: string): string | undefined {
  mkdirSync(dirname(path), { recursive: true })
  const backup = backupFile(path)
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, value, "utf8")
  renameSync(tmp, path)
  return backup
}

/** Absolute path to the CLI (compiled in dist/, source when running tests). */
export function cliPath(): string {
  const compiled = fileURLToPath(new URL("../cli.js", import.meta.url))
  if (existsSync(compiled)) return compiled
  return fileURLToPath(new URL("../cli.ts", import.meta.url))
}

export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export function isManagedHandler(handler: any): boolean {
  return handler?.statusMessage === MANAGED_BY
}

/** Remove our handlers from a hook event's matcher groups. */
export function stripManaged(groups: unknown): any[] {
  if (!Array.isArray(groups)) return []
  return groups
    .map((group: any) => ({
      ...group,
      hooks: Array.isArray(group?.hooks)
        ? group.hooks.filter((handler: any) => !isManagedHandler(handler))
        : [],
    }))
    .filter((group: any) => (group.hooks?.length ?? 0) > 0)
}

export function mergeManaged(groups: unknown, handler: unknown): any[] {
  return [...stripManaged(groups), { hooks: [handler] }]
}
