import type { Caps } from "../vendor/exogenous/caps.ts";
import type { Guards, PlanModel, PlanStep } from "../vendor/exogenous/model.ts";
import { bare, repair } from "../vendor/exogenous/repair.ts";
import { canonicalJson, sha256Hex } from "../vendor/gatekeeper/audit.ts";
import { allPlaybooks, callBudget, toTaskSteps } from "./playbook.ts";
import type { JsonValue } from "./types.ts";

export interface StoredStep {
  readonly id: string;
  /** The probed tool whose contract this step borrows. */
  readonly tool: string;
  readonly caps: Caps;
  readonly guards: Guards;
}
export interface Repair {
  readonly operator: string;
  readonly step: string;
  readonly because: string;
  /** The shortest way in which the plan went wrong before this repair. */
  readonly trace: readonly string[];
}
export interface StoredPlan {
  readonly key: string;
  readonly status: "safe as given" | "repaired" | "no safe plan";
  /** The steps in the order in which they were written, without safeguards. */
  readonly given: readonly StoredStep[];
  /** The checked order with its safeguards. For "no safe plan", the last attempt. */
  readonly steps: readonly StoredStep[];
  readonly budget: number;
  readonly cap: boolean;
  readonly repairs: readonly Repair[];
  readonly reason: string | null;
  /** How many orders and choices of undo the full search tried. Only for "no safe plan". */
  readonly searched: number | null;
  readonly states: number;
  readonly hash: string;
}

/** Slow: up to a quarter of a second for a plan. Runs before deployment, never in a request. */
export async function computePlans(table: Readonly<Record<string, Caps>>): Promise<StoredPlan[]> {
  return Promise.all(
    allPlaybooks().map(async ({ key, steps }) => {
      const tools = new Map(steps.map((s) => [s.id, s.tool]));
      const task = { steps: toTaskSteps(steps, table), budget: callBudget(steps.length) };
      const result = repair(task);
      const store = (s: PlanStep): StoredStep => ({ id: s.id, tool: tools.get(s.id)!, caps: s.caps, guards: s.guards });
      const plan = {
        key,
        status: result.status,
        given: task.steps.map((s) => store({ id: s.id, caps: s.caps, guards: bare() })),
        steps: result.plan.steps.map(store),
        budget: result.plan.budget,
        cap: result.plan.cap,
        repairs: result.applied.map(({ operator, step, because, trace }) => ({ operator, step, because, trace })),
        reason: result.reason ?? null,
        searched: result.tried ?? null,
        states: result.verdict.states,
      };
      return { ...plan, hash: await sha256Hex(canonicalJson(plan as unknown as JsonValue)) };
    }),
  );
}

export function toModel(plan: StoredPlan, which: "given" | "steps"): PlanModel {
  const cap = which === "steps" && plan.cap;
  return { budget: plan.budget, cap, steps: plan[which].map(({ id, caps, guards }) => ({ id, caps, guards })) };
}
