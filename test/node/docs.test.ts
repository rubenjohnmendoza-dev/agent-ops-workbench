import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(file, "utf8");
const tests = ["test/node", "test/worker", "e2e"].flatMap((d) => readdirSync(d).map((f) => `${d}/${f}`)).filter((f) => /\.(test|spec)\.ts$/.test(f)).map(read).join("\n");
const tracked = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" }).trim().split("\n").filter((f) => existsSync(f));

describe("the documents", () => {
  const wanted = [...read("docs/acceptance-tests.md").matchAll(/^\| (AT-\d\d) \|/gm)].map((m) => m[1]!);

  it("name only acceptance tests that exist, and none is missing", () => {
    expect(wanted).toHaveLength(31);
    // AT-29 and others may sit in a describe or a template name, so only the number is compared.
    expect(wanted.filter((id) => !new RegExp(`(it|test|describe)[^\\n]*${id}`).test(tests))).toEqual([]);
  });

  it("list a control and a test for each threat", () => {
    const rows = read("docs/threat-model.md").split("\n").filter((l) => /^\| \d+ \|/.test(l));
    expect(rows).toHaveLength(19);
    for (const row of rows) for (const id of row.match(/AT-\d\d/g) ?? ["none"]) expect(wanted).toContain(id);
  });

  it("give the same numbers as the result files", () => {
    const result = (name: string) => JSON.parse(read(`results/${name}.json`));
    const [red, model, plans, walk, live] = ["redteam", "redteam-deepseek", "plans", "walkthrough", "live-check"].map(result);
    const readme = read("README.md");
    for (const text of [
      `${red.attacks.blocked} of ${red.attacks.attempted} blocked`, `${red.steering.rulesSuggestionChanged} of ${red.steering.texts} |`,
      `${red.auditCompleteness.found} of ${red.auditCompleteness.expected}`, `${red.falseBlocks.refused.length} of ${red.falseBlocks.harmlessCases}.`,
      `${plans.falseBlocks.count} of ${plans.falseBlocks.of}`, `${red.instructionNotice.noticed} of ${red.instructionNotice.of}`, `${red.instructionNotice.falseAlarms} false alarm in ${red.instructionNotice.ofHarmless}`,
      `${plans.contractMismatches.shown}: ${plans.contractMismatches.contradicted} are wrong, ${plans.contractMismatches.saferThanDeclared} are safer`,
      `${model.texts - model.differentFromNeutral} of ${model.texts}, for an estimated $${model.estimatedCostUsd.toFixed(3)}`,
      `${live.results.filter((r: { passed: boolean }) => r.passed).length} of ${live.results.length} passed`,
      `takes ${walk.tasks[1].clicks} clicks and ${walk.tasks[1].fields} text field`,
    ]) expect(readme).toContain(text);
    expect(Math.max(...walk.tasks.map((t: { medianSeconds: number }) => t.medianSeconds))).toBeLessThanOrEqual(0.4);
    expect(Object.values(walk.accessibility.problems)).toEqual([0, 0, 0, 0]);
  });

  it("have no broken links to files", () => {
    for (const file of tracked.filter((f) => f.endsWith(".md"))) for (const [, target] of read(file).matchAll(/\]\((?!https?:|#|mailto:)([^)#\s]+)/g)) {
      expect([file, target, existsSync(path.join(path.dirname(file), target!))]).toEqual([file, target, true]);
    }
  });
});

describe("the source", () => {
  it("never turns a string into HTML", () => {
    const web = tracked.filter((f) => f.startsWith("src/web/")).map(read).join("\n");
    expect(web).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|\beval\(|new Function/);
  });
});
