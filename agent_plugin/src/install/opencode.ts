/**
 * Install the OpenCode plugin.
 *
 * The maintained plugin lives in opencode_plugin/ and is vendored into this
 * package by scripts/sync-vendor.mjs. Global install mirrors the repository's
 * install.sh: copy to ~/.config/opencode/local-plugins/qmk-agent-indicator
 * and add that path to the global opencode.json.
 */

import { spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

import { readJson, writeJson, writeText } from "./util.ts"

export function vendoredOpencodeDir(): string {
  return fileURLToPath(new URL("../../src/vendor/opencode", import.meta.url))
}

export function globalOpencodePluginDir(): string {
  return join(homedir(), ".config", "opencode", "local-plugins", "qmk-agent-indicator")
}

export function globalOpencodeConfigPath(): string {
  return join(homedir(), ".config", "opencode", "opencode.json")
}

export function localOpencodePluginDir(): string {
  return join(process.cwd(), ".opencode", "plugins", "qmk-agent-indicator")
}

export interface InstallOpencodeOptions {
  local?: boolean
  dryRun?: boolean
  skipDeps?: boolean
}

export function installOpencode(options: InstallOpencodeOptions = {}): {
  path: string
  config?: string
} {
  const source = vendoredOpencodeDir()
  if (!existsSync(source)) {
    throw new Error(
      "vendored OpenCode plugin missing; run `npm run sync` in agent_plugin/",
    )
  }

  const target = options.local ? localOpencodePluginDir() : globalOpencodePluginDir()

  if (options.dryRun) return { path: target }

  mkdirSync(target, { recursive: true })
  cpSync(source, target, { recursive: true })

  if (!options.skipDeps) {
    const npm = process.platform === "win32" ? "npm.cmd" : "npm"
    const result = spawnSync(
      npm,
      ["install", "--legacy-peer-deps", "--no-audit", "--no-fund"],
      { cwd: target, stdio: "inherit" },
    )
    if (result.status !== 0) {
      throw new Error(`npm install failed in ${target}`)
    }
  }

  return options.local
    ? { path: target, config: writeLocalConfig() }
    : { path: target, config: updateGlobalConfig() }
}

function updateGlobalConfig(): string {
  const path = globalOpencodeConfigPath()
  const config = readJson(path)
  const entry = "./local-plugins/qmk-agent-indicator"

  config.plugins = Array.isArray(config.plugins) ? config.plugins : []
  const present = config.plugins.some(
    (item: unknown) =>
      (typeof item === "string" ? item : (item as any)?.package) === entry,
  )
  if (!present) config.plugins.push(entry)

  writeJson(path, config)
  return path
}

function writeLocalConfig(): string {
  const path = join(process.cwd(), "opencode.jsonc")
  if (existsSync(path)) return path
  writeText(
    path,
    `{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["./.opencode/plugins/qmk-agent-indicator"]
}
`,
  )
  return path
}
