/**
 * DSH (DeepSeek Harness) host lifecycle events -> keyboard states.
 *
 * The integrated npm package installs a DSH *host* plugin. It listens to the
 * Harness Host services (`api-session/status`, `api-session/error` and the
 * `session/event` log) and forwards normalized events to
 * `qmk-agent-indicator hook dsh`, so DSH shares the same on-disk state machine
 * as Claude Code, Codex, Pi and omp.
 *
 * The standalone `dsh_plugin/` package is the separate browser-only WebHID
 * implementation; it does not use this adapter.
 *
 *   busy    agent running
 *   waiting approval asked, or ask_user_question waiting for an answer
 *   error   agent error / failed turn
 *   done    no session running
 */

import {
  eventOf,
  sessionOf,
  waitingId,
  type HookAction,
  type HookPayload,
} from "./types.ts"

export function mapDshEvent(payload: HookPayload): HookAction {
  const event = eventOf(payload)
  const session = sessionOf(payload)

  switch (event) {
    case "status-running":
      return { kind: "begin", session }

    case "status-idle":
    case "session-disposed":
      return { kind: "end", session }

    case "error":
    case "turn-error":
      return { kind: "fail", session }

    case "approval-asked":
    case "question-asked":
      return {
        kind: "wait",
        id: waitingId(payload, `dsh:${session}`),
        session,
      }

    case "approval-decided":
    case "question-answered":
      return { kind: "resolve", id: waitingId(payload, `dsh:${session}`) }

    default:
      return { kind: "none" }
  }
}
