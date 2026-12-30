import capsTable from "../../data/caps.json";
import contracts from "../../data/contracts.json";
import mismatchText from "../../data/mismatches.csv";
import planList from "../../data/plans.json";
import sources from "../../data/sources.json";
import { decisionProblem, newToken, reviewProblem, TOKEN_LIFE_MS } from "../domain/approval.ts";
import { flagsFor, isBlocked, warningCodes, type Flag } from "../domain/flags.ts";
import { readIntake } from "../domain/intake.ts";
import { askModel, modelRequest, worstCost } from "../domain/model-agent.ts";
import { toModel, type StoredPlan } from "../domain/plans.ts";
import { planKey } from "../domain/playbook.ts";
import { amountFits, suggest } from "../domain/rules.ts";
import { DECISIONS, RESOLUTIONS, type Approval, type Case, type Confirmation, type Execution, type Resolution, type Suggestion } from "../domain/types.ts";
import { walk } from "../domain/walk.ts";
import { redactText, sha256Hex, verifyChain } from "../vendor/gatekeeper/audit.ts";
import { cleanNote } from "../vendor/gatekeeper/note.ts";
import type { Env } from "./env.ts";
import { deny, run, type Context, type EventBody, type Input, type Result } from "./run.ts";

const PLANS = new Map((planList as unknown as StoredPlan[]).map((plan) => [plan.key, plan]));
export const MAX_INTAKE = 200;
/** Micro-dollars a day: $0.05. */
export const MODEL_DAILY_LIMIT = 50_000;

interface Mismatch { server: string; tool: string; hint: string; declared: string; observed: string; kind: string }
/** The first six columns hold no commas or quotes. The evidence column does, and isn't shown. */
const MISMATCHES: Mismatch[] = mismatchText.trim().split("\n").slice(1).map((line) => {
  const [server = "", tool = "", hint = "", declared = "", observed = "", kind = ""] = line.split(",");
  return { server, tool, hint, declared, observed, kind };
});
const CONTRADICTED = new Set(MISMATCHES.filter((m) => m.kind === "contradicted" && m.hint === "idempotentHint").map((m) => `${m.server} ${m.tool}`));

function planFor(item: Case, resolution: Resolution): StoredPlan {
  const plan = PLANS.get(planKey(resolution, item.carrier, item.warehouse));
  if (!plan) throw new Error("No plan for this combination");
  return plan;
}
const text = (value: unknown, max = 100): value is string => typeof value === "string" && value !== "" && value.length <= max;
const caseTarget = (item: Case) => ({ target_type: "case", target_id: item.id }) as const;
const approvalTarget = (a: Approval) => ({ target_type: "approval", target_id: a.id }) as const;

/** Refunds, credits and reshipments all make up for the same loss. A hold doesn't. */
const effectKey = (item: Case, resolution: Resolution) => (resolution === "hold" ? null : `compensate:${item.shipmentRef}`);

interface Assessed { readonly plan: StoredPlan; readonly flags: Flag[] }
function assess(item: Case, proposal: Suggestion, effects: { effectKey: string }[]): Assessed {
  const plan = planFor(item, proposal.resolution);
  const key = effectKey(item, proposal.resolution);
  const alreadyCompensated = key !== null && effects.some((e) => e.effectKey === key);
  return { plan, flags: flagsFor({ item, proposal, plan, alreadyCompensated, contradictedTools: CONTRADICTED }) };
}

// --- Reading ---

export const listCases = (ctx: Context) => run(ctx, "list_cases", {}, async () => ({ kind: "read", data: await ctx.db.cases() }));

export interface CaseView {
  readonly item: Case;
  /** What the rules agent would propose now. Null unless the case is open. */
  readonly suggestion: (Suggestion & Assessed) | null;
  /** Newest first. */
  readonly approvals: (Approval & Assessed)[];
  readonly executions: Execution[];
  readonly history: Awaited<ReturnType<Context["db"]["eventsAbout"]>>;
}
export const readCase = (ctx: Context, input: Input): Promise<Result<CaseView>> =>
  run(ctx, "read_case", input, async ({ id }) => {
    const item = text(id) ? await ctx.db.case(id) : null;
    if (!item) return deny("not_found");
    const [approvals, executions, effects] = await Promise.all([ctx.db.approvalsOf(item.id), ctx.db.executionsOf(item.id), ctx.db.effects()]);
    const history = await ctx.db.eventsAbout([item.id, ...approvals.map((a) => a.id)]);
    const usual = suggest(item);
    // A case's own finished run isn't a second claim.
    const others = effects.filter((e) => e.caseId !== item.id);
    return {
      kind: "read",
      data: {
        item, executions, history,
        suggestion: item.status === "open" ? { ...usual, ...assess(item, usual, effects) } : null,
        approvals: approvals.map((a) => ({ ...a, ...assess(item, a, others) })),
      },
    };
  });

