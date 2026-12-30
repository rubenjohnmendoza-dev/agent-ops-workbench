-- The audit tables and their triggers come from gatekeeper-mcp, migrations/0001_schema.sql.

CREATE TABLE cases (
  tenant_id     TEXT NOT NULL,
  id            TEXT NOT NULL,
  origin        TEXT NOT NULL CHECK (origin IN ('seed', 'intake')),
  archived      INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  title         TEXT NOT NULL,
  shipment_ref  TEXT NOT NULL,
  customer_ref  TEXT NOT NULL,
  problem       TEXT NOT NULL CHECK (problem IN ('damaged', 'lost', 'late', 'address', 'customs', 'temperature')),
  wants         TEXT NOT NULL CHECK (wants IN ('replacement', 'money', 'nothing')),
  in_stock      INTEGER NOT NULL CHECK (in_stock IN (0, 1)),
  accounts_agree INTEGER NOT NULL CHECK (accounts_agree IN (0, 1)),
  units         INTEGER NOT NULL CHECK (units >= 1),
  damaged_units INTEGER NOT NULL CHECK (damaged_units BETWEEN 0 AND units),
  value_cents   INTEGER NOT NULL CHECK (value_cents >= 1),
  freight_cents INTEGER NOT NULL CHECK (freight_cents >= 0),
  carrier       TEXT NOT NULL,
  warehouse     TEXT NOT NULL,
  customer_note TEXT NOT NULL,
  driver_note   TEXT NOT NULL,
  photo         TEXT NOT NULL,
  photo_note    TEXT NOT NULL,
  fault         TEXT,
  status        TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'open', 'pending', 'approved', 'done', 'needs_person')),
  approval_id   TEXT,
  created_at    TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id),
  CHECK (status NOT IN ('pending', 'approved') OR approval_id IS NOT NULL)
) STRICT;

-- No state can be skipped, even by a bug in the code. A reset may return any case to 'new'.
CREATE TRIGGER cases_allowed_steps BEFORE UPDATE OF status ON cases
WHEN NEW.status <> OLD.status AND NEW.status <> 'new' AND NOT (
  (OLD.status = 'new' AND NEW.status = 'open') OR
  (OLD.status = 'open' AND NEW.status = 'pending') OR
  (OLD.status = 'pending' AND NEW.status IN ('open', 'approved')) OR
  (OLD.status = 'approved' AND NEW.status IN ('open', 'done', 'needs_person'))
)
BEGIN
  SELECT RAISE(ABORT, 'case_step_not_allowed');
END;

CREATE TABLE approvals (
  tenant_id       TEXT NOT NULL,
  id              TEXT NOT NULL,
  case_id         TEXT NOT NULL,
  resolution      TEXT NOT NULL CHECK (resolution IN ('refund', 'reship', 'credit', 'hold')),
  amount_cents    INTEGER NOT NULL CHECK (amount_cents >= 0),
  reason          TEXT NOT NULL,
  source          TEXT NOT NULL CHECK (source IN ('rules', 'deepseek', 'person')),
  rule            TEXT,
  plan_key        TEXT NOT NULL,
  plan_hash       TEXT NOT NULL CHECK (length(plan_hash) = 64),
  status          TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  proposed_by     TEXT NOT NULL,
  proposed_at     TEXT NOT NULL,
  decided_by      TEXT,
  decision_reason TEXT,
  decided_at      TEXT,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES cases (tenant_id, id),
  -- Maker-checker, repeated here so that a bug in the code can't save a self-approval.
  CHECK (decided_by IS NULL OR decided_by <> proposed_by),
  CHECK ((status IN ('approved', 'rejected')) = (decided_by IS NOT NULL))
) STRICT;

CREATE UNIQUE INDEX one_pending_approval ON approvals (tenant_id, case_id) WHERE status = 'pending';

-- One for each approver and approval, so a new review replaces the old token.
CREATE TABLE confirmations (
  tenant_id    TEXT NOT NULL,
  approval_id  TEXT NOT NULL,
  approver_id  TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  decision     TEXT NOT NULL CHECK (decision IN ('approve', 'reject')),
  acknowledged TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  used_at      TEXT,
  PRIMARY KEY (tenant_id, approval_id, approver_id),
  FOREIGN KEY (tenant_id, approval_id) REFERENCES approvals (tenant_id, id)
) STRICT;

