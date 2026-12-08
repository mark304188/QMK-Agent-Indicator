/**
 * DSH adapter.
 *
 * DSH is a browser plugin: the keyboard is driven from the page with WebHID,
 * not from Node. The maintained implementation lives in dsh_plugin/ and is
 * vendored here for `qmk-agent-indicator install dsh`.
 */

import { fileURLToPath } from "node:url"

/** Absolute path of the vendored DSH plugin (browser bundle + manifest). */
export const DSH_PLUGIN_DIR = fileURLToPath(new URL("../../src/vendor/dsh", import.meta.url))
