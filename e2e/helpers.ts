import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { freshRef, INTAKE } from "../test/intake.ts";

/** From npm run access-code:local. */
export const localCode = () => /DEMO_ACCESS_CODE="([^"]+)"/.exec(readFileSync(".dev.vars", "utf8"))![1]!;

/** A request with the page's own session, as the app would send it. */
export async function call(page: Page, method: string, path: string, body: object = {}): Promise<any> {
  return page.evaluate(async ([m, p, b]) => {
    const { csrf } = await (await fetch("/api/session")).json();
    const response = await fetch(`/api/${p}`, { method: m as string, ...(m === "GET" ? {} : { headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body: JSON.stringify(b) }) });
    return response.json();
  }, [method, path, body] as const);
}

/** Signs in without the form. Each test uses one of the 10 access code attempts a minute. */
export async function signIn(page: Page, role: string): Promise<void> {
  await page.goto("/");
  for (let wait = 1; ; wait = 5) {
    const status = await page.evaluate(async ([code, userId]) => (await fetch("/api/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, userId }) })).status, [localCode(), `demo-${role}`] as const);
    if (status === 200) return;
    if (status !== 429) throw new Error(`Sign-in answered ${status}`);
    await page.waitForTimeout(wait * 1000);
  }
}

export async function makeCase(page: Page, change: object = {}): Promise<string> {
  return (await call(page, "POST", "cases", { ...INTAKE, shipmentRef: freshRef(), ...change })).id;
}
export async function makeProposal(page: Page, change: object = {}): Promise<{ id: string; approval: string }> {
  const id = await makeCase(page, change);
  await call(page, "POST", `cases/${id}/open`);
  return { id, approval: (await call(page, "POST", `cases/${id}/proposals`, { source: "rules" })).id };
}
/** Leaves the page signed in as the approver. */
export async function makeFinished(page: Page, change: object = {}): Promise<string> {
  const { id, approval } = await makeProposal(page, change);
  await call(page, "PUT", "session", { userId: "demo-approver" });
  const { approvals } = await call(page, "GET", `cases/${id}`);
  const acknowledged = approvals[0].flags.map((f: { code: string }) => f.code);
  const { token } = await call(page, "POST", `approvals/${approval}/review`, { decision: "approve", acknowledged });
  await call(page, "POST", `approvals/${approval}/decision`, { decision: "approve", reason: "Checked", token });
  await call(page, "PUT", "session", { userId: "demo-operator" });
  await call(page, "POST", `cases/${id}/run`);
  return id;
}
