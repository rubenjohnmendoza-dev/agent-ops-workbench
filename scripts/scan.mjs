/** Looks for secrets and personal paths in every file that Git tracks, and in the whole history. */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import path from "node:path";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });
const PATTERNS = [
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/], ["API key", /\bsk-(?!test-key\b)[A-Za-z0-9_-]{16,}/], ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{20,}/],
  ["AWS key", /\bAKIA[0-9A-Z]{16}\b/], ["workbench token", /\baow_(?!0{64})[0-9a-f]{64}\b/], ["Windows user path", /[A-Za-z]:[\\/]+Users[\\/]+\w/], ["Unix home path", /\/(?:home|Users)\/[a-z]\w+\//],
  ["email address", /\b[\w.+-]+@(?!users\.noreply\.github\.com|anthropic\.com)[\w-]+\.(?:com|net|org|io|dev)\b/],
];
// Values that exist only on this computer. They are compared, never printed.
// GitHub's own user is called "runner", which is also a word in this code.
const secrets = process.env.CI ? [] : [["user name", userInfo().username]];
for (const [name, file] of [["live access code", path.join(homedir(), ".agent-ops-workbench", "demo-access-code.txt")], ["Gatekeeper access code", path.join(homedir(), ".gatekeeper", "demo-access-code.txt")]]) if (existsSync(file)) secrets.push([name, readFileSync(file, "utf8").trim()]);
if (existsSync(".dev.vars")) secrets.push(["local access code", /"([^"]+)"/.exec(readFileSync(".dev.vars", "utf8"))[1]]);
if (process.env.DEEPSEEK_API_KEY) secrets.push(["DeepSeek key", process.env.DEEPSEEK_API_KEY]);

const files = git("ls-files").trim().split("\n").filter((f) => existsSync(f));
let findings = 0;
const look = (where, text) => {
  for (const [name, pattern] of PATTERNS) if (pattern.test(text)) { findings += 1; console.log(`${where}: ${name}`); }
  for (const [name, value] of secrets) if (value.length > 3 && text.includes(value)) { findings += 1; console.log(`${where}: ${name}`); }
};
for (const file of files) if (!/\.(png|woff2)$/.test(file) && file !== "package-lock.json") look(file, readFileSync(file, "utf8"));
look("history", git("log", "-p", "--all", "--", ".", ":!package-lock.json"));
console.log(`${files.length} files and ${git("rev-list", "--all", "--count").trim()} commits scanned, ${findings} findings`);
process.exitCode = findings ? 1 : 0;
