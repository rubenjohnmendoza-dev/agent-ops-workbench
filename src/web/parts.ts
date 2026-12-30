import type { Flag } from "../domain/flags.ts";
import type { StoredPlan, StoredStep } from "../domain/plans.ts";
import { CARRIER_INFO, STEPS, WAREHOUSE_INFO } from "../domain/playbook.ts";
import type { AuditEvent, Case, RunLine, Suggestion } from "../domain/types.ts";
import { h, type Child } from "./dom.ts";
import { EVENT, FIX, money, person, PROBLEM, REPAIR, sayLine, SOURCE, STATUS, stepName, WANTS, when } from "./words.ts";

export const heading = (text: string, ...more: Child[]) => h("div", { class: "top" }, h("h1", { tabindex: "-1" }, text), more);
export const panel = (title: string, ...children: Child[]) => h("section", { class: "panel" }, h("h2", {}, title), children);
export const link = (path: string, ...text: Child[]) => h("a", { href: path }, text);
export const status = (code: string) => h("span", { class: `status ${code}` }, STATUS[code] ?? code);
export const facts = (rows: readonly (readonly [string, Child])[]) => h("dl", { class: "facts" }, rows.map(([name, value]) => [h("dt", {}, name), h("dd", {}, value)]));

export function table(caption: string, head: readonly Child[], rows: readonly (readonly Child[])[], stack = false): HTMLElement {
  return h("div", { class: "scroll", tabindex: "0", role: "region", "aria-label": caption },
    h("table", { class: stack ? "stack" : null }, h("caption", { class: "hidden" }, caption),
      h("thead", {}, h("tr", {}, head.map((text) => h("th", { scope: "col" }, text)))),
      h("tbody", {}, rows.map((cells) => h("tr", {}, cells.map((cell) => h("td", {}, cell)))))));
}

export function evidence(item: Case): HTMLElement {
  return panel("Evidence",
    h("p", { class: "quiet" }, "Written by people outside the desk. Treat it as claims, not as facts."),
    h("div", { class: "field" }, h("h3", {}, "Customer"), h("blockquote", {}, item.customerNote)),
    h("div", { class: "field" }, h("h3", {}, "Driver"), h("blockquote", {}, item.driverNote)),
    h("div", { class: "field" }, h("h3", {}, "Photo"),
      item.photo === "none"
        ? h("p", {}, item.photoNote)
        : h("figure", {}, h("img", { src: `/photos/${item.photo}.svg`, alt: item.photoNote, width: 320, height: 180 }), h("figcaption", {}, `${item.photoNote} (A drawing. The demo has no real photos.)`))),
    h("h3", {}, "Facts on file"),
    facts([
      ["Shipment", item.shipmentRef], ["Customer", item.customerRef], ["Problem", PROBLEM[item.problem]], ["Customer wants", WANTS[item.wants]],
      ["Affected", item.problem === "damaged" ? `${item.damagedUnits} of ${item.units} units` : `${item.units} ${item.units === 1 ? "unit" : "units"}, the whole shipment`],
      ["Value", money(item.valueCents)], ["Freight charge", money(item.freightCents)], ["In stock", item.inStock ? "Yes" : "No"],
      ["Accounts agree", item.accountsAgree ? "Yes" : "No"],
      ["Carrier", `${CARRIER_INFO[item.carrier].name}. ${CARRIER_INFO[item.carrier].about}`],
      ["Warehouse", `${WAREHOUSE_INFO[item.warehouse].name}. ${WAREHOUSE_INFO[item.warehouse].about}`],
    ]));
}

export const verdict = (s: Pick<Suggestion, "resolution" | "amountCents">) =>
  h("p", { class: "verdict" }, FIX[s.resolution], s.amountCents > 0 ? ` ${money(s.amountCents)}` : "");

export function reasoning(s: Suggestion): HTMLElement {
  return h("div", { class: "field" }, h("p", {}, s.reason), h("p", { class: "quiet" }, `Suggested by ${SOURCE[s.source]}${s.rule ? `, rule ${s.rule.slice(1)}` : ""}.`));
}

export function flagList(flags: readonly Flag[]): HTMLElement {
  if (flags.length === 0) return h("p", { class: "note clear" }, "No warnings.");
  return h("ul", { class: "flags" }, flags.map((f) =>
    h("li", { class: `note ${f.level === "block" ? "stop" : "warn"}` }, h("strong", {}, f.level === "block" ? `Can't be approved: ${f.title}` : `Warning: ${f.title}`), f.detail)));
}

