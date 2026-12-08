import assert from "node:assert/strict"
import test from "node:test"

import { mapClaudeEvent } from "../src/adapters/claude-code.ts"
import { mapCodexEvent } from "../src/adapters/codex.ts"
import { mapDshEvent } from "../src/adapters/dsh.ts"
import { mapOmpEvent, mapPiEvent } from "../src/adapters/pi.ts"

test("claude: prompt and tools are busy", () => {
  assert.deepEqual(mapClaudeEvent({ hook_event_name: "UserPromptSubmit", session_id: "s" }), {
    kind: "begin",
    session: "s",
  })
  assert.equal(mapClaudeEvent({ hook_event_name: "PreToolUse", session_id: "s" }).kind, "begin")
  assert.equal(mapClaudeEvent({ hook_event_name: "PostToolUse", session_id: "s" }).kind, "begin")
})

test("claude: permission request is waiting", () => {
  assert.deepEqual(
    mapClaudeEvent({
      hook_event_name: "PermissionRequest",
      session_id: "s",
      tool_use_id: "t1",
    }),
    { kind: "wait", id: "t1", session: "s" },
  )
})

test("claude: notification types", () => {
  assert.equal(
    mapClaudeEvent({
      hook_event_name: "Notification",
      session_id: "s",
      notification_type: "permission_prompt",
    }).kind,
    "wait",
  )
  assert.equal(
    mapClaudeEvent({
      hook_event_name: "Notification",
      session_id: "s",
      notification_type: "idle_prompt",
    }).kind,
    "end",
  )
  assert.equal(
    mapClaudeEvent({
      hook_event_name: "Notification",
      session_id: "s",
      notification_type: "auth_success",
    }).kind,
    "none",
  )
})

test("claude: stop and failures", () => {
  assert.deepEqual(mapClaudeEvent({ hook_event_name: "Stop", session_id: "s" }), {
    kind: "end",
    session: "s",
  })
  assert.deepEqual(mapClaudeEvent({ hook_event_name: "StopFailure", session_id: "s" }), {
    kind: "fail",
    session: "s",
  })
})

test("claude: subagents get their own session", () => {
  assert.deepEqual(
    mapClaudeEvent({
      hook_event_name: "SubagentStart",
      session_id: "s",
      agent_id: "worker",
    }),
    { kind: "begin", session: "s:agent:worker" },
  )
  assert.deepEqual(
    mapClaudeEvent({
      hook_event_name: "SubagentStop",
      session_id: "s",
      agent_id: "worker",
    }),
    { kind: "end", session: "s:agent:worker" },
  )
})

test("codex: lifecycle mapping", () => {
  assert.equal(mapCodexEvent({ hook_event_name: "SessionStart", session_id: "c" }).kind, "end")
  assert.equal(mapCodexEvent({ hook_event_name: "UserPromptSubmit", session_id: "c" }).kind, "begin")
  assert.equal(mapCodexEvent({ hook_event_name: "PreModelRequest", session_id: "c" }).kind, "begin")
  assert.equal(mapCodexEvent({ hook_event_name: "Stop", session_id: "c" }).kind, "end")
  assert.equal(mapCodexEvent({ hook_event_name: "Interrupt", session_id: "c" }).kind, "end")
})

test("codex: failed model request is an error", () => {
  assert.deepEqual(
    mapCodexEvent({
      hook_event_name: "PostModelRequest",
      session_id: "c",
      status: "failed",
    }),
    { kind: "fail", session: "c" },
  )
  assert.equal(
    mapCodexEvent({
      hook_event_name: "PostModelRequest",
      session_id: "c",
      status: "completed",
    }).kind,
    "begin",
  )
  assert.equal(
    mapCodexEvent({
      hook_event_name: "PostModelRequest",
      session_id: "c",
      status: "error",
    }).kind,
    "fail",
  )
})

test("codex: permission request is waiting", () => {
  assert.deepEqual(
    mapCodexEvent({
      hook_event_name: "PermissionRequest",
      session_id: "c",
      id: "p1",
    }),
    { kind: "wait", id: "p1", session: "c" },
  )
})

