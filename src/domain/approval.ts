import type { Approval, Confirmation, Decision, ErrorCode, Identity } from "./types.ts";

/** Adapted from Gatekeeper's src/domain/approval.ts. */
export const TOKEN_LIFE_MS = 5 * 60 * 1000;

/** 256 random bits. The prefix makes a leaked token easy to recognise. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `aow_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

interface Current {
  readonly approval: Approval;
  readonly caller: Identity;
  readonly decision: Decision;
  /** Worked out now, not when the proposal was made. */
  readonly blocked: boolean;
  readonly warnings: readonly string[];
  readonly planHash: string;
}

const same = (a: readonly string[], b: readonly string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/** What applies to a review and to a decision alike. Maker-checker comes first. */
function problem({ approval, caller, decision, blocked, planHash }: Current): ErrorCode | null {
  if (approval.proposedBy === caller.userId) return "self_approval";
  if (approval.status !== "pending") return "already_decided";
  if (decision === "approve" && blocked) return "no_safe_plan";
  if (decision === "approve" && approval.planHash !== planHash) return "plan_changed";
  return null;
}

/** Rejecting needs no acknowledgement: it is always the safe choice. */
export function reviewProblem(now: Current, acknowledged: readonly string[]): ErrorCode | null {
  return problem(now) ?? (now.decision === "approve" && !same(acknowledged, now.warnings) ? "warnings_not_acknowledged" : null);
}

export function decisionProblem(now: Current, token: Confirmation | "missing" | "unknown", at: string): ErrorCode | null {
  if (now.approval.proposedBy === now.caller.userId) return "self_approval";
  if (token === "missing") return "token_required";
  if (token === "unknown") return "token_invalid";
  if (token.approverId !== now.caller.userId) return "token_wrong_approver";
  if (token.tenantId !== now.caller.tenantId || token.approvalId !== now.approval.id || token.decision !== now.decision) return "token_mismatch";
  if (token.usedAt !== null) return "token_used";
  if (Date.parse(at) >= Date.parse(token.expiresAt)) return "token_expired";
  return problem(now) ?? (now.decision === "approve" && !same(token.acknowledged, now.warnings) ? "warnings_changed" : null);
}
