import { flagsFor } from "../../domain/flags.ts";
import { toModel } from "../../domain/plans.ts";
import { CARRIER_INFO, planKey, WAREHOUSE_INFO } from "../../domain/playbook.ts";
import type { Case, Fault, FaultKind, Resolution, RunLine } from "../../domain/types.ts";
import { walk, type Walk } from "../../domain/walk.ts";
import { api, casePath, type CaseView, type Reference } from "../api.ts";
import { field, h, select } from "../dom.ts";
import type { App } from "../main.ts";
import { flagList, heading, link, panel, runLog } from "../parts.ts";
import { FAULT, FIX, HARM, OUTCOME, stepName } from "../words.ts";

const firstDifference = (a: readonly RunLine[], b: readonly RunLine[]) => b.findIndex((line, i) => line.step !== a[i]?.step || line.action !== a[i]?.action);

/** Everything on this page is worked out in the browser. It only reads, so it can't change a record. */
export async function whatIfPage(_app: App): Promise<HTMLElement[]> {
  const cases = (await api<Case[]>("GET", "cases")).filter((c) => c.status === "done" || c.status === "needs_person");
  const intro = [heading("What if"), h("p", { class: "note" }, h("strong", {}, "Simulated in your browser. "), "Nothing on this page is saved or sent.")];
  if (cases.length === 0) return [...intro, h("p", {}, "This page starts from a case that has been run. There is none yet. ", link("/cases", "Take a case through approval and run it"))];
  const { plans, mismatches } = await api<Reference>("GET", "reference");
  const contradictedTools = new Set(mismatches.filter((m) => m.kind === "contradicted" && m.hint === "idempotentHint").map((m) => `${m.server} ${m.tool}`));

  const which = select("case", cases.map((c) => [c.id, c.title] as const));
  const decision = select("decision", [["same", "As it was decided"], ["reject", "Rejected instead"], ...Object.entries(FIX).map(([k, v]) => [k, `Another fix: ${v}`] as const)]);
  const carrier = select("carrier", [["same", "As recorded"], ...Object.entries(CARRIER_INFO).map(([k, v]) => [k, `${v.name}. ${v.about}`] as const)]);
  const warehouse = select("warehouse", [["same", "As recorded"], ...Object.entries(WAREHOUSE_INFO).map(([k, v]) => [k, `${v.name}. ${v.about}`] as const)]);
  const step = h("select", { name: "step" });
  const event = h("select", { name: "event" });
  const output = h("div", { class: "column" });
  let view = await api<CaseView>("GET", casePath(cases[0]!.id));

  const forked = (): { item: Case; resolution: Resolution } => {
    const recorded = view.approvals.find((a) => a.id === view.executions[0]?.approvalId)!;
    const item = { ...view.item, carrier: carrier.value === "same" ? view.item.carrier : carrier.value, warehouse: warehouse.value === "same" ? view.item.warehouse : warehouse.value } as Case;
    return { item, resolution: decision.value === "same" || decision.value === "reject" ? recorded.resolution : (decision.value as Resolution) };
  };
  const planOf = () => { const { item, resolution } = forked(); return plans.find((p) => p.key === planKey(resolution, item.carrier, item.warehouse))!; };
  const refill = (control: HTMLSelectElement, options: (readonly [string, string])[]) => {
    const old = control.value;
    control.replaceChildren(...options.map(([value, text]) => h("option", { value }, text)));
    if (options.some(([value]) => value === old)) control.value = old;
  };
  const options = () => {
    const plan = planOf();
    refill(step, plan.steps.map((s) => [s.id, stepName(s.id)] as const));
    const caps = plan.steps.find((s) => s.id === step.value)!.caps;
    const kinds: FaultKind[] = ["lost", "never", "refused", "repeat", ...(caps.raceUnsafe ? ["collide" as const] : []), ...(caps.early ? ["notice" as const] : [])];
    refill(event, [["none", FAULT["none"]!], ...kinds.map((k) => [k, FAULT[k]!] as const)]);
  };
  const outcome = (title: string, result: Walk, recorded: readonly RunLine[]) => panel(title,
    result.broken.length > 0
      ? h("div", { class: "note stop" }, h("strong", {}, "Harm: "), result.broken.map((b) => `${HARM[b.rule] ?? b.rule}${b.step ? ` (${stepName(b.step).toLowerCase()})` : ""}`).join(". "), ".")
      : h("p", { class: "note clear" }, `No harm. ${OUTCOME[result.outcome]}`),
    event.value !== "none" && !result.faultHappened ? h("p", {}, "The safeguards left no room for this event.") : null,
    runLog(result.log, firstDifference(recorded, result.log)));
  const draw = () => {
    options();
    if (decision.value === "reject") {
      output.replaceChildren(panel("Rejected instead", h("p", {}, "Nothing runs, and the case goes back to the operator. The steps below were recorded, and none of them would have happened."), runLog(view.executions[0]!.log)));
      return;
    }
    const { item, resolution } = forked();
    const plan = planOf();
    const fault: Fault | null = event.value === "none" ? null : { step: step.value, kind: event.value as FaultKind };
    const recorded = view.executions[0]!;
    const usual = view.approvals.find((a) => a.id === recorded.approvalId)!;
    const changedFix = decision.value !== "same";
    const amountCents = !changedFix ? usual.amountCents : resolution === "refund" || resolution === "credit" ? item.valueCents : 0;
    const flags = flagsFor({ item, plan, proposal: { ...usual, resolution, amountCents }, alreadyCompensated: false, contradictedTools });
    const unsafe = plan.status === "no safe plan";
    output.replaceChildren(
      h("div", { class: "two" }, panel("What was recorded", h("p", { class: "note" }, OUTCOME[recorded.outcome]), runLog(recorded.log)),
        panel("What an approver would see", changedFix && amountCents > 0 ? h("p", { class: "quiet" }, "Assumes the full value of the case.") : null, flagList(flags))),
      h("div", { class: "two" }, outcome("Steps as written, no safeguards", walk(toModel(plan, "given"), fault), recorded.log),
        unsafe ? panel("With the workbench", h("p", { class: "note stop" }, "It doesn't start. There is no safe plan, so nobody can approve it."))
          : outcome("With the workbench's plan", walk(toModel(plan, "steps"), fault), recorded.log)));
  };
  which.addEventListener("change", async () => { view = await api<CaseView>("GET", casePath(which.value)); draw(); });
  for (const control of [decision, carrier, warehouse, step, event]) control.addEventListener("change", draw);
  draw();
  return [
    ...intro,
    h("div", { class: "panel" }, h("div", { class: "fields" }, field("Start from this case", which), field("The decision", decision), field("Carrier", carrier, "Matters only for a reshipment."), field("Warehouse", warehouse, "Matters only for a reshipment."),
      field("At this step", step), field("This happens", event))),
    output,
    h("p", { class: "quiet" }, "Each run is one path through the model that checked the plan. People outside always react at once, which is the worst case."),
  ];
}
