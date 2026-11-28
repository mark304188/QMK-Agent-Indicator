import { Plugin } from "@opencode/plugin/tui"
import { spawn } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

/**
 * TUI settings for QMK-Agent-Indicator.
 *
 * The server part of this plugin applies the three states. This part only
 * writes .opencode/qmk-agent-indicator.json, so the TUI and server always read the
 * same settings.
 *
 * Open the palette and run "QMK-Agent-Indicator: configure", or use /indicator.
 *
 * The menu also lists compatible VIA raw HID keyboards and stores the
 * selected one in .opencode/qmk-agent-indicator.json as "device".
 */

type StateName = "busy" | "waiting" | "done" | "error"

type StateConfig = {
  effect: number
  hue: number
  sat: number
  brightness: number
  speed: number
}

type Config = {
  version: 1
  device?: string
  states: Record<StateName, StateConfig>
}

type DeviceInfo = {
  id: string
  vid: string
  pid: string
  manufacturer: string
  product: string
  report_size: number
  hidraw: string
  bus: string
  address: string
}

type ColorValue = { hue: number; sat: number }
type ColorChoice = ColorValue | "custom"

const STATE_NAMES: StateName[] = ["busy", "waiting", "done", "error"]
const STATE_LABELS: Record<StateName, string> = {
  busy: "Working",
  waiting: "Asking",
  done: "Done",
  error: "Error",
}

const PYTHON = process.env.QMK_AGENT_INDICATOR_PYTHON ?? "python3"
const SCRIPT =
  process.env.QMK_AGENT_INDICATOR_SCRIPT ??
  fileURLToPath(new URL("../../../qmk_agent_indicator.py", import.meta.url))

const DEFAULT_CONFIG: Config = {
  version: 1,
  states: {
    busy: { effect: 20, hue: 170, sat: 255, brightness: 128, speed: 64 },
    waiting: { effect: 2, hue: 21, sat: 255, brightness: 128, speed: 64 },
    done: { effect: 2, hue: 85, sat: 255, brightness: 128, speed: 64 },
    error: { effect: 2, hue: 0, sat: 255, brightness: 128, speed: 64 },
  },
}

const EFFECTS = [
  { title: "Knight 1", value: 20, description: "bouncing dot (default for working)" },
  { title: "Knight 2", value: 21, description: "smoother bouncing dot" },
  { title: "Breathing", value: 2, description: "fade in/out (default for asking/done)" },
  { title: "Solid", value: 1, description: "single color, no animation" },
  { title: "Rainbow", value: 5, description: "hue cycles over time" },
  { title: "Snake", value: 14, description: "bright head with dim tail" },
  { title: "Christmas", value: 22, description: "alternating red/green" },
  { title: "Gradient", value: 23, description: "static hue gradient across LEDs" },
  { title: "Test", value: 34, description: "cycles red/green/blue" },
  { title: "Alternating", value: 35, description: "two halves, opposite hues" },
  { title: "Twinkle", value: 36, description: "random bright dots" },
  { title: "Off", value: 0, description: "turn the LEDs off" },
]

const COLORS: { title: string; value: ColorChoice; description?: string }[] = [
  { title: "Blue", value: { hue: 170, sat: 255 }, description: "hue 170" },
  { title: "Orange", value: { hue: 21, sat: 255 }, description: "hue 21" },
  { title: "Green", value: { hue: 85, sat: 255 }, description: "hue 85" },
  { title: "Red", value: { hue: 0, sat: 255 }, description: "hue 0" },
  { title: "Yellow", value: { hue: 43, sat: 255 }, description: "hue 43" },
  { title: "Cyan", value: { hue: 128, sat: 255 }, description: "hue 128" },
  { title: "Purple", value: { hue: 213, sat: 255 }, description: "hue 213" },
  { title: "Magenta", value: { hue: 234, sat: 255 }, description: "hue 234" },
  { title: "White", value: { hue: 0, sat: 0 }, description: "saturation 0" },
  { title: "Custom hue…", value: "custom", description: "enter 0-255" },
]

