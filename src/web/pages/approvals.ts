import { api, approvalPath, casePath, type CaseView, type Waiting } from "../api.ts";
import { action, field, h } from "../dom.ts";
import type { App } from "../main.ts";
import { evidence, flagList, heading, link, panel, planPanel, reasoning, table, verdict } from "../parts.ts";
import { clock, FIX, money, person, when } from "../words.ts";

export async function inboxPage(app: App): Promise<HTMLElement[]> {
  const waiting = await api<Waiting[]>("GET", "approvals");
  const mayDecide = app.may("approver", "admin");
  return [
    heading("Approvals"),
    waiting.length === 0
      ? h("p", { class: "note" }, "Nothing is waiting for a decision. A proposal appears here when an operator sends one.")
      : table("Proposals waiting for a decision", ["Case", "Proposed fix", "Proposed by", "Risk", h("span", { class: "hidden" }, "Action")], waiting.map(({ approval: a, item, flags }) => {
          const blocked = flags.some((f) => f.level === "block");
          return [
            link(`/cases/${item.id}`, item.title), `${FIX[a.resolution]}${a.amountCents ? ` ${money(a.amountCents)}` : ""}`, `${person(a.proposedBy)}, ${when(a.proposedAt)}`,
            blocked ? h("strong", {}, "No safe plan. Can only be rejected") : `${flags.length} ${flags.length === 1 ? "warning" : "warnings"}`,
            mayDecide ? link(`/approvals/${a.id}`, "Review", h("span", { class: "hidden" }, ` ${item.title}`)) : "",
          ];
        }), true),
    ...(mayDecide ? [] : [h("p", { class: "quiet" }, "Only an approver or an admin can decide.")]),
  ];
}

export async function reviewPage(app: App, id: string): Promise<HTMLElement[]> {
  const found = (await api<Waiting[]>("GET", "approvals")).find((w) => w.approval.id === id);
  if (!found) return [heading("Nothing to decide here"), h("p", {}, "This proposal has been decided, or it was withdrawn."), h("p", {}, link("/approvals", "Go to the approvals"))];
  const { item, approvals } = await api<CaseView>("GET", casePath(found.item.id));
  const proposal = approvals.find((a) => a.id === id)!;
  return [
    heading(`Review: ${item.title}`),
    h("div", { class: "two" }, evidence(item), h("div", { class: "column" }, panel("The proposed fix", verdict(proposal), reasoning(proposal), h("p", { class: "quiet" }, `Proposed by ${person(proposal.proposedBy)} on ${when(proposal.proposedAt)}.`)),
      planPanel(proposal.plan), decision(app, proposal))),
  ];
}

function decision(app: App, proposal: CaseView["approvals"][number]): HTMLElement {
  const { flags } = proposal;
  if (!app.may("approver", "admin")) return panel("Your decision", flagList(flags), h("p", { class: "note" }, "Only an approver or an admin can decide."));
  if (proposal.proposedBy === app.session.person.userId) return panel("Your decision", flagList(flags), h("p", { class: "note stop" }, "You proposed this fix, so somebody else has to decide it. That holds for an admin too."));

  const box = h("section", { class: "panel", "aria-label": "Your decision" });
  const blocked = flags.some((f) => f.level === "block");
  const choose = () => {
    const boxes = flags.filter((f) => f.level === "warn").map((f) => ({ flag: f, input: h("input", { type: "checkbox", value: f.code }) }));
    const review = async (decided: "approve" | "reject") => {
      const acknowledged = decided === "approve" ? boxes.filter((b) => b.input.checked).map((b) => b.flag.code) : [];
      confirm(decided, await api<{ token: string; expiresAt: string }>("POST", approvalPath(proposal.id, "/review"), { decision: decided, acknowledged }));
    };
    box.replaceChildren(...[
      h("h2", { tabindex: "-1" }, "Your decision"),
      blocked ? flagList(flags.filter((f) => f.level === "block")) : null,
      boxes.length > 0 ? h("fieldset", {}, h("legend", {}, blocked ? "Other warnings" : "Tick each warning that you have considered. Approving needs all of them."),
        boxes.map(({ flag, input }) => h("label", { class: "choice note warn" }, blocked ? null : input, h("span", {}, h("strong", {}, flag.title), h("br"), flag.detail)))) : null,
      h("div", { class: "row" }, blocked ? null : action("Approve", () => review("approve"), "main"), action("Reject", () => review("reject"), "stop")),
      h("p", { class: "quiet" }, "Nothing is decided yet. The next step asks you to confirm."),
    ].filter((n) => n !== null));
  };
  const confirm = (decided: "approve" | "reject", { token, expiresAt }: { token: string; expiresAt: string }) => {
    const reason = h("input", { name: "reason", maxlength: 200, required: true });
    const yes = decided === "approve";
    const title = h("h2", { tabindex: "-1" }, yes ? "Confirm the approval" : "Confirm the rejection");
    box.replaceChildren(title,
      h("p", {}, `You are about to ${decided} this: `, h("strong", {}, `${FIX[proposal.resolution]}${proposal.amountCents ? ` ${money(proposal.amountCents)}` : ""}`), "."),
      h("p", {}, "This one-time token stands for your review. It works once, only for you, this proposal and this decision, until ", h("strong", {}, clock(expiresAt)), "."),
      h("p", { class: "token" }, token),
      field("Reason", reason, "Saved with the decision. The audit log keeps only its length."),
      h("div", { class: "row" },
        action(yes ? "Confirm the approval" : "Confirm the rejection", async () => {
          await api("POST", approvalPath(proposal.id, "/decision"), { decision: decided, reason: reason.value, token });
          await app.go(`/cases/${proposal.caseId}`, yes ? "Approved. An operator can now run the simulation." : "Rejected. The case is open again.");
        }, yes ? "main" : "stop"),
        h("button", { type: "button", click: () => { choose(); box.querySelector("h2")!.focus(); } }, "Go back")));
    title.focus();
  };
  choose();
  return box;
}
