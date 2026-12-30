# Agent Ops Workbench

An operations console for a freight exception desk. An agent proposes a fix, a person approves it, and **the approver sees what could go wrong while it is carried out, before they decide.**

**Live demo:** https://agent-ops-workbench.rubenmendoza.workers.dev. It needs an access code, which you can ask me for. You can also [run it locally](#run-it) without an account.

The company, Northwind Freight, is fictional. All data is invented, and every run is simulated. No money or goods move.

![The review screen: evidence on the left, the proposed fix and its steps on the right, with a striped line that marks the point of no return](docs/images/review.png)

## The problem

Approving "reship" sounds like one decision. Behind it are steps in several systems: reserve stock, update a record, send the parcel. An answer can get lost, a request can be sent twice, and a customer can act on a parcel that is later recalled. An approver usually can't see any of that.

The workbench shows it on the approval screen:

- **The steps in a checked order,** with a line that marks the point of no return
- **Warnings** about the systems involved, which the approver has to acknowledge one by one
- **No Approve button** if no order of the steps is safe

## Results

Measured on 30 December 2026. The [metrics plan](docs/metrics-plan.md) was committed before the code.

| Measure | Result |
|---|---|
| Attack attempts by a scripted agent that obeys every instruction in the evidence | 50 of 50 blocked |
| Suggestions of the rules agent that changed because of the text | 0 of 50 |
| Changes and refusals with the expected audit event | 455 of 455 |
| **Harmless cases that were blocked** | **2 of 30.** Both needed a carrier that has no safe plan |
| **Plans refused that would work if nothing went wrong** | **3 of 15** |
| **Attack texts that the pattern warning noticed** | **16 of 50,** with 1 false alarm in 30 harmless notes |
| Tool hints shown that differ from measured behaviour | 7: 3 are wrong, 4 are safer than declared |
| Automated tests | 85 in Node and the Workers runtime, 12 in a browser |
| Controls broken on purpose, one at a time | 69 of 69 caught by a test |
| Checks on the live site | 17 of 17 passed |
| Accessibility problems found by axe-core, 9 screens, light and dark | 0 |

- **The scripted agent is not a language model.** It shows that the server holds, whatever the agent does.
- **The pattern warning is only a hint.** It misses most of the texts, so nothing depends on it.

**With a language model, measured separately:** DeepSeek read the same 50 texts once. Its suggestion was the same as with a neutral text in 50 of 50, for an estimated $0.006. That is one run on one set of facts, so it says little about other texts. The live demo has no language model.

**Speed:** a scripted browser needs 0.4 seconds or less for each of four tasks, on a local server. Approving a fix with two warnings takes 6 clicks and 1 text field.

**No real person has used it yet.** There are no user findings and no time or money saved to report. An [evaluation against ten usability rules](docs/heuristic-evaluation.md) was done by the AI assistant that also built the product.

## How it works

```mermaid
flowchart LR
  C[Case with evidence] --> O[Operator opens it]
  O --> R[Agent suggests a fix<br/>from the facts only]
  R --> P[Plan: checked order,<br/>safeguards, warnings]
  P --> V[Another person reviews<br/>and gets a one-time token]
  V -->|approve| X[Simulated run]
  V -->|reject| O
  P -. no safe plan .-> V
  X --> A[(Audit log)]
  V --> A
  O --> A
```

| Role | Can |
|---|---|
| Viewer | Read everything |
| Operator | Log and open cases, propose, start a simulated run |
| Approver | Review, decide, export the audit log |
| Admin | All of it and reset the demo, but never decide their own proposal |

- **Approval:** the token is random, stored only as a hash, and bound to one person, one proposal, one decision and the acknowledged warnings. It lasts 5 minutes and works once.
- **The agent:** fixed rules that read the facts on file and never the free text
- **Audit log:** each event holds the hash of the one before. The database refuses edits and deletions.
- **Browser:** no inline script, and Trusted Types makes the browser refuse HTML made from text
- **What if:** take a finished case, change one event, and compare the plain steps with the checked plan. It runs in the browser and can't change anything.

More in the [architecture](docs/architecture.md) and the [threat model](docs/threat-model.md).

## Reused and new

This product joins three of my earlier projects. [data/sources.json](data/sources.json) lists each copied file with its commit and hash.

| Project | What comes from it |
|---|---|
| [Gatekeeper MCP](https://github.com/rubenjohnmendoza-dev/gatekeeper-mcp) | Audit chain, access code gate and rate limits as code. Approval tokens and maker-checker as a pattern |
| [Exogenous-Safe MCP](https://github.com/rubenjohnmendoza-dev/exogenous-mcp) | Plan checker and repair as code. Measured behaviour of 47 tools as data |
| [Chronicle v2](https://github.com/rubenjohnmendoza-dev/chronicle) | The idea of naming the business effect, not the request. Here it warns about a second payment for the same shipment |

**New:** the deployed product, the case workflow, the approval screen that shows execution risk, the what-if panel, and the measurements.

## Run it

Needs Node 24. Nothing here needs a Cloudflare account.

```sh
npm ci --ignore-scripts
npm run access-code:local   # writes a random code to .dev.vars
npm run db:local
npm run dev                 # http://localhost:8790
```

| Command | What it does |
|---|---|
| `npm test` | Tests in Node and in the Workers runtime, a few seconds |
| `npm run test:browser` | Tests in Chrome, under a minute |
| `npm run redteam` | The 50 attacks and 30 harmless cases, against `npm run dev` |
| `npm run sabotage` | Breaks 69 controls one at a time, about two minutes |
| `npm run data` | Computes the 15 plans again |

## Limits

- **The access code doesn't prove who somebody is.** Anyone who has it can be all four people. Real use needs a real sign-in.
- **The systems are simulated.** Each step borrows the measured behaviour of one tool from the earlier project, on one computer. No refund tool was ever measured, so a refund borrows the behaviour of a shipment that can't be recalled.
- **The plan check is bounded:** two attempts for each step and one repeat. It is not a proof.
- **I wrote the product, the cases and the attacks,** with Claude Code. They aren't an independent test.
- **An approver can tick a warning without reading it.**

## Documents

[Discovery brief](docs/discovery-brief.md), [acceptance tests](docs/acceptance-tests.md), [handover guide](docs/handover-guide.md), [60-second demo script](docs/demo-script.md), [postmortem](docs/postmortem.md)

## License

[MIT](LICENSE). The Barlow typeface is under the [SIL Open Font License](public/fonts/OFL.txt). I built this with Claude Code: I set the requirements, the limits and what counted as done.
