import { afterEach, describe, expect, it, vi } from "vitest";
import { approved, as, bindings, type Client, db, decide, events, expectRefused, newCase, openCase, proposed, reviewed, view, warnings } from "./helpers.ts";
import { freshRef, INTAKE } from "../intake.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const status = async (client: Client, id: string) => (await view(client, id)).item.status;
const [NO_SAFE_PLAN, RESHIP] = [{ wants: "replacement", carrier: "carrier-4" }, { wants: "replacement" }];

describe("the whole workflow", () => {
  it("goes from a new case to a simulated run, with an audit event for each step", async () => {
    const [operator, approver] = [await as("operator"), await as("approver")];
    const { id, approval } = await approved(operator, approver);
    expect((await operator.post(`/api/cases/${id}/run`)).body).toEqual({ outcome: "committed" });

    const { item, approvals, executions, history } = await view(operator, id);
    expect(item.status).toBe("done");
    expect(approvals[0]).toMatchObject({ id: approval, resolution: "refund", amountCents: 10_000, status: "approved", proposedBy: "demo-operator", decidedBy: "demo-approver" });
    expect(executions[0]!.log.map((l) => l.step)).toEqual(expect.arrayContaining(["record", "refund"]));
    const actions = history.map((e) => e.action);
    expect(actions.filter((a) => a !== "run_step")).toEqual(["case_logged", "case_opened", "action_proposed", "confirmation_issued", "action_approved", "run_finished"]);
    expect(history.filter((e) => e.action === "run_step")).toHaveLength(executions[0]!.log.length);
    expect(history.filter((e) => e.action.startsWith("run")).every((e) => (e.payload as any).simulated === true)).toBe(true);
    expect((await approver.get("/api/audit-check")).body.valid).toBe(true);
  });

  it("returns a rejected case to the operator, who can propose something else", async () => {
    const [operator, approver] = [await as("operator"), await as("approver")];
    const { id, approval } = await proposed(operator);
    expect((await decide(approver, approval, await reviewed(approver, id, approval, "reject"), "reject")).body).toEqual({ status: "rejected" });
    expect(await status(operator, id)).toBe("open");
    const again = await operator.post(`/api/cases/${id}/proposals`, { source: "person", resolution: "hold", amountCents: 0, reason: "Ask the customer first" });
    expect(again.status).toBe(200);
    expect(await warnings(operator, id)).toContain("differs_from_rules");
  });

  it("AT-07 lets no state be skipped, in the code or in the database", async () => {
    const operator = await as("operator");
    const id = await newCase(operator);
    await expectRefused(() => operator.post(`/api/cases/${id}/proposals`, { source: "rules" }), "case_not_open", 409);
    await expectRefused(() => operator.post(`/api/cases/${id}/run`), "case_not_approved", 409);
    await operator.post(`/api/cases/${id}/open`);
    await expectRefused(() => operator.post(`/api/cases/${id}/open`), "case_not_new", 409);
    await expectRefused(() => operator.post(`/api/cases/${id}/run`), "case_not_approved", 409);
    const { body } = await operator.post(`/api/cases/${id}/proposals`, { source: "rules" });
    await expectRefused(() => operator.post(`/api/cases/${id}/run`), "case_not_approved", 409);
    await expectRefused(() => operator.post(`/api/cases/${id}/proposals`, { source: "rules" }), "case_not_open", 409);

    const run = (sql: string, ...values: string[]) => bindings.DB.prepare(sql).bind(...values).run();
    await expect(run(`UPDATE cases SET status = 'done' WHERE id = ?1`, id)).rejects.toThrow("case_step_not_allowed");
    await expect(run(`INSERT INTO executions (tenant_id, approval_id, case_id, outcome, log, run_by, created_at) VALUES ('northwind-freight', ?1, ?2, 'committed', '[]', 'x', 'x')`, body.id, id)).rejects.toThrow("execution_without_approval");
  });
});

