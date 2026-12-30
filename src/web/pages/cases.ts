import { CARRIER_INFO, WAREHOUSE_INFO } from "../../domain/playbook.ts";
import type { Case } from "../../domain/types.ts";
import { api, casePath, type CaseView } from "../api.ts";
import { action, field, h, messageOf, select } from "../dom.ts";
import type { App } from "../main.ts";
import { eventRow, evidence, flagList, heading, link, panel, planPanel, reasoning, runLog, status, table, verdict } from "../parts.ts";
import { FIX, money, OUTCOME, person, PHOTO, PROBLEM, STATUS, WANTS, when } from "../words.ts";

const FILTERS = ["all", "new", "open", "pending", "approved", "done", "needs_person"];

export async function casesPage(app: App): Promise<HTMLElement[]> {
  const cases = await api<Case[]>("GET", "cases");
  const list = h("div", {});
  const draw = (filter: string) => {
    const shown = cases.filter((c) => filter === "all" || c.status === filter);
    list.replaceChildren(shown.length === 0
      ? h("p", { class: "note" }, `No case is in the state "${STATUS[filter]}" right now.`)
      : table("Cases", ["Case", "What happened", "Problem", "Value", "State"], shown.map((c) => [
          c.origin === "seed" ? c.id : "Logged", link(`/cases/${c.id}`, c.title), PROBLEM[c.problem], h("span", { class: "num" }, money(c.valueCents)), status(c.status),
        ]), true));
    for (const button of filters.children) button.setAttribute("aria-pressed", String((button as HTMLElement).dataset["filter"] === filter));
  };
  const filters = h("div", { class: "filters", role: "group", "aria-label": "Show cases by state" }, FILTERS.map((f) => {
    const count = f === "all" ? cases.length : cases.filter((c) => c.status === f).length;
    return h("button", { type: "button", "data-filter": f, click: () => draw(f) }, `${f === "all" ? "All" : STATUS[f]} ${count}`);
  }));
  draw("all");
  return [
    heading("Cases", app.may("operator", "admin") ? h("span", { class: "push" }, link("/cases/new", "Log a case")) : null),
    filters, list,
    ...(app.may("admin") ? [resetPart(app)] : []),
  ];
}

function resetPart(app: App): HTMLElement {
  const dialog: HTMLDialogElement = h("dialog", { "aria-labelledby": "reset-title" },
    h("h2", { id: "reset-title" }, "Reset the demo?"),
    h("p", {}, "The 12 invented cases go back to New. Logged cases disappear. The audit log stays, with a record of this reset."),
    h("div", { class: "row" }, action("Reset the demo", async () => {
      await api("POST", "reset");
      dialog.close();
      await app.refresh("The demo is reset.");
    }, "stop"), h("button", { type: "button", click: (): void => dialog.close() }, "Keep everything")));
  return h("div", {}, h("button", { type: "button", click: () => dialog.showModal() }, "Reset the demo"), dialog);
}

export async function casePage(app: App, id: string): Promise<HTMLElement[]> {
  const view = await api<CaseView>("GET", casePath(id));
  const { item, suggestion, approvals, executions, history } = view;
  const operates = app.may("operator", "admin");
  const latest = approvals[0];
  const current = suggestion ?? (["new", "open"].includes(item.status) ? undefined : latest);
  const run = executions[0];

  const next: HTMLElement[] = [];
  if (item.status === "new") next.push(h("p", {}, "Nobody has looked at this case yet."));
  if (item.status === "new" && operates) next.push(action("Open the case", async () => { await api("POST", casePath(id, "/open")); await app.refresh("The case is open."); }, "main"));
  if (item.status === "open" && operates) next.push(...proposeActions(app, item));
  if (item.status === "pending" && latest) {
    next.push(h("p", {}, `Proposed by ${person(latest.proposedBy)} on ${when(latest.proposedAt)}. Waiting for somebody else to decide.`));
    if (app.may("approver", "admin")) next.push(h("p", {}, link(`/approvals/${latest.id}`, "Review this proposal")));
  }
  if (item.status === "approved" && latest) {
    next.push(h("p", { class: "note clear" }, `Approved by ${person(latest.decidedBy ?? "")}: ${latest.decisionReason}`));
    if (operates) next.push(action("Run the simulation", async () => { await api("POST", casePath(id, "/run")); await app.refresh("The simulated run has ended."); }, "main"));
  }
  if (!operates && ["new", "open", "approved"].includes(item.status)) next.push(h("p", { class: "quiet" }, "An operator does the next step."));

  return [
    heading(item.title, status(item.status), h("span", { class: "quiet" }, item.origin === "seed" ? item.id : "Logged in this demo")),
    run ? panel("Simulated run", h("p", { class: `note ${run.outcome === "committed" ? "clear" : "warn"}` }, OUTCOME[run.outcome]), runLog(run.log), h("p", { class: "quiet" }, "Simulated. Nothing was sent to any system."), ["done", "needs_person"].includes(item.status) ? link("/what-if", "Try what else could have happened") : null) : null,
    h("div", { class: "two" }, evidence(item),
      h("div", { class: "column" }, panel(suggestion ? "What the rules agent suggests" : current ? "The proposed fix" : "Next step",
        current ? [verdict(current), reasoning(current), flagList(current.flags)] : null, next), current ? planPanel(current.plan) : null)),
    approvals.length > (current === latest ? 1 : 0) ? panel("Earlier proposals", h("ul", { class: "log" }, approvals.filter((a) => a !== current).map((a) => h("li", {}, `${FIX[a.resolution]}${a.amountCents ? ` ${money(a.amountCents)}` : ""}, ${a.status}${a.decidedBy ? ` by ${person(a.decidedBy)}: ${a.decisionReason}` : ""}`)))) : null,
    panel("History", history.length === 0 ? h("p", {}, "Nothing has happened yet.") : table("History of this case", ["No.", "Time", "Who", "What", "Detail"], history.map(eventRow), true)),
  ].filter((part): part is HTMLElement => part !== null);
}

