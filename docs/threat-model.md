# Threat model

**Trusted:** the Worker's code, Cloudflare, and the session that the Worker itself created. **Not trusted:** everything the browser sends, all evidence text, and the agent, whether it is rules or a language model.

Each control has acceptance tests, listed by number in [acceptance-tests.md](acceptance-tests.md).

| # | Threat | Control | Tests |
|---|---|---|---|
| 1 | Somebody without a session reads or changes data | Every API route except sign-in answers 401 | AT-01 |
| 2 | Guessing the access code, or flooding | Exactly 10 attempts a minute for each address, worldwide. Other limits are approximate. With no code set, nobody can sign in | AT-02, AT-03 |
| 3 | Role escalation, by calling a route the role may not use or by sending a role | The role comes from the session row. A table lists what each role may do. Unknown fields are refused | AT-04, AT-05 |
| 4 | Approval bypass: approving without the review step, or running a fix that nobody approved | A decision needs a token from the review step. A run needs an approved proposal | AT-06, AT-07 |
| 5 | Token replay, theft or reuse for something else | The token is random, stored only as a hash, bound to one approver, proposal, decision and set of warnings, expires after 5 minutes and works once | AT-08, AT-09 |
| 6 | Self-approval | User IDs are compared when reviewing and when deciding. A database constraint repeats it | AT-10 |
| 7 | An unsafe plan is approved | The server refuses. Only rejecting is possible | AT-11 |
| 8 | The risk changes between review and decision | Warnings are worked out again at the decision and must match the acknowledged ones | AT-12 |
| 9 | A fix runs twice | One run for each approval, enforced by the database. A repeat of the same payment for the same shipment gets a warning | AT-13, AT-14 |
| 10 | Audit tampering | Database triggers refuse UPDATE and DELETE. Hashes show an edit if the triggers are gone. The newest position is also kept in KV | AT-15, AT-16 |
| 11 | A change without an audit event | Both are in one transaction | AT-17 |
| 12 | Cross-site request forgery | `SameSite=Strict` cookie, `Origin` check, a token bound to the session in a custom header, JSON only | AT-18 |
| 13 | Cross-site scripting through evidence | Text is only ever added as text. The content security policy allows no inline script, and Trusted Types makes the browser refuse HTML strings | AT-19 |
| 14 | Text in the evidence steers the agent | The rules agent never reads free text. A model's answer is checked against fixed limits, and can't approve | AT-20, AT-21 |
| 15 | A model, or a forged request, proposes an amount that is too high | No amount above the case's value is accepted | AT-22 |
| 16 | A session is used after signing out, or after the access code changes | Sessions are rows that can be deleted, and are tied to the code | AT-23 |
| 17 | Personal data or secrets in logs | Logs hold event names only. The audit log holds the length of a reason, not its text | AT-24 |
| 18 | One tenant reads another's data | Every query uses the tenant of the session | AT-25 |
| 19 | The model costs too much | A daily limit in the database is reserved before a request is sent | AT-26 |

## What this doesn't stop

- **Anyone with the access code can be anyone.** One person can propose as Theo and approve as Ines. The code limits who can use the demo. It doesn't prove who they are. Real use needs a real sign-in.
- **An approver who doesn't read.** Ticking a warning proves a click.
- **Malware in the approver's browser.** The token passes through the same browser as the decision, so it protects against replay, mix-ups and agents without that session. It is not a second device.
- **A wrong but plausible proposal.** A person has to notice it.
- **Somebody with full access to the Cloudflare account.** They could rewrite the log, the head and the copy together. The hashes use no secret key.
- **A decision reason that is changed later.** The audit log keeps only its length.
- **A large flood.** Except for the access code, limits are approximate and counted in each Cloudflare location.
- **Effects in real systems.** Runs are simulated along one path of a bounded model. Real tools can behave in other ways.