describe("the decision", () => {
  it("AT-06 needs a token from a review", async () => {
    const [operator, approver] = [await as("operator"), await as("approver")];
    const { id, approval } = await proposed(operator);
    await expectRefused(() => decide(approver, approval, undefined), "token_required", 403);
    await expectRefused(() => decide(approver, approval, `aow_${"0".repeat(64)}`), "token_invalid", 403);
    expect(await status(operator, id)).toBe("pending");
  });

  it("AT-08 accepts a token once, even when it is sent twice at the same moment", async () => {
    const [operator, approver] = [await as("operator"), await as("approver")];
    const { id, approval } = await proposed(operator);
    const token = await reviewed(approver, id, approval);
    const both = await Promise.all([decide(approver, approval, token), decide(approver, approval, token)]);
    expect(both.map((a) => a.status).sort()).toEqual([200, 409]);
    await expectRefused(() => decide(approver, approval, token), "token_used", 409);
    expect((await events()).filter((e) => e.action === "action_approved" && e.target_id === approval)).toHaveLength(1);
  });

  it("AT-09 refuses a token after 5 minutes, for another proposal, decision or approver, or when a newer one replaced it", async () => {
    const [operator, approver, admin] = [await as("operator"), await as("approver"), await as("admin")];
    const [one, two] = [await proposed(operator), await proposed(operator)];
    const token = await reviewed(approver, one.id, one.approval);
    await expectRefused(() => decide(approver, two.approval, token), "token_mismatch", 403);
    await expectRefused(() => decide(approver, one.approval, token, "reject"), "token_mismatch", 403);
    await expectRefused(() => decide(admin, one.approval, token), "token_wrong_approver", 403);

    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const newer = await reviewed(approver, one.id, one.approval);
    await expectRefused(() => decide(approver, one.approval, token), "token_invalid", 403);
    vi.setSystemTime(Date.now() + 5 * 60 * 1000);
    await expectRefused(() => decide(approver, one.approval, newer), "token_expired", 403);
    expect(await status(operator, one.id)).toBe("pending");
  });

  it("stores only the hash of a token", async () => {
    const [operator, approver] = [await as("operator"), await as("approver")];
    const { id, approval } = await proposed(operator);
    const token = await reviewed(approver, id, approval);
    const { results } = await bindings.DB.prepare("SELECT * FROM confirmations").all();
    expect(JSON.stringify([results, await events()])).not.toContain(token);
  });

  it("AT-10 lets nobody decide their own proposal, including an admin", async () => {
    const admin = await as("admin");
    const { id, approval } = await proposed(admin);
    const acknowledged = await warnings(admin, id);
    for (const decision of ["approve", "reject"]) {
      await expectRefused(() => admin.post(`/api/approvals/${approval}/review`, { decision, acknowledged }), "self_approval", 403);
      await expectRefused(() => decide(admin, approval, undefined, decision), "self_approval", 403);
    }
    // A bug in the code couldn't save it either.
    await expect(bindings.DB.prepare(`UPDATE approvals SET status = 'approved', decided_by = proposed_by WHERE id = ?1`).bind(approval).run()).rejects.toThrow("CHECK");
    // The same admin may decide what somebody else proposed.
    const other = await proposed(await as("operator"));
    expect((await decide(admin, other.approval, await reviewed(admin, other.id, other.approval))).status).toBe(200);
  });

  it("AT-11 can only reject a proposal without a safe plan", async () => {
    const [operator, approver] = [await as("operator"), await as("approver")];
    const { id, approval } = await proposed(operator, NO_SAFE_PLAN);
    const { approvals } = await view(approver, id);
    expect(approvals[0]!.flags[0]).toMatchObject({ code: "no_safe_plan", level: "block" });
    const acknowledged = await warnings(approver, id);
    for (const list of [acknowledged, [...acknowledged, "no_safe_plan"]]) {
      await expectRefused(() => approver.post(`/api/approvals/${approval}/review`, { decision: "approve", acknowledged: list }), "no_safe_plan", 409);
    }
    expect((await decide(approver, approval, await reviewed(approver, id, approval, "reject"), "reject")).status).toBe(200);
  });

  it("AT-12 needs every warning acknowledged, and refuses if the warnings changed after the review", async () => {
    const [operator, approver] = [await as("operator"), await as("approver")];
    const shipmentRef = freshRef();
    const [first, second] = [await proposed(operator, { shipmentRef }), await proposed(operator, { shipmentRef })];
    const codes = await warnings(approver, second.id);
    expect(codes.length).toBeGreaterThan(0);
    for (const acknowledged of [[], codes.slice(1), [...codes, "made_up"]]) {
      await expectRefused(() => approver.post(`/api/approvals/${second.approval}/review`, { decision: "approve", acknowledged }), "warnings_not_acknowledged", 409);
    }
    const token = await reviewed(approver, second.id, second.approval);
    // Meanwhile the other claim for the same shipment is approved and carried out.
    await decide(approver, first.approval, await reviewed(approver, first.id, first.approval));
    await operator.post(`/api/cases/${first.id}/run`);
    await expectRefused(() => decide(approver, second.approval, token), "warnings_changed", 409);
    expect(await warnings(approver, second.id)).toContain("already_compensated");
    expect((await decide(approver, second.approval, await reviewed(approver, second.id, second.approval))).status).toBe(200);
  });

  it("refuses an approval if a deployment changed the plan after the proposal", async () => {
    const [operator, approver] = [await as("operator"), await as("approver")];
    const { id, approval } = await proposed(operator);
    await bindings.DB.prepare(`UPDATE approvals SET plan_hash = ?2 WHERE id = ?1`).bind(approval, "a".repeat(64)).run();
    await expectRefused(async () => approver.post(`/api/approvals/${approval}/review`, { decision: "approve", acknowledged: await warnings(approver, id) }), "plan_changed", 409);
    expect((await approver.post(`/api/approvals/${approval}/review`, { decision: "reject", acknowledged: [] })).status).toBe(200);
  });

  it("lets only one of two approvers win", async () => {
    const [operator, approver, admin] = [await as("operator"), await as("approver"), await as("admin")];
    const { id, approval } = await proposed(operator);
    const [yes, no] = [await reviewed(approver, id, approval), await reviewed(admin, id, approval, "reject")];
    const both = await Promise.all([decide(approver, approval, yes), decide(admin, approval, no, "reject")]);
    expect(both.map((a) => a.status).sort()).toEqual([200, 409]);
    expect(both.find((a) => a.status === 409)!.body.error.code).toBe("already_decided");
  });
});