-- The key allows one run for each approval. The effect key follows Chronicle's idea: it names the
-- business effect, not the request, so a second claim for the same shipment can be recognised.
CREATE TABLE executions (
  tenant_id   TEXT NOT NULL,
  approval_id TEXT NOT NULL,
  case_id     TEXT NOT NULL,
  effect_key  TEXT,
  outcome     TEXT NOT NULL CHECK (outcome IN ('committed', 'aborted', 'person')),
  log         TEXT NOT NULL,
  run_by      TEXT NOT NULL,
  voided      INTEGER NOT NULL DEFAULT 0 CHECK (voided IN (0, 1)),
  created_at  TEXT NOT NULL,
  PRIMARY KEY (tenant_id, approval_id),
  FOREIGN KEY (tenant_id, approval_id) REFERENCES approvals (tenant_id, id)
) STRICT;
CREATE INDEX executions_by_effect ON executions (tenant_id, effect_key);

CREATE TRIGGER executions_need_approval BEFORE INSERT ON executions
WHEN NOT EXISTS (
  SELECT 1 FROM approvals WHERE tenant_id = NEW.tenant_id AND id = NEW.approval_id AND status = 'approved'
)
BEGIN
  SELECT RAISE(ABORT, 'execution_without_approval');
END;

CREATE TABLE sessions (
  id_hash    TEXT PRIMARY KEY NOT NULL CHECK (length(id_hash) = 64),
  user_id    TEXT NOT NULL,
  code_mark  TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE TABLE model_budget (
  day      TEXT PRIMARY KEY NOT NULL,
  reserved INTEGER NOT NULL
) STRICT;

CREATE TABLE audit_log (
  tenant_id    TEXT NOT NULL,
  seq          INTEGER NOT NULL CHECK (seq >= 1),
  actor        TEXT NOT NULL,
  actor_role   TEXT NOT NULL,
  action       TEXT NOT NULL,
  target_type  TEXT NOT NULL,
  target_id    TEXT NOT NULL,
  payload      TEXT NOT NULL,
  payload_hash TEXT NOT NULL CHECK (length(payload_hash) = 64),
  prev_hash    TEXT NOT NULL CHECK (length(prev_hash) = 64),
  hash         TEXT NOT NULL CHECK (length(hash) = 64),
  created_at   TEXT NOT NULL,
  PRIMARY KEY (tenant_id, seq),
  -- One event can follow another, so a chain cannot fork. The tenant is part of the key
  -- because every tenant's first event has the same genesis prev_hash.
  UNIQUE (tenant_id, prev_hash)
) STRICT;

-- The newest event of each chain, kept apart from the events so that deleting them shows.
CREATE TABLE audit_head (
  tenant_id TEXT PRIMARY KEY NOT NULL,
  seq       INTEGER NOT NULL,
  hash      TEXT NOT NULL
) STRICT;

CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;

CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;

-- Compare: a new event must follow the recorded head. This also stops INSERT OR REPLACE,
-- which removes the old row without firing the delete trigger.
CREATE TRIGGER audit_log_extends_head BEFORE INSERT ON audit_log
WHEN NEW.seq <> 1 + COALESCE((SELECT seq FROM audit_head WHERE tenant_id = NEW.tenant_id), 0)
  OR NEW.prev_hash <> COALESCE(
    (SELECT hash FROM audit_head WHERE tenant_id = NEW.tenant_id),
    '0000000000000000000000000000000000000000000000000000000000000000'
  )
BEGIN
  SELECT RAISE(ABORT, 'audit_chain_conflict');
END;

-- And swap: the head moves in the same transaction as the event.
CREATE TRIGGER audit_log_moves_head AFTER INSERT ON audit_log
BEGIN
  INSERT INTO audit_head (tenant_id, seq, hash) VALUES (NEW.tenant_id, NEW.seq, NEW.hash)
  ON CONFLICT (tenant_id) DO UPDATE SET seq = excluded.seq, hash = excluded.hash;
END;

CREATE TRIGGER audit_head_only_forward BEFORE UPDATE ON audit_head
WHEN NEW.tenant_id <> OLD.tenant_id OR NEW.seq <> OLD.seq + 1
BEGIN
  SELECT RAISE(ABORT, 'audit_head only moves forward');
END;

CREATE TRIGGER audit_head_no_delete BEFORE DELETE ON audit_head
BEGIN
  SELECT RAISE(ABORT, 'audit_head only moves forward');
END;
