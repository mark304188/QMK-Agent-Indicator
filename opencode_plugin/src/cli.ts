/**
 * Standalone CLI for QMK-Agent-Indicator (pure TypeScript, node-hid).
 *
 *   node --experimental-strip-types src/cli.ts list
 *   node --experimental-strip-types src/cli.ts status
 *   node --experimental-strip-types src/cli.ts state busy
 *   node --experimental-strip-types src/cli.ts busy
 *   node --experimental-strip-types src/cli.ts apply --effect knight1 --color blue
 */

import {
  DEFAULT_CONFIG,
  STATE_NAMES,
  loadState,
  type StateName,
} from "./config.ts"
import { ViaKeyboard, listViaDevices } from "./via.ts"

const EFFECTS: Record<string, number> = {
  off: 0,
  solid: 1,
  breath: 2,
  breathing: 2,
  rainbow: 5,
  snake: 14,
  knight: 20,
  knight1: 20,
  knight2: 21,
  christmas: 22,
  gradient: 23,
  test: 34,
  alternating: 35,
  twinkle: 36,
}

const COLORS: Record<string, number> = {
  red: 0,
  orange: 21,
  yellow: 43,
  green: 85,
  cyan: 128,
  blue: 170,
  purple: 213,
  magenta: 234,
}

function parseEffect(value: string): number {
  if (value in EFFECTS) return EFFECTS[value]
  const n = Number.parseInt(value, 0)
  if (!Number.isInteger(n) || n < 0 || n > 255) throw new Error(`bad effect ${value}`)
  return n
}

function parseHue(value: string): number {
  if (value in COLORS) return COLORS[value]
  const n = Number.parseInt(value, 0)
  if (!Number.isInteger(n) || n < 0 || n > 255) throw new Error(`bad color ${value}`)
  return n
}

function flags(args: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("--")) out[args[i].slice(2)] = args[++i] ?? ""
  }
  return out
}

function usage(): void {
  console.log(
    [
      "qmk-agent-indicator <command>",
      "",
      "  list                     list compatible VIA keyboards",
      "  status                   read current RGB state",
      "  state busy|waiting|done|error",
      "  apply --effect E --color C [--brightness N] [--speed N]",
      "  busy | waiting | done | error | off",
      `  (default states: ${STATE_NAMES.join(", ")})`,
    ].join("\n"),
  )
}

async function withKeyboard<T>(fn: (kb: ViaKeyboard) => Promise<T>): Promise<T> {
  const kb = await ViaKeyboard.open()
  try {
    return await fn(kb)
  } finally {
    await kb.close()
  }
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2)
  const directory = process.cwd()

  switch (command) {
    case "list": {
      const devices = listViaDevices()
      for (const d of devices) {
        const id =
          `${d.vendorId.toString(16).padStart(4, "0")}:` +
          `${d.productId.toString(16).padStart(4, "0")}`
        console.log(`[qmk] ${id}  ${d.product ?? ""}  ${d.path}`)
      }
      if (devices.length === 0) console.log("[qmk] no compatible keyboard found")
      return
    }

    case "status": {
      const state = await withKeyboard((kb) => kb.readState())
      console.log(`[qmk] ${JSON.stringify(state)}`)
      return
    }

    case "state": {
      const name = rest[0] as StateName
      if (!STATE_NAMES.includes(name)) throw new Error(`unknown state ${name}`)
      const cfg = loadState(directory, name)
      await withKeyboard((kb) =>
        kb.apply({ ...cfg, effect: cfg.effect, hue: cfg.hue, sat: cfg.sat, brightness: cfg.brightness, speed: cfg.speed }),
      )
      console.log(`[qmk] state ${name}`)
      return
    }

    case "apply": {
      const f = flags(rest)
      const effect = parseEffect(f.effect)
      const hue = parseHue(f.color ?? "blue")
      await withKeyboard((kb) =>
        kb.apply({
          effect,
          hue,
          sat: Number.parseInt(f.sat ?? "255", 10),
          brightness: Number.parseInt(f.brightness ?? "128", 10),
          speed: Number.parseInt(f.speed ?? "64", 10),
        }),
      )
      console.log(`[qmk] apply effect=${effect} hue=${hue}`)
      return
    }

    case "busy":
    case "waiting":
    case "done":
    case "error": {
      const state = command as StateName
      const cfg = { ...DEFAULT_CONFIG.states[state] }
      await withKeyboard((kb) => kb.apply(cfg))
      console.log(`[qmk] ${state}`)
      return
    }

    case "off":
      await withKeyboard((kb) => kb.apply({ effect: 0, hue: 0, sat: 0, brightness: 0, speed: 0 }))
      console.log("[qmk] off")
      return

    default:
      usage()
  }
}

main().catch((error) => {
  console.error(`[qmk] ${String(error)}`)
  process.exitCode = 1
})