export const listApprovals = (ctx: Context) =>
  run(ctx, "list_approvals", {}, async () => {
    const [pending, cases, effects] = await Promise.all([ctx.db.pendingApprovals(), ctx.db.cases(), ctx.db.effects()]);
    const data = pending.flatMap((approval) => {
      const item = cases.find((c) => c.id === approval.caseId);
      return item ? [{ approval, item, flags: assess(item, approval, effects).flags }] : [];
    });
    return { kind: "read", data };
  });

export const readReference = (ctx: Context) =>
  run(ctx, "read_reference", {}, async () => ({ kind: "read", data: { contracts, caps: capsTable, mismatches: MISMATCHES, plans: planList, sources } }));

export const readAudit = (ctx: Context, input: Input) =>
  run(ctx, "read_audit", input, async ({ after, limit }) => {
    const whole = (value: unknown, min: number, max: number) => Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
    if (!whole(after, 0, Number.MAX_SAFE_INTEGER) || !whole(limit, 1, 200)) return deny("invalid_input");
    const [events, head] = await Promise.all([ctx.db.events(after as number, limit as number), ctx.db.head()]);
    return { kind: "read", data: { events, head } };
  });

export const verifyAudit = (ctx: Context) =>
  run(ctx, "verify_audit", {}, async () => {
    const { events, head, anchor } = await ctx.db.chain();
    return { kind: "read", data: { ...(await verifyChain(ctx.db.tenant, events, head, anchor)), events: events.length, head } };
  });

/** Leaves its own event, so the export ends just before it. */
export const exportAudit = (ctx: Context) =>
  run(ctx, "export_audit", {}, async (_input, at) => {
    const { events, head } = await ctx.db.chain();
    return {
      kind: "write",
      data: { tenant: ctx.db.tenant, exportedAt: at, head, events },
      events: [{ action: "audit_exported", target_type: "log", target_id: ctx.db.tenant, payload: { up_to: head.seq } }],
      changes: [],
    };
  });

// --- The operator's side ---

export const logCase = (ctx: Context, input: Input): Promise<Result<{ id: string }>> =>
  run(ctx, "log_case", input, async (raw, at) => {
    const intake = readIntake(raw);
    if (!intake) return deny("invalid_input");
    if ((await ctx.db.intakeCount()) >= MAX_INTAKE) return deny("case_limit");
    const id = `case-${crypto.randomUUID()}`;
    return {
      kind: "write",
      data: { id },
      events: [{ action: "case_logged", target_type: "case", target_id: id, payload: { problem: intake.problem, value_cents: intake.valueCents, customer_note: redactText(intake.customerNote), driver_note: redactText(intake.driverNote) } }],
      changes: [ctx.db.addCase(id, intake, at)],
    };
  });

export const openCase = (ctx: Context, input: Input): Promise<Result<{ id: string }>> =>
  run(ctx, "open_case", input, async ({ id }) => {
    const item = text(id) ? await ctx.db.case(id) : null;
    if (!item) return deny("not_found");
    if (item.status !== "new") return deny("case_not_new", caseTarget(item));
    return { kind: "write", data: { id: item.id }, events: [{ action: "case_opened", ...caseTarget(item), payload: {} }], changes: [ctx.db.setStatus(item.id, "open", null)] };
  });

/** Reads what a person sent, or null. The server fills in everything about the other sources. */
function readProposal(input: Input): Suggestion | null {
  const resolution = RESOLUTIONS.find((r) => r === input["resolution"]);
  const reason = cleanNote(input["reason"]);
  const amountCents = input["amountCents"];
  if (!resolution || !reason || typeof amountCents !== "number") return null;
  return { resolution, amountCents, reason, source: "person", rule: null };
}

