#!/usr/bin/env node
/**
 * Thin launcher so `qmk-agent-indicator` works from npm.
 *
 * Published packages ship compiled JavaScript in dist/ (Node cannot strip
 * types from files inside node_modules). When running from a source checkout
 * before the first build we fall back to the TypeScript entry point.
 */
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"

const compiled = fileURLToPath(new URL("../dist/cli.js", import.meta.url))
const source = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
const args = process.argv.slice(2)

const command = existsSync(compiled)
  ? [compiled, ...args]
  : ["--experimental-strip-types", source, ...args]

const result = spawnSync(process.execPath, command, { stdio: "inherit" })

if (result.error) {
  console.error(`qmk-agent-indicator: ${result.error.message}`)
  process.exit(1)
}

process.exit(result.status ?? 0)
