/**
 * OpenCode adapter.
 *
 * The OpenCode plugin is maintained in opencode_plugin/ and vendored here by
 * scripts/sync-vendor.mjs. The installer copies the vendored directory into
 * OpenCode's local-plugins folder; the plugin itself is loaded by OpenCode
 * (Bun), which runs TypeScript directly.
 */

import { fileURLToPath } from "node:url"

export const OPENCODE_PLUGIN_DIR = fileURLToPath(
  new URL("../../src/vendor/opencode", import.meta.url),
)
