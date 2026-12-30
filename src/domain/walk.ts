import { INVARIANTS, initial, successors, type Next, type PlanModel, type S } from "../vendor/exogenous/model.ts";
import type { Fault, FaultKind, Outcome, RunLine } from "./types.ts";

/**
 * A simulated run: one path through the same state machine that the plan was checked with. So a
 * run can't do anything that the checker didn't consider.
 */
export interface Walk {
  readonly log: RunLine[];
  readonly outcome: Outcome;
  /** Rules that were broken on the way, with the step. */
  readonly broken: { readonly rule: string; readonly step: string | null }[];
  /** False if the plan's safeguards left no room for the fault. */
  readonly faultHappened: boolean;
}

const FAULT_ACTIONS: Readonly<Record<FaultKind, string>> = {
  lost: "Send: works, answer lost",
  never: "Send: never arrives",
  refused: "Send: refused",
  repeat: "The agent repeats the step",
  collide: "Send: another call collides, and the effect is lost",
  notice: "Send: only the notice goes out",
};

/**
 * What happens when nothing else goes wrong, best first. Outsiders react at once, because that is
 * the worst case for an undo.
 */
const NORMAL = [
  "Somebody outside reacts",
  "Send: works",
  "Look: it is there",
  "Send again with the same key: recognised",
  "Send again: works",
  "Send again: answers with an error, although it had worked",
  "Undo: works",
  "Nothing to undo here",
  "Close the plan as undone",
  "Finish",
  "Hand over: nobody knows if it happened",
  "Hand over: no calls left",
  "Hand over: the undo is unclear",
  "A person approves",
];

const OUTCOMES: Partial<Record<S["phase"], Outcome>> = { committed: "committed", aborted: "aborted", person: "person" };

export function walk(plan: PlanModel, fault: Fault | null): Walk {
  const log: RunLine[] = [];
  const broken = new Map<string, { rule: string; step: string | null }>();
  const name = (step: number) => plan.steps[step - 1]?.id ?? null;
  // The case has been approved by a person, and that covers every step of the plan.
  let state: S = { ...initial(plan), appr: plan.steps.map(() => true) };
  let waiting = fault;

  for (;;) {
    const next = successors(state, plan);
    if (next.length === 0) break;
    const wanted = waiting
      ? next.find((n) => name(n.step) === waiting!.step && n.action === FAULT_ACTIONS[waiting!.kind])
      : undefined;
    if (wanted) waiting = null;
    const chosen: Next | undefined =
      wanted ?? NORMAL.map((action) => next.find((n) => n.action === action)).find((n) => n !== undefined);
    if (!chosen) break;
    log.push({ step: name(chosen.step), action: chosen.action });
    state = chosen.s;
    for (const [rule, find] of Object.entries(INVARIANTS)) {
      const at = find(state, plan);
      if (at >= 0 && !broken.has(rule)) broken.set(rule, { rule, step: name(at) });
    }
  }
  return { log, outcome: OUTCOMES[state.phase] ?? "person", broken: [...broken.values()], faultHappened: waiting === null };
}
