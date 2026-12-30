import { afterEach, describe, expect, it, vi } from "vitest";
import { ALLOWED, type OperationName } from "../../src/domain/access.ts";
import { ROLES } from "../../src/domain/types.ts";
import { INTAKE } from "../intake.ts";
import { as, bindings, Client, CODE, events, expectRefused, newCase, ORIGIN, proposed } from "./helpers.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** One request for each operation. The IDs don't exist: access is checked first. */
const REQUESTS: Record<OperationName, [string, string, object?]> = {
  list_cases: ["GET", "/api/cases"],
  read_case: ["GET", "/api/cases/none"],
  list_approvals: ["GET", "/api/approvals"],
  read_reference: ["GET", "/api/reference"],
  read_audit: ["GET", "/api/audit"],
  verify_audit: ["GET", "/api/audit-check"],
  export_audit: ["POST", "/api/audit-export"],
  log_case: ["POST", "/api/cases", { title: "" }],
  open_case: ["POST", "/api/cases/none/open"],
  propose: ["POST", "/api/cases/none/proposals", { source: "rules" }],
  run_fix: ["POST", "/api/cases/none/run"],
  review: ["POST", "/api/approvals/none/review", { decision: "reject", acknowledged: [] }],
  decide: ["POST", "/api/approvals/none/decision", { decision: "reject", reason: "x", token: "t" }],
  reset_demo: ["POST", "/api/reset"],
};

