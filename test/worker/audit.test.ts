import { afterEach, describe, expect, it, vi } from "vitest";
import { Db } from "../../src/worker/db.ts";
import * as operations from "../../src/worker/operations.ts";
import type { Context } from "../../src/worker/run.ts";
import { verifyChain } from "../../src/vendor/gatekeeper/audit.ts";
import { as, bindings, db, events, expectRefused, newCase, openCase, proposed, reviewed, view } from "./helpers.ts";
import { INTAKE } from "../intake.ts";

const { DB, AUDIT_ANCHORS } = bindings;
afterEach(() => vi.restoreAllMocks());

const context = (tenant: string, role: "operator" | "approver" = "operator", store = db(tenant)): Context => ({
  caller: { userId: `user-${role}`, tenantId: tenant, role }, db: store, now: () => new Date(),
});
/** Its own tenant, so that tampering doesn't disturb other tests. */
async function chainOf(count: number): Promise<string> {
  const tenant = `tenant-${crypto.randomUUID()}`;
  for (let i = 0; i < count; i += 1) expect((await operations.logCase(context(tenant), INTAKE)).ok).toBe(true);
  return tenant;
}
const verify = async (tenant: string) => {
  const { events: list, head, anchor } = await db(tenant).chain();
  return verifyChain(tenant, list, head, anchor);
};
/** Removes the protection first, as somebody with full access to the database could. */
async function tamper(triggers: string[], ...statements: string[]): Promise<void> {
  const { results } = await DB.prepare(`SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name IN (${triggers.map((n) => `'${n}'`).join()})`).all<{ sql: string }>();
  expect(results).toHaveLength(triggers.length);
  await DB.batch([...triggers.map((n) => DB.prepare(`DROP TRIGGER ${n}`)), ...statements.map((s) => DB.prepare(s)), ...results.map((r) => DB.prepare(r.sql))]);
}

