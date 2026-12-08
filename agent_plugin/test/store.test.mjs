import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { StateStore } from "../src/core/store.ts"

function makeStore(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "qmk-indicator-store-"))
  const store = new StateStore({ path: join(dir, "state.json"), ...options })
  return { dir, store, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

test("idle store is done", () => {
  const { store, cleanup } = makeStore()
  try {
    assert.equal(store.desired(), "done")
  } finally {
    cleanup()
  }
})

test("active sessions are busy", () => {
  const { store, cleanup } = makeStore()
  try {
    store.begin("claude-code", "a")
    assert.equal(store.desired(), "busy")
    store.begin("codex", "b")
    assert.equal(store.desired(), "busy")
    store.end("claude-code", "a")
    assert.equal(store.desired(), "busy")
    store.end("codex", "b")
    assert.equal(store.desired(), "done")
  } finally {
    cleanup()
  }
})

test("waiting beats busy", () => {
  const { store, cleanup } = makeStore()
  try {
    store.begin("claude-code", "a")
    store.wait("claude-code", "permission", "a")
    assert.equal(store.desired(), "waiting")
    store.resolve("claude-code", "permission")
    assert.equal(store.desired(), "busy")
  } finally {
    cleanup()
  }
})

test("error beats waiting and expires", () => {
  let now = 1_000
  const { store, cleanup } = makeStore({ now: () => now, errorTtlMs: 100 })
  try {
    store.begin("claude-code", "a")
    store.wait("claude-code", "permission", "a")
    store.fail("claude-code", "a")
    assert.equal(store.desired(), "error")

    now += 50
    assert.equal(store.desired(), "error")

    now += 100
    assert.equal(store.desired(), "done")
  } finally {
    cleanup()
  }
})

test("a new action clears the error", () => {
  const { store, cleanup } = makeStore()
  try {
    store.fail("codex", "a")
    assert.equal(store.desired(), "error")
    store.begin("codex", "a")
    assert.equal(store.desired(), "busy")
  } finally {
    cleanup()
  }
})

test("ending a session removes its waiting prompts", () => {
  const { store, cleanup } = makeStore()
  try {
    store.begin("pi", "a")
    store.wait("pi", "input", "a")
    store.end("pi", "a")
    assert.equal(store.desired(), "done")
  } finally {
    cleanup()
  }
})

test("ending a session keeps a fresh error until the TTL", () => {
  let now = 1_000
  const { store, cleanup } = makeStore({ now: () => now, errorTtlMs: 100 })
  try {
    store.begin("omp", "a")
    store.fail("omp", "a")
    store.end("omp", "a")
    assert.equal(store.desired(), "error")

    now += 150
    assert.equal(store.desired(), "done")
  } finally {
    cleanup()
  }
})

test("subagent sessions do not clear the main session", () => {
  const { store, cleanup } = makeStore()
  try {
    store.begin("claude-code", "main")
    store.begin("claude-code", "main:agent:worker")
    store.end("claude-code", "main:agent:worker")
    assert.equal(store.desired(), "busy")
  } finally {
    cleanup()
  }
})

test("applied state is persisted", () => {
  const { store, cleanup } = makeStore()
  try {
    assert.equal(store.applied(), undefined)
    store.setApplied("busy")
    assert.equal(store.applied(), "busy")
    store.clearApplied()
    assert.equal(store.applied(), undefined)
  } finally {
    cleanup()
  }
})