export async function propose(ctx: Context, input: Input, env: Pick<Env, "DB" | "DEEPSEEK_API_KEY">, send: typeof fetch = fetch): Promise<Result<{ id: string }>> {
  let fromModel: Suggestion | null = null;
  if (input["source"] === "deepseek") {
    const asked = await consultModel(ctx, input, env, send);
    if (!asked.ok) return asked;
    fromModel = asked.data;
  }
  return run(ctx, "propose", input, async (raw, at) => {
    const item = text(raw["id"]) ? await ctx.db.case(raw["id"]) : null;
    if (!item) return deny("not_found");
    if (item.status !== "open") return deny("case_not_open", caseTarget(item));
    const own = ["resolution", "amountCents", "reason"].some((key) => key in raw);
    let suggestion: Suggestion | null = null;
    if (raw["source"] === "rules" && !own) suggestion = suggest(item);
    if (raw["source"] === "deepseek" && !own) suggestion = fromModel;
    if (raw["source"] === "person") suggestion = readProposal(raw);
    if (!suggestion) return deny("invalid_input", caseTarget(item));
    if (!amountFits(suggestion.resolution, suggestion.amountCents, item)) return deny("amount_not_allowed", caseTarget(item));

    const plan = planFor(item, suggestion.resolution);
    const approval: Approval = {
      ...suggestion, id: `apr-${crypto.randomUUID()}`, tenantId: ctx.db.tenant, caseId: item.id, planKey: plan.key, planHash: plan.hash,
      status: "pending", proposedBy: ctx.caller.userId, proposedAt: at, decidedBy: null, decisionReason: null, decidedAt: null,
    };
    return {
      kind: "write",
      data: { id: approval.id },
      events: [{
        action: "action_proposed", ...approvalTarget(approval),
        payload: { case_id: item.id, resolution: approval.resolution, amount_cents: approval.amountCents, source: approval.source, rule: approval.rule, plan: plan.key, plan_hash: plan.hash, plan_status: plan.status, reason: redactText(approval.reason) },
      }],
      changes: [ctx.db.addApproval(approval), ctx.db.setStatus(item.id, "pending", approval.id)],
    };
  });
}

/** Checks access and the case first, so that a refused request costs nothing. */
async function consultModel(ctx: Context, input: Input, env: Pick<Env, "DB" | "DEEPSEEK_API_KEY">, send: typeof fetch): Promise<Result<Suggestion>> {
  const key = env.DEEPSEEK_API_KEY;
  const found = await run<Case>(ctx, "propose", input, async ({ id }) => {
    const item = text(id) ? await ctx.db.case(id) : null;
    if (!item) return deny("not_found");
    if (item.status !== "open") return deny("case_not_open", caseTarget(item));
    return key ? { kind: "read", data: item } : deny("model_off", caseTarget(item));
  });
  if (!found.ok) return found;
  const item = found.data;
  const refuse = async (code: "model_budget" | "model_failed"): Promise<Result<never>> => {
    await run(ctx, "propose", input, async () => deny(code, caseTarget(item)));
    return { ok: false, code };
  };
  const request = modelRequest(item);
  if (!(await reserveBudget(env.DB, worstCost(request), ctx.now()))) return refuse("model_budget");
  const answer = await askModel(request, item, key!, send);
  return answer ? { ok: true, data: answer } : refuse("model_failed");
}

/** One statement, so that requests at the same moment can't pass the limit together. */
export async function reserveBudget(db: D1Database, cost: number, now: Date): Promise<boolean> {
  if (cost > MODEL_DAILY_LIMIT) return false;
  const { meta } = await db
    .prepare(`INSERT INTO model_budget (day, reserved) VALUES (?1, ?2) ON CONFLICT (day) DO UPDATE SET reserved = reserved + ?2 WHERE reserved + ?2 <= ?3`)
    .bind(now.toISOString().slice(0, 10), cost, MODEL_DAILY_LIMIT)
    .run();
  return meta.changes === 1;
}

export const runFix = (ctx: Context, input: Input): Promise<Result<{ outcome: Execution["outcome"] }>> =>
  run(ctx, "run_fix", input, async ({ id }, at) => {
    const item = text(id) ? await ctx.db.case(id) : null;
    if (!item) return deny("not_found");
    const approval = item.status === "approved" && item.approvalId ? await ctx.db.approval(item.approvalId) : null;
    if (!approval || approval.status !== "approved") return deny("case_not_approved", caseTarget(item));
    const plan = planFor(item, approval.resolution);
    if (plan.hash !== approval.planHash) return deny("plan_changed", approvalTarget(approval));

    const { log, outcome } = walk(toModel(plan, "steps"), item.fault);
    const execution: Execution = { approvalId: approval.id, caseId: item.id, outcome, log, runBy: ctx.caller.userId, createdAt: at };
    const status = outcome === "committed" ? "done" : outcome === "aborted" ? "open" : "needs_person";
    const line = (l: Execution["log"][number]): EventBody => ({ action: "run_step", ...approvalTarget(approval), payload: { simulated: true, step: l.step, action: l.action } });
    const finished: EventBody = { action: "run_finished", ...caseTarget(item), payload: { simulated: true, approval_id: approval.id, outcome, resolution: approval.resolution, amount_cents: approval.amountCents } };
    const [first, ...rest] = log.map(line);
    return {
      kind: "write",
      data: { outcome },
      events: first ? [first, ...rest, finished] : [finished],
      changes: [ctx.db.addExecution(execution, effectKey(item, approval.resolution)), ctx.db.setStatus(item.id, status, status === "open" ? null : approval.id)],
    };
  });

