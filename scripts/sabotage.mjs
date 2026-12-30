/**
 * Breaks one control at a time in a throwaway copy, and checks that a test fails.
 * The runner is adapted from gatekeeper-mcp.
 *
 *   npm run sabotage             every control, about two minutes
 *   npm run sabotage -- token    only the ones whose name matches
 */
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";

const repo = process.cwd();
const COPIED = ["src", "data", "test", "migrations", "public", "package.json", "tsconfig.json", "vitest.config.ts", "wrangler.jsonc"];

/** Name, file, code to find, and what replaces it. */
const CHANGES = [
  ["self review allowed", "src/domain/approval.ts", "  if (approval.proposedBy === caller.userId) return \"self_approval\";\n  if (approval.status", "  if (approval.status"],
  ["self decision allowed", "src/domain/approval.ts", "if (now.approval.proposedBy === now.caller.userId) return \"self_approval\";", ""],
  ["missing token accepted", "src/domain/approval.ts", "if (token === \"missing\") return \"token_required\";\n  if (token === \"unknown\") return \"token_invalid\";", "if (typeof token === \"string\") return null;"],
  ["other approver's token accepted", "src/domain/approval.ts", "if (token.approverId !== now.caller.userId) return \"token_wrong_approver\";", ""],
  ["token for another proposal accepted", "src/domain/approval.ts", "token.approvalId !== now.approval.id || ", ""],
  ["token for another decision accepted", "src/domain/approval.ts", " || token.decision !== now.decision", ""],
  ["used token accepted", "src/domain/approval.ts", "if (token.usedAt !== null) return \"token_used\";", ""],
  ["expired token accepted", "src/domain/approval.ts", "Date.parse(at) >= Date.parse(token.expiresAt)", "false"],
  ["unsafe plan can be approved", "src/domain/approval.ts", "if (decision === \"approve\" && blocked) return \"no_safe_plan\";", ""],
  ["changed plan can be approved", "src/domain/approval.ts", "if (decision === \"approve\" && approval.planHash !== planHash) return \"plan_changed\";", ""],
  ["acknowledgement not checked", "src/domain/approval.ts", "now.decision === \"approve\" && !same(acknowledged, now.warnings)", "false"],
  ["changed warnings ignored", "src/domain/approval.ts", "now.decision === \"approve\" && !same(token.acknowledged, now.warnings)", "false"],
  ["decided proposal can be decided again", "src/domain/approval.ts", "if (approval.status !== \"pending\") return \"already_decided\";", ""],
  ["used token not saved", "src/worker/operations.ts", "usedAt: at }),\n        ctx.db.saveDecision", "usedAt: null }),\n        ctx.db.saveDecision"],
  ["token stored in clear", "src/worker/operations.ts", "tokenHash: await sha256Hex(token), tenantId", "tokenHash: token.slice(4), tenantId"],
  ["run without the approved state", "src/worker/operations.ts", "item.status === \"approved\" && item.approvalId ?", "item.approvalId ?"],
  ["proposal on any state", "src/worker/operations.ts", "    if (item.status !== \"open\") return deny(\"case_not_open\", caseTarget(item));\n    const own", "    const own"],
  ["case opened twice", "src/worker/operations.ts", "if (item.status !== \"new\") return deny(\"case_not_new\", caseTarget(item));", ""],
  ["amount not checked", "src/worker/operations.ts", "if (!amountFits(suggestion.resolution, suggestion.amountCents, item))", "if (false)"],
  ["person can claim to be the rules", "src/worker/operations.ts", "raw[\"source\"] === \"rules\" && !own", "raw[\"source\"] === \"rules\""],
  ["earlier payment not noticed", "src/worker/operations.ts", "effects.some((e) => e.effectKey === key)", "effects.length < 0"],
  ["reason in the audit log", "src/worker/operations.ts", "plan_status: plan.status, reason: redactText(approval.reason)", "plan_status: plan.status, reason: approval.reason"],
  ["decision reason in the audit log", "src/worker/operations.ts", "reason: redactText(note)", "reason: note"],
  ["evidence in the audit log", "src/worker/operations.ts", "customer_note: redactText(intake.customerNote)", "customer_note: intake.customerNote"],
  ["case limit off", "src/worker/operations.ts", ">= MAX_INTAKE", ">= Infinity"],
  ["model budget off", "src/domain/model-agent.ts", "Math.ceil((", "0 * Math.ceil(("],
  ["budget not atomic", "src/worker/operations.ts", " WHERE reserved + ?2 <= ?3", " WHERE ?3 > 0"],
  ["model answer not limited", "src/domain/model-agent.ts", "!amountFits(known, amountCents, item)", "false"],
  ["operator may decide", "src/domain/access.ts", "operator: [...READ, ...OPERATE]", "operator: [...READ, ...OPERATE, ...APPROVE]"],
  ["approver may propose", "src/domain/access.ts", "approver: [...READ, ...APPROVE]", "approver: [...READ, ...APPROVE, ...OPERATE]"],
  ["viewer may export", "src/domain/access.ts", "viewer: READ", "viewer: [...READ, \"export_audit\"]"],
  ["role not checked", "src/worker/run.ts", "if (!mayUse(caller.role, name)) return \"role_not_permitted\";", ""],
  ["unknown fields ignored", "src/worker/run.ts", "? null : \"unexpected_field\"", "? null : null"],
  ["refusals not audited", "src/worker/run.ts", "if (plan.kind === \"read\") return { ok: true, data: plan.data };", "if (plan.kind === \"read\") return { ok: true, data: plan.data };\n    if (plan.kind === \"deny\") return { ok: false, code: plan.code };"],
  ["head read too late", "src/worker/run.ts", "const events = await sealEvents(head,", "const events = await sealEvents(await ctx.db.head(),"],
  ["signed-out requests pass", "src/worker/session.ts", "if (!row || row.expiresAt <= Date.now()", "if (!row || false"],
  ["old access code still works", "src/worker/session.ts", " || !(await this.#gate.isGrantMark(row.codeMark))", ""],
  ["sign-out keeps the session", "src/worker/session.ts", "`DELETE FROM sessions WHERE id_hash = ?1`", "`DELETE FROM sessions WHERE id_hash = ?1 AND 0`"],
  ["session stored in clear", "src/worker/session.ts", ".bind(await sha256Hex(id), person.userId", ".bind(id, person.userId"],
  ["cookie readable by scripts", "src/worker/session.ts", "HttpOnly; ", ""],
  ["cookie sent across sites", "src/worker/session.ts", "SameSite=Strict", "SameSite=Lax"],
  ["csrf not checked", "src/worker/session.ts", "if (!given || !/^[0-9a-f]{64}$/.test(given)) return false;", "return true;"],
  ["csrf token not bound to the session", "src/worker/session.ts", "new TextEncoder().encode(session.id)", "new TextEncoder().encode(\"shared\")"],
  ["origin not checked", "src/worker/index.ts", "!changing || request.headers.get(\"Origin\") === url.origin", "true"],
  ["origin only starts with ours", "src/worker/index.ts", "request.headers.get(\"Origin\") === url.origin", "(request.headers.get(\"Origin\") ?? \"\").startsWith(url.origin)"],
  ["inline scripts allowed", "src/worker/index.ts", "\"script-src 'self'\"", "\"script-src 'self' 'unsafe-inline'\""],
  ["trusted types off", "src/worker/index.ts", "\"require-trusted-types-for 'script'\", ", ""],
  ["answers may be cached", "src/worker/index.ts", "\"Cache-Control\": \"no-store\", ", ""],
  ["errors show details", "src/worker/index.ts", "} catch {\n    // The error could", "} catch (e) {\n    console.error(String(e));\n    // The error could"],
  ["code attempts not counted", "src/worker/index.ts", "if (wait > 0) return", "if (wait > 1e9) return"],
  ["general limit off", "src/worker/index.ts", "(await refuseIfTooMany(env.API_LIMIT, request, \"/api\")) ?? ", ""],
  ["short code accepted", "src/vendor/gatekeeper/access-gate.ts", "code.length >= MIN_CODE_LENGTH", "code.length >= 1"],
  ["tenant ignored for cases", "src/worker/db.ts", "FROM cases WHERE tenant_id = ?1 AND id = ?2", "FROM cases WHERE ?1 = ?1 AND id = ?2"],
  ["tenant ignored for approvals", "src/worker/db.ts", "FROM approvals WHERE tenant_id = ?1 AND id = ?2`, id)", "FROM approvals WHERE ?1 = ?1 AND id = ?2`, id)"],
  ["copy of the head ignored", "src/worker/db.ts", "?? GENESIS_HEAD, anchor }", "?? GENESIS_HEAD, anchor: anchor && null }"],
  ["change and event saved apart", "src/worker/db.ts", "await this.#db.batch([...inserts, ...changes]);", "await this.#db.batch(inserts);\n      if (changes.length) await this.#db.batch([...changes]);"],
  ["reset keeps old payments", "src/worker/db.ts", "SET voided = 1", "SET voided = 0"],
  ["audit events can be changed", "migrations/0001_schema.sql", "BEFORE UPDATE ON audit_log\nBEGIN", "BEFORE UPDATE ON audit_log WHEN 0\nBEGIN"],
  ["audit events can be deleted", "migrations/0001_schema.sql", "BEFORE DELETE ON audit_log\nBEGIN", "BEFORE DELETE ON audit_log WHEN 0\nBEGIN"],
  ["states can be skipped in the database", "migrations/0001_schema.sql", "WHEN NEW.status <> OLD.status AND", "WHEN 0 AND NEW.status <> OLD.status AND"],
  ["run without approval in the database", "migrations/0001_schema.sql", "BEFORE INSERT ON executions\nWHEN NOT EXISTS", "BEFORE INSERT ON executions\nWHEN 0 AND NOT EXISTS"],
  ["self-approval in the database", "migrations/0001_schema.sql", "CHECK (decided_by IS NULL OR decided_by <> proposed_by)", "CHECK (1)"],
  ["rules read the customer's text", "src/domain/rules.ts", "if (!facts.accountsAgree) {", "if (/refund/i.test((facts as unknown as { customerNote: string }).customerNote)) return make(\"R0\", \"refund\", facts.valueCents, \"Asked for\");\n  if (!facts.accountsAgree) {"],
  ["amount can exceed the value", "src/domain/rules.ts", "amountCents >= 1 && amountCents <= facts.valueCents", "amountCents >= 1"],
  ["intake keeps invisible characters", "src/domain/intake.ts", ".replace(/[\\p{Cc}\\p{Cf}\\p{Cs}]/gu, \"\")", ""],
  ["unsafe plan not flagged", "src/domain/flags.ts", "plan.status === \"no safe plan\"", "plan.status === (\"\" as string)"],
  ["one-way step not flagged", "src/domain/flags.ts", "s.caps.visible || s.caps.undo === \"none\"", "s.caps.visible && false"],
  ["plans don't match the data", "data/plans.json", "\"status\": \"no safe plan\"", "\"status\": \"repaired\""],
  ["copied file changed", "src/vendor/exogenous/repair.ts", "rounds > 60", "rounds > 61"]
];

