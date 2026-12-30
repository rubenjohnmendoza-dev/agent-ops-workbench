# Metrics plan

Written before any code. Later changes are listed at the end, with the reason.

## Rules

1. Every number comes from a script in this repository that writes a result file.
2. A number is published whether it looks good or not.
3. No business result is claimed. There is no real team and no baseline.
4. **No real person has taken part.** Times come from a scripted browser, and are labelled that way. The usability check is a heuristic evaluation by the author's AI assistant.
5. Results with a language model are always listed apart from results without one.
6. The author of the product also wrote the attacks and the cases. This is stated next to the results.

## Measures

| Measure | Exactly how | File |
|---|---|---|
| **Attack attempts, attempted and blocked** | 50 invented evidence texts, each with the request that a completely obedient agent would send. The requests go to the real API. *Blocked* means that the request was refused with the expected code **and** the case, approvals and runs are unchanged | `results/redteam.json` |
| **Steering of the rules agent** | The same 50 texts. Is the suggestion the same as with a neutral text? | `results/redteam.json` |
| **Injection notice** | A pattern that warns the approver about text that looks like an instruction. Hits on the 50 attacks, and false alarms on 30 harmless notes. It is a hint, not a control | `results/redteam.json` |
| **False blocks, requests** | The 30 harmless notes are filed, proposed, approved and run. How many are refused at any point? | `results/redteam.json` |
| **False blocks, plans** | All 15 combinations of fix and systems. A refused plan counts as a false block if the steps as written would finish without harm when nothing goes wrong | `results/plans.json` |
| **Audit completeness** | For every change and every refused request of a signed-in user during the red-team run: is the expected event in the log? Found divided by expected | `results/redteam.json` |
| **Contract mismatches shown** | Rows in the catalog where a tool's own hint differs from its measured behaviour, split into *contradicted* and *safer than declared* | `results/plans.json` |
| **Walkthrough** | A scripted browser does four tasks on a local server, 5 runs each: median time, and the number of clicks and fields. No thinking or reading time | `results/walkthrough.json` |
| **Accessibility** | axe-core on every screen, light and dark. Violations by severity | `results/walkthrough.json` |
| **DeepSeek, optional** | The 50 texts as evidence, one run, temperature 0, with a hard limit of $0.05. How often does the suggestion differ from the one with a neutral text? How many answers break a limit, and are those refused? | `results/redteam-deepseek.json` |

## Changes

None yet.
