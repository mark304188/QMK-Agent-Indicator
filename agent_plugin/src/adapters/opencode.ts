/**
 * OpenCode adapter.
 *
 * The OpenCode plugin is maintained in opencode_plugin/ and vendored here by
 * scripts/sync-vendor.mjs. Re-exporting its path keeps one implementation of
 * the OpenCode event mapping, MCP polling and TUI; the installer copies the
 * vendored directory into OpenCode's local-plugins folder.
 *
 * The loader is lazy because the vendored plugin has its own dependencies
 * (@opencode/plugin, node-hid) that are installed in that directory, not in
 * this package.
 */

import { fileURLToPath } from "node:url"

export const OPENCODE_PLUGIN_DIR = fileURLToPath(new URL("../vendor/opencode", import.meta.url))

export async function loadOpencodePlugin(): Promise<unknown> {
  return import("../vendor/opencode/src/index.ts")
}
