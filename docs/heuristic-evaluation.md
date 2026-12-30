# Usability check against ten rules

Done on 30 December 2026 by Claude Code, the AI assistant that also built the product, on screenshots and in a scripted browser. **It is not a user test, and the evaluator isn't independent.** The rules are Jakob Nielsen's ten usability heuristics.

Severity: 1 is cosmetic, 2 is a small problem, 3 is a big one.

| Rule | What works | Problem found | Severity | State |
|---|---|---|---|---|
| Visibility of status | Each case shows its state in words. Changes are announced | The approval list doesn't update by itself | 2 | Open |
| Match with the real world | Plain words for technical events, such as "it worked, but the answer was lost" | "Behaves like the measured tool sqlite write_query" means nothing to a shift lead | 2 | Open |
| Control and freedom | *Go back* before every decision | An approval can't be withdrawn before the run | 3 | Open |
| Consistency | One name for each action through the whole flow | None found | | |
| Error prevention | No Approve button without a safe plan. Two steps for a decision and a reset | The confirm step didn't repeat what was being approved | 3 | Fixed |
| Recognition, not recall | Evidence and decision are on one page | Audit rows didn't show which record they belong to | 2 | Fixed |
| Efficiency | 3 clicks to propose, 6 to approve with two warnings | No search in the case list and no keyboard shortcuts | 2 | Open |
| Simple design | One warning colour, and hazard yellow for one meaning only | A plan with four steps makes the review page long | 2 | Open |
| Help with errors | Each message says what to do next | The form for a new case names likely mistakes, but doesn't mark the field | 2 | Open |
| Help and documents | Short explanations on each page | No help page. The [handover guide](handover-guide.md) is outside the app | 1 | Open |

One more was fixed: the audit page said that the newest event matched "both recorded positions", even if the second copy was missing.

**What this can't tell:** whether a shift lead understands the warnings, or reads them after the tenth case. Only real approvers can show that.

## If somebody wants to test it with people

1. Find three to five people who approve things at work.
2. Give each the four tasks in `scripts/walkthrough.ts`, without help.
3. Note the time, wrong turns, and what they say the striped line means.
4. Ask which warning they remember.