describe("the audit log", () => {
  it("AT-15 refuses UPDATE, DELETE and INSERT OR REPLACE in the database", async () => {
    const tenant = await chainOf(2);
    const before = await db(tenant).chain();
    await expect(DB.prepare(`UPDATE audit_log SET actor = 'x' WHERE tenant_id = ?1`).bind(tenant).run()).rejects.toThrow("append-only");
    await expect(DB.prepare(`DELETE FROM audit_log WHERE tenant_id = ?1`).bind(tenant).run()).rejects.toThrow("append-only");
    await expect(DB.prepare(`INSERT OR REPLACE INTO audit_log SELECT * FROM audit_log WHERE tenant_id = ?1 AND seq = 1`).bind(tenant).run()).rejects.toThrow("audit_chain_conflict");
    await expect(DB.prepare(`DELETE FROM audit_head WHERE tenant_id = ?1`).bind(tenant).run()).rejects.toThrow("only moves forward");
    expect(await db(tenant).chain()).toEqual(before);
  });

  it("AT-16 verification finds an edited event", async () => {
    const tenant = await chainOf(3);
    expect(await verify(tenant)).toEqual({ valid: true, firstBadSeq: null });
    await tamper(["audit_log_no_update"], `UPDATE audit_log SET payload = replace(payload, '40000', '10') WHERE tenant_id = '${tenant}' AND seq = 2`);
    expect(await verify(tenant)).toEqual({ valid: false, firstBadSeq: 2 });
  });

  it("AT-16 verification finds a deleted newest event, even if the head was changed too", async () => {
    const tenant = await chainOf(3);
    const { hash } = (await db(tenant).chain()).events[1]!;
    await tamper(["audit_log_no_delete", "audit_head_only_forward"],
      `DELETE FROM audit_log WHERE tenant_id = '${tenant}' AND seq = 3`, `UPDATE audit_head SET seq = 2, hash = '${hash}' WHERE tenant_id = '${tenant}'`);
    expect(await verify(tenant)).toEqual({ valid: false, firstBadSeq: 3 });
  });

  it("AT-17 saves a change and its event together, or neither", async () => {
    const tenant = await chainOf(1);
    const store = db(tenant);
    const before = await store.chain();
    // The event is fine, but the change can't be saved.
    vi.spyOn(store, "addCase").mockReturnValue(DB.prepare(`INSERT INTO cases (tenant_id) VALUES (NULL)`));
    await expect(operations.logCase(context(tenant, "operator", store), INTAKE)).rejects.toThrow();
    expect(await db(tenant).chain()).toEqual(before);
    vi.restoreAllMocks();
    // The change is fine, but the event can't be saved.
    const stale = db(tenant);
    vi.spyOn(stale, "head").mockResolvedValue({ seq: 0, hash: "0".repeat(64) });
    expect(await operations.logCase(context(tenant, "operator", stale), INTAKE)).toEqual({ ok: false, code: "write_conflict" });
    expect(await db(tenant).cases()).toHaveLength(1);
    expect(await db(tenant).chain()).toEqual(before);
  });

  it("forms one unbroken chain when many requests write at once", async () => {
    const tenant = await chainOf(0);
    const results = await Promise.all(Array.from({ length: 6 }, () => operations.logCase(context(tenant), INTAKE)));
    expect(results.every((r) => r.ok)).toBe(true);
    expect((await db(tenant).chain()).events).toHaveLength(6);
    expect(await verify(tenant)).toEqual({ valid: true, firstBadSeq: null });
  });

  it("works a change out again if somebody else changed the case after it was read", async () => {
    const tenant = await chainOf(1);
    const [item] = await db(tenant).cases();
    const slow = db(tenant);
    const read = slow.case.bind(slow);
    const first = vi.spyOn(slow, "case").mockImplementationOnce(async (id) => {
      const found = await read(id);
      // Between reading and saving, another operator opens the same case.
      expect((await operations.openCase(context(tenant), { id })).ok).toBe(true);
      return found;
    });
    expect(await operations.openCase(context(tenant, "operator", slow), { id: item!.id })).toEqual({ ok: false, code: "case_not_new" });
    expect(first).toHaveBeenCalledTimes(2);
    expect((await db(tenant).chain()).events.filter((e) => e.action === "case_opened")).toHaveLength(1);
  });

  it("still saves the change when the copy of the head can't be written", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = { ...AUDIT_ANCHORS, get: async () => null, put: async () => { throw new Error("KV"); } } as unknown as KVNamespace;
    const tenant = `tenant-${crypto.randomUUID()}`;
    expect((await operations.logCase(context(tenant, "operator", new Db(DB, broken, tenant)), INTAKE)).ok).toBe(true);
  });

  it("exports a chain that verifies by itself, and records the export", async () => {
    const approver = await as("approver");
    const { body } = await approver.post("/api/audit-export");
    expect(await verifyChain(body.tenant, body.events, body.head)).toEqual({ valid: true, firstBadSeq: null });
    expect((await events()).at(-1)).toMatchObject({ action: "audit_exported", payload: { up_to: body.head.seq } });
  });

  it("pages through events, and refuses a limit that isn't allowed", async () => {
    const viewer = await as("viewer");
    const { body } = await viewer.get("/api/audit?after=1&limit=2");
    expect(body.events.map((e: any) => e.seq)).toEqual([2, 3]);
    for (const query of ["limit=0", "limit=201", "after=-1", "after=x", "limit=1.5"]) expect((await viewer.get(`/api/audit?${query}`)).status).toBe(400);
  });
});

