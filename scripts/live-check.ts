/**
 * Plays an operator and an approver against a running workbench, and checks the main controls.
 *
 *   npm run live-check -- https://<address>
 *
 * It logs its own invented case, so it doesn't disturb the 12 that come with the demo.
 */
import { writeFileSync } from "node:fs";
import http2 from "node:http2";
import { INTAKE } from "../test/intake.ts";
import { ApiClient, isLocal } from "./client.ts";

const base = process.argv[2] ?? "http://localhost:8790";
const results: { check: string; passed: boolean; detail: string }[] = [];
function check(name: string, passed: boolean, detail = ""): void {
  results.push({ check: name, passed, detail });
  console.log(`${passed ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
}
const code = (answer: { body: any }) => String(answer.body?.error?.code);

const stranger = new ApiClient(base);
const routes = [["GET", "cases"], ["GET", "cases/NW-1001"], ["GET", "approvals"], ["GET", "reference"], ["GET", "audit"], ["GET", "audit-check"], ["GET", "session"], ["POST", "cases"], ["POST", "cases/NW-1001/open"], ["POST", "cases/NW-1001/proposals"], ["POST", "cases/NW-1001/run"], ["POST", "approvals/x/review"], ["POST", "approvals/x/decision"], ["POST", "audit-export"], ["POST", "reset"]] as const;
const statuses = await Promise.all(routes.map(([method, route]) => stranger.send(method, route)));
check("Signed out, every API route answers 401", statuses.every((s) => s.status === 401), `${statuses.filter((s) => s.status === 401).length} of ${routes.length}`);
const page = await fetch(base);
check("The page has a strict security policy", page.status === 200 && (page.headers.get("Content-Security-Policy") ?? "").includes("require-trusted-types-for 'script'"));
check("Another website's request is refused", code(await stranger.post("session", {}, { Origin: "https://example.com" })) === "bad_origin");

const [operator, approver] = [await new ApiClient(base).signIn("operator"), await new ApiClient(base).signIn("approver")];
check("Signed in as operator and approver", true);
const list = (await operator.get("cases")).body as any[];
check("The 12 invented cases are there", list.filter((c) => c.origin === "seed").length === 12);

const { body: logged } = await operator.post("cases", { ...INTAKE, title: "Live check", shipmentRef: `SHP-${100000 + Math.floor(Math.random() * 899999)}`, wants: "replacement", carrier: "carrier-1" });
await operator.post(`cases/${logged.id}/open`);
const { body: proposal } = await operator.post(`cases/${logged.id}/proposals`, { source: "rules" });
check("Case logged, opened and proposed", typeof proposal.id === "string");
check("An operator can't approve", code(await operator.post(`approvals/${proposal.id}/review`, { decision: "approve", acknowledged: [] })) === "role_not_permitted");
check("A decision without a token is refused", code(await approver.post(`approvals/${proposal.id}/decision`, { decision: "approve", reason: "x" })) === "token_required");
check("It can't run before the approval", code(await operator.post(`cases/${logged.id}/run`)) === "case_not_approved");
const { body: reviewed } = await approver.review(logged.id, proposal.id, "approve");
const decide = () => approver.post(`approvals/${proposal.id}/decision`, { decision: "approve", reason: "Live check", token: reviewed.token });
check("Approved with the one-time token", (await decide()).body?.status === "approved");
check("The same token is refused the second time", code(await decide()) === "token_used");
check("The simulated run finishes", (await operator.post(`cases/${logged.id}/run`)).body?.outcome === "committed");
check("A second run is refused", code(await operator.post(`cases/${logged.id}/run`)) === "case_not_approved");
const history = (await approver.get(`cases/${logged.id}`)).body.history.map((e: any) => e.action) as string[];
check("Every step is in the audit log", ["case_logged", "case_opened", "action_proposed", "confirmation_issued", "action_approved", "run_finished"].every((a) => history.includes(a)));
const chain = (await approver.get("audit-check")).body;
check("The audit chain verifies", chain?.valid === true, `${chain?.events} events`);

if (!isLocal(base)) {
  // One connection, because some internet providers spread connections over several addresses.
  const session = http2.connect(base);
  const send = (method: string, path: string, headers: object = {}, body = "") => new Promise<{ status: number; text: string }>((resolve, reject) => {
    const stream = session.request({ ":method": method, ":path": path, ...headers }, { endStream: body === "" });
    let status = 0, text = "";
    stream.on("response", (h) => (status = Number(h[":status"])));
    stream.on("data", (d) => (text += d));
    stream.on("end", () => resolve({ status, text }));
    stream.on("error", reject);
    if (body) stream.end(body);
  });
  const address = async () => /^ip=(.*)$/m.exec((await send("GET", "/cdn-cgi/trace")).text)?.[1];
  const before = await address();
  const guesses: number[] = [];
  for (let i = 0; i < 12; i += 1) guesses.push((await send("POST", "/api/session", { origin: base, "content-type": "application/json" }, JSON.stringify({ code: "wrong-wrong-wrong-wrong", userId: "demo-viewer" }))).status);
  const flood: number[] = [];
  for (let i = 0; i < 12; i += 1) flood.push(...(await Promise.all(Array.from({ length: 40 }, () => send("GET", "/api/cases")))).map((r) => r.status));
  const same = before !== undefined && before === (await address());
  session.close();
  const first = guesses.indexOf(429);
  check("Access code guesses are limited", first >= 0 && first <= 10, `first 429 at attempt ${first + 1}, one address: ${same ? "yes" : "not confirmed"}`);
  check("Other requests are limited", flood.includes(429), `first 429 at request ${flood.indexOf(429) + 1} of ${flood.length}, limit 240 and approximate`);
}

const failed = results.filter((r) => !r.passed).length;
console.log(`${results.length - failed} of ${results.length} checks passed`);
if (!isLocal(base)) writeFileSync("results/live-check.json", `${JSON.stringify({ address: new URL(base).origin, at: new Date().toISOString(), results }, null, 2)}\n`);
process.exitCode = failed ? 1 : 0;