test("pi: agent lifecycle", () => {
  assert.equal(mapPiEvent({ event: "agent_start", session: "p" }).kind, "begin")
  assert.equal(mapPiEvent({ event: "tool_call", session: "p" }).kind, "begin")
  assert.equal(mapPiEvent({ event: "agent_end", session: "p" }).kind, "begin")
  assert.equal(mapPiEvent({ event: "agent_settled", session: "p" }).kind, "end")
  assert.equal(mapPiEvent({ event: "session_shutdown", session: "p" }).kind, "end")
})

test("pi: an errored run is an error", () => {
  assert.deepEqual(mapPiEvent({ event: "agent_end", session: "p", error: true }), {
    kind: "fail",
    session: "p",
  })
})

test("omp: lifecycle, approvals and retries", () => {
  assert.equal(mapOmpEvent({ event: "agent_start", session: "o" }).kind, "begin")
  assert.equal(mapOmpEvent({ event: "tool_call", session: "o" }).kind, "begin")
  assert.equal(mapOmpEvent({ event: "turn_end", session: "o" }).kind, "begin")
  // agent_end is notification-only and may be followed by a continuation.
  assert.equal(mapOmpEvent({ event: "agent_end", session: "o" }).kind, "none")
  assert.equal(mapOmpEvent({ event: "session_stop", session: "o" }).kind, "end")
  assert.equal(mapOmpEvent({ event: "session_shutdown", session: "o" }).kind, "end")
})

test("omp: a tool approval or plan review waits for the user", () => {
  assert.deepEqual(
    mapOmpEvent({ event: "tool_approval_requested", session: "o", approvalId: "a1" }),
    { kind: "wait", id: "a1", session: "o" },
  )
  assert.deepEqual(
    mapOmpEvent({ event: "plan_review_requested", session: "o", reviewId: "r1" }),
    { kind: "wait", id: "r1", session: "o" },
  )
  assert.deepEqual(
    mapOmpEvent({ event: "tool_approval_resolved", session: "o", approvalId: "a1" }),
    { kind: "resolve", id: "a1" },
  )
})

test("omp: an auto-retry is an error and a successful retry recovers", () => {
  assert.deepEqual(
    mapOmpEvent({ event: "auto_retry_start", session: "o" }),
    { kind: "fail", session: "o" },
  )
  assert.deepEqual(
    mapOmpEvent({ event: "auto_retry_end", session: "o", error: false }),
    { kind: "begin", session: "o" },
  )
  assert.deepEqual(
    mapOmpEvent({ event: "auto_retry_end", session: "o", error: true }),
    { kind: "fail", session: "o" },
  )
  assert.deepEqual(
    mapOmpEvent({ event: "retry_fallback_succeeded", session: "o" }),
    { kind: "begin", session: "o" },
  )
})

test("dsh: host status, errors and disposal", () => {
  assert.deepEqual(mapDshEvent({ event: "status-running", session: "d" }), {
    kind: "begin",
    session: "d",
  })
  assert.deepEqual(mapDshEvent({ event: "status-idle", session: "d" }), {
    kind: "end",
    session: "d",
  })
  assert.deepEqual(mapDshEvent({ event: "error", session: "d" }), {
    kind: "fail",
    session: "d",
  })
  assert.deepEqual(mapDshEvent({ event: "turn-error", session: "d" }), {
    kind: "fail",
    session: "d",
  })
  assert.deepEqual(mapDshEvent({ event: "session-disposed", session: "d" }), {
    kind: "end",
    session: "d",
  })
  assert.deepEqual(mapDshEvent({ event: "something-else", session: "d" }), {
    kind: "none",
  })
})

test("dsh: approvals and ask_user_question wait for the user", () => {
  assert.deepEqual(
    mapDshEvent({ event: "approval-asked", session: "d", id: "a1" }),
    { kind: "wait", id: "a1", session: "d" },
  )
  assert.deepEqual(
    mapDshEvent({ event: "approval-decided", session: "d", id: "a1" }),
    { kind: "resolve", id: "a1" },
  )
  assert.deepEqual(
    mapDshEvent({ event: "question-asked", session: "d", id: "q1" }),
    { kind: "wait", id: "q1", session: "d" },
  )
  assert.deepEqual(
    mapDshEvent({ event: "question-answered", session: "d", id: "q1" }),
    { kind: "resolve", id: "q1" },
  )
})
