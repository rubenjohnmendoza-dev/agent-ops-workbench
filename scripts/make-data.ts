/** Computes the plan of every playbook: npm run data */
import { readFileSync, writeFileSync } from "node:fs";
import { computePlans, toModel } from "../src/domain/plans.ts";
import { walk } from "../src/domain/walk.ts";

const plans = await computePlans(JSON.parse(readFileSync("data/caps.json", "utf8")));
writeFileSync("data/plans.json", `${JSON.stringify(plans, null, 1)}\n`);

const refused = plans.filter((p) => p.status === "no safe plan");
const fine = (p: (typeof plans)[number]) => {
  const { outcome, broken } = walk(toModel(p, "given"), null);
  return outcome === "committed" && broken.length === 0;
};
const hints = readFileSync("data/mismatches.csv", "utf8").trim().split("\n").slice(1);
const report = {
  plans: plans.length,
  safeAsWritten: plans.filter((p) => p.status === "safe as given").length,
  repaired: plans.filter((p) => p.status === "repaired").length,
  noSafePlan: refused.map((p) => p.key),
  falseBlocks: {
    definition: "Refused, although the steps as written would finish without harm if nothing went wrong",
    count: refused.filter(fine).length,
    of: plans.length,
  },
  contractMismatches: {
    shown: hints.length,
    contradicted: hints.filter((l) => l.includes(",contradicted,")).length,
    saferThanDeclared: hints.filter((l) => l.includes(",safer than declared,")).length,
  },
};
writeFileSync("results/plans.json", `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
