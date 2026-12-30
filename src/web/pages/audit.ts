import type { AuditEvent, ChainHead } from "../../domain/types.ts";
import { api, type ChainCheck } from "../api.ts";
import { action, h } from "../dom.ts";
import type { App } from "../main.ts";
import { eventRow, heading, panel, table } from "../parts.ts";

const PAGE = 100;

export async function auditPage(app: App): Promise<HTMLElement[]> {
  const load = (after: number) => api<{ events: AuditEvent[]; head: ChainHead }>("GET", `audit?after=${after}&limit=${PAGE}`);
  const first = await api<{ events: AuditEvent[]; head: ChainHead }>("GET", "audit?after=0&limit=1");
  const start = (seq: number) => Math.max(0, seq - PAGE);
  let from = start(first.head.seq);
  let shown = (await load(from)).events;
  const list = h("div", { class: "field" });
  const draw = () => {
    const rows = [...shown].reverse().map((e) => [...eventRow(e), h("details", {}, h("summary", {}, "Record"), h("p", { class: "hash" }, e.target_id), h("p", { class: "hash" }, `Hash ${e.hash}`))]);
    list.replaceChildren(...[
      table("Audit events, newest first", ["No.", "Time", "Who", "What", "Detail", "Proof"], rows, true),
      from > 0 ? action("Show older events", async () => {
        const older = start(from);
        shown = [...(await load(older)).events.filter((e) => e.seq <= from), ...shown];
        from = older;
        draw();
      }) : null,
    ].filter((n) => n !== null));
  };
  draw();

  const result = h("div", { role: "status" });
  const verify = action("Verify the chain", async () => {
    const check = await api<ChainCheck>("GET", "audit-check");
    result.replaceChildren(check.valid
      ? h("p", { class: "note clear" }, `The chain is intact. ${check.events} events were recomputed, and the newest one is where the database recorded it.`)
      : h("p", { class: "note stop" }, `The chain is broken at event ${check.firstBadSeq}. Something was changed or removed.`));
  }, "main");
  const save = action("Export as JSON", async () => {
    const data = await api<object>("POST", "audit-export");
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
    h("a", { href: url, download: "audit-log.json" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    result.replaceChildren(h("p", { class: "note" }, "Exported. Check the file yourself with scripts/verify-export.ts from the repository."));
  });
  return [
    heading("Audit log"),
    panel("Is it unchanged?", h("p", {}, "Each event includes the hash of the one before it, so a change breaks everything after it. The database refuses edits and deletions."),
      h("div", { class: "row" }, verify, app.may("approver", "admin") ? save : null), result),
    list,
  ];
}