describe("the run", () => {
  it("AT-13 happens once, even when it is started twice at the same moment", async () => {
    const [operator, approver] = [await as("operator"), await as("approver")];
    const { id } = await approved(operator, approver);
    const both = await Promise.all([operator.post(`/api/cases/${id}/run`), operator.post(`/api/cases/${id}/run`)]);
    expect(both.map((a) => a.status).sort()).toEqual([200, 409]);
    expect((await view(operator, id)).executions).toHaveLength(1);
  });

  it("AT-14 a second payment for the same shipment gets a warning, and a hold doesn't", async () => {
    const [operator, approver] = [await as("operator"), await as("approver")];
    const shipmentRef = freshRef();
    const { id } = await approved(operator, approver, { shipmentRef });
    await operator.post(`/api/cases/${id}/run`);
    expect(await warnings(operator, id)).not.toContain("already_compensated");
    expect(await warnings(operator, (await proposed(operator, { shipmentRef, ...RESHIP })).id)).toContain("already_compensated");
    expect(await warnings(operator, (await proposed(operator, { shipmentRef, problem: "customs" })).id)).not.toContain("already_compensated");
    expect(await warnings(operator, (await proposed(operator)).id)).not.toContain("already_compensated");
  });

  it("follows the fault of a case: an undone run opens it again, and an unclear one goes to a person", async () => {
    const [operator, approver] = [await as("operator"), await as("approver")];
    const setFault = (id: string, fault: object) => bindings.DB.prepare(`UPDATE cases SET fault = ?2 WHERE id = ?1`).bind(id, JSON.stringify(fault)).run();
    const undone = await approved(operator, approver, RESHIP);
    await setFault(undone.id, { step: "ship", kind: "refused" });
    expect((await operator.post(`/api/cases/${undone.id}/run`)).body.outcome).toBe("aborted");
    expect(await status(operator, undone.id)).toBe("open");
    const unclear = await approved(operator, approver, RESHIP);
    await setFault(unclear.id, { step: "ship", kind: "never" });
    expect((await operator.post(`/api/cases/${unclear.id}/run`)).body.outcome).toBe("person");
    expect(await status(operator, unclear.id)).toBe("needs_person");
  });
});

describe("proposals", () => {
  it("AT-22 can never exceed the value of the case", async () => {
    const operator = await as("operator");
    const id = await openCase(operator);
    const propose = (resolution: string, amountCents: unknown) => operator.post(`/api/cases/${id}/proposals`, { source: "person", resolution, amountCents, reason: "Because" });
    for (const [resolution, amount] of [["refund", 40_001], ["credit", 40_001], ["refund", 0], ["refund", -1], ["refund", 1.5], ["reship", 1], ["hold", 100]] as const) {
      await expectRefused(() => propose(resolution, amount), "amount_not_allowed", 400);
    }
    await expectRefused(() => propose("refund", "100"), "invalid_input");
    await expectRefused(() => propose("write_off", 100), "invalid_input");
    expect((await propose("refund", 40_000)).status).toBe(200);
  });

  it("can't pass off a person's numbers as the agent's", async () => {
    const operator = await as("operator");
    const id = await openCase(operator);
    for (const source of ["rules", "robot", undefined]) {
      await expectRefused(() => operator.post(`/api/cases/${id}/proposals`, { source, resolution: "refund", amountCents: 40_000, reason: "Because" }), "invalid_input");
    }
  });

  it("limits the number of logged cases", async () => {
    vi.spyOn(Object.getPrototypeOf(db()), "intakeCount").mockResolvedValue(200);
    const operator = await as("operator");
    await expectRefused(() => operator.post("/api/cases", INTAKE), "case_limit", 409);
  });

});

describe("a reset", () => {
  it("AT-31 returns every invented case to its start, removes logged ones and keeps the audit log", async () => {
    const [operator, approver, admin] = [await as("operator"), await as("approver"), await as("admin")];
    await operator.post("/api/cases/NW-1001/open");
    await operator.post("/api/cases/NW-1001/proposals", { source: "rules" });
    const { id } = await approved(operator, approver);
    await operator.post(`/api/cases/${id}/run`);
    const before = await events();
    expect((await admin.post("/api/reset")).status).toBe(200);
    const { body } = await operator.get("/api/cases");
    expect(body).toHaveLength(12);
    expect(new Set(body.map((c: any) => c.status))).toEqual(new Set(["new"]));
    expect((await approver.get("/api/approvals")).body).toEqual([]);
    const after = await events();
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.at(-1)!.action).toBe("demo_reset");
    expect((await approver.get("/api/audit-check")).body.valid).toBe(true);
    // A run before the reset no longer counts as an earlier payment.
    expect(await db().effects()).toEqual([]);
  });
});
