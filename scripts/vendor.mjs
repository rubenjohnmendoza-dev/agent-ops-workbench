/**
 * Copies code and data from my earlier projects, unchanged, and records where each file came from.
 *
 *   node scripts/vendor.mjs ../gatekeeper-mcp ../exogenous-mcp
 *
 * Only needed to update the copies. A test compares the files with the recorded hashes.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [gatekeeper, exogenous] = process.argv.slice(2);
if (!gatekeeper || !exogenous) throw new Error("Use: vendor.mjs <gatekeeper folder> <exogenous folder>");

const text = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
export const hash = (file) => createHash("sha256").update(text(file)).digest("hex");
const commit = (folder) => execFileSync("git", ["-C", folder, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

const files = [
  [gatekeeper, "src/domain/audit.ts", "src/vendor/gatekeeper/audit.ts"],
  [gatekeeper, "src/domain/note.ts", "src/vendor/gatekeeper/note.ts"],
  [gatekeeper, "src/workers/auth/access-gate.ts", "src/vendor/gatekeeper/access-gate.ts"],
  [gatekeeper, "src/workers/auth/attempt-counter.ts", "src/vendor/gatekeeper/attempt-counter.ts"],
  [gatekeeper, "src/workers/shared/rate-limit.ts", "src/vendor/gatekeeper/rate-limit.ts"],
  [exogenous, "src/plan/model.ts", "src/vendor/exogenous/model.ts"],
  [exogenous, "src/plan/repair.ts", "src/vendor/exogenous/repair.ts"],
  [exogenous, "data/contracts.json", "data/contracts.json"],
  [exogenous, "data/mismatches.csv", "data/mismatches.csv"],
];
const copied = files.map(([folder, from, to]) => {
  copyFileSync(path.join(folder, from), to);
  const project = folder === gatekeeper ? "gatekeeper-mcp" : "exogenous-mcp";
  return { file: to, project, from, sha256: hash(to) };
});

// The planner's view of each tool, made by Exogenous's own code from its raw probe data.
const load = (file) => import(pathToFileURL(path.resolve(exogenous, file)).href);
const { capsFrom } = await load("src/plan/caps.ts");
const { load: probeRows } = await load("src/probe/report.ts");
const start = process.cwd();
process.chdir(exogenous);
const caps = Object.fromEntries(capsFrom(probeRows()));
process.chdir(start);
writeFileSync("data/caps.json", `${JSON.stringify(caps, null, 1)}\n`);
copied.push({ file: "data/caps.json", project: "exogenous-mcp", from: "src/plan/caps.ts, applied to data/probe-raw.jsonl", sha256: hash("data/caps.json") });

const sources = {
  projects: {
    "gatekeeper-mcp": { url: "https://github.com/rubenjohnmendoza-dev/gatekeeper-mcp", commit: commit(gatekeeper) },
    "exogenous-mcp": { url: "https://github.com/rubenjohnmendoza-dev/exogenous-mcp", commit: commit(exogenous) },
  },
  files: copied,
};
writeFileSync("data/sources.json", `${JSON.stringify(sources, null, 1)}\n`);
console.log(`${copied.length} files recorded, ${Object.keys(caps).length} tools`);
