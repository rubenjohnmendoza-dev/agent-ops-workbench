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
