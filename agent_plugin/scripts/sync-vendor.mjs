#!/usr/bin/env node
/**
 * Copy the canonical sources into this package.
 *
 * The repository keeps one implementation of each piece:
 *   ts/src/{via,config}.ts      host VIA transport + config protocol
 *   opencode_plugin/            OpenCode server + TUI plugin
 *   dsh_plugin/                 DSH browser plugin
 *
 * This script vendors those files under agent_plugin/ so the npm package is
 * self-contained. The generated files are gitignored; run `npm run sync`
 * (also part of `npm install` via `prepare`) after changing the originals.
 *
 * When the package is installed from the npm registry the originals are not
 * present, so the script leaves the files already packed in the tarball alone.
 */
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const packageRoot = join(here, "..")
const repoRoot = join(packageRoot, "..")

function copy(src, dest) {
  if (!existsSync(src)) return false
  mkdirSync(dirname(dest), { recursive: true })
  cpSync(src, dest, { recursive: true })
  return true
}

function reset(dir) {
  rmSync(dir, { recursive: true, force: true })
}

let copied = 0

// --- core: VIA transport and config protocol -------------------------------
for (const file of ["via.ts", "config.ts"]) {
  if (copy(join(repoRoot, "ts/src", file), join(packageRoot, "src/core", file))) {
    copied += 1
  }
}

// --- OpenCode plugin ------------------------------------------------------
const opencodeSrc = join(repoRoot, "opencode_plugin")
if (existsSync(opencodeSrc)) {
  const dest = join(packageRoot, "src/vendor/opencode")
  reset(dest)
  copy(join(opencodeSrc, "package.json"), join(dest, "package.json"))
  copy(join(opencodeSrc, "README.md"), join(dest, "README.md"))
  copy(join(opencodeSrc, "tsconfig.json"), join(dest, "tsconfig.json"))
  copy(join(opencodeSrc, "src"), join(dest, "src"))
  // The plugin imports these as local siblings; keep the single-source copies.
  for (const file of ["via.ts", "config.ts"]) {
    copy(join(repoRoot, "ts/src", file), join(dest, "src", file))
  }
  copied += 1
}

// --- DSH plugin -----------------------------------------------------------
const dshSrc = join(repoRoot, "dsh_plugin")
if (existsSync(dshSrc)) {
  const dest = join(packageRoot, "src/vendor/dsh")
  reset(dest)
  for (const entry of [
    "index.js",
    "client.js",
    "cordis.patch.yml",
    "locale",
    "docs",
    "icon.svg",
    "package.json",
    "README.md",
    "test",
  ]) {
    copy(join(dshSrc, entry), join(dest, entry))
  }
  copied += 1
}

if (copied === 0) {
  console.log("[sync] no repository sources found; keeping packaged files")
} else {
  console.log(`[sync] vendored ${copied} source group(s) into agent_plugin/`)
}
