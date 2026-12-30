import type { Caps } from "../vendor/exogenous/caps.ts";
import type { Flag } from "../domain/flags.ts";
import type { StoredPlan } from "../domain/plans.ts";
import type { Approval, AuditEvent, Case, ChainHead, Execution, Role, Suggestion } from "../domain/types.ts";

export interface Who { userId: string; name: string; role: Role }
export interface SessionInfo { person: Who; people: Who[]; csrf: string; modelAvailable: boolean }
export interface Assessed { plan: StoredPlan; flags: Flag[] }
export interface CaseView { item: Case; suggestion: (Suggestion & Assessed) | null; approvals: (Approval & Assessed)[]; executions: Execution[]; history: AuditEvent[] }
export interface Waiting { approval: Approval; item: Case; flags: Flag[] }
export interface Contract {
  server: string; tool: string; official: boolean; probed: boolean; accepts_idempotency_key: unknown; has_outcome_lookup: unknown;
  has_compensation_or_undo: unknown; duplicate_effect_on_retry_without_key: unknown; late_duplicate_changes_state: unknown;
  externally_observable_before_commit: unknown; serializable_under_concurrency: unknown; serializable_across_processes: unknown;
}
export interface Mismatch { server: string; tool: string; hint: string; declared: string; observed: string; kind: string }
export interface Reference { contracts: Contract[]; caps: Record<string, Caps>; mismatches: Mismatch[]; plans: StoredPlan[]; sources: { projects: Record<string, { url: string; commit: string }> } }
export interface ChainCheck { valid: boolean; firstBadSeq: number | null; events: number; head: ChainHead }

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

let csrf = "";
export const useCsrf = (token: string) => { csrf = token; };

export async function api<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body: object = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      credentials: "same-origin",
      ...(method === "GET" ? {} : { headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError("offline", "The server can't be reached. Check your connection and try again.", 0);
  }
  const data = await response.json();
  if (response.ok) return data as T;
  if (response.status === 429) throw new ApiError("rate_limited", `Too many requests. Try again in ${response.headers.get("Retry-After") ?? 60} seconds.`, 429);
  throw new ApiError(data?.error?.code ?? "unknown", data?.error?.message ?? "Something went wrong. Try again.", response.status);
}
const encode = encodeURIComponent;
export const casePath = (id: string, more = "") => `cases/${encode(id)}${more}`;
export const approvalPath = (id: string, more = "") => `approvals/${encode(id)}${more}`;