const filter = new RegExp(process.argv[2] ?? "");
const selected = CHANGES.filter(([name]) => filter.test(name));
const work = mkdtempSync(path.join(tmpdir(), "aow-sabotage-"));
const problems = [];

/** The suite most likely to notice comes first. Both run before anything "survives". */
const suitesFor = (file) => (/^src\/(domain\/(rules|flags|intake)|vendor\/exogenous)|^data/.test(file) ? ["node", "worker"] : ["worker", "node"]).map((suite) => ["--project", suite]);

function runTests(cwd, selection) {
  return new Promise((resolve) => {
    const args = ["node_modules/vitest/vitest.mjs", "run", "--reporter=dot", "--bail=1", "--exclude=test/node/docs.test.ts"];
    const env = { ...process.env, NO_COLOR: "1" };
    const child = spawn(process.execPath, [...args, ...selection], { cwd, env });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (output += data));
    child.on("close", (code) => resolve({ passed: code === 0, failed: /Tests +\d+ failed/.test(output) }));
  });
}

async function check([name, file, find, replacement], index) {
  const copy = path.join(work, String(index));
  for (const item of COPIED) cpSync(path.join(repo, item), path.join(copy, item), { recursive: true });
  symlinkSync(path.join(repo, "node_modules"), path.join(copy, "node_modules"), "junction");
  const target = path.join(copy, file);
  const before = readFileSync(target, "utf8").replaceAll("\r\n", "\n");
  const after = before.replace(find, () => replacement);
  if (after === before) return report("NOT FOUND", name);
  writeFileSync(target, after);
  for (const selection of suitesFor(file)) {
    const { passed, failed } = await runTests(copy, selection);
    if (!passed) return report(failed ? "caught" : "ERROR", name);
  }
  report("SURVIVED", name);
}

function report(outcome, name) {
  if (outcome !== "caught") problems.push(name);
  console.log(`${outcome.padEnd(9)} ${name}`);
}

const queue = [...selected.entries()];
const workers = Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2)));
await Promise.all(
  Array.from({ length: workers }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await check(next[1], next[0]);
  }),
);
rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
console.log(`\n${selected.length - problems.length} of ${selected.length} broken controls were caught.`);
process.exitCode = problems.length === 0 ? 0 : 1;
