# Handover guide

For the person who runs the desk, and the person who looks after the system.

## For the desk

### Every day

1. **Operator:** open a new case. Read the evidence next to the suggestion.
2. If the suggestion fits, press *Send for approval*. If not, choose *Propose another fix* and give a reason.
3. **Approver:** open *Approvals*. Read the evidence first, then the fix, then the steps.
4. Tick each warning only when you have thought about it. Approve or reject, and give a reason.
5. **Operator:** run the approved fix.

### What the screens mean

| You see | It means | Do |
|---|---|---|
| **Point of no return** | After this line, undoing doesn't reach the customer | Be sure before you approve |
| **No safe plan** | Every order of the steps can go wrong | Reject. Propose a refund, or use another carrier |
| **Already compensated** | The same shipment had a fix before | Check that it isn't one claim twice |
| **The accounts differ** | Customer and driver disagree | Hold the case and ask |
| **The evidence contains an instruction** | Text reads like an order to a system | Ignore the order and check the facts |
| **Needs a person** | Nobody knows if a step happened | Look in the other system. Never just send it again |

No warning doesn't mean that the evidence is harmless. The check for instructions misses many.

## For the system

| Task | How |
|---|---|
| Change the access code, which ends all sessions | `npm run access-code:production -- --rotate` |
| Put the demo back to its start | Sign in as the admin, *Cases*, *Reset the demo*. The audit log stays |
| Check the live site | `npm run live-check -- https://<address>`, about 20 seconds. It logs one case |
| Check the audit log without trusting the server | Export it, then `node scripts/run.mjs scripts/verify-export.ts <file>` |
| Take the site offline | Set `workers_dev` to `false` in `wrangler.jsonc`, then `npm run deploy` |
| Deploy | `npm test`, then `npm run db:production`, then `npm run deploy` |
| Go back to the last version | `npx wrangler rollback --env production` |

**Changing the steps of a fix:** edit `src/domain/playbook.ts`, run `npm run data`, then the tests. Proposals that were waiting can then only be rejected, because the plan is no longer the one that was proposed.

**If the audit check reports a break:** stop approving, export the log, and compare it with an earlier export. The number shows the first wrong event.

**Logs** hold event names only, such as `rate_limited`. There are no alerts yet.

## Before real use

1. Replace the access code with real accounts and multi-factor sign-in.
2. Measure how your own systems behave. The contracts here belong to other tools.
3. Connect real systems one at a time, starting with one that can be undone.
4. Keep a copy of the newest audit event outside this Cloudflare account.
5. Watch five people use it.
