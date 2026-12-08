/**
 * Install the omp (Oh My Pi) extension.
 *
 * omp is a Pi fork with the same `pi.on(...)` extension API but its own
 * directories: ~/.omp/agent/extensions (global) and .omp/extensions
 * (project). It also still reads the legacy ~/.pi paths, but a dedicated
 * install keeps the final-idle event (`session_stop` instead of
 * `agent_settled`) correct.
 */

import { homedir } from "node:os"
import { join } from "node:path"

import { piExtensionSource, type InstallPiOptions } from "./pi.ts"
import { writeText } from "./util.ts"

export function ompExtensionPath(project = false): string {
  return project
    ? join(process.cwd(), ".omp", "extensions", "qmk-agent-indicator.ts")
    : join(homedir(), ".omp", "agent", "extensions", "qmk-agent-indicator.ts")
}

export function installOmp(options: InstallPiOptions = {}): {
  path: string
  backup?: string
} {
  const path = ompExtensionPath(options.project)
  if (options.dryRun) return { path }
  return { path, backup: writeText(path, piExtensionSource("omp")) }
}
