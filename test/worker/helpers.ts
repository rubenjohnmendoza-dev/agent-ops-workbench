import { env } from "cloudflare:workers";
import { expect } from "vitest";
import type { AuditEvent, Role } from "../../src/domain/types.ts";
import { TENANT } from "../../src/domain/types.ts";
import { Db } from "../../src/worker/db.ts";
import type { Env } from "../../src/worker/env.ts";
import worker from "../../src/worker/index.ts";
import type { CaseView } from "../../src/worker/operations.ts";
import { freshRef, INTAKE } from "../intake.ts";

export const bindings = env as unknown as Env;
export const ORIGIN = "https://workbench.example.test";
export const CODE = "test-only-access-code";
export const db = (tenant = TENANT) => new Db(bindings.DB, bindings.AUDIT_ANCHORS, tenant);
export const events = async (): Promise<AuditEvent[]> => (await db().chain()).events;

let address = 0;
/** Each client has its own address, so tests don't use up each other's limits. */
export const newAddress = () => `198.51.${(address += 1) >> 8}.${address & 255}`;

export interface Answer { status: number; body: any; headers: Headers }
export interface CallOptions { origin?: string | null; csrf?: string | null; type?: string; raw?: string; env?: Partial<Env> }

export class Client {
  cookie = "";
  csrf = "";
  readonly ip = newAddress();

  async call(method: string, path: string, body?: unknown, o: CallOptions = {}): Promise<Answer> {
    const headers = new Headers({ "CF-Connecting-IP": this.ip });
    if (this.cookie) headers.set("Cookie", this.cookie);
    if (method !== "GET") {
      if (o.origin !== null) headers.set("Origin", o.origin ?? ORIGIN);
      if (o.csrf !== null) headers.set("X-CSRF-Token", o.csrf ?? this.csrf);
      headers.set("Content-Type", o.type ?? "application/json");
    }
    const payload = method === "GET" ? undefined : (o.raw ?? JSON.stringify(body ?? {}));
    const request = new Request(`${ORIGIN}${path}`, { method, headers, ...(payload === undefined ? {} : { body: payload }) });
    const response = await worker.fetch(request as never, { ...bindings, ...o.env } as Env);
    const cookie = response.headers.get("Set-Cookie");
    if (cookie) this.cookie = cookie.split(";")[0]!;
    const json = (await response.json()) as any;
    if (json?.csrf) this.csrf = json.csrf;
    return { status: response.status, body: json, headers: response.headers };
  }
  get = (path: string) => this.call("GET", path);
  post = (path: string, body?: unknown, o?: CallOptions) => this.call("POST", path, body, o);
}

export async function as(role: Role): Promise<Client> {
  const client = new Client();
  expect((await client.post("/api/session", { code: CODE, userId: `demo-${role}` })).status).toBe(200);
  return client;
}

/** A new case for each test, with its own shipment. */
export async function newCase(operator: Client, change: object = {}): Promise<string> {
  const { status, body } = await operator.post("/api/cases", { ...INTAKE, shipmentRef: freshRef(), ...change });
  expect(status).toBe(200);
  return body.id;
}
export async function openCase(operator: Client, change: object = {}): Promise<string> {
  const id = await newCase(operator, change);
  expect((await operator.post(`/api/cases/${id}/open`)).status).toBe(200);
  return id;
}
export async function proposed(operator: Client, change: object = {}, proposal: object = { source: "rules" }): Promise<{ id: string; approval: string }> {
  const id = await openCase(operator, change);
  const { status, body } = await operator.post(`/api/cases/${id}/proposals`, proposal);
  expect(status).toBe(200);
  return { id, approval: body.id };
}
export const view = async (client: Client, id: string): Promise<CaseView> => (await client.get(`/api/cases/${id}`)).body;
export async function warnings(client: Client, id: string): Promise<string[]> {
  return (await view(client, id)).approvals[0]!.flags.filter((f) => f.level === "warn").map((f) => f.code);
}
export async function reviewed(approver: Client, id: string, approval: string, decision = "approve"): Promise<string> {
  const acknowledged = decision === "approve" ? await warnings(approver, id) : [];
  const { status, body } = await approver.post(`/api/approvals/${approval}/review`, { decision, acknowledged });
  expect(status).toBe(200);
  return body.token;
}
export const decide = (client: Client, approval: string, token: string | undefined, decision = "approve") =>
  client.post(`/api/approvals/${approval}/decision`, { decision, reason: "Checked the evidence", ...(token === undefined ? {} : { token }) });

export async function approved(operator: Client, approver: Client, change: object = {}): Promise<{ id: string; approval: string }> {
  const made = await proposed(operator, change);
  expect((await decide(approver, made.approval, await reviewed(approver, made.id, made.approval))).status).toBe(200);
  return made;
}

/** The number of events and the state of a case, to show that a refusal changed nothing else. */
export async function expectRefused(send: () => Promise<Answer>, code: string, status?: number): Promise<void> {
  const before = await events();
  const { body, status: got } = await send();
  expect(body.error?.code).toBe(code);
  if (status) expect(got).toBe(status);
  const added = (await events()).slice(before.length);
  expect(added.map((e) => e.action)).toEqual(["request_refused"]);
  expect(added[0]!.payload).toMatchObject({ reason: code });
}
