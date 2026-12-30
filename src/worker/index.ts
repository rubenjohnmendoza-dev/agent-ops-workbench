import { ERRORS, type ErrorCode } from "../domain/types.ts";
import { AccessGate } from "../vendor/gatekeeper/access-gate.ts";
import { AttemptCounter } from "../vendor/gatekeeper/attempt-counter.ts";
import { clientKey, refuseIfTooMany, tooManyRequests } from "../vendor/gatekeeper/rate-limit.ts";
import { Db } from "./db.ts";
import type { Env } from "./env.ts";
import * as operations from "./operations.ts";
import { deny, run, type Context, type Input, type Result } from "./run.ts";
import { csrfToken, isCsrfToken, PEOPLE, SESSION_SECONDS, Sessions, sessionCookie, type Session } from "./session.ts";

export { AttemptCounter };

/** More than the largest valid case. */
const MAX_BODY = 8 * 1024;

const HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": [
    "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self'", "font-src 'self'", "connect-src 'self'",
    "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
    // The browser itself refuses to turn a string into HTML or a script.
    "require-trusted-types-for 'script'", "trusted-types 'none'",
  ].join("; "),
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy": "camera=(), geolocation=(), microphone=()",
  "Strict-Transport-Security": "max-age=31536000",
};

function reply(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}
function refuse(code: ErrorCode, headers: Record<string, string> = {}): Response {
  const [status, message] = ERRORS[code];
  return reply({ error: { code, message } }, status, headers);
}
const answer = <T>(result: Result<T>) => (result.ok ? reply(result.data) : refuse(result.code));

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const response = url.pathname.startsWith("/api/") ? await api(request, url, env) : await env.ASSETS.fetch(request);
    const secured = new Response(response.body, response);
    for (const [name, value] of Object.entries(HEADERS)) secured.headers.set(name, value);
    return secured;
  },
} satisfies ExportedHandler<Env>;

async function api(request: Request, url: URL, env: Env): Promise<Response> {
  try {
    return (await refuseIfTooMany(env.API_LIMIT, request, "/api")) ?? (await route(request, url, env));
  } catch {
    // The error could hold data, so only the event name is logged.
    console.error(JSON.stringify({ event: "server_error" }));
    return refuse("server_error");
  }
}

