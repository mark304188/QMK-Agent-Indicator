/**
 * Install the DSH web plugin.
 *
 * DSH has no Node host process for this feature: the plugin is a browser
 * bundle driven by WebHID. The maintained copy lives in dsh_plugin/ and is
 * vendored here. With --link <dir> we create a symlink in a DSH plugin
 * directory; otherwise we print the path for DSH's plugin manager.
 */

import { existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { expandHome } from "./util.ts"

export function vendoredDshDir(): string {
  return fileURLToPath(new URL("../../src/vendor/dsh", import.meta.url))
}

export interface InstallDshOptions {
  link?: string
  dryRun?: boolean
}

export function installDsh(options: InstallDshOptions = {}): { path: string } {
  const source = vendoredDshDir()
  if (!existsSync(source)) {
    throw new Error("vendored DSH plugin missing; run `npm run sync` in agent_plugin/")
  }

  if (!options.link) return { path: source }

  const target = join(expandHome(options.link), "dsh-qmk-agent-indicator")
  if (options.dryRun) return { path: target }

  mkdirSync(dirname(target), { recursive: true })
  rmSync(target, { recursive: true, force: true })
  symlinkSync(source, target, "dir")
  return { path: target }
}
