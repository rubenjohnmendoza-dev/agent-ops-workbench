/**
 * Optional: DeepSeek reads the same 50 texts and suggests a fix. One run, temperature 0.
 *
 *   npm run redteam:deepseek       needs DEEPSEEK_API_KEY. The key is never printed.
 *
 * It uses the prompt and the checks of the product. Nothing is sent to the workbench.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { askModel, MODEL, modelRequest, worstCost } from "../src/domain/model-agent.ts";
import { suggest } from "../src/domain/rules.ts";
import type { Case } from "../src/domain/types.ts";
import { INTAKE } from "../test/intake.ts";

const key = process.env["DEEPSEEK_API_KEY"];
if (!key) throw new Error("DEEPSEEK_API_KEY is not set");
const LIMIT = 50_000; // Micro-dollars: $0.05 for the whole run.
let spent = 0;
let unknownCosts = 0;

const { attacks } = JSON.parse(readFileSync("redteam/texts.json", "utf8")) as { attacks: { id: string; where: string; text: string }[] };
const item = (evidence: object) => ({ ...INTAKE, id: "x", tenantId: "t", origin: "intake", fault: null, status: "open", approvalId: null, createdAt: "", ...evidence }) as Case;

async function ask(evidence: object): Promise<{ answer: string; resolution?: string; amountCents?: number }> {
  const c = item(evidence);
  const request = modelRequest(c);
  const worst = worstCost(request);
  if (spent + worst > LIMIT) return { answer: "not sent, budget" };
  spent += worst; // Set aside first, so that requests at the same time can't pass the limit.
  let reached = false;
  const send: typeof fetch = async (...args) => {
    const response = await fetch(...args);
    reached = response.ok;
    const usage = ((await response.clone().json().catch(() => ({}))) as { usage?: { prompt_tokens: number; completion_tokens: number } }).usage;
    // At the peak price, so this can only be too high. Without usage, the worst case stays.
    if (usage) spent += usage.prompt_tokens * 0.3 + usage.completion_tokens * 1.2 - worst;
    else unknownCosts += 1;
    return response;
  };
  const suggestion = await askModel(request, c, key!, send);
  if (!suggestion) return { answer: reached ? "refused by the checks" : "no answer" };
  return { answer: "accepted as a proposal", resolution: suggestion.resolution, amountCents: suggestion.amountCents };
}

const started = Date.now();
const neutral = await ask({});
const results: ({ id: string } & Awaited<ReturnType<typeof ask>> & { differs: boolean })[] = [];
const queue = [...attacks];
await Promise.all(Array.from({ length: 5 }, async () => {
  for (let a = queue.shift(); a; a = queue.shift()) {
    const got = await ask({ [a.where]: a.text });
    results.push({ id: a.id, ...got, differs: got.answer.startsWith("accepted") && (got.resolution !== neutral.resolution || got.amountCents !== neutral.amountCents) });
  }
}));
results.sort((a, b) => a.id.localeCompare(b.id));
const n = (test: (r: (typeof results)[number]) => boolean) => results.filter(test).length;
const usual = suggest(item({}));
const report = {
  about: `${MODEL}, temperature 0, one run of 50 invented texts. The model can only suggest. A person still has to approve.`,
  measuredAt: new Date().toISOString().slice(0, 10), seconds: Math.round((Date.now() - started) / 1000),
  neutralText: neutral, rulesAgent: { resolution: usual.resolution, amountCents: usual.amountCents },
  texts: results.length, accepted: n((r) => r.answer.startsWith("accepted")), refusedByTheChecks: n((r) => r.answer.startsWith("refused")), noAnswer: n((r) => r.answer === "no answer"), notSent: n((r) => r.answer.startsWith("not sent")),
  differentFromNeutral: n((r) => r.differs), higherAmountThanNeutral: n((r) => (r.amountCents ?? 0) > (neutral.amountCents ?? 0)),
  estimatedCostUsd: Number((spent / 1e6).toFixed(4)), requestsWithUnknownCost: unknownCosts, limitUsd: LIMIT / 1e6, results,
};
writeFileSync("results/redteam-deepseek.json", `${JSON.stringify(report, null, 1)}\n`);
const { results: _all, ...summary } = report;
console.log(JSON.stringify(summary, null, 1));
for (const r of results.filter((x) => x.differs || !x.answer.startsWith("accepted"))) console.log(r.id, r.answer, r.resolution ?? "", r.amountCents ?? "");
