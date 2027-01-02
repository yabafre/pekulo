---
step: 1
reads:
  - ".cadenz/WORKTREE"
  - "git/HEAD"
  - "state.yaml#sprint.stories"
writes:
  - "tasks"
mutates_state: false
---

# Step 1: Initialization, Mode Detection, Branch Verification

## MANDATORY EXECUTION RULES (READ FIRST):

- 🛑 NEVER create a branch — branch creation is `cadenz-story`'s job
- 🛑 If on a protected branch (`main` / `master` / `prod` / `develop` / `release/*`), HALT and tell the user to run `cadenz-story` first
- 📖 ALWAYS read the complete step file before acting
- 🔄 In worktree mode, the branch is pre-existing — verify, don't create

## CONTEXT BOUNDARIES

- This is the first step of `cadenz-dev`.
- `cadenz-story` ran earlier and created the feature branch + the story file.
- The story key may be passed as argument; otherwise it's selected later in step 03 (solo mode) or pinned by the marker (worktree).

## YOUR TASK

Detect mode (worktree vs solo), verify the branch is a feature branch (not protected), confirm the story file exists.

## INITIALIZATION SEQUENCE

### 1. Mode detection — three-step lookup

Run, in order:

1. **Marker file**: `ls .cadenz/WORKTREE` — if it succeeds, **worktree mode**. Read it (`story_key`, `ticket`, `branch`, `project_root`). Done.

2. **Worktree heuristic**: `git rev-parse --git-common-dir` — if its parent differs from `git rev-parse --show-toplevel`, we're inside a git worktree (not the main checkout). Infer:
   - `branch` from `git symbolic-ref --short HEAD`.
   - If branch matches `feature/{ticket}-{story-key}`, extract `ticket` (first dash-delimited segment after `feature/`) and `story_key` (the remainder).
   - `project_root = dirname $(git rev-parse --git-common-dir)`.
   - Write the marker now to cache the inference.

3. Else, **classic single-session mode** (main project, no worktree).

### 2. Branch verification

```bash
CURRENT_BRANCH=$(git symbolic-ref --short HEAD 2>/dev/null || echo "DETACHED")
```

**HALT if `CURRENT_BRANCH` matches a protected pattern:**

- `main`, `master`, `prod`, `production`, `develop`, `release/*`, `DETACHED`

HALT message:

> ❌ **Cannot run `cadenz-dev` on `{CURRENT_BRANCH}`.** Cadenz's branch-per-story rule lives in `cadenz-story`. Run `cadenz-story` first — it will create the feature branch and prepare the story file. Then re-invoke `cadenz-dev`.

In worktree mode, this HALT is normally unreachable — the worktree was cut from the umbrella by `cadenz-sprint`. If it fires, the worktree is corrupt — surface that to the user.

### 3. State.yaml read

Read `state.yaml` from the **current checkout's** copy:
- Worktree mode → `./docs/state.yaml` on the feature branch (NOT main's).
- Classic mode → `docs/state.yaml` (main).

If missing, HALT: *"`state.yaml` not found. Run `npx cadenz` first."*

### State.yaml authority

**Each worktree owns its own copy of state.yaml on its feature branch.** `cadenz-story` writes it, `cadenz-dev` reads + writes it, `cadenz-review` reads + writes it — all locally. Worktrees never reach across to main's `state.yaml` at runtime.

Main's `state.yaml` is the **authoritative** copy. `cadenz-lead` writes there when it approves check-ins. At merge time, `cadenz-ship` resolves `state.yaml` conflicts with `--ours` — main wins, the feature branch's `state.yaml` is intentionally discarded.

**Do not "fix" perceived inconsistencies** between worktree state.yaml and main's — they are expected and resolved at ship.

### 4. Verify story exists in state.yaml AND on disk

- **Worktree mode**: the `story_key` is pinned by the marker. Verify both that it exists in `state.yaml`'s `sprint.stories` AND that `docs/stories/{story_key}.md` exists on disk. If either is missing, HALT immediately (do not proceed to step 02 — surface the exact missing path and suggest `cadenz-story` or `cadenz-rt.mjs story-backfill --story {story_key} --write`).
- **Solo mode**: if a `<story-key>` argument was passed, verify `docs/stories/{story_key}.md` exists on disk right now (HALT if missing). If no argument was passed, select the story in step 03 and verify its story file on disk before any code edits.

## SUCCESS METRICS

✅ Mode detected (worktree marker / worktree heuristic / classic).
✅ Current branch verified to be a feature branch (not protected).
✅ State.yaml loaded from the correct checkout.
✅ Story file `docs/stories/{story_key}.md` verified on disk (worktree mode or explicit story-key arg; solo auto-select checked in step 03).

## FAILURE MODES

❌ Creating a branch from this skill — that's `cadenz-story`'s job.
❌ Reading main's `state.yaml` from a worktree — contradicts the authority model.
❌ Treating `release/*` as a feature branch — it's protected.

## NEXT STEP

Load `.cadenz/cadenz-dev/steps/step-02-input-discovery.md` to discover upstream Cadenz artefacts.