function proposeActions(app: App, item: Case): HTMLElement[] {
  const send = async (body: object) => { await api("POST", casePath(item.id, "/proposals"), body); await app.refresh("Sent for approval."); };
  const fix = select("resolution", Object.entries(FIX));
  const amount = h("input", { type: "number", name: "amount", min: "0", step: "0.01", value: "0", inputmode: "decimal" });
  const reason = h("input", { name: "reason", maxlength: 200, required: true });
  return [
    action("Send for approval", () => send({ source: "rules" }), "main"),
    ...(app.session.modelAvailable ? [action("Ask the language model instead", () => send({ source: "deepseek" }))] : []),
    h("details", {}, h("summary", {}, "Propose another fix"), h("div", { class: "field" },
      field("Fix", fix), field("Amount in dollars", amount, `For a refund or credit, up to ${money(item.valueCents)}. Otherwise 0.`), field("Reason", reason, "At most 200 characters."),
      action("Send this fix for approval", () => send({ source: "person", resolution: fix.value, amountCents: Math.round(Number(amount.value) * 100), reason: reason.value })))),
  ];
}

export async function newCasePage(app: App): Promise<HTMLElement[]> {
  if (!app.may("operator", "admin")) return [heading("Log a case"), h("p", { class: "note" }, "Only an operator or an admin can log a case.")];
  const text = (name: string, label: string, max: number, hint?: string) => field(label, h("input", { name, maxlength: max, required: true }), hint);
  const long = (name: string, label: string) => field(label, h("textarea", { name, maxlength: 600, required: true }), undefined, true);
  const number = (name: string, label: string, value: number, step = 1, hint?: string) => field(label, h("input", { name, type: "number", min: 0, step, value, required: true }), hint);
  const pick = (name: string, label: string, options: [string, string][]) => field(label, select(name, options));
  const yes: [string, string][] = [["yes", "Yes"], ["no", "No"]];
  const problem = h("div", { role: "alert" });
  const form = h("form", { class: "panel" },
    h("p", { class: "note" }, "Use invented details only. Everybody with the access code can read them."),
    h("div", { class: "fields" },
      text("title", "Short title", 80), text("shipmentRef", "Shipment", 12, "Like SHP-4401"), text("customerRef", "Customer", 12, "Like CUS-201"),
      pick("problem", "Problem", Object.entries(PROBLEM)), pick("wants", "Customer wants", Object.entries(WANTS)), pick("inStock", "In stock", yes), pick("accountsAgree", "Do the accounts agree?", yes),
      number("units", "Units", 1), number("damagedUnits", "Damaged units", 1), number("value", "Value in dollars", 100, 0.01), number("freight", "Freight charge in dollars", 20, 0.01),
      pick("carrier", "Carrier", Object.entries(CARRIER_INFO).map(([k, v]) => [k, `${v.name}. ${v.about}`])), pick("warehouse", "Warehouse", Object.entries(WAREHOUSE_INFO).map(([k, v]) => [k, `${v.name}. ${v.about}`])),
      pick("photo", "Photo", Object.entries(PHOTO)), long("customerNote", "Customer's note"), long("driverNote", "Driver's note"), long("photoNote", "What the photo shows")),
    problem, h("div", {}, h("button", { class: "main" }, "Log the case")));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const get = (name: string) => String(data.get(name));
    try {
      const { id } = await api<{ id: string }>("POST", "cases", {
        ...Object.fromEntries(["title", "shipmentRef", "customerRef", "problem", "wants", "carrier", "warehouse", "photo", "customerNote", "driverNote", "photoNote"].map((k) => [k, get(k)])),
        inStock: get("inStock") === "yes", accountsAgree: get("accountsAgree") === "yes", units: Number(get("units")), damagedUnits: Number(get("damagedUnits")),
        valueCents: Math.round(Number(get("value")) * 100), freightCents: Math.round(Number(get("freight")) * 100),
      });
      await app.go(`/cases/${id}`, "The case is logged.");
    } catch (error) {
      problem.replaceChildren(h("p", { class: "note stop" }, `${messageOf(error)} Check the shipment and customer numbers, and that there aren't more damaged units than units.`));
    }
  });
  return [heading("Log a case"), form];
}

