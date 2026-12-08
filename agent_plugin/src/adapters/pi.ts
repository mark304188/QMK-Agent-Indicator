/**
 * Pi lifecycle events -> keyboard states.
 *
 * Pi extensions run inside the Pi process. The generated extension
 * (`qmk-agent-indicator install pi`) forwards each event to
 * `qmk-agent-indicator hook pi`, which keeps the state machine in the same
 * place as the Claude Code and Codex adapters.
 *
 *   busy    agent starts, a turn starts, a tool runs
 *   error   agent_end with an error
 *   done    agent_settled / session_start / session_shutdown
 *
 * Pi may auto-retry or continue with queued messages after `agent_end`, so
 * `agent_end` stays busy and only `agent_settled` marks the run done.
 */

import { eventOf, sessionOf, type HookAction, type HookPayload } from "./types.ts"

export function mapPiEvent(payload: HookPayload): HookAction {
  const event = eventOf(payload)
  const session = sessionOf(payload, "pi")

  switch (event) {
    case "session_start":
    case "session_shutdown":
    case "agent_settled":
      return { kind: "end", session }

    case "before_agent_start":
    case "agent_start":
    case "turn_start":
    case "turn_end":
    case "tool_call":
    case "tool_result":
    case "input":
    case "agent_before_settle":
      return { kind: "begin", session }

    case "agent_end":
      return payload.error ? { kind: "fail", session } : { kind: "begin", session }

    default:
      return { kind: "none" }
  }
}