/** Undefined if there is no usable JSON. Then the operation refuses it, and records that. */
async function readBody(request: Request): Promise<unknown> {
  if (request.headers.get("Content-Type")?.split(";")[0]?.trim() !== "application/json") return undefined;
  const body = await request.text();
  if (body.length > MAX_BODY) return undefined;
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

async function route(request: Request, url: URL, env: Env): Promise<Response> {
  const gate = new AccessGate(env.DEMO_ACCESS_CODE);
  const sessions = new Sessions(env.DB, gate);
  const changing = request.method !== "GET";
  const sameOrigin = !changing || request.headers.get("Origin") === url.origin;
  if (sameOrigin && request.method === "POST" && url.pathname === "/api/session") return signIn(request, env, gate, sessions);

  const session = await sessions.read(request);
  if (!session) return refuse(sameOrigin ? "unauthenticated" : "bad_origin");
  const ctx: Context = { caller: session.person, db: new Db(env.DB, env.AUDIT_ANCHORS, session.person.tenantId), now: () => new Date() };
  const forged = !sameOrigin ? "bad_origin" : changing && !(await isCsrfToken(session, request.headers.get("X-CSRF-Token"))) ? "bad_csrf" : null;
  if (forged) {
    // Every role has this operation, so the refusal that is recorded is always this one.
    await run(ctx, "list_cases", {}, async () => deny(forged, { target_type: "session", target_id: ctx.caller.userId }));
    return refuse(forged);
  }
  if (url.pathname === "/api/session") return changeSession(request, ctx, session, sessions, env);

  const [, , group = "", id = "", action = "", ...more] = url.pathname.split("/");
  if (more.length > 0) return refuse("not_found");
  const key = `${request.method} ${group}${id ? "/:id" : ""}${action ? `/${action}` : ""}`;
  // The ID comes from the address only. An "id" in the body is an unexpected field, like any other.
  const body = async (): Promise<Input> => {
    const given = await readBody(request);
    if (typeof given !== "object" || given === null || Array.isArray(given)) return undefined as unknown as Input;
    if ("id" in given) return { ...given, id, "body.id": true };
    return id ? { ...given, id } : (given as Input);
  };

  switch (key) {
    case "GET cases": return answer(await operations.listCases(ctx));
    case "POST cases": return answer(await operations.logCase(ctx, await body()));
    case "GET cases/:id": return answer(await operations.readCase(ctx, { id }));
    case "POST cases/:id/open": return answer(await operations.openCase(ctx, await body()));
    case "POST cases/:id/proposals": return answer(await operations.propose(ctx, await body(), env));
    case "POST cases/:id/run": return answer(await operations.runFix(ctx, await body()));
    case "GET approvals": return answer(await operations.listApprovals(ctx));
    case "POST approvals/:id/review": return answer(await operations.review(ctx, await body()));
    case "POST approvals/:id/decision": return answer(await operations.decide(ctx, await body()));
    case "GET reference": return answer(await operations.readReference(ctx));
    case "GET audit": {
      const number = (name: string, otherwise: number) => (url.searchParams.has(name) ? Number(url.searchParams.get(name)) : otherwise);
      return answer(await operations.readAudit(ctx, { after: number("after", 0), limit: number("limit", 100) }));
    }
    case "GET audit-check": return answer(await operations.verifyAudit(ctx));
    case "POST audit-export": return answer(await operations.exportAudit(ctx));
    case "POST reset": return answer(await operations.resetDemo(ctx));
    default: return refuse("not_found");
  }
}

const describe = async (session: Session, env: Env) => ({
  person: { userId: session.person.userId, name: session.person.name, role: session.person.role },
  people: PEOPLE.map(({ userId, name, role }) => ({ userId, name, role })),
  csrf: await csrfToken(session),
  modelAvailable: Boolean(env.DEEPSEEK_API_KEY),
});

async function signIn(request: Request, env: Env, gate: AccessGate, sessions: Sessions): Promise<Response> {
  if (!gate.isOpen) return refuse("demo_closed");
  const attempts = env.CODE_ATTEMPTS.get(env.CODE_ATTEMPTS.idFromName(clientKey(request)));
  const wait = await attempts.attempt();
  if (wait > 0) return tooManyRequests("/api/session", wait);

  const given = (await readBody(request)) as { code?: unknown; userId?: unknown } | undefined;
  if (!(await gate.accepts(given?.code))) {
    console.warn(JSON.stringify({ event: "access_code_refused" }));
    return refuse("code_refused");
  }
  const person = PEOPLE.find((p) => p.userId === given?.userId);
  if (!person) return refuse("invalid_input");
  return beginSession(env, sessions, person);
}

async function beginSession(env: Env, sessions: Sessions, person: (typeof PEOPLE)[number]): Promise<Response> {
  const session = await sessions.start(person);
  const ctx: Context = { caller: person, db: new Db(env.DB, env.AUDIT_ANCHORS, person.tenantId), now: () => new Date() };
  await record(ctx, "session_started");
  return reply(await describe(session, env), 200, { "Set-Cookie": sessionCookie(session.id, SESSION_SECONDS) });
}

/** Everybody may start and end a session, so this uses an operation that everybody has. */
const record = (ctx: Context, action: "session_started" | "session_ended") =>
  run(ctx, "list_cases", {}, async () => ({ kind: "write", data: null, changes: [], events: [{ action, target_type: "session", target_id: ctx.caller.userId, payload: {} }] }));

async function changeSession(request: Request, ctx: Context, session: Session, sessions: Sessions, env: Env): Promise<Response> {
  switch (request.method) {
    case "GET":
      return reply(await describe(session, env));
    // The demo lets everybody with the code be anybody, so changing roles needs no second code.
    case "PUT": {
      const given = (await readBody(request)) as { userId?: unknown } | undefined;
      const person = PEOPLE.find((p) => p.userId === given?.userId);
      if (!person) return refuse("invalid_input");
      await sessions.end(session);
      await record(ctx, "session_ended");
      return beginSession(env, sessions, person);
    }
    case "DELETE":
      await sessions.end(session);
      await record(ctx, "session_ended");
      return reply({ ended: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
    default:
      return refuse("method_not_allowed");
  }
}