// --- The approver's side ---

async function findPending(ctx: Context, id: unknown) {
  const approval = text(id) ? await ctx.db.approval(id) : null;
  const item = approval && (await ctx.db.case(approval.caseId));
  if (!approval || !item) return null;
  const { plan, flags } = assess(item, approval, await ctx.db.effects());
  return { approval, item, plan, flags, state: { approval, caller: ctx.caller, blocked: isBlocked(flags), warnings: warningCodes(flags), planHash: plan.hash } };
}

export const review = (ctx: Context, input: Input): Promise<Result<{ token: string; expiresAt: string }>> =>
  run(ctx, "review", input, async ({ id, decision, acknowledged }, at) => {
    const chosen = DECISIONS.find((d) => d === decision);
    if (!chosen || !Array.isArray(acknowledged) || acknowledged.length > 20 || !acknowledged.every((code) => text(code, 40))) return deny("invalid_input");
    const found = await findPending(ctx, id);
    if (!found) return deny("not_found");
    const problem = reviewProblem({ ...found.state, decision: chosen }, acknowledged);
    if (problem) return deny(problem, approvalTarget(found.approval));

    const token = newToken();
    const expiresAt = new Date(Date.parse(at) + TOKEN_LIFE_MS).toISOString();
    // On a rejection, nothing had to be acknowledged, so nothing the caller sent is stored.
    const warnings = chosen === "approve" ? found.state.warnings : [];
    const confirmation: Confirmation = { tokenHash: await sha256Hex(token), tenantId: ctx.db.tenant, approvalId: found.approval.id, approverId: ctx.caller.userId, decision: chosen, acknowledged: warnings, expiresAt, usedAt: null };
    return {
      kind: "write",
      data: { token, expiresAt },
      events: [{ action: "confirmation_issued", ...approvalTarget(found.approval), payload: { case_id: found.item.id, decision: chosen, acknowledged: warnings, expires_at: expiresAt } }],
      changes: [ctx.db.saveConfirmation(confirmation)],
    };
  });

export const decide = (ctx: Context, input: Input): Promise<Result<{ status: "approved" | "rejected" }>> =>
  run(ctx, "decide", input, async ({ id, decision, reason, token }, at) => {
    const chosen = DECISIONS.find((d) => d === decision);
    const note = cleanNote(reason);
    if (!chosen || !note || (token !== undefined && !text(token))) return deny("invalid_input");
    const found = await findPending(ctx, id);
    if (!found) return deny("not_found");
    const confirmation = token === undefined ? "missing" : ((await ctx.db.confirmation(await sha256Hex(token))) ?? "unknown");
    const problem = decisionProblem({ ...found.state, decision: chosen }, confirmation, at);
    if (problem) return deny(problem, approvalTarget(found.approval));

    const status = chosen === "approve" ? "approved" : "rejected";
    return {
      kind: "write",
      data: { status },
      events: [{
        action: chosen === "approve" ? "action_approved" : "action_rejected", ...approvalTarget(found.approval),
        payload: { case_id: found.item.id, resolution: found.approval.resolution, amount_cents: found.approval.amountCents, plan_hash: found.plan.hash, acknowledged: found.state.warnings, reason: redactText(note) },
      }],
      changes: [
        ctx.db.saveConfirmation({ ...(confirmation as Confirmation), usedAt: at }),
        ctx.db.saveDecision(found.approval.id, status, ctx.caller.userId, note, at),
        ctx.db.setStatus(found.item.id, chosen === "approve" ? "approved" : "open", chosen === "approve" ? found.approval.id : null),
      ],
    };
  });

export const resetDemo = (ctx: Context) =>
  run(ctx, "reset_demo", {}, async () => ({
    kind: "write",
    data: { reset: true },
    events: [{ action: "demo_reset", target_type: "log", target_id: ctx.db.tenant, payload: {} }],
    changes: ctx.db.reset(),
  }));
