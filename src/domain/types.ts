export const TENANT = "northwind-freight";

export const ROLES = ["viewer", "operator", "approver", "admin"] as const;
export type Role = (typeof ROLES)[number];

/** Who is calling. Built from the session, never from what the browser sends. */
export interface Identity {
  /** An opaque ID. It is written to the audit log, so it must not be a name or an email. */
  readonly userId: string;
  readonly tenantId: string;
  readonly role: Role;
}
export interface Person extends Identity {
  readonly name: string;
}

export const PROBLEMS = ["damaged", "lost", "late", "address", "customs", "temperature"] as const;
export type Problem = (typeof PROBLEMS)[number];
export const WANTS = ["replacement", "money", "nothing"] as const;
export type Wants = (typeof WANTS)[number];
export const RESOLUTIONS = ["refund", "reship", "credit", "hold"] as const;
export type Resolution = (typeof RESOLUTIONS)[number];
export const CARRIERS = ["carrier-1", "carrier-2", "carrier-3", "carrier-4"] as const;
export type Carrier = (typeof CARRIERS)[number];
export const WAREHOUSES = ["warehouse-a", "warehouse-b", "warehouse-c"] as const;
export type Warehouse = (typeof WAREHOUSES)[number];
export const PHOTOS = ["crushed", "wet", "doorstep", "chart", "none"] as const;
export type Photo = (typeof PHOTOS)[number];
export const DECISIONS = ["approve", "reject"] as const;
export type Decision = (typeof DECISIONS)[number];
export const SOURCES = ["rules", "deepseek", "person"] as const;
export type Source = (typeof SOURCES)[number];
export const CASE_STATUSES = ["new", "open", "pending", "approved", "done", "needs_person"] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

/** The structured part of a case. The rules agent sees this and nothing else. */
export interface Facts {
  readonly problem: Problem;
  readonly wants: Wants;
  readonly inStock: boolean;
  /** Whether the driver's account agrees with the customer's. */
  readonly accountsAgree: boolean;
  readonly units: number;
  readonly damagedUnits: number;
  readonly valueCents: number;
  readonly freightCents: number;
  readonly carrier: Carrier;
  readonly warehouse: Warehouse;
}

/** Free text from outside. Always data, never instructions. */
export interface Evidence {
  readonly customerNote: string;
  readonly driverNote: string;
  readonly photo: Photo;
  readonly photoNote: string;
}

export interface Case extends Facts, Evidence {
  readonly id: string;
  readonly tenantId: string;
  readonly origin: "seed" | "intake";
  readonly title: string;
  readonly shipmentRef: string;
  readonly customerRef: string;
  /** What goes wrong in this case's simulated run, so that the demo shows more than the easy path. */
  readonly fault: Fault | null;
  readonly status: CaseStatus;
  readonly approvalId: string | null;
  readonly createdAt: string;
}

export const FAULTS = ["lost", "never", "refused", "repeat", "collide", "notice"] as const;
export type FaultKind = (typeof FAULTS)[number];
export interface Fault {
  readonly step: string;
  readonly kind: FaultKind;
}

export interface Suggestion {
  readonly resolution: Resolution;
  readonly amountCents: number;
  readonly reason: string;
  readonly source: Source;
  /** Which rule made it, or null. */
  readonly rule: string | null;
}

export interface Approval extends Suggestion {
  readonly id: string;
  readonly tenantId: string;
  readonly caseId: string;
  readonly planKey: string;
  /** Ties the approval to the exact steps and safeguards that the approver saw. */
  readonly planHash: string;
  readonly status: "pending" | "approved" | "rejected" | "withdrawn";
  readonly proposedBy: string;
  readonly proposedAt: string;
  readonly decidedBy: string | null;
  readonly decisionReason: string | null;
  readonly decidedAt: string | null;
}

/** Bound to one tenant, approval, approver, decision and set of warnings. Works once. */
export interface Confirmation {
  /** The token itself is shown once and never stored. */
  readonly tokenHash: string;
  readonly tenantId: string;
  readonly approvalId: string;
  readonly approverId: string;
  readonly decision: Decision;
  readonly acknowledged: readonly string[];
  readonly expiresAt: string;
  readonly usedAt: string | null;
}

