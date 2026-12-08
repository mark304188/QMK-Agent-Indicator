/**
 * Codex lifecycle hooks -> keyboard states.
 *
 * Codex uses the same hook input shape as Claude Code (`hook_event_name`,
 * `session_id`, `cwd`, plus event fields) but a slightly different event set.
 *
 *   busy    prompt / tool / model request / compaction / subagent
 *   waiting PermissionRequest
 *   error   PostModelRequest with status "failed"
 *   done    Stop / SessionStart / SessionEnd / Interrupt
 */

import {
  eventOf,
  sessionOf,
  subagentSession,
  waitingId,
  type HookAction,
  type HookPayload,
} from "./types.ts"

export function mapCodexEvent(payload: HookPayload): HookAction {
  const event = eventOf(payload)
  const session = sessionOf(payload)

  switch (event) {
    case "SessionStart":
    case "SessionEnd":
    case "Stop":
    case "Interrupt":
      return { kind: "end", session }

    case "UserPromptSubmit":
    case "PreToolUse":
    case "PostToolUse":
    case "PreCompact":
    case "PostCompact":
    case "PreModelRequest":
      return { kind: "begin", session }

    case "PostModelRequest": {
      const status = String(payload.status ?? "").toLowerCase()
      const failed =
        Boolean(payload.error) || /fail|error|cancel|abort/.test(status)
      return failed
        ? { kind: "fail", session }
        : { kind: "begin", session }
    }

    case "PermissionRequest":
      return {
        kind: "wait",
        id: waitingId(payload, `${session}:permission`),
        session,
      }

    case "SubagentStart":
      return { kind: "begin", session: subagentSession(payload) }

    case "SubagentStop":
      return { kind: "end", session: subagentSession(payload) }

    default:
      return { kind: "none" }
  }
}
