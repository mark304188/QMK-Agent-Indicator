#!/usr/bin/env node
/**
 * Thin launcher so `qmk-agent-indicator` works from npm without a build step.
 * Node >= 22.18 strips TypeScript types by default; older runtimes are
 * re-executed with the flag.
 */
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
const args = process.argv.slice(2)

const result = spawnSync(process.execPath, ["--experimental-strip-types", cli, ...args], {
  stdio: "inherit",
})

if (result.error) {
  console.error(`qmk-agent-indicator: ${result.error.message}`)
  process.exit(1)
}

process.exit(result.status ?? 0)
