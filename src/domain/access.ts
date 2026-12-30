import type { Role } from "./types.ts";

/** Every operation, with the fields it accepts. Any other field is refused, not ignored. */
export const OPERATIONS = {
  list_cases: [],
  read_case: ["id"],
  list_approvals: [],
  read_reference: [],
  read_audit: ["after", "limit"],
  verify_audit: [],
  export_audit: [],
  log_case: [
    "title", "shipmentRef", "customerRef", "problem", "wants", "inStock", "accountsAgree", "units",
    "damagedUnits", "valueCents", "freightCents", "carrier", "warehouse", "customerNote", "driverNote",
    "photo", "photoNote",
  ],
  open_case: ["id"],
  propose: ["id", "source", "resolution", "amountCents", "reason"],
  run_fix: ["id"],
  review: ["id", "decision", "acknowledged"],
  decide: ["id", "decision", "reason", "token"],
  reset_demo: [],
} as const satisfies Record<string, readonly string[]>;
export type OperationName = keyof typeof OPERATIONS;

const READ = ["list_cases", "read_case", "list_approvals", "read_reference", "read_audit", "verify_audit"] as const;
const OPERATE = ["log_case", "open_case", "propose", "run_fix"] as const;
const APPROVE = ["review", "decide", "export_audit"] as const;

export const ALLOWED: Readonly<Record<Role, readonly OperationName[]>> = {
  viewer: READ,
  operator: [...READ, ...OPERATE],
  approver: [...READ, ...APPROVE],
  // Both sides, so only maker-checker stops an admin from approving their own proposal.
  admin: [...READ, ...OPERATE, ...APPROVE, "reset_demo"],
};

export function mayUse(role: Role, operation: OperationName): boolean {
  return ALLOWED[role].includes(operation);
}
