# Discovery brief

**Northwind Freight is fictional.** I invented the company, its people, its cases and its amounts. No user was interviewed. This brief states assumptions, so that they can be checked with a real team later.

## The team

An exception desk at a freight company. When a delivery goes wrong, a coordinator picks one of four fixes: **refund**, **reship**, **credit** or **hold**. A shift lead has to agree before money or goods move.

## The assumed pain

| What happens | Why it hurts |
|---|---|
| The same few problems come back every day | People repeat the same reading and typing |
| Approvals happen in chat | Later, nobody can show who agreed to what |
| A lead sees the fix, but not what could go wrong while it is carried out | They approve a shipment that can't be recalled, or a refund that might be sent twice |
| Notes come from customers | A note can contain text that tries to steer an AI assistant |

## What the product does

1. A case arrives with a customer note, a driver note and a photo.
2. A coordinator opens it. An agent suggests a fix. By default the agent is a fixed set of rules.
3. A shift lead sees the evidence, the suggestion, the risks of the systems involved, and the order in which the steps will run.
4. The lead approves or rejects with a one-time token. Nobody can approve their own proposal.
5. The fix is **simulated**. No money or goods move.
6. Every step goes into an audit log that shows if anyone changes it.

## What counts as success

These are checks on the product, not business results. How each is measured is in the [metrics plan](metrics-plan.md).

| Goal | Target |
|---|---|
| Requests that try to get around the approval, and succeed | 0 |
| Changes and refused requests with no audit event | 0 |
| Cases whose suggestion changes because of text in the evidence, with the rules agent | 0 |
| A fix that has no safe order can be approved | Never |
| Safe fixes that the product refuses | Counted and published, whatever the number |
| Critical accessibility problems found by an automated check | 0 |

## Out of scope

- Real payments, carriers or customer systems
- Real sign-in. The demo uses a shared access code, and whoever has it can be anyone
- Time or money saved. There is no real team, so there is no baseline and no claim
- More than one company, email, notifications and mobile apps
- New research. The risk data, plan repair and audit design come from my earlier projects