const LEVELS = [0, 32, 64, 96, 128, 160, 192, 224, 255]

function levelOptions(what: "brightness" | "speed") {
  return LEVELS.map((value) => ({
    title: String(value),
    value,
    description:
      value === 0
        ? what === "brightness"
          ? "off"
          : "slowest"
        : value <= 64
          ? "low"
          : value <= 160
            ? "medium"
            : "high",
  }))
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function configPath(directory: string): string {
  return join(directory, ".opencode", "qmk-agent-indicator.json")
}

function readConfig(directory: string): Config {
  try {
    const payload = JSON.parse(readFileSync(configPath(directory), "utf8"))
    const config = clone(DEFAULT_CONFIG)
    if (typeof payload?.device === "string" && payload.device.trim()) {
      config.device = payload.device.trim()
    }
    for (const name of STATE_NAMES) {
      const state = payload?.states?.[name]
      if (!state || typeof state !== "object") continue
      for (const key of ["effect", "hue", "sat", "brightness", "speed"] as const) {
        const value = state[key]
        if (Number.isInteger(value) && value >= 0 && value <= 255) {
          config.states[name][key] = value
        }
      }
    }
    return config
  } catch {
    return clone(DEFAULT_CONFIG)
  }
}

function writeConfig(directory: string, config: Config): string {
  const path = configPath(directory)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, "utf8")
  return path
}