describe("privacy", () => {
  it("AT-24 keeps reasons, evidence, tokens and codes out of the audit log and the console", async () => {
    const calls = (["log", "info", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const [operator, approver] = [await as("operator"), await as("approver")];
    const id = await openCase(operator, { title: "SECRET-title", customerNote: "SECRET-note", driverNote: "SECRET-driver", photoNote: "SECRET-photo" });
    const { body } = await operator.post(`/api/cases/${id}/proposals`, { source: "person", resolution: "refund", amountCents: 5, reason: "SECRET-reason" });
    await operator.post(`/api/cases/${id}/proposals`, { source: "SECRET-source" });
    const token = await reviewed(approver, id, body.id);
    await approver.post(`/api/approvals/${body.id}/decision`, { decision: "approve", reason: "SECRET-decision", token });
    await approver.post("/api/approvals/SECRET-id/decision", { decision: "approve", reason: "x", token: "SECRET-token" });
    const all = JSON.stringify([await events(), calls.map((c) => c.mock.calls)]);
    for (const text of ["SECRET", token, "test-only-access-code", operator.csrf, operator.cookie.split("=")[1]!]) expect(all).not.toContain(text);
  });

  it("hides the details of a server error", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const viewer = await as("viewer");
    vi.spyOn(Db.prototype, "cases").mockRejectedValue(new Error("SECRET table"));
    const { status, body } = await viewer.get("/api/cases");
    expect([status, body.error.code]).toEqual([500, "server_error"]);
    expect(JSON.stringify([body, error.mock.calls])).not.toContain("SECRET");
  });

  it("AT-25 answers records of another tenant as not found", async () => {
    const tenant = await chainOf(1);
    const [foreign] = await db(tenant).cases();
    await operations.openCase(context(tenant), { id: foreign!.id });
    const made = await operations.propose(context(tenant), { id: foreign!.id, source: "rules" }, bindings);
    const foreignApproval = (made as { data: { id: string } }).data.id;
    expect([await db().approval(foreignApproval), await db().case(foreign!.id), await db().approvalsOf(foreign!.id)]).toEqual([null, null, []]);
    const admin = await as("admin");
    expect((await admin.get(`/api/cases/${foreign!.id}`)).status).toBe(404);
    await expectRefused(() => admin.post(`/api/cases/${foreign!.id}/open`), "not_found", 404);
    await expectRefused(() => admin.post(`/api/approvals/${foreignApproval}/review`, { decision: "reject", acknowledged: [] }), "not_found", 404);
    expect((await admin.get("/api/cases")).body.map((c: any) => c.id)).not.toContain(foreign!.id);
    expect(JSON.stringify(await events())).not.toContain(foreign!.id);
  });
});

describe("the web pages", () => {
  it("AT-19 sends strict security headers with every answer, and returns evidence as data", async () => {
    const operator = await as("operator");
    const customerNote = `<img src=x onerror="alert(1)"><script>alert(2)</script>`;
    const id = await newCase(operator, { customerNote });
    const { headers, body } = await operator.get(`/api/cases/${id}`);
    expect(body.item.customerNote).toBe(customerNote);
    expect(headers.get("Content-Type")).toContain("application/json");
    const policy = headers.get("Content-Security-Policy")!;
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'self';");
    expect(policy).toContain("require-trusted-types-for 'script'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain("unsafe");
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Cache-Control")).toBe("no-store");
  });

  it("removes invisible characters from logged text and refuses text that is too long", async () => {
    const operator = await as("operator");
    const id = await newCase(operator, { customerNote: "a\u200bb\u202ec\nd\u{E0041}" });
    expect((await view(operator, id)).item.customerNote).toBe("abc d");
    for (const customerNote of ["x".repeat(601), "\u200b", 5]) await expectRefused(() => operator.post("/api/cases", { ...INTAKE, customerNote }), "invalid_input", 400);
  });
});

describe("the optional language model", () => {
  const KEY = "sk-test-key";
  const answer = (content: string) => vi.fn(async () => Response.json({ choices: [{ message: { content } }] })) as unknown as typeof fetch;
  const fresh = async () => {
    await DB.prepare("DELETE FROM model_budget").run();
    return openCase(await as("operator"));
  };
  const ask = (id: string, send: typeof fetch, key: string | undefined = KEY) =>
    operations.propose({ ...context("northwind-freight"), caller: { userId: "demo-operator", tenantId: "northwind-freight", role: "operator" } }, { id, source: "deepseek" }, { DB, ...(key ? { DEEPSEEK_API_KEY: key } : {}) }, send);

  it("labels a valid suggestion, and it still needs a person", async () => {
    const id = await fresh();
    const send = answer(`{"resolution":"refund","amountCents":10000,"reason":"One of four is broken"}`);
    expect((await ask(id, send)).ok).toBe(true);
    const { item, approvals } = await view(await as("viewer"), id);
    expect([item.status, approvals[0]!.source]).toEqual(["pending", "deepseek"]);
    expect(approvals[0]!.flags.map((f) => f.code)).toContain("model");
  });

  it("AT-21 refuses an invalid or excessive answer, and leaves the case as it was", async () => {
    const id = await fresh();
    const bad = ["", "Approved!", "[]", `{"resolution":"approve","amountCents":0,"reason":"x"}`, `{"resolution":"refund","amountCents":40001,"reason":"x"}`, `{"resolution":"reship","amountCents":5,"reason":"x"}`, `{"resolution":"refund","amountCents":100,"reason":"${"x".repeat(201)}"}`];
    for (const content of bad) expect(await ask(id, answer(content))).toEqual({ ok: false, code: "model_failed" });
    const failing = vi.fn(async () => { throw new Error("network"); }) as unknown as typeof fetch;
    expect(await ask(id, failing)).toEqual({ ok: false, code: "model_failed" });
    expect((await view(await as("viewer"), id)).item.status).toBe("open");
    expect((await events()).at(-1)!.action).toBe("session_started");
    expect((await events()).filter((e) => e.target_id === id && e.action === "request_refused")).toHaveLength(bad.length + 1);
  });

  it("AT-26 sends nothing without a key, without a budget, or for somebody who may not propose", async () => {
    const id = await fresh();
    const send = answer("{}");
    expect(await ask(id, send, "")).toEqual({ ok: false, code: "model_off" });
    await DB.prepare("INSERT INTO model_budget VALUES (?1, ?2)").bind(new Date().toISOString().slice(0, 10), operations.MODEL_DAILY_LIMIT - 10).run();
    expect(await ask(id, send)).toEqual({ ok: false, code: "model_budget" });
    expect(await operations.propose({ ...context("northwind-freight", "approver") }, { id, source: "deepseek" }, { DB, DEEPSEEK_API_KEY: KEY }, send)).toEqual({ ok: false, code: "role_not_permitted" });
    expect(send).not.toHaveBeenCalled();
  });

  it("AT-26 keeps the budget when many requests arrive at once", async () => {
    await DB.prepare("DELETE FROM model_budget").run();
    const cost = operations.MODEL_DAILY_LIMIT / 5;
    const got = await Promise.all(Array.from({ length: 12 }, () => operations.reserveBudget(DB, cost, new Date())));
    expect(got.filter(Boolean)).toHaveLength(5);
    expect(await operations.reserveBudget(DB, operations.MODEL_DAILY_LIMIT + 1, new Date("2030-01-01"))).toBe(false);
  });
});

describe("the reference data", () => {
  it("shows all 48 tools, 7 mismatches and 15 plans", async () => {
    const { body } = await (await as("viewer")).get("/api/reference");
    expect([body.contracts.length, body.mismatches.length, body.plans.length]).toEqual([48, 7, 15]);
    expect(body.mismatches.filter((m: any) => m.kind === "contradicted")).toHaveLength(3);
  });

  it("warns about a system whose own hint is contradicted, and one that can collide", async () => {
    const operator = await as("operator");
    const codes = async (warehouse: string) => (await view(operator, (await proposed(operator, { wants: "replacement", warehouse })).id)).approvals[0]!.flags.map((f) => f.code);
    expect(await codes("warehouse-a")).toEqual(["one_way"]);
    expect(await codes("warehouse-b")).toEqual(["one_way", "hint_contradicted"]);
    expect(await codes("warehouse-c")).toEqual(["one_way", "race"]);
  });
});