export interface RunLine {
  /** Step ID, or null for the plan as a whole. */
  readonly step: string | null;
  readonly action: string;
}
export type Outcome = "committed" | "aborted" | "person";
export interface Execution {
  readonly approvalId: string;
  readonly caseId: string;
  readonly outcome: Outcome;
  readonly log: readonly RunLine[];
  readonly runBy: string;
  readonly createdAt: string;
}

export const AUDIT_ACTIONS = [
  "session_started",
  "session_ended",
  "case_logged",
  "case_opened",
  "action_proposed",
  "confirmation_issued",
  "action_approved",
  "action_rejected",
  "run_step",
  "run_finished",
  "audit_exported",
  "demo_reset",
  "request_refused",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/** Field names match the database columns. */
export interface AuditEvent {
  readonly seq: number;
  readonly tenant_id: string;
  readonly actor: string;
  readonly actor_role: Role;
  readonly action: AuditAction;
  readonly target_type: "case" | "approval" | "operation" | "session" | "log";
  readonly target_id: string;
  /** Never holds free text. Bound to the chain through payload_hash. */
  readonly payload: JsonValue;
  readonly payload_hash: string;
  readonly prev_hash: string;
  readonly hash: string;
  readonly created_at: string;
}
export interface ChainHead {
  readonly seq: number;
  readonly hash: string;
}
export interface ChainVerification {
  readonly valid: boolean;
  readonly firstBadSeq: number | null;
}
export type NonEmptyArray<T> = readonly [T, ...T[]];

/** Fixed text, so an error can never repeat what the caller sent. */
export const ERRORS = {
  unauthenticated: [401, "Sign in first."],
  code_refused: [403, "That access code is not right."],
  demo_closed: [503, "The demo is closed. Nobody can sign in at the moment."],
  bad_origin: [403, "This request was not sent from the workbench."],
  bad_csrf: [403, "This request was not sent from your session. Reload the page."],
  role_not_permitted: [403, "Your role does not allow this."],
  invalid_input: [400, "A field is missing or has a value that is not allowed."],
  unexpected_field: [400, "The request has a field that is not accepted here."],
  not_found: [404, "No record with that ID exists."],
  method_not_allowed: [405, "This address does not accept that method."],
  case_not_new: [409, "This case has already been opened."],
  case_not_open: [409, "A fix can only be proposed for an open case."],
  case_not_approved: [409, "This case has no approved fix to run."],
  case_limit: [409, "The demo holds a limited number of logged cases. An admin can reset it."],
  amount_not_allowed: [400, "The amount does not fit this fix, or is above the value of the case."],
  already_decided: [409, "This proposal has already been decided."],
  self_approval: [403, "You proposed this fix, so somebody else has to decide it."],
  no_safe_plan: [409, "There is no safe order for these steps. This proposal can only be rejected."],
  plan_changed: [409, "The plan is not the one that was proposed. Reject it and propose again."],
  warnings_not_acknowledged: [409, "Acknowledge every current warning first."],
  warnings_changed: [409, "The warnings changed after your review. Nothing was decided. Review it again."],
  token_required: [403, "Review the proposal first. The review gives you a one-time token."],
  token_invalid: [403, "This token is not valid. A newer review may have replaced it."],
  token_wrong_approver: [403, "This token was issued to somebody else."],
  token_mismatch: [403, "This token is for a different proposal or decision."],
  token_used: [409, "This token has already been used."],
  token_expired: [403, "This token has expired. Review the proposal again."],
  model_off: [409, "No language model is connected. Use the rules agent."],
  model_budget: [409, "The daily budget for the language model is used up."],
  model_failed: [502, "The language model gave no usable answer. The case is unchanged."],
  write_conflict: [503, "Too many simultaneous changes. Nothing was saved. Try again."],
  server_error: [500, "Something went wrong on the server. Nothing was saved."],
} as const satisfies Record<string, readonly [number, string]>;
export type ErrorCode = keyof typeof ERRORS;
