/**
 * Shared configuration for QMK-Agent-Indicator.
 * Stored in <project>/.opencode/qmk-agent-indicator.json.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

export type StateName = "busy" | "waiting" | "done" | "error"

export interface StateConfig {
  effect: number
  hue: number
  sat: number
  brightness: number
  speed: number
}

export interface Config {
  version: 1
  device?: string
  states: Record<StateName, StateConfig>
}

export const STATE_NAMES: StateName[] = ["busy", "waiting", "done", "error"]

export const STATE_LABELS: Record<StateName, string> = {
  busy: "Working",
  waiting: "Asking",
  done: "Done",
  error: "Error",
}

export const DEFAULT_CONFIG: Config = {
  version: 1,
  states: {
    busy: { effect: 20, hue: 170, sat: 255, brightness: 128, speed: 64 },
    waiting: { effect: 2, hue: 21, sat: 255, brightness: 128, speed: 64 },
    done: { effect: 2, hue: 85, sat: 255, brightness: 128, speed: 64 },
    error: { effect: 2, hue: 0, sat: 255, brightness: 128, speed: 64 },
  },
}

const KEYS = ["effect", "hue", "sat", "brightness", "speed"] as const

export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function configDir(directory: string): string {
  return join(directory, ".opencode")
}

export function configPath(directory: string): string {
  return join(configDir(directory), "qmk-agent-indicator.json")
}

export function refreshPath(directory: string): string {
  return join(configDir(directory), "qmk-agent-indicator.refresh")
}

export function readConfig(directory: string): Config {
  try {
    const payload = JSON.parse(readFileSync(configPath(directory), "utf8"))
    const config = clone(DEFAULT_CONFIG)

    if (typeof payload?.device === "string" && payload.device.trim()) {
      config.device = payload.device.trim()
    }

    for (const name of STATE_NAMES) {
      const state = payload?.states?.[name]
      if (!state || typeof state !== "object") continue
      for (const key of KEYS) {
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

export function writeConfig(directory: string, config: Config): string {
  const path = configPath(directory)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, "utf8")
  return path
}

/** Touch the refresh file; the server plugin watches it and re-applies state. */
export function requestRefresh(directory: string): void {
  const path = refreshPath(directory)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${Date.now()}\n`, "utf8")
}

export interface LoadedState extends StateConfig {
  device?: string
}

export function loadState(directory: string, name: StateName): LoadedState {
  const config = readConfig(directory)
  return { ...config.states[name], device: config.device }
}
