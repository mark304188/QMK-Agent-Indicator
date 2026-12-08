/**
 * Pi / omp lifecycle events -> keyboard states.
 *
 * Both agents run extensions inside their own process and expose the same
 * `pi.on(...)` API. The generated extension (`install pi` or `install omp`)
 * forwards each event to `qmk-agent-indicator hook <agent>`, which keeps the
 * state machine in the same place as the Claude Code and Codex adapters.
 *
 *   busy     agent starts, a turn starts, a tool runs
 *   waiting  a tool approval or plan review is waiting for the user
 *   error    an auto-retry is running (model/API failure)
 *   done     the final idle event, session start or shutdown
 *
 * Pi may auto-retry or continue with queued messages after `agent_end`, so
 * `agent_end` stays busy and only `agent_settled` marks the run done.
 * omp settles on `session_stop` and reports retries explicitly through
 * `auto_retry_start` / `auto_retry_end`.
 */

import {
  eventOf,
  sessionOf,
  waitingId,
  type HookAction,
  type HookPayload,
} from "./types.ts"

const PI_BUSY = new Set([
  "before_agent_start",
  "agent_start",
  "turn_start",
  "turn_end",
  "tool_call",
  "tool_result",
  "input",
  "agent_before_settle",
])

const PI_DONE = new Set(["session_start", "session_shutdown", "agent_settled"])

const OMP_BUSY = new Set([
  ...PI_BUSY,
  "auto_compaction_start",
  "auto_compaction_end",
])

const OMP_DONE = new Set(["session_start", "session_shutdown", "session_stop"])

const OMP_WAITING = new Set(["tool_approval_requested", "plan_review_requested"])

const OMP_RESOLVED = new Set(["tool_approval_resolved", "plan_review_resolved"])

const OMP_ERROR = new Set([
  "auto_retry_start",
  "retry_fallback_applied",
  "credential_disabled",
])

const OMP_RECOVER = new Set(["retry_fallback_succeeded"])

export function mapPiEvent(payload: HookPayload): HookAction {
  const event = eventOf(payload)
  const session = sessionOf(payload, "pi")

  if (PI_DONE.has(event)) return { kind: "end", session }
  if (PI_BUSY.has(event)) return { kind: "begin", session }

  if (event === "agent_end") {
    return payload.error ? { kind: "fail", session } : { kind: "begin", session }
  }

  return { kind: "none" }
}

export function mapOmpEvent(payload: HookPayload): HookAction {
  const event = eventOf(payload)
  const session = sessionOf(payload, "omp")

  if (OMP_DONE.has(event)) return { kind: "end", session }
  if (OMP_BUSY.has(event)) return { kind: "begin", session }
  if (OMP_WAITING.has(event)) {
    return { kind: "wait", id: waitingId(payload, event), session }
  }
  if (OMP_RESOLVED.has(event)) {
    return { kind: "resolve", id: waitingId(payload, event) }
  }
  if (OMP_ERROR.has(event)) return { kind: "fail", session }
  if (OMP_RECOVER.has(event)) return { kind: "begin", session }

  if (event === "auto_retry_end") {
    return payload.error ? { kind: "fail", session } : { kind: "begin", session }
  }

  return { kind: "none" }
}
