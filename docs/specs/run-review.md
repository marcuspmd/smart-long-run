# Fixes from a real run

Source: a run driven mostly by Gemini in Antigravity, with a follow-up in Claude Code (2026-12-02).

| Seen | Change |
|---|---|
| Tool calls pushed the AI's messages out of the feed | Agents feed filter: everything, or only messages and thoughts; the feed keeps the last of both |
| Lines were cut with no way to read them | A cut line opens on click (`full` on activity events) |
| The run selector did not say which run came first | `YYYY-MM-DD HH:MM:SS - run — status`, newest first; main sessions in the order they ran |
| DONE with a UI nobody had seen | The contract asks for screenshots; `verify.mjs --lint` warns when it does not |
| A criterion passed only with a variable exported in the shell | Evidence records the `.env` variables the shell overrides (names only) |
| Format failed three times, in verification | `commands.step_check`, run by `plan.mjs done` |
| 27 acks with one sentence | One entry per reason; files that lost lines first |
| `models.*` written for Claude Code, run in Antigravity | Foreign aliases give way to the agent's defaults; `models.<environment>.<class>` |

Limit: thoughts show only when the agent records them. Claude Code often stores empty thinking blocks.
