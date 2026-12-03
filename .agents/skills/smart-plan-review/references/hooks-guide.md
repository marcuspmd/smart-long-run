# Plan Review Hooks Guide

Hooks allow teams to execute automated actions at specific stages of the plan review lifecycle, such as validating environment variables before a review starts, alerting via Slack/Discord, creating task tickets, or blocking git commits when unreviewed plans are staged.

---

## 1. Lifecycle Hooks in `.ai/plan-review.yml`

Configure commands in `.ai/plan-review.yml`:

```yaml
hooks:
  # Runs before the agent starts analyzing the plan
  pre_review: "bash scripts/pre-review-check.sh"

  # Runs after the review report has been generated
  post_review: "bash scripts/notify-slack.sh"

  # Runs only when the plan receives a REJECTED verdict
  on_rejected: "echo 'Plan rejected - scope adjustments required' >&2"

  # Runs when the plan is APPROVED or APPROVED WITH RESERVATIONS
  on_approved: "bash scripts/create-sprint-tasks.sh"
```

### Environment Variables Passed to Hooks

When a hook is executed via `scripts/run-hook.sh`, the following environment variables are exported:

| Variable | Description | Example |
|---|---|---|
| `PLAN_REVIEW_HOOK` | Name of the hook event | `post_review`, `on_approved` |
| `PLAN_REVIEW_VERDICT` | Review verdict | `APPROVED`, `REJECTED`, `APPROVED WITH RESERVATIONS` |
| `PLAN_FILE` | Path to the plan file reviewed | `.claude/plans/feature-x.md` |
| `PLAN_REPORT_FILE` | Path to the output review report | `.claude/plans/feature-x-review.md` |

---

## 2. Git Pre-Commit Hook

Install the git hook using:

```bash
bash scripts/install-hooks.sh
```

This installs or updates `.git/hooks/pre-commit` to detect when implementation plan files (`.claude/plans/*.md`, `plans/*.md`, `docs/plans/*.md`) are staged without an accompanying `<plan>-review.md` report, warning developers before code is committed.

---

## 3. Testing Hooks Manually

You can test any configured hook via the CLI:

```bash
bash scripts/run-hook.sh pre_review
bash scripts/run-hook.sh on_rejected --verdict REJECTED --plan plans/auth.md
bash scripts/run-hook.sh on_approved --verdict APPROVED --plan plans/auth.md
```

