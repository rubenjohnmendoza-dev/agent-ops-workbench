import { api, type Contract, type Reference } from "../api.ts";
import { field, h, select, type Child } from "../dom.ts";
import type { App } from "../main.ts";
import { heading, panel, table } from "../parts.ts";

const said = (value: unknown): Child => (value === true ? "Yes" : value === false ? "No" : value === "n/a" ? "Doesn't apply" : value === "partial" ? "In part" : value === "unknown" ? "Unknown" : value === "varies" ? "Varies" : "Not measured");
/** Both kinds of race have to be fine. */
function race(c: Contract): string {
  const both = [c.serializable_under_concurrency, c.serializable_across_processes];
  if (both.includes("not probed")) return "Not measured";
  return both.some((v) => v === false || v === "partial") ? "Can go wrong" : both.includes("unknown") ? "Unknown" : "Fine in the tests";
}
const HINT: Record<string, string> = { idempotentHint: "says whether a repeat is harmless", destructiveHint: "says whether it only adds things" };

export async function catalogPage(_app: App): Promise<HTMLElement[]> {
  const { contracts, mismatches, sources } = await api<Reference>("GET", "reference");
  const search = h("input", { type: "search", name: "search" });
  const kind = select("kind", [["all", "All servers"], ["official", "Official MCP servers"], ["mock", "Mock servers"]]);
  const list = h("div", {});
  const draw = () => {
    const shown = contracts.filter((c) => `${c.server} ${c.tool}`.includes(search.value.trim().toLowerCase()) && (kind.value === "all" || c.official === (kind.value === "official")));
    list.replaceChildren(h("p", { class: "quiet", role: "status" }, `${shown.length} of ${contracts.length} tools`),
      shown.length === 0 ? h("p", { class: "note" }, "No tool matches. Try a shorter word.") : table("Measured contracts",
        ["Tool", "Accepts a key", "Can be looked up", "Can be undone", "Doubles on retry", "A late repeat changes something", "Seen before it is certain", "Two at once"],
        shown.map((c) => [h("span", {}, h("strong", {}, c.tool), h("br"), h("small", { class: "quiet" }, c.server)), said(c.accepts_idempotency_key), said(c.has_outcome_lookup), said(c.has_compensation_or_undo), said(c.duplicate_effect_on_retry_without_key), said(c.late_duplicate_changes_state), said(c.externally_observable_before_commit), race(c)])));
  };
  search.addEventListener("input", draw);
  kind.addEventListener("change", draw);
  draw();
  const contradicted = mismatches.filter((m) => m.kind === "contradicted");
  const safer = mismatches.filter((m) => m.kind !== "contradicted");
  const row = (m: Reference["mismatches"][number]) => h("li", {}, h("strong", {}, `${m.server} ${m.tool}: `), `${m.hint} ${HINT[m.hint] ?? ""}. It declares ${m.declared}. Measured: ${m.observed}.`);
  return [
    heading("Contracts"),
    h("p", {}, "What tools really do when a request is repeated, lost, raced or undone. Measured in an earlier project on four official MCP servers and on mock servers, for fixed versions and arguments. ",
      h("a", { href: `${sources.projects["exogenous-mcp"]!.url}/blob/main/docs/probe-results.md`, rel: "noreferrer" }, "Read the results")),
    panel(`${contradicted.length} tools promise something that isn't so`, h("ul", { class: "log" }, contradicted.map(row)), h("details", {}, h("summary", {}, `${safer.length} are safer than they say`), h("ul", { class: "log" }, safer.map(row)))),
    panel("All tools", h("div", { class: "fields" }, field("Search", search), field("Servers", kind)), list),
  ];
}