describe("without a session", () => {
  it("AT-01 answers 401 on every route except sign-in, and touches no data", async () => {
    const before = await events();
    const stranger = new Client();
    const routes = [...Object.values(REQUESTS), ["GET", "/api/session"], ["PUT", "/api/session", { userId: "demo-admin" }], ["DELETE", "/api/session"], ["GET", "/api/anything"]] as [string, string, object?][];
    for (const [method, path, body] of routes) {
      const { status, body: answer } = await stranger.call(method, path, body);
      expect([path, status, answer.error.code]).toEqual([path, 401, "unauthenticated"]);
    }
    expect(await events()).toEqual(before);
  });

  it("AT-02 refuses the 11th access code attempt within a minute, even if it is right", async () => {
    const guesser = new Client();
    const guess = (code: string) => guesser.post("/api/session", { code, userId: "demo-admin" });
    const wrong = await Promise.all(Array.from({ length: 10 }, () => guess("wrong-wrong-wrong-wrong")));
    expect(wrong.map((a) => a.status)).toEqual(Array(10).fill(403));
    const { status, headers } = await guess(CODE);
    expect(status).toBe(429);
    expect(Number(headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("AT-03 lets nobody in when the access code is unset or too short", async () => {
    for (const code of [undefined, "", "short-code"]) {
      const { status, body } = await new Client().post("/api/session", { code: code ?? "", userId: "demo-admin" }, { env: { DEMO_ACCESS_CODE: code } as never });
      expect([status, body.error.code]).toEqual([503, "demo_closed"]);
    }
  });

  it("refuses an unknown person, and never repeats or logs the code", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await new Client().post("/api/session", { code: CODE, userId: "root" })).status).toBe(400);
    const { body } = await new Client().post("/api/session", { code: "my-secret-guess-1234", userId: "demo-admin" });
    expect(JSON.stringify([body, warn.mock.calls])).not.toContain("my-secret-guess");
  });

  it("limits requests from one address", async () => {
    const limited = { API_LIMIT: { limit: async () => ({ success: false }) } } as never;
    const { status, headers } = await new Client().call("POST", "/api/session", {}, { env: limited });
    expect([status, headers.get("Retry-After")]).toEqual([429, "60"]);
  });
});

describe("roles", () => {
  it.each(ROLES)("AT-04 %s can use exactly the operations on its list, and every refusal is audited", async (role) => {
    const client = await as(role);
    for (const [name, [method, path, body]] of Object.entries(REQUESTS) as [OperationName, [string, string, object?]][]) {
      // Tested by itself, because it would withdraw the proposals of other tests.
      if (name === "reset_demo" && role === "admin") continue;
      const send = () => client.call(method, path, body);
      if (ALLOWED[role].includes(name)) {
        expect((await send()).body.error?.code, name).not.toBe("role_not_permitted");
      } else {
        await expectRefused(send, "role_not_permitted", 403);
      }
    }
  });

  it("keeps the two sides apart for operator and approver", () => {
    expect(ALLOWED.operator).not.toContain("decide");
    expect(ALLOWED.operator).not.toContain("review");
    expect(ALLOWED.approver).not.toContain("propose");
    expect(ALLOWED.approver).not.toContain("run_fix");
    for (const change of ["log_case", "open_case", "propose", "run_fix", "review", "decide", "reset_demo", "export_audit"] as const) expect(ALLOWED.viewer).not.toContain(change);
  });

  it("AT-05 refuses unknown fields, such as a role or a second ID, and records no part of them", async () => {
    const operator = await as("operator");
    const { id } = await proposed(operator);
    for (const extra of [{ role: "admin" }, { userId: "demo-approver" }, { tenantId: "other" }, { id: "NW-1001" }, { "": 1 }]) {
      await expectRefused(() => operator.post(`/api/cases/${id}/run`, extra), "unexpected_field", 400);
    }
    await expectRefused(() => operator.post("/api/cases", { ...INTAKE, status: "approved" }), "unexpected_field");
    expect(JSON.stringify(await events())).not.toContain("tenantId");
  });

  it("refuses a body that isn't a JSON object, or is too large", async () => {
    const operator = await as("operator");
    for (const raw of ["", "[]", "null", "{", `{"title":"${"x".repeat(9000)}"}`]) {
      await expectRefused(() => operator.post("/api/cases", undefined, { raw }), "invalid_input", 400);
    }
    await expectRefused(() => operator.post("/api/cases", INTAKE, { type: "text/plain" }), "invalid_input");
  });
});

describe("sessions", () => {
  it("AT-23 ends a session on signing out, after an hour, and when the access code changes", async () => {
    const out = await as("viewer");
    const old = out.cookie;
    expect((await out.call("DELETE", "/api/session")).status).toBe(200);
    out.cookie = old;
    expect((await out.get("/api/cases")).status).toBe(401);

    const changed = await as("viewer");
    expect((await changed.call("GET", "/api/cases", undefined, { env: { DEMO_ACCESS_CODE: "another-access-code" } })).status).toBe(401);
    expect((await changed.get("/api/cases")).status).toBe(200);

    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const late = await as("viewer");
    vi.setSystemTime(Date.now() + 60 * 60 * 1000 - 1000);
    expect((await late.get("/api/cases")).status).toBe(200);
    vi.setSystemTime(Date.now() + 1000);
    expect((await late.get("/api/cases")).status).toBe(401);
  });

  it("changes person with a new session, and the old one stops working", async () => {
    const client = await as("viewer");
    const old = client.cookie;
    const { body } = await client.call("PUT", "/api/session", { userId: "demo-operator" });
    expect(body.person.role).toBe("operator");
    expect(client.cookie).not.toBe(old);
    client.cookie = old;
    expect((await client.get("/api/session")).status).toBe(401);
  });

  it("stores no usable session ID, and sets a strict cookie", async () => {
    const client = new Client();
    const { headers } = await client.post("/api/session", { code: CODE, userId: "demo-viewer" });
    expect(headers.get("Set-Cookie")).toMatch(/^__Host-aow-session=[0-9a-f]{64}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=3600$/);
    const { results } = await bindings.DB.prepare("SELECT * FROM sessions").all();
    expect(JSON.stringify(results)).not.toContain(client.cookie.split("=")[1]);
  });
});

describe("cross-site requests", () => {
  it("AT-18 refuses another origin, a missing origin and a wrong CSRF token", async () => {
    const operator = await as("operator");
    const id = await newCase(operator);
    const open = (o: object) => operator.post(`/api/cases/${id}/open`, {}, o);
    for (const origin of ["https://evil.example", null, "null", `${ORIGIN}.evil.example`]) await expectRefused(() => open({ origin }), "bad_origin", 403);
    expect((await new Client().post("/api/session", { code: CODE, userId: "demo-admin" }, { origin: "https://evil.example" })).body.error.code).toBe("bad_origin");
    const other = await as("operator");
    for (const csrf of [null, "", "0".repeat(64), other.csrf]) await expectRefused(() => open({ csrf }), "bad_csrf", 403);
    expect((await operator.call("PUT", "/api/session", { userId: "demo-admin" }, { csrf: null })).status).toBe(403);
    expect((await operator.get(`/api/cases/${id}`)).body.item.status).toBe("new");
    expect((await open({})).status).toBe(200);
  });
});
