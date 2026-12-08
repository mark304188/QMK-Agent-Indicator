/**
 * Shared vocabulary for hook adapters.
 *
 * A hook payload is turned into one small action; the CLI applies it to the
 * persistent StateStore. Keeping the mapping pure makes it testable without
 * a keyboard or an agent.
 */

export type HookAction =
  | { kind: "begin"; session?: string }
  | { kind: "end"; session?: string }
  | { kind: "wait"; id: string; session?: string }
  | { kind: "resolve"; id: string }
  | { kind: "fail"; session?: string }
  | { kind: "recover"; session?: string }
  | { kind: "none" }

export interface HookPayload {
  [key: string]: unknown
}

export function eventOf(payload: HookPayload): string {
  return String(
    payload.hook_event_name ??
      payload.hookEventName ??
      payload.event ??
      payload.type ??
      "",
  )
}

export function sessionOf(payload: HookPayload, fallback = "default"): string {
  const value =
    payload.session_id ?? payload.sessionId ?? payload.session ?? payload.thread_id
  return typeof value === "string" && value.length > 0 ? value : fallback
}

export function agentOf(payload: HookPayload): string {
  const value = payload.agent_id ?? payload.agentId ?? payload.agent_type
  return typeof value === "string" && value.length > 0 ? value : "agent"
}

/** Build a subagent session key so its end does not clear the main session. */
export function subagentSession(payload: HookPayload): string {
  return `${sessionOf(payload)}:agent:${agentOf(payload)}`
}

export function waitingId(payload: HookPayload, fallback: string): string {
  const value =
    payload.tool_use_id ??
    payload.toolUseId ??
    payload.permission_request_id ??
    payload.permissionRequestId ??
    payload.approvalId ??
    payload.reviewId ??
    payload.id
  return typeof value === "string" && value.length > 0 ? value : fallback
}
