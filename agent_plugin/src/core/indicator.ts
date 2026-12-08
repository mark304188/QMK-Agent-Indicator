/**
 * Apply one of the four agent states to the selected VIA keyboard.
 *
 * The transport and config protocol are shared with the standalone TS CLI and
 * the OpenCode plugin (copied from ts/src by scripts/sync-vendor.mjs).
 */

import { loadState } from "./config.ts"
import { ViaKeyboard, listViaDevices } from "./via.ts"
import type { StateName } from "./store.ts"

export { ViaKeyboard, listViaDevices }
export type { StateName }

export interface ApplyStateOptions {
  /** Project directory holding .opencode/qmk-agent-indicator.json. */
  directory?: string
  /** VID:PID or hidraw path; overrides the config's device. */
  device?: string
}

export interface AppliedState {
  state: StateName
  keyboard: string
}

/**
 * Apply a state once and close the device. Throws when no VIA keyboard is
 * reachable; callers decide whether that is fatal (CLI) or should only be
 * logged (hooks).
 */
export async function applyState(
  state: StateName,
  options: ApplyStateOptions = {},
): Promise<AppliedState> {
  const directory = options.directory ?? process.cwd()
  const config = loadState(directory, state)
  const keyboard = await ViaKeyboard.open(options.device ?? config.device)

  try {
    await keyboard.apply({
      effect: config.effect,
      hue: config.hue,
      sat: config.sat,
      brightness: config.brightness,
      speed: config.speed,
    })
    return { state, keyboard: keyboard.name }
  } finally {
    await keyboard.close()
  }
}

/** Return the first compatible keyboard, or undefined. */
export function firstDevice(): ReturnType<typeof listViaDevices>[number] | undefined {
  return listViaDevices()[0]
}
