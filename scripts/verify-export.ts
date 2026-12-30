/** Checks an exported audit log without the server: node scripts/run.mjs scripts/verify-export.ts <file> */
import { readFileSync } from "node:fs";
import type { AuditEvent, ChainHead } from "../src/domain/types.ts";
import { verifyChain } from "../src/vendor/gatekeeper/audit.ts";

const { tenant, head, events } = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as { tenant: string; head: ChainHead; events: AuditEvent[] };
const { valid, firstBadSeq } = await verifyChain(tenant, events, head);
console.log(valid ? `Intact: ${events.length} events` : `Broken at event ${firstBadSeq}`);
process.exitCode = valid ? 0 : 1;
