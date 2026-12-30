# Postmortem

Date: 30 December 2026. Nothing here affected a real user. These are the mistakes made while building, and what found them.

## What went wrong

| What | Found by | Fix |
|---|---|---|
| **A refusal was missing from the audit log.** Requests from a wrong origin were refused before the session was read, so nobody would have seen them | Writing down exactly what "audit completeness" means | The session is read first, and the refusal is recorded |
| **Two controls had no test:** reading the audit head before the records, and the tenant check on approvals | Breaking 69 controls on purpose | Two new tests |
| **The script that breaks controls hid that.** One test couldn't run in its copies. It ended in an error, which looked almost like a caught fault | Four results that said ERROR instead of "caught" | That test is left out of the copies. All 69 were run again |
| **The audit page claimed too much.** It said that the newest event matched two recorded positions, even if one was missing | Reading each sentence on the screen as a claim | The sentence now says only what is always checked |
| **The first check of the live site failed.** 10 of 15 requests got a 404 | The live check, seconds after the first deployment | The new address wasn't known everywhere yet. After waiting, everything passed |
| **A first test on the live audit log proved nothing.** Changing event 1 had no effect, because the log was still empty | "0 changes" instead of a refusal | Repeated once there were events. The database refused both |

## What didn't work well, and stays

- **The pattern for instructions in evidence noticed 16 of 50 attacks.** Improving it on the same 50 texts would only have improved the number. It stays a hint.
- **3 of 15 plans are refused although they would usually work.** That is the price of "no safe plan, no approval".
- **The approval can't be withdrawn** between the decision and the run.

## Decisions I would keep

- **Rules before screens.** The API was tested before the first page existed.
- **Plans are computed before deployment.** The largest takes a quarter of a second, too long for a request.
- **The what-if panel has no API.** It can't damage anything, so it needed no new controls.

## What I would do differently

- Write the definition of each measure as code first. It found a real gap.
- Show the first screen to a person who approves things at work, before building the other eight.