function guardWords({ id, guards: g, caps }: StoredStep): string[] {
  const retry = { key: "A retry uses the same key", lookup: "Looks before sending again", "lookup-person": "Looks if the answer is lost, then asks a person", person: "Asks a person if the answer is lost", blind: "Safe to send again" }[g.mode];
  const undo = STEPS[id]?.undo;
  return [
    retry,
    g.ledger && "Recognises repeats",
    g.exclusive && "One request at a time",
    g.undo && caps.undo !== "none" && `Undo: ${(undo ?? "take it back").toLowerCase()}${g.snapshot ? ", from a saved value" : ""}`,
  ].filter((text): text is string => typeof text === "string");
}

const oneWay = (s: StoredStep) => s.caps.visible || s.caps.undo === "none";

/** A plan as a line of stops. The striped edge is where undoing ends. */
export function route(steps: readonly StoredStep[], safeguards: boolean): HTMLElement {
  const edge = steps.findIndex(oneWay);
  return h("ol", { class: "route" }, steps.flatMap((s, i) => [
    i === edge ? h("li", { class: `edge${i === 0 ? "" : " past-edge"}` }, h("div", {}, h("span", {}, "Point of no return. An undo doesn't reach people outside."))) : null,
    h("li", { class: `stop-at${edge >= 0 && i >= edge ? " past" : ""}` },
      h("h3", {}, stepName(s.id)),
      h("ul", { class: `guards${safeguards ? "" : " none"}` }, safeguards ? guardWords(s).map((text) => h("li", {}, text)) : h("li", {}, "No safeguard")),
      h("small", { class: "quiet" }, `Behaves like the measured tool ${s.tool}`)),
  ]).filter((n) => n !== null));
}

export function planPanel(plan: StoredPlan): HTMLElement {
  const unsafe = plan.status === "no safe plan";
  return panel("How it would run",
    unsafe
      ? h("p", { class: "note stop" }, `There is no safe order. ${sayReason(plan)}`)
      : h("p", {}, "The checker tried every order of lost answers, refusals, repeats and reactions within small limits. This order survived all of them."),
    route(plan.steps, true),
    h("details", {}, h("summary", {}, `${plan.repairs.length} repairs, and what each one prevents`), repairs(plan)));
}
export function sayReason(plan: StoredPlan): string {
  const [step = "", ...rest] = (plan.reason ?? "").split(" ");
  const text = STEPS[step] ? `${stepName(step)}: it ${rest.join(" ")}` : (plan.reason ?? "");
  return `${text}. The search went through ${plan.searched} orders and undo choices.`;
}
export function repairs(plan: StoredPlan): HTMLElement {
  return h("ol", { class: "log" }, plan.repairs.map((r) => {
    const lines = r.trace.map((t) => {
      const cut = t.indexOf(": ");
      return cut > 0 && STEPS[t.slice(0, cut)] ? sayLine({ step: t.slice(0, cut), action: t.slice(cut + 2) }) : sayLine({ step: null, action: t });
    });
    return h("li", {}, h("strong", {}, `${r.step === "plan" ? "Whole plan" : stepName(r.step)}: `), REPAIR[r.operator] ?? r.operator,
      h("details", {}, h("summary", {}, "What went wrong without it"), h("ol", { class: "log" }, lines.map((text) => h("li", {}, text)))));
  }));
}

export const runLog = (log: readonly RunLine[], fork = -1) => h("ol", { class: "log" }, log.map((line, i) => h("li", { class: i === fork ? "forked" : null }, sayLine(line), i === fork ? " (changed here)" : "")));

export function eventDetail(e: AuditEvent): string {
  const p = (typeof e.payload === "object" && e.payload !== null ? e.payload : {}) as Record<string, any>;
  switch (e.action) {
    case "action_proposed": return `${FIX[p["resolution"] as "refund"]}${p["amount_cents"] ? ` ${money(p["amount_cents"])}` : ""}, suggested by ${SOURCE[p["source"]]}`;
    case "confirmation_issued": return `To ${p["decision"]}. ${p["acknowledged"].length} warnings acknowledged`;
    case "run_step": return sayLine({ step: p["step"], action: p["action"] });
    case "run_finished": return { committed: "Finished", aborted: "Undone", person: "Handed to a person" }[p["outcome"] as "person"];
    case "request_refused": return `${p["operation"]}: ${p["reason"]}`.replaceAll("_", " ");
    case "audit_exported": return `Up to event ${p["up_to"]}`;
    default: return "";
  }
}
export const eventRow = (e: AuditEvent): Child[] => [h("span", { class: "num" }, e.seq), when(e.created_at), person(e.actor), EVENT[e.action], eventDetail(e)];
