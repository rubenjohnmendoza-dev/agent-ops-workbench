# Screens and states

One layout: navigation on the left, the page on the right, and a permanent line that says that all data is invented and all runs are simulated.

## Sign in

```
Agent Ops Workbench                      Demo. Invented data.
Access code  [______________]
Who are you? ( ) Mara Quill, viewer     reads everything
             ( ) Theo Brandt, operator  proposes fixes
             ( ) Ines Varga, approver   decides
             ( ) Sam Okoro, admin       does both, but never for the same case
[Sign in]
```

States: wrong code, too many attempts with the time to wait, demo closed.

## Cases

```
Cases      [All] [New] [Open] [Waiting] [Approved] [Closed]
NW-1001  Two of six cartons crushed      Damaged   $480.00   New
NW-1004  Sent with Quayside Express      Lost      $1,260.00 Waiting   2 warnings
[Log a case]   operator and admin
```

States: loading, empty filter, error with a retry button.

## One case

```
NW-1004  Lost parcel                                      Open
EVIDENCE                    | WHAT THE AGENT SUGGESTS
Customer note  "…"          | Reship     no payment
Driver note    "…"          | Rule: lost, in stock, replacement wanted
Photo          [drawing]    | Warnings: ! No safe plan
Facts          table        | [Send for approval] [Choose another fix]
PLAN    steps in order, safeguards, repairs
HISTORY audit events of this case
```

States: new (one button: Open case), open, waiting, approved (Run simulation), closed, needs a person. A viewer sees everything and no buttons.

## Approval inbox

```
Waiting for a decision: 2
NW-1001 Reship … proposed by Theo Brandt, 12 minutes ago   [Review]
```

Reviewing is on one page, in three steps:

1. **Read:** evidence, suggestion, plan and warnings.
2. **Choose:** tick every warning, then *Approve* or *Reject*. Approve isn't offered if there is no safe plan.
3. **Confirm:** a one-time token appears with its expiry time. Give a reason and confirm. *Go back* leaves everything unchanged.

States: your own proposal (no buttons, with the reason), token expired, warnings changed, already decided by somebody else.

## Contract catalog

A table of 48 tools, with filters for name and official servers. Columns: idempotency key, lookup, undo, seen by outsiders, duplicate on retry, race. Above it: the hints that the measurements contradict.

## Plans

Pick a fix, a carrier and a warehouse. See the steps as written, what goes wrong, each repair with its counterexample, and the final order. Or the reason why no safe plan exists.

## Audit log

Table of events, *Verify chain* with a plain result, *Export JSON*.

## What if

```
SIMULATED. Nothing here is saved.
Case [NW-1002 v]   Change step [2 Ship v]   What happens [The answer is lost v]
Also change: carrier [as recorded v]
What was recorded  | What would happen, as written | with safeguards
```

## Accessibility

- Everything works with a keyboard. Focus is visible and moves to the page heading after navigation.
- Status is never shown by colour alone.
- Every field has a label. Errors are announced, and linked to the field.
- Text contrast is at least 4.5 to 1, in light and dark mode.
- It works at 320 pixels wide and with reduced motion.
