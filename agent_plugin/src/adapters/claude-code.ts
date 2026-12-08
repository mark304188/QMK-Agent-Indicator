/**
 * Claude Code lifecycle hooks -> keyboard states.
 *
 * Claude Code delivers one JSON object on stdin with `hook_event_name`,
 * `session_id`, `cwd` and event-specific fields. The mapping mirrors the
 * OpenCode plugin:
 *
 *   busy    UserPromptSubmit / tool activity / compaction / subagent
 *   waiting PermissionRequest / permission or elicitation notification
 *   error   StopFailure (API error)
 *   done    Stop / SessionStart / SessionEnd / idle notification
 */

import {
  eventOf,
  sessionOf,
  subagentSession,
  waitingId,
  type HookAction,
  type HookPayload,
} from "./types.ts"

export function mapClaudeEvent(payload: HookPayload): HookAction {
  const event = eventOf(payload)
  const session = sessionOf(payload)

  switch (event) {
    case "SessionStart":
    case "SessionEnd":
    case "Stop":
      return { kind: "end", session }

    case "UserPromptSubmit":
    case "UserPromptExpansion":
    case "PreToolUse":
    case "PostToolUse":
    case "PostToolUseFailure":
    case "PostToolBatch":
    case "MessageDisplay":
    case "PreCompact":
    case "PostCompact":
      return { kind: "begin", session }

    case "StopFailure":
      return { kind: "fail", session }

    case "SubagentStart":
      return { kind: "begin", session: subagentSession(payload) }

    case "SubagentStop":
      return { kind: "end", session: subagentSession(payload) }

    case "PermissionRequest":
      return {
        kind: "wait",
        id: waitingId(payload, `${session}:permission`),
        session,
      }

    case "PermissionDenied":
      return { kind: "resolve", id: waitingId(payload, `${session}:permission`) }

    case "Elicitation":
      return {
        kind: "wait",
        id: waitingId(payload, `${session}:elicitation`),
        session,
      }

    case "ElicitationResult":
      return { kind: "resolve", id: waitingId(payload, `${session}:elicitation`) }

    case "Notification":
      return mapNotification(payload, session)

    default:
      return { kind: "none" }
  }
}

function mapNotification(payload: HookPayload, session: string): HookAction {
  const type = String(payload.notification_type ?? payload.notificationType ?? "")

  switch (type) {
    case "permission_prompt":
      return { kind: "wait", id: `${session}:permission`, session }

    case "elicitation_dialog":
    case "elicitation_url_dialog":
      return { kind: "wait", id: `${session}:elicitation`, session }

    case "agent_needs_input":
      return { kind: "wait", id: `${session}:input`, session }

    case "elicitation_complete":
    case "elicitation_response":
      return { kind: "resolve", id: `${session}:elicitation` }

    case "idle_prompt":
    case "agent_completed":
      return { kind: "end", session }

    default:
      return { kind: "none" }
  }
}