function requestRefresh(directory: string): void {
  const path = join(directory, ".opencode", "qmk-agent-indicator.refresh")
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${Date.now()}\n`, "utf8")
}

function listDevices(): Promise<DeviceInfo[]> {
  return new Promise((resolve) => {
    let stdout = ""
    const child = spawn(PYTHON, [SCRIPT, "list", "--json"], {
      stdio: ["ignore", "pipe", "ignore"],
    })
    child.stdout?.on("data", (chunk) => {
      stdout += String(chunk)
    })
    child.once("error", () => resolve([]))
    child.once("close", () => {
      try {
        const data = JSON.parse(stdout)
        resolve(Array.isArray(data) ? data : [])
      } catch {
        resolve([])
      }
    })
  })
}

function applyState(directory: string, name: StateName): Promise<void> {
  return new Promise((resolve) => {
    const child = spawn(
      PYTHON,
      [SCRIPT, "state", name, "--config", configPath(directory)],
      { stdio: "ignore" },
    )
    child.once("error", () => resolve())
    child.once("close", () => resolve())
  })
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function configureState(
  context: any,
  directory: string,
  name: StateName,
  config: Config,
): Promise<void> {
  const label = STATE_LABELS[name]
  const current = config.states[name]

  const effect = await context.ui.dialog.select({
    title: `${label}: effect`,
    current: current.effect,
    options: EFFECTS,
  })
  if (effect === undefined) return

  const currentColor = COLORS.find(
    (option) =>
      option.value !== "custom" &&
      option.value.hue === current.hue &&
      option.value.sat === current.sat,
  )?.value

  const color = await context.ui.dialog.select<ColorChoice>({
    title: `${label}: color`,
    current: currentColor,
    options: COLORS,
  })
  if (color === undefined) return

  let hue = current.hue
  let sat = current.sat

  if (color === "custom") {
    const input = await context.ui.dialog.prompt({
      title: `${label}: hue 0-255`,
      placeholder: String(current.hue),
    })
    if (input === undefined) return
    const parsed = Number.parseInt(input.trim(), 10)
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 255) {
      context.ui.toast.show({
        title: "QMK-Agent-Indicator",
        message: "Hue must be an integer from 0 to 255",
        variant: "error",
      })
      return
    }
    hue = parsed
    sat = 255
  } else {
    hue = color.hue
    sat = color.sat
  }

  const brightness = await context.ui.dialog.select({
    title: `${label}: brightness`,
    current: current.brightness,
    options: levelOptions("brightness"),
  })
  if (brightness === undefined) return

  const speed = await context.ui.dialog.select({
    title: `${label}: speed`,
    current: current.speed,
    options: levelOptions("speed"),
  })
  if (speed === undefined) return

  config.states[name] = { effect, hue, sat, brightness, speed }
  const path = writeConfig(directory, config)

  context.ui.toast.show({
    title: "QMK-Agent-Indicator",
    message: `${label} saved to ${path}`,
    variant: "success",
  })

  // Show the new look briefly, then ask the server plugin to restore the
  // real state (so the keyboard never gets stuck in a preview).
  await applyState(directory, name)
  await sleep(1200)
  requestRefresh(directory)
}

async function configureKeyboard(
  context: any,
  directory: string,
  config: Config,
): Promise<void> {
  const devices = await listDevices()

  if (devices.length === 0) {
    context.ui.toast.show({
      title: "QMK-Agent-Indicator",
      message: "未发现 VIA raw HID 键盘（usage page 0xFF60 / usage 0x61）",
      variant: "error",
    })
    return
  }

  const options = [
    {
      title: "Auto-detect",
      value: "",
      description: "use the first compatible VIA keyboard",
    },
    ...devices.map((device) => ({
      title: `${device.product || device.id} (${device.id})`,
      value: device.id,
      description:
        `${device.manufacturer || "unknown"} · report ${device.report_size}B · ` +
        `${device.hidraw}`,
    })),
  ]

  const chosen = await context.ui.dialog.select<string>({
    title: "Keyboard",
    current: config.device ?? "",
    options,
  })
  if (chosen === undefined) return

  if (chosen) {
    config.device = chosen
  } else {
    delete config.device
  }

  writeConfig(directory, config)
  context.ui.toast.show({
    title: "QMK-Agent-Indicator",
    message: chosen ? `Keyboard set to ${chosen}` : "Keyboard set to auto-detect",
    variant: "success",
  })
}

async function configure(context: any, directory: string): Promise<void> {
  const config = readConfig(directory)

  const choice = await context.ui.dialog.select<
    StateName | "keyboard" | "preview" | "reset"
  >({
    title: "QMK-Agent-Indicator",
    options: [
      {
        title: "Working",
        value: "busy",
        description: "while OpenCode is running",
      },
      {
        title: "Asking",
        value: "waiting",
        description: "while a question or permission waits for you",
      },
      {
        title: "Done",
        value: "done",
        description: "when no session is running",
      },
      {
        title: "Error",
        value: "error",
        description: "model/MCP API error or retrying",
      },
      {
        title: `Keyboard: ${config.device ?? "auto-detect"}`,
        value: "keyboard",
        description: "list compatible VIA raw HID keyboards",
      },
      {
        title: "Preview all",
        value: "preview",
        description: "cycle through the four states",
      },
      {
        title: "Reset defaults",
        value: "reset",
        description: "restore the built-in settings",
      },
    ],
  })

  if (choice === undefined) return

  if (choice === "keyboard") {
    await configureKeyboard(context, directory, config)
    return
  }

  if (choice === "reset") {
    const defaults = clone(DEFAULT_CONFIG)
    if (config.device) defaults.device = config.device
    writeConfig(directory, defaults)
    context.ui.toast.show({
      title: "QMK-Agent-Indicator",
      message: "Defaults restored",
      variant: "success",
    })
    return
  }

  if (choice === "preview") {
    for (const name of STATE_NAMES) {
      await applyState(directory, name)
      await sleep(1200)
    }
    // Restore the real state right away instead of waiting for the next event.
    requestRefresh(directory)
    return
  }

  await configureState(context, directory, choice, config)
}

export default Plugin.define({
  id: "qmk-agent-indicator.tui",
  async setup(context) {
    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: "qmk-agent-indicator.configure",
          title: "QMK-Agent-Indicator: configure",
          group: "QMK-Agent-Indicator",
          palette: true,
          slash: { name: "indicator" },
          suggested: true,
          enabled: () => true,
          run: async () => {
            const location = context.location ?? context.data.location.default()
            await configure(context, location.directory)
          },
        },
      ],
      bindings: [],
    }))
  },
})
