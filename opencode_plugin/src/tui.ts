/**
 * QMK-Agent-Indicator — OpenCode TUI plugin.
 *
 * Palette / slash command: /indicator
 * Configures the four states, selects the VIA keyboard, previews and resets.
 * Writes <project>/.opencode/qmk-agent-indicator.json (shared with the server
 * plugin) and touches the refresh file so previews restore the real state.
 */

import { Plugin } from "@opencode/plugin/tui"

import { ViaKeyboard, listViaDevices } from "qmk-agent-indicator-ts/via"
import {
  DEFAULT_CONFIG,
  STATE_LABELS,
  STATE_NAMES,
  clone,
  loadState,
  readConfig,
  requestRefresh,
  writeConfig,
  type Config,
  type StateName,
} from "qmk-agent-indicator-ts/config"

type ColorValue = { hue: number; sat: number }
type ColorChoice = ColorValue | "custom"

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function preview(directory: string, name: StateName): Promise<void> {
  const cfg = loadState(directory, name)
  const keyboard = await ViaKeyboard.open(cfg.device)
  try {
    await keyboard.apply({
      effect: cfg.effect,
      hue: cfg.hue,
      sat: cfg.sat,
      brightness: cfg.brightness,
      speed: cfg.speed,
    })
  } finally {
    await keyboard.close()
  }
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

  try {
    await preview(directory, name)
  } catch (error) {
    context.ui.toast.show({
      title: "QMK-Agent-Indicator",
      message: `preview failed: ${String(error)}`,
      variant: "error",
    })
  }
  await sleep(1200)
  requestRefresh(directory)
}

async function configureKeyboard(
  context: any,
  directory: string,
  config: Config,
): Promise<void> {
  const devices = listViaDevices()

  if (devices.length === 0) {
    context.ui.toast.show({
      title: "QMK-Agent-Indicator",
      message: "no VIA raw HID keyboard found (usage page 0xFF60 / usage 0x61)",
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
    ...devices.map((device) => {
      const id =
        `${device.vendorId.toString(16).padStart(4, "0")}:` +
        `${device.productId.toString(16).padStart(4, "0")}`
      return {
        title: `${device.product ?? device.path} (${id})`,
        value: id,
        description: `${device.manufacturer ?? "unknown"} · ${device.path}`,
      }
    }),
  ]

  const chosen = await context.ui.dialog.select<string>({
    title: "Keyboard",
    current: config.device ?? "",
    options,
  })
  if (chosen === undefined) return

  if (chosen) config.device = chosen
  else delete config.device

  writeConfig(directory, config)
  requestRefresh(directory)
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
      { title: "Working", value: "busy", description: "while OpenCode is running" },
      { title: "Asking", value: "waiting", description: "while a question or permission waits" },
      { title: "Done", value: "done", description: "when no session is running" },
      { title: "Error", value: "error", description: "model/MCP API error or retrying" },
      {
        title: `Keyboard: ${config.device ?? "auto-detect"}`,
        value: "keyboard",
        description: "list compatible VIA raw HID keyboards",
      },
      { title: "Preview all", value: "preview", description: "cycle through the four states" },
      { title: "Reset defaults", value: "reset", description: "restore the built-in settings" },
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
    requestRefresh(directory)
    context.ui.toast.show({
      title: "QMK-Agent-Indicator",
      message: "Defaults restored",
      variant: "success",
    })
    return
  }

  if (choice === "preview") {
    for (const name of STATE_NAMES) {
      try {
        await preview(directory, name)
      } catch {
        // ignore preview errors; keep cycling
      }
      await sleep(1200)
    }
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
