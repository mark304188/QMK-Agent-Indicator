/**
 * Persistent, cross-process state for hook-based coding agents.
 *
 * Claude Code, Codex and Pi run each hook in a fresh process, so the
 * aggregate state (running sessions, pending prompts, recent errors) has to
 * live on disk. One store is shared by every agent: a QMK keyboard is a
 * global device, and the priority error > waiting > busy > done should hold
 * across agents too.
 *
 * The file is deliberately small and human-readable:
 *
 *   {
 *     "version": 1,
 *     "sessions": {
 *       "claude-code:abc": { "active": true, "waiting": ["permission"] },
 *       "codex:def": { "errorAt": 1730000000000 }
 *     },
 *     "applied": "busy"
 *   }
 */

import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

export type StateName = "busy" | "waiting" | "done" | "error"

export const STATE_NAMES: StateName[] = ["busy", "waiting", "done", "error"]

/** Same decay as the OpenCode/DSH plugins. */
export const ERROR_TTL_MS = 30_000

export interface SessionRecord {
  active?: boolean
  waiting?: string[]
  errorAt?: number
}

export interface StoreData {
  version: 1
  sessions: Record<string, SessionRecord>
  applied?: StateName
  updatedAt?: number
  /** When the detached error-expiry timer was started (dedupe marker). */
  expiryTimerAt?: number
}

export interface StoreOptions {
  path?: string
  errorTtlMs?: number
  now?: () => number
}

export function defaultStorePath(): string {
  return (
    process.env.QMK_AGENT_INDICATOR_STATE ??
    join(homedir(), ".qmk-agent-indicator", "state.json")
  )
}

function emptyData(): StoreData {
  return { version: 1, sessions: {} }
}

export class StateStore {
  readonly path: string
  readonly errorTtlMs: number
  private readonly now: () => number

  constructor(options: StoreOptions = {}) {
    this.path = options.path ?? defaultStorePath()
    const envTtl = Number(process.env.QMK_AGENT_INDICATOR_ERROR_TTL_MS)
    this.errorTtlMs =
      options.errorTtlMs ??
      (Number.isFinite(envTtl) && envTtl > 0 ? envTtl : ERROR_TTL_MS)
    this.now = options.now ?? Date.now
  }

  read(): StoreData {
    try {
      const data = JSON.parse(readFileSync(this.path, "utf8"))
      if (
        data?.version !== 1 ||
        typeof data.sessions !== "object" ||
        data.sessions === null
      ) {
        return emptyData()
      }
      return data as StoreData
    } catch {
      return emptyData()
    }
  }

  write(data: StoreData): void {
    mkdirSync(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.${process.pid}.tmp`
    data.updatedAt = this.now()
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8")
    renameSync(tmp, this.path)
  }

  /** Read-modify-write under a best-effort inter-process lock. */
  update<T>(fn: (data: StoreData) => T): T {
    return this.withLock(() => {
      const data = this.read()
      const result = fn(data)
      this.write(data)
      return result
    })
  }

  begin(agent: string, session: string): void {
    this.update((data) => {
      const record = data.sessions[this.key(agent, session)] ?? {}
      record.active = true
      // A new action means any prompt that was waiting has been answered.
      delete record.waiting
      delete record.errorAt
      data.sessions[this.key(agent, session)] = record
      this.purgeData(data)
    })
  }

  end(agent: string, session: string): void {
    this.update((data) => {
      const prefix = this.key(agent, session)
      for (const key of Object.keys(data.sessions)) {
        if (key === prefix || key.startsWith(`${prefix}:`)) {
          const record = data.sessions[key]
          // A run that just failed stays red until the error TTL expires,
          // even though the session has settled.
          if (record?.errorAt !== undefined) {
            record.active = false
            delete record.waiting
            continue
          }
          delete data.sessions[key]
        }
      }
      this.purgeData(data)
    })
  }

  wait(agent: string, id: string, session: string): void {
    this.update((data) => {
      const key = this.key(agent, session)
      const record = data.sessions[key] ?? {}
      record.waiting = record.waiting ?? []
      if (!record.waiting.includes(id)) record.waiting.push(id)
      data.sessions[key] = record
    })
  }

  resolve(agent: string, id: string): void {
    this.update((data) => {
      for (const record of Object.values(data.sessions)) {
        if (!record.waiting) continue
        record.waiting = record.waiting.filter((entry) => entry !== id)
        if (record.waiting.length === 0) delete record.waiting
      }
      this.purgeData(data)
    })
  }

  fail(agent: string, session: string): void {
    this.update((data) => {
      const key = this.key(agent, session)
      const record = data.sessions[key] ?? {}
      record.active = false
      delete record.waiting
      record.errorAt = this.now()
      data.sessions[key] = record
    })
  }

  recover(agent: string, session: string): void {
    this.update((data) => {
      const record = data.sessions[this.key(agent, session)]
      if (record) delete record.errorAt
      this.purgeData(data)
    })
  }

  /** Compute the state the keyboard should show right now. */
  desired(): StateName {
    return this.update((data) => {
      this.purgeData(data)
      return this.compute(data)
    })
  }

  applied(): StateName | undefined {
    return this.read().applied
  }

  setApplied(state: StateName): void {
    this.update((data) => {
      data.applied = state
    })
  }

  clearApplied(): void {
    this.update((data) => {
      delete data.applied
    })
  }

  reset(): void {
    this.write(emptyData())
  }

  private key(agent: string, session: string): string {
    return `${agent}:${session}`
  }

  private compute(data: StoreData): StateName {
    const records = Object.values(data.sessions)
    if (records.some((record) => record.errorAt !== undefined)) return "error"
    if (records.some((record) => (record.waiting?.length ?? 0) > 0)) return "waiting"
    if (records.some((record) => record.active)) return "busy"
    return "done"
  }

  private purgeData(data: StoreData): void {
    const cutoff = this.now() - this.errorTtlMs
    for (const [key, record] of Object.entries(data.sessions)) {
      if (record.errorAt !== undefined && record.errorAt < cutoff) {
        delete record.errorAt
      }
      const idle =
        !record.active &&
        record.errorAt === undefined &&
        (record.waiting?.length ?? 0) === 0
      if (idle) delete data.sessions[key]
    }
  }

  private withLock<T>(fn: () => T): T {
    mkdirSync(dirname(this.path), { recursive: true })
    const lock = `${this.path}.lock`
    let fd: number | undefined

    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        fd = openSync(lock, "wx")
        break
      } catch {
        try {
          if (this.now() - statSync(lock).mtimeMs > 5000) unlinkSync(lock)
        } catch {
          // lock disappeared between the two calls
        }
        sleep(10)
      }
    }

    // Never drop an event because of a stale lock; the rename is still atomic.
    if (fd === undefined) return fn()

    try {
      return fn()
    } finally {
      try {
        closeSync(fd)
      } catch {
        // ignore
      }
      try {
        unlinkSync(lock)
      } catch {
        // ignore
      }
    }
  }
}

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}
