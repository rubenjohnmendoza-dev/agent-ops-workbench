import { GENESIS_HEAD } from "../vendor/gatekeeper/audit.ts";
import type { Approval, AuditEvent, Case, ChainHead, Confirmation, Execution, Fault, RunLine } from "../domain/types.ts";
import type { Intake } from "../domain/intake.ts";

const CASE = `id, tenant_id AS tenantId, origin, title, shipment_ref AS shipmentRef, customer_ref AS customerRef,
  problem, wants, in_stock AS inStock, accounts_agree AS accountsAgree, units, damaged_units AS damagedUnits,
  value_cents AS valueCents, freight_cents AS freightCents, carrier, warehouse, customer_note AS customerNote,
  driver_note AS driverNote, photo, photo_note AS photoNote, fault, status, approval_id AS approvalId,
  created_at AS createdAt`;
const APPROVAL = `id, tenant_id AS tenantId, case_id AS caseId, resolution, amount_cents AS amountCents, reason,
  source, rule, plan_key AS planKey, plan_hash AS planHash, status, proposed_by AS proposedBy,
  proposed_at AS proposedAt, decided_by AS decidedBy, decision_reason AS decisionReason, decided_at AS decidedAt`;
const EVENT = `seq, tenant_id, actor, actor_role, action, target_type, target_id, payload, payload_hash,
  prev_hash, hash, created_at`;

type CaseRow = Omit<Case, "inStock" | "accountsAgree" | "fault"> & { inStock: number; accountsAgree: number; fault: string | null };
type EventRow = Omit<AuditEvent, "payload"> & { payload: string };

const toCase = (row: CaseRow): Case => ({
  ...row,
  inStock: row.inStock === 1,
  accountsAgree: row.accountsAgree === 1,
  fault: row.fault === null ? null : (JSON.parse(row.fault) as Fault),
});
/** A payload that isn't JSON was tampered with. Returned as text, it fails verification. */
function toEvent(row: EventRow): AuditEvent {
  try {
    return { ...row, payload: JSON.parse(row.payload) as AuditEvent["payload"] };
  } catch {
    return row;
  }
}

/** Every query takes the tenant from the session. */
export class Db {
  readonly #db: D1Database;
  readonly #anchors: KVNamespace;
  readonly tenant: string;

  constructor(db: D1Database, anchors: KVNamespace, tenant: string) {
    this.#db = db;
    this.#anchors = anchors;
    this.tenant = tenant;
  }

