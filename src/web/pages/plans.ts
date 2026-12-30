import { CARRIER_INFO, planKey, WAREHOUSE_INFO } from "../../domain/playbook.ts";
import type { Carrier, Resolution, Warehouse } from "../../domain/types.ts";
import { api, type Reference } from "../api.ts";
import { field, h, select } from "../dom.ts";
import type { App } from "../main.ts";
import { heading, panel, repairs, route, sayReason } from "../parts.ts";
import { FIX } from "../words.ts";

export async function plansPage(_app: App): Promise<HTMLElement[]> {
  const { plans } = await api<Reference>("GET", "reference");
  const fix = select("fix", Object.entries(FIX), "reship");
  const carrier = select("carrier", Object.entries(CARRIER_INFO).map(([k, v]) => [k, `${v.name}. ${v.about}`] as const));
  const warehouse = select("warehouse", Object.entries(WAREHOUSE_INFO).map(([k, v]) => [k, `${v.name}. ${v.about}`] as const));
  const result = h("div", { class: "two" });
  const why = h("div", {});
  const summary = h("p", { role: "status" });
  const draw = () => {
    const reship = fix.value === "reship";
    carrier.disabled = warehouse.disabled = !reship;
    const plan = plans.find((p) => p.key === planKey(fix.value as Resolution, carrier.value as Carrier, warehouse.value as Warehouse))!;
    const unsafe = plan.status === "no safe plan";
    summary.className = `note ${unsafe ? "stop" : "clear"}`;
    summary.textContent = unsafe ? `No safe plan. ${sayReason(plan)} The workbench doesn't allow anybody to approve it.` : `Repaired with ${plan.repairs.length} changes. The checker then found no way in which it goes wrong, in ${plan.states.toLocaleString("en-US")} states.`;
    result.replaceChildren(panel("As written", route(plan.given, false)), panel(unsafe ? "The last attempt" : "After the repair", route(plan.steps, true)));
    why.replaceChildren(panel("What was changed, and why", repairs(plan)));
  };
  for (const control of [fix, carrier, warehouse]) control.addEventListener("change", draw);
  draw();
  return [
    heading("Plans"),
    h("p", {}, "Each fix is a short list of steps in different systems. A checker looks for a way in which they go wrong, repairs the plan, and looks again."),
    h("div", { class: "fields" }, field("Fix", fix), field("Carrier", carrier, "Matters only for a reshipment."), field("Warehouse", warehouse, "Matters only for a reshipment.")),
    summary, result, why,
    h("p", { class: "quiet" }, "The check is bounded: two attempts for each step, one repeat by the agent, and a fixed number of requests. It is not a proof."),
  ];
}
