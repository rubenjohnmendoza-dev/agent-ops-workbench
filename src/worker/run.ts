import { mayUse, OPERATIONS, type OperationName } from "../domain/access.ts";
import type { ErrorCode, Identity, NonEmptyArray } from "../domain/types.ts";
import { sealEvents, type AuditDraft } from "../vendor/gatekeeper/audit.ts";
import type { Db } from "./db.ts";

/** Adapted from Gatekeeper's src/domain/runner.ts. */
export type EventBody = Pick<AuditDraft, "action" | "target_type" | "target_id" | "payload">;
export type Input = Readonly<Record<string, unknown>>;
export type Result<T> = { readonly ok: true; readonly data: T } | { readonly ok: false; readonly code: ErrorCode };

export type Plan<T> =
  | { readonly kind: "read"; readonly data: T }
  | { readonly kind: "write"; readonly data: T; readonly events: NonEmptyArray<EventBody>; readonly changes: readonly D1PreparedStatement[] }
  | Denial;
interface Denial {
  readonly kind: "deny";
  readonly code: ErrorCode;
  readonly target?: Pick<EventBody, "target_type" | "target_id">;
}

/** `target` is only ever a stored record's own ID, never the ID that the caller sent. */
export function deny(code: ErrorCode, target?: Pick<EventBody, "target_type" | "target_id">): Denial {
  return target ? { kind: "deny", code, target } : { kind: "deny", code };
}

export interface Context {
  readonly caller: Identity;
  readonly db: Db;
  readonly now: () => Date;
}

const ATTEMPTS = 10;
const pause = (attempt: number) => new Promise((resolve) => setTimeout(resolve, Math.random() * Math.min(10 * attempt, 100)));

/**
 * The one path every operation takes: check the role and the input, work out a plan, then save it
 * with its audit events, or save nothing. A refusal is saved too.
 */
export async function run<T>(
  ctx: Context,
  name: OperationName,
  input: unknown,
  makePlan: (input: Input, at: string) => Promise<Plan<T>>,
): Promise<Result<T>> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    if (attempt > 0) await pause(attempt);
    // The head is read before any record. If a record changes later, the commit fails.
    const head = await ctx.db.head();
    const at = ctx.now().toISOString();
    const refusal = check(ctx.caller, name, input);
    const plan = refusal ? deny(refusal) : await makePlan(input as Input, at);
    if (plan.kind === "read") return { ok: true, data: plan.data };

    const bodies: NonEmptyArray<EventBody> =
      plan.kind === "write"
        ? plan.events
        : [{ action: "request_refused", ...(plan.target ?? { target_type: "operation", target_id: name }), payload: { operation: name, reason: plan.code } }];
    const stamp = (body: EventBody): AuditDraft => ({
      ...body, tenant_id: ctx.caller.tenantId, actor: ctx.caller.userId, actor_role: ctx.caller.role, created_at: at,
    });
    const [first, ...rest] = bodies;
    const events = await sealEvents(head, [stamp(first), ...rest.map(stamp)]);
    if (await ctx.db.commit(events, plan.kind === "write" ? plan.changes : [])) {
      return plan.kind === "write" ? { ok: true, data: plan.data } : { ok: false, code: plan.code };
    }
  }
  return { ok: false, code: "write_conflict" };
}

function check(caller: Identity, name: OperationName, input: unknown): ErrorCode | null {
  if (!mayUse(caller.role, name)) return "role_not_permitted";
  if (typeof input !== "object" || input === null || Array.isArray(input)) return "invalid_input";
  const fields: readonly string[] = OPERATIONS[name];
  return Reflect.ownKeys(input).every((key) => fields.includes(String(key))) ? null : "unexpected_field";
}