  #sql(sql: string, ...values: (string | number | null)[]): D1PreparedStatement {
    return this.#db.prepare(sql).bind(this.tenant, ...values);
  }

  // --- Reading ---

  async cases(): Promise<Case[]> {
    const { results } = await this.#sql(`SELECT ${CASE} FROM cases WHERE tenant_id = ?1 AND archived = 0 ORDER BY created_at, id`).all<CaseRow>();
    return results.map(toCase);
  }
  async case(id: string): Promise<Case | null> {
    const row = await this.#sql(`SELECT ${CASE} FROM cases WHERE tenant_id = ?1 AND id = ?2 AND archived = 0`, id).first<CaseRow>();
    return row && toCase(row);
  }
  async intakeCount(): Promise<number> {
    return (await this.#sql(`SELECT count(*) AS n FROM cases WHERE tenant_id = ?1 AND origin = 'intake' AND archived = 0`).first<number>("n")) ?? 0;
  }
  approval(id: string): Promise<Approval | null> {
    return this.#sql(`SELECT ${APPROVAL} FROM approvals WHERE tenant_id = ?1 AND id = ?2`, id).first<Approval>();
  }
  async approvalsOf(caseId: string): Promise<Approval[]> {
    const { results } = await this.#sql(`SELECT ${APPROVAL} FROM approvals WHERE tenant_id = ?1 AND case_id = ?2 AND status <> 'withdrawn' ORDER BY proposed_at DESC, id`, caseId).all<Approval>();
    return results;
  }
  async pendingApprovals(): Promise<Approval[]> {
    const { results } = await this.#sql(`SELECT ${APPROVAL} FROM approvals WHERE tenant_id = ?1 AND status = 'pending' ORDER BY proposed_at, id`).all<Approval>();
    return results;
  }
  async confirmation(tokenHash: string): Promise<Confirmation | null> {
    const row = await this.#sql(
      `SELECT token_hash AS tokenHash, tenant_id AS tenantId, approval_id AS approvalId, approver_id AS approverId,
         decision, acknowledged, expires_at AS expiresAt, used_at AS usedAt
       FROM confirmations WHERE tenant_id = ?1 AND token_hash = ?2`, tokenHash,
    ).first<Omit<Confirmation, "acknowledged"> & { acknowledged: string }>();
    return row && { ...row, acknowledged: JSON.parse(row.acknowledged) as string[] };
  }
  /** The runs that finished and weren't reset, by the effect they had. */
  async effects(): Promise<{ effectKey: string; caseId: string }[]> {
    const { results } = await this.#sql(`SELECT effect_key AS effectKey, case_id AS caseId FROM executions WHERE tenant_id = ?1 AND effect_key IS NOT NULL AND outcome <> 'aborted' AND voided = 0`).all<{ effectKey: string; caseId: string }>();
    return results;
  }
  async executionsOf(caseId: string): Promise<Execution[]> {
    const { results } = await this.#sql(
      `SELECT approval_id AS approvalId, case_id AS caseId, outcome, log, run_by AS runBy, created_at AS createdAt
       FROM executions WHERE tenant_id = ?1 AND case_id = ?2 AND voided = 0 ORDER BY created_at DESC`, caseId,
    ).all<Omit<Execution, "log"> & { log: string }>();
    return results.map((row) => ({ ...row, log: JSON.parse(row.log) as RunLine[] }));
  }

  // --- The audit log ---

  async head(): Promise<ChainHead> {
    return (await this.#head().first<ChainHead>()) ?? GENESIS_HEAD;
  }
  #head(): D1PreparedStatement {
    return this.#sql(`SELECT seq, hash FROM audit_head WHERE tenant_id = ?1`);
  }
  async events(after: number, limit: number): Promise<AuditEvent[]> {
    const { results } = await this.#sql(`SELECT ${EVENT} FROM audit_log WHERE tenant_id = ?1 AND seq > ?2 ORDER BY seq LIMIT ?3`, after, limit).all<EventRow>();
    return results.map(toEvent);
  }
  async eventsAbout(ids: readonly string[]): Promise<AuditEvent[]> {
    const { results } = await this.#sql(`SELECT ${EVENT} FROM audit_log WHERE tenant_id = ?1 AND target_id IN (SELECT value FROM json_each(?2)) ORDER BY seq`, JSON.stringify(ids)).all<EventRow>();
    return results.map(toEvent);
  }
  async chain(): Promise<{ events: AuditEvent[]; head: ChainHead; anchor: ChainHead | null }> {
    // The copy is read first. Read last, it could be newer than the events and look like a deletion.
    const anchor = await this.#anchors.get<ChainHead>(`audit-head:${this.tenant}`, "json");
    const [events, head] = (await this.#db.batch([
      this.#sql(`SELECT ${EVENT} FROM audit_log WHERE tenant_id = ?1 ORDER BY seq`),
      this.#head(),
    ])) as [D1Result<EventRow>, D1Result<ChainHead>];
    return { events: events.results.map(toEvent), head: head.results[0] ?? GENESIS_HEAD, anchor };
  }

  /** Saves the events and the changes together, or nothing. False if somebody else was faster. */
  async commit(events: readonly AuditEvent[], changes: readonly D1PreparedStatement[]): Promise<boolean> {
    const inserts = events.map((e) =>
      this.#db
        .prepare(`INSERT INTO audit_log (${EVENT}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`)
        .bind(e.seq, e.tenant_id, e.actor, e.actor_role, e.action, e.target_type, e.target_id, JSON.stringify(e.payload), e.payload_hash, e.prev_hash, e.hash, e.created_at),
    );
    try {
      // The events go first, so a conflict stops the transaction before anything else.
      await this.#db.batch([...inserts, ...changes]);
    } catch (error) {
      if (error instanceof Error && /audit_chain_conflict|UNIQUE constraint failed: audit_log\./.test(error.message)) return false;
      throw error;
    }
    const last = events[events.length - 1]!;
    try {
      await this.#anchors.put(`audit-head:${this.tenant}`, JSON.stringify({ seq: last.seq, hash: last.hash }));
    } catch {
      // The change is saved, so this isn't a failure. The next change writes a newer copy.
      console.warn(JSON.stringify({ event: "audit_anchor_not_recorded" }));
    }
    return true;
  }

  // --- Changes. They run only inside commit(). ---

  setStatus(caseId: string, status: Case["status"], approvalId: string | null): D1PreparedStatement {
    return this.#sql(`UPDATE cases SET status = ?3, approval_id = ?4 WHERE tenant_id = ?1 AND id = ?2`, caseId, status, approvalId);
  }
  addCase(id: string, c: Intake, createdAt: string): D1PreparedStatement {
    return this.#sql(
      `INSERT INTO cases (tenant_id, id, origin, title, shipment_ref, customer_ref, problem, wants, in_stock, accounts_agree,
         units, damaged_units, value_cents, freight_cents, carrier, warehouse, customer_note, driver_note, photo, photo_note, created_at)
       VALUES (?1, ?2, 'intake', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)`,
      id, c.title, c.shipmentRef, c.customerRef, c.problem, c.wants, c.inStock ? 1 : 0, c.accountsAgree ? 1 : 0, c.units,
      c.damagedUnits, c.valueCents, c.freightCents, c.carrier, c.warehouse, c.customerNote, c.driverNote, c.photo, c.photoNote, createdAt,
    );
  }
  addApproval(a: Approval): D1PreparedStatement {
    return this.#sql(
      `INSERT INTO approvals (tenant_id, id, case_id, resolution, amount_cents, reason, source, rule, plan_key, plan_hash, status, proposed_by, proposed_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'pending', ?11, ?12)`,
      a.id, a.caseId, a.resolution, a.amountCents, a.reason, a.source, a.rule, a.planKey, a.planHash, a.proposedBy, a.proposedAt,
    );
  }
  saveDecision(id: string, status: "approved" | "rejected", by: string, reason: string, at: string): D1PreparedStatement {
    return this.#sql(`UPDATE approvals SET status = ?3, decided_by = ?4, decision_reason = ?5, decided_at = ?6 WHERE tenant_id = ?1 AND id = ?2`, id, status, by, reason, at);
  }
  saveConfirmation(c: Confirmation): D1PreparedStatement {
    return this.#sql(
      `INSERT OR REPLACE INTO confirmations (tenant_id, approval_id, approver_id, token_hash, decision, acknowledged, expires_at, used_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
      c.approvalId, c.approverId, c.tokenHash, c.decision, JSON.stringify(c.acknowledged), c.expiresAt, c.usedAt,
    );
  }
  addExecution(e: Execution, effectKey: string | null): D1PreparedStatement {
    return this.#sql(
      `INSERT INTO executions (tenant_id, approval_id, case_id, effect_key, outcome, log, run_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
      e.approvalId, e.caseId, effectKey, e.outcome, JSON.stringify(e.log), e.runBy, e.createdAt,
    );
  }
  /** Old approvals and runs are kept but no longer count. The audit log isn't touched. */
  reset(): D1PreparedStatement[] {
    return [
      this.#sql(`UPDATE approvals SET status = 'withdrawn' WHERE tenant_id = ?1 AND status = 'pending'`),
      this.#sql(`UPDATE executions SET voided = 1 WHERE tenant_id = ?1`),
      this.#sql(`UPDATE cases SET status = 'new', approval_id = NULL, archived = CASE origin WHEN 'intake' THEN 1 ELSE archived END WHERE tenant_id = ?1`),
    ];
  }
}
