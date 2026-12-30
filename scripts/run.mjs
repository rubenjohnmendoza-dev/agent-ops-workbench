/** Bundles a TypeScript script with esbuild and runs it: node scripts/run.mjs <script> [arguments] */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const [script, ...args] = process.argv.slice(2);
const outfile = `dist/scripts/${path.basename(script, ".ts")}.mjs`;
await build({ entryPoints: [script], outfile, bundle: true, platform: "node", format: "esm", packages: "external", logLevel: "warning" });
process.argv = [process.argv[0], outfile, ...args];
await import(pathToFileURL(path.resolve(outfile)).href);
