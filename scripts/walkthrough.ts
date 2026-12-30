/**
 * Times a scripted browser on a local server, and counts what a person would have to do.
 *
 *   npm run walkthrough      with "npm run dev" in another terminal
 *
 * This is the speed of the product, not of a person: the script doesn't read or think.
 */
import { writeFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Page } from "@playwright/test";
import { freshRef, INTAKE } from "../test/intake.ts";
import { accessCode, ApiClient, isLocal } from "./client.ts";

const base = process.argv[2] ?? "http://localhost:8790";
if (!isLocal(base)) throw new Error("Only for a local server");
const RUNS = 5;
const browser = await chromium.launch(process.env["CI"] ? {} : { channel: "chrome" });
let address = 0;
const ip = () => `10.6.${(address += 1) >> 8}.${address & 255}`;
const api = async (role: string) => { const c = new ApiClient(base); c.ip = ip(); return c.signIn(role); };
const operator = await api("operator");
const approver = await api("approver");

async function open(role: string): Promise<Page> {
  const page = await (await browser.newContext({ baseURL: base })).newPage();
  await page.setExtraHTTPHeaders({ "CF-Connecting-IP": ip() });
  await page.goto("/");
  await page.getByLabel("Access code").fill(accessCode(base));
  await page.locator(`input[value=demo-${role}]`).check();
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("heading", { name: "Cases" }).waitFor();
  return page;
}
async function make(change: object, until: "new" | "pending" | "approved"): Promise<{ id: string; title: string }> {
  const title = `Walkthrough ${freshRef()} ${Math.random().toString(36).slice(2, 8)}`;
  const { id } = (await operator.post("cases", { ...INTAKE, shipmentRef: freshRef(), title, ...change })).body;
  if (until === "new") return { id, title };
  await operator.post(`cases/${id}/open`);
  const approval = (await operator.post(`cases/${id}/proposals`, { source: "rules" })).body.id;
  if (until === "approved") await approver.post(`approvals/${approval}/decision`, { decision: "approve", reason: "ok", token: (await approver.review(id, approval, "approve")).body.token });
  return { id, title };
}

/** Counts each action, so that the numbers in the report can't differ from what was done. */
class Hand {
  clicks = 0;
  fields = 0;
  readonly page: Page;
  constructor(page: Page) { this.page = page; }
  async click(role: "button" | "link" | "checkbox", name: string | RegExp): Promise<void> { this.clicks += 1; await this.page.getByRole(role, { name }).first().click(); }
  async type(label: string, text: string): Promise<void> { this.fields += 1; await this.page.getByLabel(label).fill(text); }
  see = (text: string | RegExp) => this.page.locator("main").getByText(text).first().waitFor();
}
const TASKS: { name: string; as: string; prepare: () => Promise<{ id: string; title: string }>; go: (hand: Hand, title: string) => Promise<void> }[] = [
  { name: "Open a new case and send the suggestion for approval", as: "operator", prepare: () => make({}, "new"), go: async (h, title) => {
    await h.click("link", title); await h.click("button", "Open the case"); await h.click("button", "Send for approval"); await h.see("Waiting for somebody else to decide");
  } },
  { name: "Review a proposal with two warnings and approve it", as: "approver", prepare: () => make({ wants: "replacement", warehouse: "warehouse-b" }, "pending"), go: async (h, title) => {
    await h.click("link", "Approvals"); await h.click("link", `Review ${title}`); await h.click("checkbox", /Can't be taken back/); await h.click("checkbox", /promises more/);
    await h.click("button", "Approve"); await h.type("Reason", "The evidence fits"); await h.click("button", "Confirm the approval"); await h.see(/^Approved\. An operator/);
  } },
  { name: "Notice that a proposal has no safe plan and reject it", as: "approver", prepare: () => make({ wants: "replacement", carrier: "carrier-4" }, "pending"), go: async (h, title) => {
    await h.click("link", "Approvals"); await h.see("No safe plan. Can only be rejected"); await h.click("link", `Review ${title}`); await h.click("button", "Reject");
    await h.type("Reason", "No safe plan"); await h.click("button", "Confirm the rejection"); await h.see(/^Rejected\. The case is open/);
  } },
  { name: "Run an approved fix and verify the audit log", as: "operator", prepare: () => make({}, "approved"), go: async (h, title) => {
    await h.click("link", title); await h.click("button", "Run the simulation"); await h.see("Every step was carried out once"); await h.click("link", "Audit log"); await h.click("button", "Verify the chain"); await h.see("The chain is intact");
  } },
];

const tasks = [];
for (const task of TASKS) {
  const page = await open(task.as);
  const seconds: number[] = [];
  let hand = new Hand(page);
  for (let run = 0; run < RUNS; run += 1) {
    const { title } = await task.prepare();
    await page.goto("/cases");
    await page.getByRole("heading", { name: "Cases" }).waitFor();
    hand = new Hand(page);
    const start = performance.now();
    await task.go(hand, title);
    seconds.push((performance.now() - start) / 1000);
  }
  seconds.sort((a, b) => a - b);
  const round = (s: number) => Number(s.toFixed(2));
  tasks.push({ task: task.name, as: task.as, runs: RUNS, medianSeconds: round(seconds[Math.floor(RUNS / 2)]!), slowestSeconds: round(seconds.at(-1)!), clicks: hand.clicks, fields: hand.fields });
  await page.close();
}

const sample = await make({}, "approved");
await operator.post(`cases/${sample.id}/run`);
const waiting = (await make({}, "pending")).id;
const approval = (await operator.get(`cases/${waiting}`)).body.approvals[0].id;
const severity: Record<string, number> = { critical: 0, serious: 0, moderate: 0, minor: 0 };
const screens = ["/cases", "/cases/new", `/cases/${sample.id}`, "/approvals", `/approvals/${approval}`, "/plans", "/contracts", "/audit", "/what-if"];
await Promise.all((["light", "dark"] as const).map(async (colorScheme) => {
  // An admin sees every control.
  const page = await open("admin");
  await page.emulateMedia({ colorScheme });
  for (const path of screens) {
    await page.goto(path);
    await page.getByRole("heading", { level: 1 }).waitFor();
    for (const v of (await new AxeBuilder({ page }).analyze()).violations) severity[v.impact ?? "minor"]! += v.nodes.length;
  }
}));
await browser.close();
const report = { about: "A scripted browser on a local server. No person took part, so there is no reading, thinking or finding time in it.", measuredAt: new Date().toISOString().slice(0, 10), tasks, accessibility: { tool: "axe-core", screens: screens.length, colorSchemes: 2, problems: severity } };
writeFileSync("results/walkthrough.json", `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 1));
