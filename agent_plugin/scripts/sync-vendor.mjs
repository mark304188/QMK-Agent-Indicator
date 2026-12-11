#!/usr/bin/env node
/**
 * Copy the canonical sources into this package.
 *
 * Sources vendored here:
 *   ts/src/{via,config}.ts      host VIA transport + config protocol
 *   opencode_plugin/            OpenCode server + TUI plugin
 *
 * `dsh_plugin/` is the standalone browser-only WebHID plugin and is
 * intentionally not vendored: `install dsh` generates a Host plugin instead.
 *
 * This script vendors those files under agent_plugin/ so the npm package is
 * self-contained. The generated files are gitignored; run `npm run sync`
 * (also part of `npm install` via `prepare`) after changing the originals.
 *
 * When the package is installed from the npm registry the originals are not
 * present, so the script leaves the files already packed in the tarball alone.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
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

/** Copy a README without the standalone-package deprecation banner. */
function copyReadme(src, dest) {
  const text = readFileSync(src, "utf8")
  const cleaned = text
    .replace(/<!-- DEPRECATED-BEGIN -->[\s\S]*?<!-- DEPRECATED-END -->\n?/, "")
    .replace(/\n{3,}/g, "\n\n")
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, cleaned)
}

/** Copy the OpenCode manifest without the standalone-only deprecation file. */
function copyOpencodeManifest(src, dest) {
  const pkg = JSON.parse(readFileSync(src, "utf8"))
  if (Array.isArray(pkg.files)) {
    pkg.files = pkg.files.filter((entry) => entry !== "DEPRECATED.md")
  }
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, `${JSON.stringify(pkg, null, 2)}\n`)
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
  copyOpencodeManifest(join(opencodeSrc, "package.json"), join(dest, "package.json"))
  copyReadme(join(opencodeSrc, "README.md"), join(dest, "README.md"))
  copy(join(opencodeSrc, "tsconfig.json"), join(dest, "tsconfig.json"))
  copy(join(opencodeSrc, "src"), join(dest, "src"))
  // The plugin imports these as local siblings; keep the single-source copies.
  for (const file of ["via.ts", "config.ts"]) {
    copy(join(repoRoot, "ts/src", file), join(dest, "src", file))
  }
  copied += 1
}

// --- DSH plugin -----------------------------------------------------------
// The integrated package installs a Host plugin (node-hid + shared state
// machine); the browser-only WebHID bundle lives only in dsh_plugin/.
reset(join(packageRoot, "src/vendor/dsh"))

if (copied === 0) {
  console.log("[sync] no repository sources found; keeping packaged files")
} else {
  console.log(`[sync] vendored ${copied} source group(s) into agent_plugin/`)
}
