---
step: 8
reads:
  - ".cadenz/skills/cadenz-skills/checklist-dev.md"
  - "docs/stories/{story-key}.md"
writes:
  - "docs/stories/{story-key}.md"
  - "ticket/{provider}"
  - ".cadenz/checkins/{story-key}.jsonl"
  - "state.yaml#sprint.stories[story-key].status"
mutates_state: true
---

# Step 8: Completion (story update, state, ticket, check-in)

## MANDATORY EXECUTION RULES (READ FIRST):

- 🛑 BEFORE declaring this skill complete, Read `.cadenz/skills/cadenz-skills/checklist-dev.md` and verify every item
- 🚫 Do NOT auto-chain `cadenz-review` — the user / Lead decides when to proceed
- ❌ FORBIDDEN to advance state to `review` if the verification gate (step 07) was bypassed

## CONTEXT BOUNDARIES

- Verification gate passed (step 07 captured fresh evidence).
- All commits land on the feature branch.

## YOUR TASK

Update the story file with the Dev Agent Record, advance state, sync to the ticket, post `dev-done` check-in (worktree mode), then walk the completion gate.

## STORY UPDATE

1. Update story file: mark all tasks `[x]`, then append `## Dev Agent Record` with the four required sub-sections (cohort-2 contract — `validate-story.sh` warns if any of the four is missing):

   ```markdown
   ## Dev Agent Record

   ### Summary

   {1-3 sentences. What shipped, scope honoured, surprises if any.}

   ### Files changed

   {Paste from `git diff --name-only ^{base-branch}`. One file per bullet.}

   ### Deviations

   {Plan vs reality. Bullet list of deviations + reason. Write "None." if the plan held.}

   ### Test output

   {Paste the verified test command + final pass line + key counts from step 07.}
   ```

2. Do NOT add a `Review Record` section — that's `cadenz-review`'s job.

## STATE UPDATE

1. **Prefer MCP**: `cadenz_state.advance(phase: "dev", status: "review")`.
2. **Fallback** (MCP unavailable): edit `docs/state.yaml` directly — story status `review`.

In worktree mode, this writes the worktree-local copy of `state.yaml`.

## TICKET SYNC

If `ticket_system` ≠ `none`:

1. **Prefer MCP** — `mcp__cadenz_ticket__add_comment(ticket_id, body)` with the Dev Agent Record summary.
2. **Fallback** — provider CLI (`gh issue comment`, `glab issue note create`, linear CLI, jira API).
3. Move the ticket to **In Review**:
   - github-issues: project board column or label flip.
   - gitlab-issues: similar.
   - linear: state update.
   - jira: transition.

## PR / MR (classic mode that does NOT use sprint umbrella)

If solo mode AND not in a sprint umbrella context, push the branch and create a PR/MR.

> **Writing discipline.** Before drafting the PR title, body, or commit message, read `.cadenz/cadenz-skills/writing-discipline.md`. Iron Law: short, sharp, slightly human — the diff proves the work; prose adds the *why*. No file lists, no test counts, no boundary checkboxes.

- `github`: `gh pr create --draft --title "feat({ticket}): {story-key}" --body "Fixes {ticket}"`.
- `gitlab`: `glab mr create --draft --title "feat({ticket}): {story-key}" --description "Closes {ticket}"`.
- Mark the PR/MR ready (`gh pr ready <n>` / `glab mr update --ready`) once you re-run the validation block locally and it stays green. The body shape (Summary / Problems / Solution / Verification / Notes) is in `.cadenz/cadenz-skills/writing-discipline.md` § PRs.

If sprint mode (worktree present), the PR is created during `cadenz-review` (step 11) targeting the sprint umbrella, NOT base.

## CHECK-IN — parallel-sprint mode

If this session is a Story Leader (i.e. `.cadenz/WORKTREE` exists OR this worktree's path appears in `sprint.stories.{key}.worktree`), post a `dev-done` check-in and HALT awaiting Lead approval:

```bash
bash ${project_root}/.cadenz/scripts/checkin.sh post {story-key} dev-done
```

Then tell the user in the worktree session:

> `dev-done check-in posted. Waiting for the Lead Dev to approve in the main project (`cadenz-lead`). This session will receive `cadenz-review {story-key}` automatically via tmux send-keys once approved (or the user can run it manually).`

**STOP. Do not continue to `cadenz-review` yourself.**

## NEXT STEP — classic mode

If this is NOT a parallel-sprint worktree session, tell the user:

> Story implementation complete. Run `cadenz-review` to review, or `cadenz-dev` to start the next story.

**Do NOT auto-chain.** The user (or the Lead in parallel mode) decides when to proceed.

## COMPLETION GATE

1. Read `.cadenz/skills/cadenz-skills/checklist-dev.md` fresh.
2. Walk every item; flip each to `[x]` only when satisfied.
3. If any item is unchecked, you are NOT done — return to the relevant step.

The completion gate is the anti-rationalization check — it exists exactly to catch what the rest of the skill normalised away (e.g. *"the story has 2 ACs and only 1 has a citing test, but it was a small AC"* — no, return to step 06).

## SUCCESS METRICS

✅ Story file updated (tasks `[x]`, Dev Agent Record filled, NO Review Record added).
✅ State advanced to `review`.
✅ Ticket synced (or `none`).
✅ Worktree mode: `dev-done` posted; HALT message shown.
✅ Classic mode: PR/MR opened (when applicable); user told to run `cadenz-review`.
✅ Completion-gate checklist read fresh; every item `[x]`.

## FAILURE MODES

❌ Adding a Review Record to the story file — that's `cadenz-review`'s territory; the dev only fills Dev Agent Record.
❌ Auto-chaining `cadenz-review` — the user decides.
❌ Skipping the completion gate's fresh Read — relying on memory defeats the purpose.
❌ Advancing state to `review` on a worktree without posting `dev-done` — the Lead won't see it.
