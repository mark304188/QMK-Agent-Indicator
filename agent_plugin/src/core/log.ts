/**
 * Tiny append-only debug log shared by every adapter.
 * Nothing here is allowed to throw into an agent's event loop.
 */

import { appendFileSync } from "node:fs"

export function debug(message: string): void {
  if (!process.env.QMK_AGENT_INDICATOR_DEBUG && !process.env.QMK_AGENT_INDICATOR_DEBUG_LOG) {
    return
  }
  try {
    const path =
      process.env.QMK_AGENT_INDICATOR_DEBUG_LOG ?? "/tmp/qmk-agent-indicator.log"
    appendFileSync(path, `${new Date().toISOString()} ${message}\n`)
  } catch {
    // logging must never break the integration
  }
}
